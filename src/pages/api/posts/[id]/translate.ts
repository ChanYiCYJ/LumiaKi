import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { TranslationJobRepository } from '@/server/db/translation-job-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { aiTranslationRequestSchema } from '@/server/validation/translation';
import { LOCALE_META } from '@/i18n/config';
import {
  enqueuePostTranslationJob,
  listTranslationJobs,
  runPostTranslationJob,
} from '@/server/services/translation-job-service';
import { requireMultilingual } from '@/server/services/multilingual';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const env = getEnv();
    const repo = new PostRepository(env.DB);
    const post = await repo.getCurrentById(id);
    if (!post) throw new NotFoundError('文章不存在');
    const result = await listTranslationJobs(env, id);
    return jsonResponse(
      {
        groupId: result.groupId,
        jobs: result.jobs,
      },
      context,
    );
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能创建译文');
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseJsonBody(context.request, aiTranslationRequestSchema);
    const env = getEnv();
    await requireMultilingual(env);
    const repo = new PostRepository(env.DB);
    const source = await repo.getCurrentById(id);
    if (!source) throw new NotFoundError('文章不存在');
    if (source.locale === input.locale) {
      throw new BadRequestError(`目标语言不能与当前文章语言相同（${LOCALE_META[input.locale].label}）`);
    }
    const groupId = source.translationGroupId ?? source.id;
    const existing = await repo.getCurrentByGroupAndLocale(groupId, input.locale);
    if (existing && !input.retranslate) {
      throw new ConflictError(
        `该文章已存在 ${LOCALE_META[input.locale].label} 版本，请打开现有译文；如需用原文重新生成，请使用“重新翻译”。`,
      );
    }

    const job = await enqueuePostTranslationJob(env, {
      sourcePostId: id,
      targetLocale: input.locale,
      trigger: 'manual',
      actorId: auth.user.id,
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      optimize: input.optimize,
      useSearch: input.useSearch,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      ...(input.searchQuery ? { searchQuery: input.searchQuery } : {}),
    });
    if (!job) throw new NotFoundError('原文不存在，无法翻译');

    if (job.status === 'queued') {
      // Manual requests are synchronous so the editor can open the fresh draft;
      // the same runner is used by background automatic jobs.
      await runPostTranslationJob(env, job.id);
    }
    const finished = await new TranslationJobRepository(env.DB).getById(job.id);
    if (!finished || finished.status !== 'completed' || !finished.targetPostId) {
      throw new ConflictError(
        finished?.status === 'running'
          ? '翻译任务正在进行中，请稍后刷新查看。'
          : finished?.errorMessage || '翻译任务未完成，请稍后重试。',
      );
    }

    const fresh = await repo.getCurrentById(finished.targetPostId);
    if (!fresh) throw new NotFoundError('译文草稿不存在');
    const service = new ContentService(repo);
    const taxonomy = await service.getTaxonomy(fresh.id);

    return jsonResponse(
      {
        post: {
          ...postToDocument(fresh),
          taxonomy,
        },
        created: !existing,
        retranslated: Boolean(existing),
        job: finished,
      },
      context,
      { status: existing ? 200 : 201 },
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:translate-post', limit: 6, windowSeconds: 60 },
  },
);
