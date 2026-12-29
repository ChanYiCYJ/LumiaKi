/**
 * Browser-side media client shared by the admin media center, the global media
 * picker and every form field that selects or uploads media.
 *
 * Uploads use XMLHttpRequest so the UI can show real progress (fetch has no
 * upload progress event). Everything else goes through the same JSON helpers
 * used by the rest of the admin islands.
 */
import type {
  MediaAsset,
  MediaDetailResponse,
  MediaFacets,
  MediaKind,
  MediaListResponse,
} from '@/lib/media';
import { mediaKindFromMime } from '@/lib/media';
import { ApiClientError, apiJson } from '@/lib/sse-client';

export interface MediaListParams {
  q?: string;
  kind?: MediaKind;
  category?: string;
  tag?: string;
  limit?: number;
  offset?: number;
}

export function buildMediaListUrl(params: MediaListParams = {}): string {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set('q', params.q.trim());
  if (params.kind) search.set('kind', params.kind);
  if (params.category) search.set('category', params.category);
  if (params.tag) search.set('tag', params.tag);
  if (params.limit) search.set('limit', String(params.limit));
  if (params.offset) search.set('offset', String(params.offset));
  const query = search.toString();
  return query ? `/api/media?${query}` : '/api/media';
}

export async function listMedia(
  params: MediaListParams = {},
  signal?: AbortSignal,
): Promise<MediaListResponse> {
  return apiJson<MediaListResponse>(buildMediaListUrl(params), signal ? { signal } : {});
}

export async function fetchMediaDetail(
  id: string,
  signal?: AbortSignal,
): Promise<MediaDetailResponse> {
  return apiJson<MediaDetailResponse>(
    `/api/media/${encodeURIComponent(id)}`,
    signal ? { signal } : {},
  );
}

export interface MediaMetadataPatch {
  filename?: string;
  altText?: string | null;
  description?: string | null;
  category?: string;
  tags?: string[];
}

