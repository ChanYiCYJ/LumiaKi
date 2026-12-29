import type { Db } from './repository';
import { isoNow, newId } from './repository';

export interface MediaRowRecord {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  r2Key: string;
  url: string;
  altText: string | null;
  width: number | null;
  height: number | null;
  uploadedBy: string | null;
  createdAt: string;
}

interface MediaRow {
  id: string;
  filename: string;
  mime_type: string;
  size: number;
  r2_key: string;
  url: string;
  alt_text: string | null;
  width: number | null;
  height: number | null;
  uploaded_by: string | null;
  created_at: string;
}

function mapMedia(row: MediaRow): MediaRowRecord {
  return {
    id: row.id,
    filename: row.filename,
    mimeType: row.mime_type,
    size: row.size,
    r2Key: row.r2_key,
    url: row.url,
    altText: row.alt_text,
    width: row.width,
    height: row.height,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
  };
}

export class MediaRepository {
  constructor(private readonly db: Db) {}

  async search(input: { query?: string; limit: number }): Promise<MediaRowRecord[]> {
    const pattern = input.query?.trim()
      ? `%${input.query.trim().replace(/[\\%_]/g, '\\$&')}%`
      : null;
    const { results } = await this.db
      .prepare(
        `SELECT * FROM media
         WHERE (? IS NULL OR filename LIKE ? ESCAPE '\\' OR COALESCE(alt_text, '') LIKE ? ESCAPE '\\')
         ORDER BY created_at DESC LIMIT ?`,
      )
      .bind(pattern, pattern, pattern, Math.min(Math.max(input.limit, 1), 50))
      .all<MediaRow>();
    return (results ?? []).map(mapMedia);
  }

  async getById(id: string): Promise<MediaRowRecord | null> {
    const row = await this.db.prepare('SELECT * FROM media WHERE id = ?').bind(id).first<MediaRow>();
    return row ? mapMedia(row) : null;
  }

  async count(): Promise<number> {
    const row = await this.db.prepare('SELECT COUNT(*) AS total FROM media').first<{ total: number }>();
    return Number(row?.total ?? 0);
  }

  async create(input: {
    id?: string;
    filename: string;
    mimeType: string;
    size: number;
    r2Key: string;
    url: string;
    altText?: string | null;
    width?: number | null;
    height?: number | null;
    uploadedBy?: string | null;
  }): Promise<MediaRowRecord> {
    const id = input.id ?? newId();
    await this.db
      .prepare(
        `INSERT INTO media
          (id, filename, mime_type, size, r2_key, url, alt_text, width, height, uploaded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.filename,
        input.mimeType,
        input.size,
        input.r2Key,
        input.url,
        input.altText ?? null,
        input.width ?? null,
        input.height ?? null,
        input.uploadedBy ?? null,
        isoNow(),
      )
      .run();
    const row = await this.getById(id);
    if (!row) throw new Error('Failed to create media');
    return row;
  }
}
