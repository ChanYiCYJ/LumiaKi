import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { ForbiddenError, BadRequestError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import { createMediaService } from '@/server/services/media-factory';
import { readMediaUploadFields } from '@/server/services/media-form';

const querySchema = z.object({
  q: z.string().trim().max(200).optional(),
  kind: z.enum(['all', 'image', 'video', 'audio', 'document']).optional(),
  category: z.string().trim().max(60).optional(),
  tag: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  offset: z.coerce.number().int().min(0).default(0),
});

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const env = getEnv();
    const parsed = querySchema.safeParse({
      q: context.url.searchParams.get('q') ?? undefined,
      kind: context.url.searchParams.get('kind') ?? undefined,
      category: context.url.searchParams.get('category') ?? undefined,
      tag: context.url.searchParams.get('tag') ?? undefined,
      limit: context.url.searchParams.get('limit') ?? undefined,
      offset: context.url.searchParams.get('offset') ?? undefined,
    });
    if (!parsed.success) throw new BadRequestError('查询参数不合法', parsed.error.issues);
    const service = createMediaService(env);
    const result = await service.queryMedia({
      ...(parsed.data.q ? { query: parsed.data.q } : {}),
      ...(parsed.data.kind && parsed.data.kind !== 'all' ? { kind: parsed.data.kind } : {}),
      ...(parsed.data.category && parsed.data.category !== 'all'
        ? { category: parsed.data.category }
        : {}),
      ...(parsed.data.tag ? { tag: parsed.data.tag } : {}),
      limit: parsed.data.limit,
      offset: parsed.data.offset,
    });
    return jsonResponse(result, context);
  },
  { auth: 'required', csrf: false },
);

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能上传媒体');
    const env = getEnv();
    let form: FormData;
    try {
      form = await context.request.formData();
    } catch {
      throw new BadRequestError('请求体必须是 multipart/form-data');
    }
    const fields = readMediaUploadFields(form);
    const service = createMediaService(env);
    const { media, deduplicated } = await service.uploadAsset({
      file: fields.file,
      ...(fields.thumbnail ? { thumbnail: fields.thumbnail } : {}),
      ...(fields.altText !== undefined ? { altText: fields.altText } : {}),
      ...(fields.description !== undefined ? { description: fields.description } : {}),
      ...(fields.category !== undefined ? { category: fields.category } : {}),
      ...(fields.tags !== undefined ? { tags: fields.tags } : {}),
      ...(fields.width !== undefined ? { width: fields.width } : {}),
      ...(fields.height !== undefined ? { height: fields.height } : {}),
      uploadedBy: auth.user.id,
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'media.upload',
      resourceType: 'media',
      resourceId: media.id,
      metadata: {
        filename: media.filename,
        mimeType: media.mimeType,
        size: media.size,
        deduplicated,
      },
    });
    return jsonResponse({ media, deduplicated }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'media:upload', limit: 30, windowSeconds: 300 },
  },
);
