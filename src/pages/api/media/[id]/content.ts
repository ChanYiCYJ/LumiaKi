import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { MediaRepository } from '@/server/db/media-repository';
import { MediaService } from '@/server/services/media-service';

export const GET: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const service = new MediaService(new MediaRepository(env.DB), env);
    const object = await service.getObject(id);
    if (!object) throw new NotFoundError('媒体不存在');
    return new Response(object.body, {
      status: 200,
      headers: {
        'Content-Type': object.contentType,
        'Content-Length': String(object.size),
        'Cache-Control': 'public, max-age=31536000, immutable',
        ETag: object.etag,
        'X-Content-Type-Options': 'nosniff',
        'X-Request-Id': context.locals.requestId,
      },
    });
  },
  { auth: 'public', csrf: false },
);
