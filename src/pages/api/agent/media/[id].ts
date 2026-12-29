import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import { parseAgentJsonBody, withAgentApi } from '@/server/http/agent-api';
import { NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import { createMediaService } from '@/server/services/media-factory';
import { agentMediaUpdateSchema } from '@/server/validation/agent';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:media-read', limit: 120, windowSeconds: 60 } },
  async ({ context, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const service = createMediaService(env);
    const media = await service.getMediaDetail(id);
    if (!media) throw new NotFoundError('媒体不存在');
    return jsonResponse({ media }, context);
  },
);

export const PATCH: APIRoute = withAgentApi(
  {
    scope: 'assets:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:media-write', limit: 60, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const input = await parseAgentJsonBody(context.request, agentMediaUpdateSchema);
    const service = createMediaService(env);
    const updated = await service.updateMetadata(id, input);
    if (!updated) throw new NotFoundError('媒体不存在');
    const media = await service.getMediaDetail(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: Object.keys(input).every((key) => key === 'altText') ? 'media.update_alt_text' : 'media.update',
      resourceType: 'media',
      resourceId: id,
      metadata: { fields: Object.keys(input), tokenId: actor.tokenId },
    });
    return jsonResponse({ media: media ?? updated }, context);
  },
);

export const DELETE: APIRoute = withAgentApi(
  {
    scope: 'media:delete',
    adminOnly: true,
    editorOnly: true,
    rateLimit: { scope: 'agent:media-delete', limit: 30, windowSeconds: 60 },
  },
  async ({ context, actor, env }) => {
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const service = createMediaService(env);
    const existing = await service.getMedia(id);
    if (!existing) throw new NotFoundError('媒体不存在');
    const forceParam = context.url.searchParams.get('force');
    const force = forceParam === 'true' || forceParam === '1';
    const deleted = await service.deleteMediaChecked(id, { force });
    if (!deleted) throw new NotFoundError('媒体不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'media.delete',
      resourceType: 'media',
      resourceId: id,
      metadata: { filename: existing.filename, forced: force, tokenId: actor.tokenId },
    });
    return jsonResponse({ deleted: true, id }, context);
  },
);
