import type { MediaRepository, MediaRowRecord } from '../db/media-repository';
import type { MediaRecord, MediaServicePort } from '@/ai/types/tool';
import { BadRequestError, NotFoundError, ServiceUnavailableError } from '../http/errors';

const ALLOWED_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'application/pdf',
]);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function toMediaRecord(row: MediaRowRecord): MediaRecord {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mimeType,
    size: row.size,
    url: row.url,
    altText: row.altText,
    createdAt: row.createdAt,
  };
}

function extensionFor(filename: string, mimeType: string): string {
  const match = /\.([a-z0-9]{1,8})$/i.exec(filename);
  if (match) return match[1]!.toLowerCase();
  if (mimeType === 'image/jpeg') return 'jpg';
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/gif') return 'gif';
  if (mimeType === 'image/avif') return 'avif';
  if (mimeType === 'application/pdf') return 'pdf';
  return 'bin';
}

export class MediaService implements MediaServicePort {
  constructor(
    private readonly media: MediaRepository,
    private readonly env: Cloudflare.Env,
  ) {}

  async searchMedia(input: { query?: string; limit: number }): Promise<MediaRecord[]> {
    return (await this.media.search(input)).map(toMediaRecord);
  }

  async getMedia(id: string): Promise<MediaRecord | null> {
    const row = await this.media.getById(id);
    return row ? toMediaRecord(row) : null;
  }

  async upload(input: {
    file: File;
    altText?: string;
    uploadedBy: string;
  }): Promise<MediaRecord> {
    if (!this.env.MEDIA) throw new ServiceUnavailableError('R2 MEDIA binding 未配置');
    const file = input.file;
    if (!file || typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') {
      throw new BadRequestError('缺少上传文件');
    }
    if (file.size <= 0) throw new BadRequestError('文件为空');
    if (file.size > MAX_UPLOAD_BYTES) throw new BadRequestError('文件超过 10MB 限制');
    if (!ALLOWED_MIME.has(file.type)) {
      throw new BadRequestError('只允许上传 PNG/JPEG/WebP/GIF/AVIF 图片或 PDF（不支持 SVG）');
    }
    const originalName = (file.name || 'upload').slice(0, 200);
    const safeName = originalName.replace(/[^\w.\- ()\u4e00-\u9fff]/g, '_').slice(0, 120);
    const ext = extensionFor(safeName, file.type);
    const r2Key = `media/${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;
    const bytes = await file.arrayBuffer();
    await this.env.MEDIA.put(r2Key, bytes, {
      httpMetadata: {
        contentType: file.type,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: {
        originalName: originalName.slice(0, 200),
        uploadedBy: input.uploadedBy,
      },
    });
    const id = crypto.randomUUID();
    const url = `/api/media/${id}/content`;
    const row = await this.media.create({
      id,
      filename: safeName || `upload.${ext}`,
      mimeType: file.type,
      size: file.size,
      r2Key,
      url,
      altText: input.altText?.slice(0, 500) ?? null,
      uploadedBy: input.uploadedBy,
    });
    return toMediaRecord(row);
  }

  async getObject(id: string): Promise<{
    body: ReadableStream;
    size: number;
    contentType: string;
    etag: string;
  } | null> {
    if (!this.env.MEDIA) throw new ServiceUnavailableError('R2 MEDIA binding 未配置');
    const row = await this.media.getById(id);
    if (!row) return null;
    const object = await this.env.MEDIA.get(row.r2Key);
    if (!object) throw new NotFoundError('媒体文件不存在');
    return {
      body: object.body,
      size: object.size,
      contentType: object.httpMetadata?.contentType ?? row.mimeType,
      etag: object.httpEtag,
    };
  }
}
