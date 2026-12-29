import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { jsonResponse, requireAuth, withApi } from '@/server/http/api';
import { BadRequestError, ForbiddenError, NotFoundError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import { createMediaService } from '@/server/services/media-factory';
import { readMediaUploadFields } from '@/server/services/media-form';

export const POST: APIRoute = withApi(
  async (context, rawAuth) => {
    const auth = requireAuth(rawAuth);
    if (auth.user.role === 'viewer') throw new ForbiddenError('只读账号不能替换媒体');
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const env = getEnv();
    let form: FormData;
    try {
      form = await context.request.formData();
    } catch {
      throw new BadRequestError('请求体必须是 multipart/form-data');
    }
    const fields = readMediaUploadFields(form);
    const service = createMediaService(env);
    const result = await service.replaceMedia(id, {
      file: fields.file,
      ...(fields.thumbnail ? { thumbnail: fields.thumbnail } : {}),
      ...(fields.width !== undefined ? { width: fields.width } : {}),
      ...(fields.height !== undefined ? { height: fields.height } : {}),
      uploadedBy: auth.user.id,
    });
    if (!result) throw new NotFoundError('媒体不存在');
    const detail = await service.getMediaDetail(id);
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: auth.user.id,
      action: 'media.replace',
      resourceType: 'media',
      resourceId: id,
      metadata: {
        filename: result.media.filename,
        mimeType: result.media.mimeType,
        size: result.media.size,
      },
    });
    return jsonResponse({ media: detail ?? result.media }, context);
  },
  {
    auth: 'required',
    csrf: true,
    rateLimit: { scope: 'media:upload', limit: 30, windowSeconds: 300 },
  },
);
