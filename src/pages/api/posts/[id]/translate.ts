import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentService, postToDocument } from '@/server/services/content-service';
import { buildAiStack } from '@/server/services/ai-stack';
import { recordAudit } from '@/server/services/audit-helper';
import { aiTranslationRequestSchema } from '@/server/validation/translation';
import { LOCALE_META } from '@/i18n/config';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能创建译文');
    const id = context.params.id;
    if (!id) throw new NotFoundError('文章不存在');
    const input = await parseJsonBody(context.request, aiTranslationRequestSchema);
    const env = getEnv();
    const repo = new PostRepository(env.DB);
    const source = await repo.getCurrentById(id);
    if (!source) throw new NotFoundError('文章不存在');
    if (source.locale === input.locale) {
      throw new BadRequestError(`目标语言不能与当前文章语言相同（${LOCALE_META[input.locale].label}）`);
    }
    const existing = await repo.getCurrentByGroupAndLocale(
      source.translationGroupId ?? source.id,
      input.locale,
    );
    if (existing) {
      throw new ConflictError(
        `该文章已存在 ${LOCALE_META[input.locale].label} 版本，请先编辑现有译文。`,
      );
    }

    const stack = await buildAiStack({
      env,
      user: auth.user,
      requestId: context.locals.requestId,
      selection: {
        ...(input.providerId ? { providerId: input.providerId } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
    });
    const excerpt =
      typeof source.metadata.excerpt === 'string' ? source.metadata.excerpt : undefined;
    const coverAlt =
      typeof source.metadata.coverAlt === 'string' ? source.metadata.coverAlt : undefined;
    const result = await stack.translationGenerator.translatePost({
      sourceLocale: source.locale,
      targetLocale: input.locale,
      title: source.title,
      ...(excerpt !== undefined ? { excerpt } : {}),
      ...(coverAlt !== undefined ? { coverAlt } : {}),
      litexml: source.litexml,
      optimize: input.optimize,
      useSearch: input.useSearch,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      ...(input.searchQuery ? { searchQuery: input.searchQuery } : {}),
      signal: context.request.signal,
    });

    const service = new ContentService(repo);
    const created = await service.createPostTranslation(source.id, input.locale, auth.user.id);
    if (!created) throw new NotFoundError('文章不存在');
    if (!created.created) {
      throw new ConflictError(
        `该文章已存在 ${LOCALE_META[input.locale].label} 版本，请先编辑现有译文。`,
      );
    }
    const metadata: Record<string, unknown> = {
      ...source.metadata,
      excerpt: result.excerpt,
      aiTranslation: {
        sourcePostId: source.id,
        sourceLocale: source.locale,
        providerId: stack.resolved.provider.id,
        modelId: stack.resolved.model.id,
        translatedAt: new Date().toISOString(),
      },
    };
    if (result.coverAlt !== undefined) metadata.coverAlt = result.coverAlt;
    const updated = await service.updatePostDraft({
      id: created.record.id,
      title: result.title,
      document: result.document,
      metadata,
      actorId: auth.user.id,
    });
    if (!updated) throw new BadRequestError('写入 AI 译文草稿失败');
    const fresh = await service.getCurrentPost(created.record.id);
    const taxonomy = await service.getTaxonomy(created.record.id);

    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.ai_translate',
      resourceType: 'post',
      resourceId: created.record.id,
      metadata: {
        sourcePostId: source.id,
        locale: input.locale,
        providerId: stack.resolved.provider.id,
        modelId: stack.resolved.model.id,
        optimize: input.optimize,
        useSearch: input.useSearch,
        search: result.search ?? null,
        usage: result.usage,
        warnings: result.warnings?.length ?? 0,
        created: true,
      },
    });

    return jsonResponse(
      {
        post: {
          ...postToDocument(fresh ?? created.record),
          taxonomy,
        },
        created: true,
        translation: {
          providerId: stack.resolved.provider.id,
          modelId: stack.resolved.model.id,
          usage: result.usage,
          warnings: result.warnings ?? [],
          search: result.search ?? null,
        },
      },
      context,
      { status: 201 },
    );
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'ai:translate-post', limit: 6, windowSeconds: 60 },
  },
);
