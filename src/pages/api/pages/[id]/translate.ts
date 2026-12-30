import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { aiTranslationRequestSchema } from '@/server/validation/translation';
import { LOCALE_META } from '@/i18n/config';
import { requireMultilingual } from '@/server/services/multilingual';
import {
  enqueuePageTranslationJob,
  listPageTranslationJobs,
  schedulePageTranslationJob,
} from '@/server/services/translation-job-service';

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('页面不存在');
    const env = getEnv();
    const source = await new PageRepository(env.DB).getCurrentById(id);
    if (!source) throw new NotFoundError('页面不存在');
    const result = await listPageTranslationJobs(env, id);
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
    if (!id) throw new NotFoundError('页面不存在');
    const input = await parseJsonBody(context.request, aiTranslationRequestSchema);
    const env = getEnv();
    await requireMultilingual(env);
    const repo = new PageRepository(env.DB);
    const source = await repo.getCurrentById(id);
    if (!source) throw new NotFoundError('页面不存在');
    if (source.locale === input.locale) {
      throw new BadRequestError(`目标语言不能与当前页面语言相同（${LOCALE_META[input.locale].label}）`);
    }
    const existing = await repo.getCurrentByGroupAndLocale(
      source.translationGroupId ?? source.id,
      input.locale,
    );
    if (existing) {
      throw new ConflictError(
        `该页面已存在 ${LOCALE_META[input.locale].label} 版本，请先编辑现有译文。`,
      );
    }

    const job = await enqueuePageTranslationJob(env, {
      sourcePageId: id,
      targetLocale: input.locale,
      actorId: auth.user.id,
      ...(input.providerId ? { providerId: input.providerId } : {}),
      ...(input.modelId ? { modelId: input.modelId } : {}),
      optimize: input.optimize,
      useSearch: input.useSearch,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      ...(input.searchQuery ? { searchQuery: input.searchQuery } : {}),
    });
    if (!job) throw new NotFoundError('原文页面不存在，无法翻译');

    // The model call runs after this response via schedulePageTranslationJob.
    // The editor polls GET /api/pages/:id/translate and opens job.targetPostId.
    const cf = (context.locals as { cfContext?: { waitUntil(promise: Promise<unknown>): void } })
      .cfContext;
    if (job.status === 'queued' || job.status === 'running') {
      schedulePageTranslationJob(env, job.id, cf);
    }

    return jsonResponse({ job, created: true }, context, { status: 202 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:translate-page', limit: 6, windowSeconds: 60 },
  },
);
