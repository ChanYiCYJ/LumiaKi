import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { jsonResponse, parseJsonBody, requireAuth, withApi } from '@/server/http/api';
import { ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import { createMediaService } from '@/server/services/media-factory';

const patchSchema = z
  .object({
    filename: z.string().trim().min(1).max(200).optional(),
    altText: z.string().trim().max(500).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    category: z.string().trim().max(40).optional(),
    tags: z.array(z.string().trim().max(24)).max(12).optional(),
  })
  .strict()
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: '至少提供一个要更新的字段',
  });

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const service = createMediaService(getEnv());
    const media = await service.getMediaDetail(id);
    if (!media) throw new NotFoundError('媒体不存在');
    return jsonResponse({ media }, context);
  },
  { auth: 'required', csrf: false },
);

export const PATCH: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能修改媒体');
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const input = await parseJsonBody(context.request, patchSchema);
    const env = getEnv();
    const service = createMediaService(env);
    const updated = await service.updateMetadata(id, input);
    if (!updated) throw new NotFoundError('媒体不存在');
    const media = await service.getMediaDetail(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'media.update',
      resourceType: 'media',
      resourceId: id,
      metadata: { fields: Object.keys(input), filename: updated.filename },
    });
    return jsonResponse({ media: media ?? updated }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'media:write', limit: 120, windowSeconds: 60 },
  },
);

export const DELETE: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能删除媒体');
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const forceParam = context.url.searchParams.get('force');
    const force = forceParam === 'true' || forceParam === '1';
    const env = getEnv();
    const service = createMediaService(env);
    const existing = await service.getMedia(id);
    if (!existing) throw new NotFoundError('媒体不存在');
    const deleted = await service.deleteMediaChecked(id, { force });
    if (!deleted) throw new NotFoundError('媒体不存在');
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'media.delete',
      resourceType: 'media',
      resourceId: id,
      metadata: { filename: existing.filename, forced: force },
    });
    return jsonResponse({ deleted: true, id }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'media:write', limit: 120, windowSeconds: 60 },
  },
);
