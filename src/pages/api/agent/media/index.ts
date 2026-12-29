import type { APIRoute } from 'astro';
import { jsonResponse } from '@/server/http/api';
import {
  assertMultipartSizeLimit,
  parseAgentQuery,
  readAgentFormData,
  withAgentApi,
} from '@/server/http/agent-api';
import { BadRequestError } from '@/server/http/errors';
import { AuditRepository } from '@/server/db/audit-repository';
import { recordAudit } from '@/server/services/audit-helper';
import { createMediaService } from '@/server/services/media-factory';
import { readMediaUploadFields } from '@/server/services/media-form';
import { agentListMediaQuerySchema } from '@/server/validation/agent';

export const GET: APIRoute = withAgentApi(
  { scope: 'content:read', rateLimit: { scope: 'agent:media-read', limit: 120, windowSeconds: 60 } },
  async ({ context, env }) => {
    const query = await parseAgentQuery(context.url, agentListMediaQuerySchema);
    const service = createMediaService(env);
    const result = await service.queryMedia({
      ...(query.q ? { query: query.q } : {}),
      ...(query.kind ? { kind: query.kind } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.tag ? { tag: query.tag } : {}),
      limit: query.limit,
    });
    return jsonResponse({ media: result.media, total: result.total }, context);
  },
);

export const POST: APIRoute = withAgentApi(
  {
    scope: 'assets:write',
    editorOnly: true,
    rateLimit: { scope: 'agent:media-upload', limit: 30, windowSeconds: 300 },
  },
  async ({ context, actor, env }) => {
    assertMultipartSizeLimit(context.request, 52 * 1024 * 1024);
    const form = await readAgentFormData(context.request);
    if (!(form.get('file') instanceof File)) throw new BadRequestError('缺少 file 字段');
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
      uploadedBy: actor.user.id,
    });
    await recordAudit(new AuditRepository(env.DB), {
      requestId: context.locals.requestId,
      actorId: actor.user.id,
      action: 'media.upload',
      resourceType: 'media',
      resourceId: media.id,
      metadata: {
        filename: media.filename,
        mimeType: media.mimeType,
        size: media.size,
        deduplicated,
        tokenId: actor.tokenId,
      },
    });
    return jsonResponse({ media, deduplicated }, context, { status: 201 });
  },
);
