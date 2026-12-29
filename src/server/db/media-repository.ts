import type { Db } from './repository';
import { isoNow, newId, parseJson } from './repository';
import { normalizeMediaTags, type MediaKind } from '@/lib/media';

export interface MediaRowRecord {
  id: string;
  filename: string;
  originalFilename: string;
  mimeType: string;
  size: number;
  r2Key: string;
  url: string;
  altText: string | null;
  description: string | null;
  category: string;
  tags: string[];
  width: number | null;
  height: number | null;
  thumbnailR2Key: string | null;
  thumbnailMimeType: string | null;
  checksum: string | null;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface MediaRow {
  id: string;
  filename: string;
  original_filename: string | null;
  mime_type: string;
  size: number;
  r2_key: string;
  url: string;
  alt_text: string | null;
  description: string | null;
  category: string | null;
  tags_json: string | null;
  width: number | null;
  height: number | null;
  thumbnail_r2_key: string | null;
  thumbnail_mime_type: string | null;
  checksum: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string | null;
}

function mapMedia(row: MediaRow): MediaRowRecord {
  const rawTags = parseJson<unknown>(row.tags_json, []);
  return {
    id: row.id,
    filename: row.filename,
    originalFilename: row.original_filename ?? row.filename,
    mimeType: row.mime_type,
    size: row.size,
    r2Key: row.r2_key,
    url: row.url,
    altText: row.alt_text,
    description: row.description,
    category: row.category?.trim() || 'uncategorized',
    tags: normalizeMediaTags(rawTags),
    width: row.width,
    height: row.height,
    thumbnailR2Key: row.thumbnail_r2_key,
    thumbnailMimeType: row.thumbnail_mime_type,
    checksum: row.checksum,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

export interface MediaListQuery {
  query?: string;
  kind?: MediaKind;
  category?: string;
  tag?: string;
  limit: number;
  offset?: number;
}

export interface MediaRowUpdate {
  filename: string;
  altText: string | null;
  description: string | null;
  category: string;
  tags: string[];
}

export interface MediaRowReplace {
  filename: string;
  originalFilename: string;
  mimeType: string;
  size: number;
  r2Key: string;
  width: number | null;
  height: number | null;
  thumbnailR2Key: string | null;
  thumbnailMimeType: string | null;
  checksum: string | null;
}

export interface MediaRepositoryFacets {
  total: number;
  counts: Record<MediaKind, number>;
  categories: Array<{ name: string; count: number }>;
  tags: Array<{ name: string; count: number }>;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

/**
 * Kind filters map to fixed SQL fragments. No user input is interpolated into
 * these strings; the only variable parts are bound parameters in `list()`.
 */
const KIND_CONDITION: Record<MediaKind, string> = {
  image: "mime_type LIKE 'image/%'",
  video: "mime_type LIKE 'video/%'",
  audio: "mime_type LIKE 'audio/%'",
  document:
    "(mime_type NOT LIKE 'image/%' AND mime_type NOT LIKE 'video/%' AND mime_type NOT LIKE 'audio/%')",
};

export class MediaRepository {
  constructor(private readonly db: Db) {}

  async list(input: MediaListQuery): Promise<{ items: MediaRowRecord[]; total: number }> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    const query = input.query?.trim();
    if (query) {
      const pattern = `%${escapeLike(query)}%`;
      clauses.push(
        `(filename LIKE ? ESCAPE '\\' OR COALESCE(original_filename, '') LIKE ? ESCAPE '\\'
          OR COALESCE(alt_text, '') LIKE ? ESCAPE '\\' OR COALESCE(description, '') LIKE ? ESCAPE '\\'
          OR COALESCE(category, '') LIKE ? ESCAPE '\\' OR COALESCE(tags_json, '') LIKE ? ESCAPE '\\')`,
      );
      params.push(pattern, pattern, pattern, pattern, pattern, pattern);
    }
    if (input.kind) {
      clauses.push(KIND_CONDITION[input.kind]);
    }
    if (input.category?.trim()) {
      clauses.push('category = ?');
      params.push(input.category.trim());
    }
    if (input.tag?.trim()) {
      const pattern = `%${escapeLike(JSON.stringify(input.tag.trim()))}%`;
      clauses.push(`tags_json LIKE ? ESCAPE '\\'`);
      params.push(pattern);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Math.floor(input.limit), 1), 200);
    const offset = Math.max(Math.floor(input.offset ?? 0), 0);

    const countRow = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM media ${where}`)
      .bind(...params)
      .first<{ total: number }>();
    const { results } = await this.db
      .prepare(
        `SELECT * FROM media ${where}
         ORDER BY COALESCE(updated_at, created_at) DESC, created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, limit, offset)
      .all<MediaRow>();
    return {
      items: (results ?? []).map(mapMedia),
      total: Number(countRow?.total ?? 0),
    };
  }

  async search(input: { query?: string; limit: number }): Promise<MediaRowRecord[]> {
    const result = await this.list({
      ...(input.query ? { query: input.query } : {}),
      limit: input.limit,
    });
    return result.items;
  }

  async facets(): Promise<MediaRepositoryFacets> {
    const countRow = await this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN mime_type LIKE 'image/%' THEN 1 ELSE 0 END) AS images,
           SUM(CASE WHEN mime_type LIKE 'video/%' THEN 1 ELSE 0 END) AS videos,
           SUM(CASE WHEN mime_type LIKE 'audio/%' THEN 1 ELSE 0 END) AS audios
         FROM media`,
      )
      .first<{ total: number; images: number | null; videos: number | null; audios: number | null }>();
    const total = Number(countRow?.total ?? 0);
    const images = Number(countRow?.images ?? 0);
    const videos = Number(countRow?.videos ?? 0);
    const audios = Number(countRow?.audios ?? 0);

    const { results: categoryRows } = await this.db
      .prepare(
        `SELECT COALESCE(NULLIF(TRIM(category), ''), 'uncategorized') AS name, COUNT(*) AS total
         FROM media
         GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'uncategorized')
         ORDER BY total DESC, name ASC`,
      )
      .all<{ name: string; total: number }>();

    const { results: tagRows } = await this.db
      .prepare('SELECT tags_json FROM media')
      .all<{ tags_json: string | null }>();
    const tagCounts = new Map<string, number>();
    for (const row of tagRows ?? []) {
      for (const tag of normalizeMediaTags(parseJson<unknown>(row.tags_json, []))) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }

    return {
      total,
      counts: {
        image: images,
        video: videos,
        audio: audios,
        document: Math.max(0, total - images - videos - audios),
      },
      categories: (categoryRows ?? []).map((row) => ({
        name: row.name,
        count: Number(row.total ?? 0),
      })),
      tags: [...tagCounts.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    };
  }

  async getById(id: string): Promise<MediaRowRecord | null> {
    const row = await this.db.prepare('SELECT * FROM media WHERE id = ?').bind(id).first<MediaRow>();
    return row ? mapMedia(row) : null;
  }

  async findByChecksum(checksum: string, size: number): Promise<MediaRowRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM media WHERE checksum = ? AND size = ? ORDER BY created_at ASC LIMIT 1')
      .bind(checksum, size)
      .first<MediaRow>();
    return row ? mapMedia(row) : null;
  }

  async count(): Promise<number> {
    const row = await this.db.prepare('SELECT COUNT(*) AS total FROM media').first<{ total: number }>();
    return Number(row?.total ?? 0);
  }

  async updateAltText(id: string, altText: string | null): Promise<MediaRowRecord | null> {
    const result = await this.db
      .prepare('UPDATE media SET alt_text = ?, updated_at = ? WHERE id = ?')
      .bind(altText, isoNow(), id)
      .run();
    if (Number(result.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async updateMetadata(id: string, input: MediaRowUpdate): Promise<MediaRowRecord | null> {
    const result = await this.db
      .prepare(
        `UPDATE media
         SET filename = ?, alt_text = ?, description = ?, category = ?, tags_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        input.filename,
        input.altText,
        input.description,
        input.category,
        JSON.stringify(input.tags),
        isoNow(),
        id,
      )
      .run();
    if (Number(result.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async replaceFile(id: string, input: MediaRowReplace): Promise<MediaRowRecord | null> {
    const result = await this.db
      .prepare(
        `UPDATE media
         SET filename = ?, original_filename = ?, mime_type = ?, size = ?, r2_key = ?,
             width = ?, height = ?, thumbnail_r2_key = ?, thumbnail_mime_type = ?,
             checksum = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        input.filename,
        input.originalFilename,
        input.mimeType,
        input.size,
        input.r2Key,
        input.width,
        input.height,
        input.thumbnailR2Key,
        input.thumbnailMimeType,
        input.checksum,
        isoNow(),
        id,
      )
      .run();
    if (Number(result.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async updateThumbnail(
    id: string,
    thumbnailR2Key: string | null,
    thumbnailMimeType: string | null,
  ): Promise<MediaRowRecord | null> {
    const result = await this.db
      .prepare(
        'UPDATE media SET thumbnail_r2_key = ?, thumbnail_mime_type = ?, updated_at = ? WHERE id = ?',
      )
      .bind(thumbnailR2Key, thumbnailMimeType, isoNow(), id)
      .run();
    if (Number(result.meta.changes ?? 0) === 0) return null;
    return this.getById(id);
  }

  async delete(id: string): Promise<MediaRowRecord | null> {
    const row = await this.getById(id);
    if (!row) return null;
    await this.db.prepare('DELETE FROM media WHERE id = ?').bind(id).run();
    return row;
  }

  async create(input: {
    id?: string;
    filename: string;
    originalFilename?: string;
    mimeType: string;
    size: number;
    r2Key: string;
    url: string;
    altText?: string | null;
    description?: string | null;
    category?: string;
    tags?: string[];
    width?: number | null;
    height?: number | null;
    thumbnailR2Key?: string | null;
    thumbnailMimeType?: string | null;
    checksum?: string | null;
    uploadedBy?: string | null;
  }): Promise<MediaRowRecord> {
    const id = input.id ?? newId();
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO media
          (id, filename, original_filename, mime_type, size, r2_key, url, alt_text, description,
           category, tags_json, width, height, thumbnail_r2_key, thumbnail_mime_type, checksum,
           uploaded_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.filename,
        input.originalFilename ?? input.filename,
        input.mimeType,
        input.size,
        input.r2Key,
        input.url,
        input.altText ?? null,
        input.description ?? null,
        input.category?.trim() || 'uncategorized',
        JSON.stringify(normalizeMediaTags(input.tags ?? [])),
        input.width ?? null,
        input.height ?? null,
        input.thumbnailR2Key ?? null,
        input.thumbnailMimeType ?? null,
        input.checksum ?? null,
        input.uploadedBy ?? null,
        now,
        now,
      )
      .run();
    const row = await this.getById(id);
    if (!row) throw new Error('Failed to create media');
    return row;
  }
}
