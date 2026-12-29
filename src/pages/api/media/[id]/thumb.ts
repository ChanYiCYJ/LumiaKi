import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { createMediaService } from '@/server/services/media-factory';
import { baseMimeType } from '@/server/services/media-service';

function etagMatches(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === '*' || part === etag || part === `W/${etag}`);
}

export const GET: APIRoute = withApi(
  async (context) => {
    const env = getEnv();
    const id = context.params.id;
    if (!id) throw new NotFoundError('媒体不存在');
    const service = createMediaService(env);
    const object = await service.getThumbnail(id);
    if (!object) throw new NotFoundError('媒体不存在或没有缩略图');
    const svg = baseMimeType(object.mimeType) === 'image/svg+xml';
    const headers: Record<string, string> = {
      'Content-Type': object.contentType,
      'Cache-Control': 'public, max-age=0, must-revalidate',
      ETag: object.etag,
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': context.locals.requestId,
    };
    if (svg) {
      headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }
    if (etagMatches(context.request.headers.get('if-none-match'), object.etag)) {
      void object.body.cancel?.().catch(() => undefined);
      return new Response(null, { status: 304, headers });
    }
    headers['Content-Length'] = String(object.size);
    return new Response(object.body, { status: 200, headers });
  },
  { auth: 'public', csrf: false },
);
