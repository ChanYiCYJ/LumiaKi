import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '@/server/http/errors';
import { PageRepository } from '@/server/db/page-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { PageService, pageToRecord } from '@/server/services/page-service';
import { buildAiStack } from '@/server/services/ai-stack';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { aiTranslationRequestSchema } from '@/server/validation/translation';
import { LOCALE_META } from '@/i18n/config';
import { requireMultilingual } from '@/server/services/multilingual';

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

    const stack = await buildAiStack({
      env,
      user: auth.user,
      requestId: context.locals.requestId,
      selection: {
        ...(input.providerId ? { providerId: input.providerId } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
    });
    const result = await stack.translationGenerator.translatePage({
      sourceLocale: source.locale,
      targetLocale: input.locale,
      title: source.title,
      schema: source.schema,
      optimize: input.optimize,
      useSearch: input.useSearch,
      ...(input.instructions ? { instructions: input.instructions } : {}),
      ...(input.searchQuery ? { searchQuery: input.searchQuery } : {}),
      signal: context.request.signal,
    });

    const service = new PageService(repo, getDocumentCodec());
    const created = await service.createPageTranslation(source.id, input.locale, auth.user.id);
    if (!created) throw new NotFoundError('页面不存在');
    if (!created.created) {
      throw new ConflictError(
        `该页面已存在 ${LOCALE_META[input.locale].label} 版本，请先编辑现有译文。`,
      );
    }
    await service.savePageDraft({
      id: created.record.id,
      title: result.title,
      schema: result.schema,
      actorId: auth.user.id,
    });
    const fresh = await repo.getCurrentById(created.record.id);

    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'page.ai_translate',
      resourceType: 'page',
      resourceId: created.record.id,
      metadata: {
        sourcePageId: source.id,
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
        page: pageToRecord(fresh ?? created.record),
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
    rateLimit: { scope: 'ai:translate-page', limit: 6, windowSeconds: 60 },
  },
);
