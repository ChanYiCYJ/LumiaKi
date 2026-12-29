import type { APIRoute } from 'astro';
import { z } from 'zod';
import { getEnv } from '@/server/env';
import { withApi, jsonResponse, requireAuth } from '@/server/http/api';
import { ForbiddenError, BadRequestError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { MediaRepository } from '@/server/db/media-repository';
import { MediaService } from '@/server/services/media-service';
import { recordAudit } from '@/server/services/audit-helper';

const querySchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});

export const GET: APIRoute = withApi(
  async (context, rawAuth) => {
    requireAuth(rawAuth);
    const env = getEnv();
    const parsed = querySchema.safeParse({
      q: context.url.searchParams.get('q') ?? undefined,
      limit: context.url.searchParams.get('limit') ?? undefined,
    });
    if (!parsed.success) throw new BadRequestError('查询参数不合法', parsed.error.issues);
    const service = new MediaService(new MediaRepository(env.DB), env);
    const media = await service.searchMedia({
      ...(parsed.data.q ? { query: parsed.data.q } : {}),
      limit: parsed.data.limit,
    });
    return jsonResponse({ media }, context);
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
    const file = form.get('file');
    if (!(file instanceof File)) throw new BadRequestError('缺少 file 字段');
    const altRaw = form.get('altText');
    const altText = typeof altRaw === 'string' ? altRaw : undefined;
    const service = new MediaService(new MediaRepository(env.DB), env);
    const media = await service.upload({ file, ...(altText ? { altText } : {}), uploadedBy: auth.user.id });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'media.upload',
      resourceType: 'media',
      resourceId: media.id,
      metadata: { filename: media.filename, mimeType: media.mimeType, size: media.size },
    });
    return jsonResponse({ media }, context, { status: 201 });
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'media:upload', limit: 30, windowSeconds: 300 },
  },
);
