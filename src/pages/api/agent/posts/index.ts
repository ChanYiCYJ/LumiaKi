import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, parseAgentQuery, withAgentApi } from '@/server/http/agent-api';
import { AuditRepository } from '@/server/db/audit-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService, postToDetail } from '@/server/services/content-service';
import { recordAudit } from '@/server/services/audit-helper';
import { documentFromAgentInput } from '@/server/services/document-input';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import {
  agentListPostsQuerySchema,
  agentPostCreateSchema,
} from '@/server/validation/agent';
import { assertLocaleWriteAllowed } from '@/server/services/multilingual';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:posts-read', limit: 120, windowSeconds: 60 } },
  async ({ context, actor, env }) => {
    const query = await parseAgentQuery(context.url, agentListPostsQuerySchema);
    const service = new ContentService(new PostRepository(env.DB));
    const posts = query.q
      ? await service.searchPosts({
          query: query.q,
          ...(query.status ? { status: query.status } : {}),
          limit: Math.min(query.limit, 50),
        })
      : await service.listAll({
          limit: query.limit,
          ...(query.status ? { status: query.status } : {}),
        });
    const visible = actor.user.role === 'viewer' ? posts.filter((post) => post.status === 'published') : posts;
    return jsonResponse({ posts: visible }, context);
  },
);

export const POST: APIRoute = withAgentApi(
  {
    scope: 'posts:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:posts-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const input = await parseAgentJsonBody(context.request, agentPostCreateSchema);
    await assertLocaleWriteAllowed(env, input.locale);
    const { document, warnings } = await documentFromAgentInput(
      getDocumentCodec(),
      {
        ...(input.markdown !== undefined ? { markdown: input.markdown } : {}),
        ...(input.litexml !== undefined ? { litexml: input.litexml } : {}),
        ...(input.lexicalState !== undefined ? { lexicalState: input.lexicalState } : {}),
      },
      { allowEmpty: true, title: input.title },
    );
    const service = new ContentService(new PostRepository(env.DB));
    const created = await service.createPostDraft({
      title: input.title,
      ...(input.slug ? { slug: input.slug } : {}),
      ...(input.locale ? { locale: input.locale } : {}),
      document,
      metadata: input.metadata ?? {},
      actorId: actor.user.id,
    });
    const post = await service.getCurrentPost(created.id);
    if (!post) throw new Error('Failed to reload created post');
    const taxonomy = await service.getTaxonomy(created.id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'post.create_draft',
      resourceType: 'post',
      resourceId: created.id,
      metadata: {
        version: post.version,
        title: post.title,
        tokenId: actor.tokenId,
        locale: post.locale ?? 'zh-CN',
        warnings: warnings.length,
      },
    });
    return jsonResponse({ post: postToDetail(post, taxonomy), warnings }, context, { status: 201 });
  },
);