export async function updateMediaDetails(
  id: string,
  patch: MediaMetadataPatch,
  csrfToken: string,
): Promise<MediaDetailResponse> {
  return apiJson<MediaDetailResponse>(`/api/media/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    csrfToken,
    body: JSON.stringify(patch),
  });
}

export async function deleteMediaAsset(
  id: string,
  csrfToken: string,
  force = false,
): Promise<{ deleted: boolean; id: string }> {
  const suffix = force ? '?force=1' : '';
  return apiJson<{ deleted: boolean; id: string }>(
    `/api/media/${encodeURIComponent(id)}${suffix}`,
    { method: 'DELETE', csrfToken },
  );
}

export interface UploadProgress {
  loaded: number;
  total: number;
  percent: number;
}

export interface XhrUploadOptions {
  csrfToken: string;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}

function xhrUpload<T>(url: string, form: FormData, options: XhrUploadOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Upload aborted', 'AbortError'));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-CSRF-Token', options.csrfToken);

    let settled = false;
    const cleanup = () => {
      options.signal?.removeEventListener('abort', onAbort);
    };
    const settle = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    function onAbort() {
      xhr.abort();
      settle(() => reject(new DOMException('Upload aborted', 'AbortError')));
    }
    options.signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent =
        event.total > 0 ? Math.min(100, Math.round((event.loaded / event.total) * 100)) : 0;
      options.onProgress?.({ loaded: event.loaded, total: event.total, percent });
    };
    xhr.onerror = () => {
      settle(() =>
        reject(new ApiClientError(0, 'NETWORK_ERROR', '上传失败，请检查网络连接后重试。')),
      );
    };
    xhr.onabort = () => {
      settle(() => reject(new DOMException('Upload aborted', 'AbortError')));
    };
    xhr.onload = () => {
      let parsed: unknown;
      try {
        parsed = xhr.responseText ? (JSON.parse(xhr.responseText) as unknown) : undefined;
      } catch {
        parsed = undefined;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        settle(() => {
          if (xhr.status === 204) resolve(undefined as T);
          else resolve(parsed as T);
        });
        return;
      }
      const errorBody = parsed as
        | { error?: { code?: string; message?: string; details?: unknown } }
        | undefined;
      settle(() =>
        reject(
          new ApiClientError(
            xhr.status || 0,
            errorBody?.error?.code ?? 'REQUEST_FAILED',
            errorBody?.error?.message ?? `上传失败（HTTP ${xhr.status}）`,
            errorBody?.error?.details,
          ),
        ),
      );
    };
    xhr.send(form);
  });
}

export interface UploadMediaOptions {
  csrfToken: string;
  thumbnail?: Blob | null;
  width?: number;
  height?: number;
  altText?: string;
  description?: string;
  category?: string;
  tags?: string[];
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
}

function appendOptionalFields(form: FormData, options: UploadMediaOptions): void {
  if (options.thumbnail) {
    const thumbType = options.thumbnail.type || 'image/jpeg';
    const ext = thumbType === 'image/webp' ? 'webp' : thumbType === 'image/png' ? 'png' : 'jpg';
    form.append('thumbnail', options.thumbnail, `thumbnail.${ext}`);
  }
  if (options.width && options.height) {
    form.append('width', String(Math.round(options.width)));
    form.append('height', String(Math.round(options.height)));
  }
  if (options.altText !== undefined) form.append('altText', options.altText);
  if (options.description !== undefined) form.append('description', options.description);
  if (options.category !== undefined) form.append('category', options.category);
  if (options.tags && options.tags.length > 0) form.append('tags', JSON.stringify(options.tags));
}

export async function uploadMediaAsset(
  file: File,
  options: UploadMediaOptions,
): Promise<{ media: MediaAsset; deduplicated: boolean }> {
  const form = new FormData();
  form.append('file', file, file.name);
  appendOptionalFields(form, options);
  return xhrUpload<{ media: MediaAsset; deduplicated: boolean }>('/api/media', form, {
    csrfToken: options.csrfToken,
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
}

export async function replaceMediaAsset(
  id: string,
  file: File,
  options: Omit<UploadMediaOptions, 'altText' | 'description' | 'category' | 'tags'>,
): Promise<{ media: MediaAsset }> {
  const form = new FormData();
  form.append('file', file, file.name);
  if (options.thumbnail) {
    const thumbType = options.thumbnail.type || 'image/jpeg';
    const ext = thumbType === 'image/webp' ? 'webp' : thumbType === 'image/png' ? 'png' : 'jpg';
    form.append('thumbnail', options.thumbnail, `thumbnail.${ext}`);
  }
  if (options.width && options.height) {
    form.append('width', String(Math.round(options.width)));
    form.append('height', String(Math.round(options.height)));
  }
  return xhrUpload<{ media: MediaAsset }>(
    `/api/media/${encodeURIComponent(id)}/replace`,
    form,
    {
      csrfToken: options.csrfToken,
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
    },
  );
}

/* ── Client-side metadata & thumbnail preparation ───────────────────────── */

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'ogv']);
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac']);
const DOCUMENT_EXTENSIONS = new Set(['pdf', 'md', 'markdown']);

const THUMB_MAX_SIDE = 640;

function extensionOf(filename: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(filename.trim());
  return match?.[1]?.toLowerCase() ?? '';
}

/** Best-effort kind detection used for client-side validation and thumbnails. */
export function clientMediaKind(file: File): MediaKind | null {
  const base = file.type.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base && base !== 'application/octet-stream') {
    if (base.startsWith('image/')) return 'image';
    if (base.startsWith('video/')) return 'video';
    if (base.startsWith('audio/')) return 'audio';
    if (base === 'application/pdf' || base === 'text/markdown' || base === 'text/x-markdown') {
      return 'document';
    }
  }
  const ext = extensionOf(file.name);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document';
  return null;
}

async function canvasToThumbBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const webp = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/webp', 0.82);
    } catch {
      resolve(null);
    }
  });
  if (webp && webp.size > 0) return webp;
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.84);
    } catch {
      resolve(null);
    }
  });
}

function drawScaled(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  maxSide: number,
): HTMLCanvasElement | null {
  if (sourceWidth <= 0 || sourceHeight <= 0) return null;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片解码失败'));
    image.src = url;
  });
}

function readVideoMetadata(
  video: HTMLVideoElement,
  url: string,
): Promise<{ width: number; height: number; poster: Blob | null }> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: { width: number; height: number; poster: Blob | null }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      video.remove();
      resolve(value);
    };
    const timer = window.setTimeout(() => finish({ width: 0, height: 0, poster: null }), 8000);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => finish({ width: 0, height: 0, poster: null });
    video.onloadedmetadata = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) {
        finish({ width: 0, height: 0, poster: null });
        return;
      }
      const drawPoster = () => {
        try {
          const canvas = drawScaled(video, width, height, THUMB_MAX_SIDE);
          if (!canvas) {
            finish({ width, height, poster: null });
            return;
          }
          void canvasToThumbBlob(canvas).then((poster) =>
            finish({ width, height, poster: poster && poster.size <= 1.8 * 1024 * 1024 ? poster : null }),
          );
        } catch {
          finish({ width, height, poster: null });
        }
      };
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const target = duration > 1 ? Math.min(1, Math.max(0.1, duration * 0.1)) : 0;
      if (target > 0) {
        let seekTimer = 0;
        const onSeeked = () => {
          window.clearTimeout(seekTimer);
          video.removeEventListener('seeked', onSeeked);
          drawPoster();
        };
        video.addEventListener('seeked', onSeeked);
        seekTimer = window.setTimeout(() => {
          video.removeEventListener('seeked', onSeeked);
          drawPoster();
        }, 2500);
        try {
          video.currentTime = target;
        } catch {
          drawPoster();
        }
      } else {
        // Some browsers need a frame before drawImage can capture video.
        const onFrame = () => {
          video.removeEventListener('loadeddata', onFrame);
          drawPoster();
        };
        video.addEventListener('loadeddata', onFrame);
        window.setTimeout(() => {
          video.removeEventListener('loadeddata', onFrame);
          if (!settled) drawPoster();
        }, 2000);
      }
    };
    video.src = url;
    video.load();
  });
}

export interface PreparedClientMedia {
  thumbnail: Blob | null;
  width?: number;
  height?: number;
}

/**
 * Reads dimensions and builds a lightweight thumbnail/poster entirely in the
 * browser before upload. Failures degrade gracefully to a plain upload — the
 * server still validates and derives dimensions for every supported format.
 */
export async function prepareClientMedia(file: File): Promise<PreparedClientMedia> {
  const kind = clientMediaKind(file);
  if (kind === 'image') {
    const mime = file.type.toLowerCase();
    const isSvg = mime === 'image/svg+xml' || extensionOf(file.name) === 'svg';
    const isGif = mime === 'image/gif' || extensionOf(file.name) === 'gif';
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImage(url);
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      // SVG dimensions are derived from the sanitized markup on the server;
      // GIF keeps the animated original as its preview.
      if (isSvg || isGif) {
        return {
          thumbnail: null,
          ...(width > 0 && height > 0 ? { width, height } : {}),
        };
      }
      const needsThumb =
        width > THUMB_MAX_SIDE || height > THUMB_MAX_SIDE || file.size > 320 * 1024;
      let thumbnail: Blob | null = null;
      if (needsThumb) {
        const canvas = drawScaled(image, width, height, THUMB_MAX_SIDE);
        if (canvas) {
          const blob = await canvasToThumbBlob(canvas);
          if (blob && blob.size > 0 && blob.size <= 1.8 * 1024 * 1024) thumbnail = blob;
        }
      }
      return {
        thumbnail,
        ...(width > 0 && height > 0 ? { width, height } : {}),
      };
    } catch {
      return { thumbnail: null };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (kind === 'video') {
    const url = URL.createObjectURL(file);
    try {
      const video = document.createElement('video');
      video.style.cssText =
        'position:fixed;left:-10000px;top:-10000px;width:1px;height:1px;opacity:0;pointer-events:none';
      document.body.appendChild(video);
      const meta = await readVideoMetadata(video, url);
      return {
        thumbnail: meta.poster,
        ...(meta.width > 0 && meta.height > 0 ? { width: meta.width, height: meta.height } : {}),
      };
    } catch {
      return { thumbnail: null };
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return { thumbnail: null };
}

/** Admin previews append a version query so a replaced file refreshes in place. */
export function mediaPreviewUrl(url: string | null | undefined, version?: string): string {
  if (!url) return '';
  if (!version) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}v=${encodeURIComponent(version)}`;
}

export function defaultKindForFile(file: File): MediaKind {
  return clientMediaKind(file) ?? mediaKindFromMime(file.type);
}

export type { MediaAsset, MediaFacets };
