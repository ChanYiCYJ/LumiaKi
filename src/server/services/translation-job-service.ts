import { TranslationGenerator } from '@/ai/generators/translation-generator';
import { AiCoreError } from '@/ai/providers/provider-interface';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { DEFAULT_LOCALE, LOCALES, type Locale } from '@/i18n/config';
import { parseAiTranslation } from '@/lib/content/mapper';
import type { PostRecord } from '@/server/db/post-repository';
import { PostRepository } from '@/server/db/post-repository';
import { PageRepository } from '@/server/db/page-repository';
import { ProviderRepository } from '@/server/db/provider-repository';
import {
  TranslationJobRepository,
  type TranslationJobRecord,
  type TranslationJobTrigger,
} from '@/server/db/translation-job-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { AppError } from '@/server/http/errors';
import { recordAudit } from '@/server/services/audit-helper';
import { ContentService } from '@/server/services/content-service';
import { PageService } from '@/server/services/page-service';
import { ProviderService } from '@/server/services/provider-service';
import { isMultilingualEnabled, multilingualDisabledError } from '@/server/services/multilingual';

type Env = Cloudflare.Env;

interface TranslationSelection {
  providerId: string;
  modelId: string;
}

/** Resolves the requested model, or the first model with a configured key. */
async function resolveSelection(
  env: Env,
  selection?: { providerId?: string; modelId?: string },
): Promise<TranslationSelection> {
  const providerService = new ProviderService(env, new ProviderRepository(env.DB));
  const gateway = await providerService.createGateway();
  if (selection?.providerId || selection?.modelId) {
    const resolved = gateway.resolveModel(selection);
    return { providerId: resolved.provider.id, modelId: resolved.model.id };
  }
  const first = gateway.listModels().find((model) => model.available);
  if (!first) {
    throw new AiCoreError(
      'MODEL_NOT_CONFIGURED',
      '尚未配置可用的模型 Provider。请在管理员设置中配置 Provider，并在后台加密保存 API Key 或通过 wrangler secret put / .dev.vars 提供 Worker Secret。',
      { status: 400 },
    );
  }
  return { providerId: first.providerId, modelId: first.modelId };
}

/**
 * Finds the original post of a translation group. AI translations always use
 * the original as source, even when the caller opened a translated version.
 */
async function resolveOriginalPost(
  repo: PostRepository,
  postId: string,
  mode: 'current' | 'published',
): Promise<{ original: PostRecord; sourceRevisionId: string; groupId: string } | null> {
  const requested = await repo.getCurrentById(postId);
  if (!requested) return null;
  const groupId = requested.translationGroupId ?? requested.id;
  const original =
    requested.id === groupId ? requested : (await repo.getCurrentById(groupId)) ?? requested;
  if (mode === 'published') {
    if (original.status !== 'published' || !original.publishedRevisionId) return null;
    return { original, sourceRevisionId: original.publishedRevisionId, groupId };
  }
  if (!original.currentRevisionId) return null;
  return { original, sourceRevisionId: original.currentRevisionId, groupId };
}

export interface EnqueueTranslationInput {
  sourcePostId: string;
  targetLocale: Locale;
  trigger: TranslationJobTrigger;
  actorId: string | null;
  providerId?: string;
  modelId?: string;
  optimize?: boolean;
  useSearch?: boolean;
  instructions?: string;
  searchQuery?: string;
  /** Only automatic triggers may skip an existing manual/AI translation. */
  auto?: boolean;
}

/**
 * Creates (or reuses) one translation job for a target locale. The job stores
 * the exact source revision; translation output becomes a draft revision of the
 * target post and is never published automatically.
 */
