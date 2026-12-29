import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, parseJsonBody, requireAuth } from '@/server/http/api';
import { ForbiddenError } from '@/server/http/errors';
import { PostRepository } from '@/server/db/post-repository';
import { AuditRepository } from '@/server/db/audit-repository';
import { ContentService } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { documentFromInput } from '@/server/services/document-input';
import { postCreateSchema } from '@/server/validation/content';
import { assertLocaleWriteAllowed } from '@/server/services/multilingual';

function requireEditor(auth: Awaited<ReturnType<typeof requireAuth>>): void {
  if (auth.user.role === 'viewer') {
    throw new ForbiddenError('只读账号不能修改文章');
  }
}

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    const env = getEnv();
    const service = new ContentService(new PostRepository(env.DB));
    const q = context.url.searchParams.get('q')?.trim();
    const statusParam = context.url.searchParams.get('status');
    const status =
      statusParam === 'draft' || statusParam === 'published' ? statusParam : undefined;
    const limit = Math.min(Math.max(Number(context.url.searchParams.get('limit') ?? 100) || 100, 1), 200);
    const posts =
      q || status
        ? await service.searchPosts({ ...(q ? { query: q } : {}), ...(status ? { status } : {}), limit })
        : await service.listAll({ limit });
    if (auth.user.role === 'viewer') {
      return jsonResponse(
        { posts: posts.filter((post) => post.status === 'published') },
        context,
      );
    }
    return jsonResponse({ posts }, context);
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    requireEditor(auth);
    const env = getEnv();
    const input = await parseJsonBody(context.request, postCreateSchema);
    await assertLocaleWriteAllowed(env, input.locale);
    const service = new ContentService(new PostRepository(env.DB));
    const document = await documentFromInput(
      getDocumentCodec(),
      {
        ...(input.lexicalState !== undefined ? { lexicalState: input.lexicalState } : {}),
        ...(input.litexml !== undefined ? { litexml: input.litexml } : {}),
      },
      { allowEmpty: true },
    );
    const post = await service.createPostDraft({
      title: input.title,
      ...(input.slug ? { slug: input.slug } : {}),
      ...(input.locale ? { locale: input.locale } : {}),
      document,
      metadata: input.metadata ?? {},
      actorId: auth.user.id,
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'post.create_draft',
      resourceType: 'post',
      resourceId: post.id,
      metadata: { version: post.version, title: post.title, locale: post.locale ?? 'zh-CN' },
    });
    return jsonResponse({ post }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'posts:write', limit: 60, windowSeconds: 60 },
  },
);
