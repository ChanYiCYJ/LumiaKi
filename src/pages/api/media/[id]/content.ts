import type { APIRoute } from 'astro';
import { getEnv } from '@/server/env';
import { withApi } from '@/server/http/api';
import { NotFoundError } from '@/server/http/errors';
import { createMediaService } from '@/server/services/media-factory';
import { baseMimeType, isMarkdownFile } from '@/server/services/media-service';

interface ByteRange {
  offset: number;
  length: number;
}

function parseRangeHeader(header: string | null, total: number): ByteRange | 'invalid' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || total <= 0) return 'invalid';
  const startRaw = match[1] ?? '';
  const endRaw = match[2] ?? '';
  if (!startRaw && !endRaw) return 'invalid';
  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isInteger(suffix) || suffix <= 0) return 'invalid';
    const length = Math.min(suffix, total);
    return { offset: total - length, length };
  }
  const start = Number(startRaw);
  if (!Number.isInteger(start) || start < 0 || start >= total) return 'invalid';
  const end = endRaw === '' ? total - 1 : Number(endRaw);
  if (!Number.isInteger(end) || end < start) return 'invalid';
  const clampedEnd = Math.min(end, total - 1);
  return { offset: start, length: clampedEnd - start + 1 };
}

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
    const meta = await service.getMedia(id);
    if (!meta) throw new NotFoundError('媒体不存在');

    const total = meta.size;
    const range = parseRangeHeader(context.request.headers.get('range'), total);
    if (range === 'invalid') {
      return new Response(null, {
        status: 416,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes */${total}`,
          'Cache-Control': 'no-store',
          'X-Request-Id': context.locals.requestId,
        },
      });
    }

    const object = await service.getObject(id, range ? { range } : {});
    if (!object) throw new NotFoundError('媒体不存在');
    const markdown = isMarkdownFile(object.filename, object.mimeType);
    const svg = baseMimeType(object.mimeType) === 'image/svg+xml';

    const headers: Record<string, string> = {
      'Content-Type': markdown ? 'text/plain; charset=utf-8' : object.contentType,
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'Accept-Ranges': 'bytes',
      ETag: object.etag,
      'X-Content-Type-Options': 'nosniff',
      'X-Request-Id': context.locals.requestId,
    };
    if (markdown) {
      // Markdown is user-provided text: force plain-text rendering and never
      // let a browser sniff or execute it as HTML.
      headers['Content-Disposition'] = `inline; filename*=UTF-8''${encodeURIComponent(object.filename)}`;
      headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
    } else if (svg) {
      // SVG is sanitized on upload; sandbox + no external loads is a second
      // line of defense when the file is navigated to directly.
      headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
    }

    if (!range && etagMatches(context.request.headers.get('if-none-match'), object.etag)) {
      void object.body.cancel?.().catch(() => undefined);
      return new Response(null, { status: 304, headers });
    }

    headers['Content-Length'] = String(object.size);
    if (range) {
      headers['Content-Range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${object.totalSize}`;
      return new Response(object.body, { status: 206, headers });
    }
    return new Response(object.body, { status: 200, headers });
  },
  { auth: 'public', csrf: false },
);