export async function enqueuePostTranslationJob(
  env: Env,
  input: EnqueueTranslationInput,
): Promise<TranslationJobRecord | null> {
  if (!(await isMultilingualEnabled(env))) {
    if (input.auto) return null;
    throw multilingualDisabledError();
  }
  const posts = new PostRepository(env.DB);
  const jobs = new TranslationJobRepository(env.DB);
  const source = await resolveOriginalPost(
    posts,
    input.sourcePostId,
    input.trigger === 'source_published' ? 'published' : 'current',
  );
  if (!source) return null;
  if (source.original.locale === input.targetLocale) {
    if (input.auto) return null;
    throw new AppError(
      400,
      'TRANSLATION_TARGET_IS_SOURCE',
      '目标语言是原文语言，不能覆盖原文；请选择其他语言。',
    );
  }

  const existing = await posts.getCurrentByGroupAndLocale(source.groupId, input.targetLocale);
  if (input.auto && existing) {
    const marker = parseAiTranslation(existing.metadata.aiTranslation);
    // Manually maintained translations are not touched by automatic jobs.
    if (!marker) return null;
    // Already generated from the currently published source revision.
    if (marker.sourceRevisionId === source.sourceRevisionId) return null;
  }

  let selection: TranslationSelection;
  try {
    selection = await resolveSelection(
      env,
      input.providerId || input.modelId
        ? {
            ...(input.providerId ? { providerId: input.providerId } : {}),
            ...(input.modelId ? { modelId: input.modelId } : {}),
          }
        : undefined,
    );
  } catch (error) {
    if (input.auto) {
      console.warn('[translation-jobs] skipped automatic job: AI is not configured', {
        postId: source.original.id,
        locale: input.targetLocale,
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
    throw error;
  }

  const created = await jobs.create({
    sourcePostId: source.original.id,
    translationGroupId: source.groupId,
    sourceLocale: source.original.locale,
    sourceRevisionId: source.sourceRevisionId,
    targetLocale: input.targetLocale,
    trigger: input.trigger,
    providerId: selection.providerId,
    modelId: selection.modelId,
    optimize: input.optimize !== false,
    useSearch: input.useSearch === true,
    instructions: input.instructions?.trim().slice(0, 2000) || null,
    ...(input.searchQuery ? { searchQuery: input.searchQuery.trim().slice(0, 500) } : {}),
    actorId: input.actorId,
  });
  return created.job;
}

/**
 * Runs one queued job. Translating uses the original's recorded revision; if
 * the original changed while queued, the job fails rather than translating
 * stale content. Public reads keep falling back to the original when the
 * target has no published/fresh translation.
 */
export async function runPostTranslationJob(
  env: Env,
  jobId: string,
): Promise<TranslationJobRecord | null> {
  const jobs = new TranslationJobRepository(env.DB);
  if (!(await jobs.claim(jobId))) return jobs.getById(jobId);
  const job = await jobs.getById(jobId);
  if (!job) return null;

  try {
    if (job.entityType !== 'post') {
      throw new AppError(409, 'TRANSLATION_ENTITY_MISMATCH', '翻译任务类型与文章不匹配。');
    }
    const posts = new PostRepository(env.DB);
    const original = await posts.getCurrentById(job.sourcePostId);
    if (!original) {
      throw new AppError(404, 'TRANSITION_SOURCE_NOT_FOUND', '原文不存在，无法翻译。');
    }
    if (original.currentRevisionId !== job.sourceRevisionId) {
      throw new AppError(
        409,
        'TRANSLATION_SOURCE_SUPERSEDED',
        '原文内容已更新，本次翻译任务已过期，请在原文保存并发布后重新发起翻译。',
      );
    }
    if (original.locale !== job.sourceLocale) {
      throw new AppError(409, 'TRANSLATION_SOURCE_MISMATCH', '原文语言与任务不一致，请重新发起翻译。');
    }

    const providerService = new ProviderService(env, new ProviderRepository(env.DB));
    const gateway = await providerService.createGateway();
    const selection = job.providerId && job.modelId
      ? { providerId: job.providerId, modelId: job.modelId }
      : undefined;
    const resolved = gateway.resolveModel(selection);
    const searchGateway = await providerService.createSearchGateway();
    const generator = new TranslationGenerator({
      gateway,
      codec: getDocumentCodec(),
      search: searchGateway,
      selection,
    });
    const excerpt =
      typeof original.metadata.excerpt === 'string' ? original.metadata.excerpt : undefined;
    const coverAlt =
      typeof original.metadata.coverAlt === 'string' ? original.metadata.coverAlt : undefined;
    const result = await generator.translatePost({
      sourceLocale: original.locale,
      targetLocale: job.targetLocale,
      title: original.title,
      ...(excerpt !== undefined ? { excerpt } : {}),
      ...(coverAlt !== undefined ? { coverAlt } : {}),
      litexml: original.litexml,
      optimize: job.optimize,
      useSearch: job.useSearch,
      ...(job.instructions ? { instructions: job.instructions } : {}),
      ...(job.searchQuery ? { searchQuery: job.searchQuery } : {}),
    });

    const content = new ContentService(posts);
    let target = await posts.getCurrentByGroupAndLocale(job.translationGroupId, job.targetLocale);
    let created = false;
    if (!target) {
      const translated = await content.createPostTranslation(
        original.id,
        job.targetLocale,
        job.actorId,
      );
      if (!translated) {
        throw new AppError(404, 'TRANSLATION_SOURCE_NOT_FOUND', '原文不存在，无法创建译文。');
      }
      target = translated.record;
      created = translated.created;
    }
    if (target.id === original.id) {
      throw new AppError(409, 'TRANSLATION_TARGET_IS_SOURCE', '目标语言是原文语言，拒绝覆盖原文。');
    }

    const translatedAt = new Date().toISOString();
    const metadata: Record<string, unknown> = {
      ...(typeof result.excerpt === 'string' ? { excerpt: result.excerpt } : {}),
      ...(result.coverAlt !== undefined ? { coverAlt: result.coverAlt } : {}),
      aiTranslation: {
        sourcePostId: original.id,
        sourceLocale: original.locale,
        sourceRevisionId: job.sourceRevisionId,
        providerId: resolved.provider.id,
        modelId: resolved.model.id,
        translatedAt,
      },
    };
    const updated = await content.updatePostDraft({
      id: target.id,
      title: result.title,
      document: result.document,
      metadata,
      actorId: job.actorId ?? original.authorId ?? 'system',
    });
    if (!updated) {
      throw new AppError(500, 'TRANSLATION_WRITE_FAILED', '写入 AI 译文草稿失败。');
    }
    const fresh = await posts.getCurrentById(target.id);
    const targetRevisionId = fresh?.revisionId ?? target.revisionId;
    await jobs.complete(job.id, target.id, targetRevisionId, resolved.provider.id, resolved.model.id);

    await recordAudit(new AuditRepository(env.DB), {
      requestId: null,
      actorId: job.actorId,
      action: 'post.ai_translate',
      resourceType: 'post',
      resourceId: target.id,
      metadata: {
        jobId: job.id,
        sourcePostId: original.id,
        sourceRevisionId: job.sourceRevisionId,
        locale: job.targetLocale,
        providerId: resolved.provider.id,
        modelId: resolved.model.id,
        optimize: job.optimize,
        useSearch: job.useSearch,
        trigger: job.trigger,
        created,
        targetRevisionId,
        usage: result.usage,
        warnings: result.warnings?.length ?? 0,
      },
    });
    return jobs.getById(job.id);
  } catch (error) {
    const code =
      error instanceof AppError || error instanceof AiCoreError
        ? error.code
        : 'TRANSLATION_FAILED';
    const message = error instanceof Error ? error.message : 'AI 翻译失败。';
    await jobs.fail(job.id, code, message);
    throw error;
  }
}

/**
 * Runs queued jobs with a small bounded concurrency. A batch publish can
 * enqueue dozens of jobs at once, so firing all model calls together would
 * exhaust provider rate limits and make every request feel stalled. Individual
 * failures stay recorded on their job and never propagate to the caller.
 */
export async function runPostTranslationJobs(env: Env, jobIds: string[]): Promise<void> {
  const queue = [...new Set(jobIds)];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
    while (cursor < queue.length) {
      const jobId = queue[cursor];
      cursor += 1;
      if (!jobId) continue;
      try {
        await runPostTranslationJob(env, jobId);
      } catch (error) {
        console.error('[translation-jobs] job failed', {
          jobId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  });
  await Promise.allSettled(workers);
}

/**
 * Starts post translation jobs in the background without awaiting model calls.
 * Uses the request's waitUntil when available, otherwise runs detached.
 */
export function schedulePostTranslationJobs(
  env: Env,
  jobIds: string[],
  cfContext?: WaitUntilContext,
  label = 'manual',
): void {
  const pending = [...new Set(jobIds)].filter(Boolean);
  if (pending.length === 0) return;
  const runPromise = runPostTranslationJobs(env, pending).catch((error) => {
    console.error('[translation-jobs] background run failed', {
      label,
      count: pending.length,
      message: error instanceof Error ? error.message : String(error),
    });
  });
  if (cfContext) cfContext.waitUntil(runPromise);
  else void runPromise;
}

export interface EnqueuePageTranslationInput {
  sourcePageId: string;
  targetLocale: Locale;
  actorId: string | null;
  providerId?: string;
  modelId?: string;
  optimize?: boolean;
  useSearch?: boolean;
  instructions?: string;
  searchQuery?: string;
}

/**
 * Enqueues an AI translation for a page. Pages stay manual-only, but now use
 * the same durable job table and background runner as posts.
 */
export async function enqueuePageTranslationJob(
  env: Env,
  input: EnqueuePageTranslationInput,
): Promise<TranslationJobRecord | null> {
  if (!(await isMultilingualEnabled(env))) throw multilingualDisabledError();
  const pages = new PageRepository(env.DB);
  const source = await pages.getCurrentById(input.sourcePageId);
  if (!source || !source.currentRevisionId) return null;
  if (source.locale === input.targetLocale) {
    throw new AppError(
      400,
      'TRANSLATION_TARGET_IS_SOURCE',
      '目标语言是原页面语言，不能覆盖原文；请选择其他语言。',
    );
  }
  const groupId = source.translationGroupId ?? source.id;
  const existing = await pages.getCurrentByGroupAndLocale(groupId, input.targetLocale);
  if (existing) {
    throw new AppError(
      409,
      'TRANSLATION_TARGET_EXISTS',
      `该页面已存在 ${input.targetLocale} 版本，请先编辑现有译文。`,
    );
  }

  const selection = await resolveSelection(
    env,
    input.providerId || input.modelId
      ? {
          ...(input.providerId ? { providerId: input.providerId } : {}),
          ...(input.modelId ? { modelId: input.modelId } : {}),
        }
      : undefined,
  );
  const created = await new TranslationJobRepository(env.DB).create({
    entityType: 'page',
    sourcePostId: source.id,
    translationGroupId: groupId,
    sourceLocale: source.locale,
    sourceRevisionId: source.currentRevisionId,
    targetLocale: input.targetLocale,
    trigger: 'manual',
    providerId: selection.providerId,
    modelId: selection.modelId,
    optimize: input.optimize !== false,
    useSearch: input.useSearch === true,
    instructions: input.instructions?.trim().slice(0, 2000) || null,
    ...(input.searchQuery ? { searchQuery: input.searchQuery.trim().slice(0, 500) } : {}),
    actorId: input.actorId,
  });
  return created.job;
}

/**
 * Translates the page's recorded revision into a new draft translation in the
 * same group. The original page is never overwritten and nothing is published.
 */
export async function runPageTranslationJob(
  env: Env,
  jobId: string,
): Promise<TranslationJobRecord | null> {
  const jobs = new TranslationJobRepository(env.DB);
  if (!(await jobs.claim(jobId))) return jobs.getById(jobId);
  const job = await jobs.getById(jobId);
  if (!job) return null;

  try {
    if (job.entityType !== 'page') {
      throw new AppError(409, 'TRANSLATION_ENTITY_MISMATCH', '翻译任务类型与页面不匹配。');
    }
    const pages = new PageRepository(env.DB);
    const source = await pages.getCurrentById(job.sourcePostId);
    if (!source || !source.currentRevisionId) {
      throw new AppError(404, 'TRANSLATION_SOURCE_NOT_FOUND', '原文页面不存在，无法翻译。');
    }
    if (source.currentRevisionId !== job.sourceRevisionId) {
      throw new AppError(
        409,
        'TRANSLATION_SOURCE_SUPERSEDED',
        '原文页面内容已更新，本次翻译任务已过期，请保存后重新发起翻译。',
      );
    }
    if (source.locale !== job.sourceLocale) {
      throw new AppError(409, 'TRANSLATION_SOURCE_MISMATCH', '原文页语言与任务不一致，请重新发起翻译。');
    }
    if ((source.translationGroupId ?? source.id) !== job.translationGroupId) {
      throw new AppError(
        409,
        'TRANSLATION_GROUP_CHANGED',
        '原文页的翻译组已变更，本次翻译任务已过期，请重新发起翻译。',
      );
    }
    const target = await pages.getCurrentByGroupAndLocale(
      job.translationGroupId,
      job.targetLocale,
    );
    if (target) {
      throw new AppError(
        409,
        'TRANSLATION_TARGET_EXISTS',
        '该页面已存在目标语言版本，请编辑现有译文。',
      );
    }

    const providerService = new ProviderService(env, new ProviderRepository(env.DB));
    const gateway = await providerService.createGateway();
    const selection = job.providerId && job.modelId
      ? { providerId: job.providerId, modelId: job.modelId }
      : undefined;
    const resolved = gateway.resolveModel(selection);
    const searchGateway = await providerService.createSearchGateway();
    const service = new PageService(pages, getDocumentCodec());
    const generator = new TranslationGenerator({
      gateway,
      codec: getDocumentCodec(),
      search: searchGateway,
      selection,
    });
    const result = await generator.translatePage({
      sourceLocale: source.locale,
      targetLocale: job.targetLocale,
      title: source.title,
      schema: source.schema,
      optimize: job.optimize,
      useSearch: job.useSearch,
      ...(job.instructions ? { instructions: job.instructions } : {}),
      ...(job.searchQuery ? { searchQuery: job.searchQuery } : {}),
    });

    const created = await service.createPageTranslation(
      source.id,
      job.targetLocale,
      job.actorId,
    );
    if (!created) {
      throw new AppError(404, 'TRANSLATION_SOURCE_NOT_FOUND', '原文页面不存在，无法创建译文。');
    }
    if (!created.created) {
      throw new AppError(
        409,
        'TRANSLATION_TARGET_EXISTS',
        '该页面已存在目标语言版本，请编辑现有译文。',
      );
    }
    await service.savePageDraft({
      id: created.record.id,
      title: result.title,
      schema: result.schema,
      actorId: job.actorId ?? source.authorId ?? 'system',
    });
    const fresh = await pages.getCurrentById(created.record.id);
    if (!fresh) {
      throw new AppError(500, 'TRANSLATION_WRITE_FAILED', '写入 AI 译文草稿失败。');
    }
    await jobs.complete(
      job.id,
      fresh.id,
      fresh.revisionId,
      resolved.provider.id,
      resolved.model.id,
    );

    await recordAudit(new AuditRepository(env.DB), {
      requestId: null,
      actorId: job.actorId,
      action: 'page.ai_translate',
      resourceType: 'page',
      resourceId: fresh.id,
      metadata: {
        jobId: job.id,
        sourcePageId: source.id,
        sourceRevisionId: job.sourceRevisionId,
        locale: job.targetLocale,
        providerId: resolved.provider.id,
        modelId: resolved.model.id,
        optimize: job.optimize,
        useSearch: job.useSearch,
        trigger: job.trigger,
        created: true,
        targetRevisionId: fresh.revisionId,
        usage: result.usage,
        warnings: result.warnings?.length ?? 0,
        search: result.search ?? null,
      },
    });
    return jobs.getById(job.id);
  } catch (error) {
    const code =
      error instanceof AppError || error instanceof AiCoreError
        ? error.code
        : 'TRANSLATION_FAILED';
    const message = error instanceof Error ? error.message : 'AI 翻译失败。';
    await jobs.fail(job.id, code, message);
    throw error;
  }
}

/** Starts one page translation job in the background. */
export function schedulePageTranslationJob(
  env: Env,
  jobId: string,
  cfContext?: WaitUntilContext,
): void {
  const runPromise = runPageTranslationJob(env, jobId).catch((error) => {
    console.error('[translation-jobs] page job failed', {
      jobId,
      message: error instanceof Error ? error.message : String(error),
    });
  });
  if (cfContext) cfContext.waitUntil(runPromise);
  else void runPromise;
}

/**
 * Called after the original post is published. Missing target locales get a
 * first translation; AI-generated targets whose recorded source revision is
 * older than the just-published revision get a refresh. Manual translations
 * are left alone. Nothing is enqueued when no AI model is available.
 */
export async function enqueueAutoPostTranslations(
  env: Env,
  postId: string,
  actorId: string | null,
): Promise<TranslationJobRecord[]> {
  // Automatic translation is part of the multilingual feature; a single-
  // language site must not spend model calls or create hidden draft copies.
  if (!(await isMultilingualEnabled(env))) return [];
  const posts = new PostRepository(env.DB);
  const source = await resolveOriginalPost(posts, postId, 'published');
  if (!source) return [];
  // Only the original row triggers automatic translations.
  if (source.original.id !== source.groupId) return [];
  if (
    source.original.status !== 'published' ||
    !source.original.publishedRevisionId ||
    source.original.currentRevisionId !== source.original.publishedRevisionId
  ) {
    return [];
  }

  let selection: TranslationSelection;
  try {
    selection = await resolveSelection(env);
  } catch {
    return [];
  }

  const jobs = new TranslationJobRepository(env.DB);
  const queued: TranslationJobRecord[] = [];
  for (const targetLocale of LOCALES) {
    if (targetLocale === source.original.locale) continue;
    const existing = await posts.getCurrentByGroupAndLocale(source.groupId, targetLocale);
    if (existing) {
      const marker = parseAiTranslation(existing.metadata.aiTranslation);
      if (!marker) continue;
      if (marker.sourceRevisionId === source.sourceRevisionId) continue;
    }
    const created = await jobs.create({
      sourcePostId: source.original.id,
      translationGroupId: source.groupId,
      sourceLocale: source.original.locale,
      sourceRevisionId: source.sourceRevisionId,
      targetLocale,
      trigger: 'source_published',
      providerId: selection.providerId,
      modelId: selection.modelId,
      optimize: true,
      useSearch: false,
      instructions: null,
      actorId,
    });
    queued.push(created.job);
  }
  return queued;
}

export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void;
}

/**
 * Enqueues automatic translations for a freshly published original and starts
 * them in the background when the runtime provides waitUntil. Callers await
 * only the fast D1 enqueue, never the model calls.
 */
export async function scheduleAutoPostTranslations(
  env: Env,
  postId: string,
  actorId: string | null,
  cfContext?: WaitUntilContext,
): Promise<TranslationJobRecord[]> {
  const queued = await enqueueAutoPostTranslations(env, postId, actorId);
  const pending = queued
    .filter((job) => job.status === 'queued' || job.status === 'running')
    .map((job) => job.id);
  schedulePostTranslationJobs(env, pending, cfContext, `automatic:${postId}`);
  return queued;
}

/** Public helper for the editor/API to show recent translation job state. */
export async function listTranslationJobs(
  env: Env,
  postId: string,
): Promise<{ groupId: string; jobs: TranslationJobRecord[] }> {
  const posts = new PostRepository(env.DB);
  const post = await posts.getCurrentById(postId);
  if (!post) return { groupId: '', jobs: [] };
  const groupId = post.translationGroupId ?? post.id;
  const jobs = await new TranslationJobRepository(env.DB).listForGroup(groupId, 30, 'post');
  return { groupId, jobs };
}

/** Recent page translation jobs for the current page's group. */
export async function listPageTranslationJobs(
  env: Env,
  pageId: string,
): Promise<{ groupId: string; jobs: TranslationJobRecord[] }> {
  const pages = new PageRepository(env.DB);
  const page = await pages.getCurrentById(pageId);
  if (!page) return { groupId: '', jobs: [] };
  const groupId = page.translationGroupId ?? page.id;
  const jobs = await new TranslationJobRepository(env.DB).listForGroup(groupId, 30, 'page');
  return { groupId, jobs };
}

/**
 * Cron-path consumer for the durable translation queue. waitUntil remains the
 * low-latency start path, but it is limited to 30 seconds after each response;
 * this drain catches jobs from large batches and recovers interrupted runs.
 * Cron invocations are independent, and claim() keeps processing idempotent
 * when two drains overlap.
 */
export async function drainQueuedTranslationJobs(env: Env, limit = 4): Promise<number> {
  if (!(await isMultilingualEnabled(env))) return 0;
  const jobs = new TranslationJobRepository(env.DB);
  const staleBefore = new Date(Date.now() - 8 * 60_000).toISOString();
  await jobs.failStaleRunning(staleBefore);
  const queued = await jobs.listQueued(limit);
  let processed = 0;
  for (const job of queued) {
    try {
      if (job.entityType === 'page') {
        await runPageTranslationJob(env, job.id);
      } else {
        await runPostTranslationJob(env, job.id);
      }
      processed += 1;
    } catch (error) {
      console.error('[translation-jobs] scheduled job failed', {
        jobId: job.id,
        entityType: job.entityType,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return processed;
}

export function translationTargetLocales(sourceLocale: Locale): Locale[] {
  return LOCALES.filter((locale) => locale !== (sourceLocale || DEFAULT_LOCALE));
}
