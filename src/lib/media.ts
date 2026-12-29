/**
 * Shared media types and pure helpers used by both the Worker and browser
 * islands. Keep this module free of server-only imports.
 */

export type MediaKind = 'image' | 'video' | 'audio' | 'document';

export interface MediaReference {
  type: 'post' | 'page' | 'setting' | 'user' | 'message';
  id: string;
  title: string;
  field: string;
  fieldLabel: string;
  href?: string;
}

export interface MediaAsset {
  id: string;
  filename: string;
  originalFilename: string;
  mimeType: string;
  kind: MediaKind;
  size: number;
  url: string;
  thumbnailUrl: string | null;
  altText: string | null;
  description: string | null;
  category: string;
  tags: string[];
  width: number | null;
  height: number | null;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
  usageCount?: number;
  references?: MediaReference[];
}

export interface MediaFacets {
  total: number;
  counts: Record<MediaKind, number>;
  categories: Array<{ name: string; count: number }>;
  tags: Array<{ name: string; count: number }>;
}

export interface MediaListResponse {
  media: MediaAsset[];
  total: number;
  facets: MediaFacets;
}

export interface MediaDetailResponse {
  media: MediaAsset;
}

export const MEDIA_KINDS: MediaKind[] = ['image', 'video', 'audio', 'document'];

export const MEDIA_KIND_LABELS: Record<MediaKind, string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
  document: '文档',
};

export const MEDIA_KIND_PLURALS: Record<MediaKind, string> = {
  image: '图片',
  video: '视频',
  audio: '音频',
  document: '文档',
};

export const MEDIA_CATEGORY_PRESETS: Array<{ value: string; label: string }> = [
  { value: 'uncategorized', label: '未分类' },
  { value: 'article', label: '文章配图' },
  { value: 'cover', label: '封面' },
  { value: 'avatar', label: '头像' },
  { value: 'project', label: '项目展示' },
  { value: 'gallery', label: '图集' },
  { value: 'brand', label: '站点品牌' },
];

export const DEFAULT_MEDIA_CATEGORY = 'uncategorized';

export function mediaKindFromMime(mimeType: string): MediaKind {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base.startsWith('image/')) return 'image';
  if (base.startsWith('video/')) return 'video';
  if (base.startsWith('audio/')) return 'audio';
  return 'document';
}

export function isMediaKind(value: unknown): value is MediaKind {
  return value === 'image' || value === 'video' || value === 'audio' || value === 'document';
}

export function categoryLabel(category: string | null | undefined): string {
  const value = (category ?? '').trim() || DEFAULT_MEDIA_CATEGORY;
  const preset = MEDIA_CATEGORY_PRESETS.find((item) => item.value === value);
  return preset ? preset.label : value;
}

export function normalizeMediaCategory(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim().toLowerCase().replace(/\s+/g, '-');
  if (!trimmed) return DEFAULT_MEDIA_CATEGORY;
  return trimmed.replace(/[^a-z0-9\u4e00-\u9fff_-]/g, '').slice(0, 40) || DEFAULT_MEDIA_CATEGORY;
}

export function normalizeMediaTags(input: unknown): string[] {
  const raw: string[] = [];
  if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item === 'string') raw.push(item);
    }
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (typeof item === 'string') raw.push(item);
          }
        }
      } catch {
        raw.push(...trimmed.split(/[,，\n]/));
      }
    } else {
      raw.push(...trimmed.split(/[,，\n]/));
    }
  }
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const item of raw) {
    const tag = item
      .trim()
      .replace(/^#+/, '')
      .replace(/["\\]/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, 24);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= 12) break;
  }
  return tags;
}

export function formatMediaSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 2 : 1)} MB`;
}

export function formatMediaDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function isSvgMime(mimeType: string): boolean {
  return mimeType.split(';')[0]?.trim().toLowerCase() === 'image/svg+xml';
}

export function isMarkdownMime(mimeType: string): boolean {
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  return base === 'text/markdown' || base === 'text/x-markdown';
}

export function mediaIdFromUrl(url: string): string | null {
  const match = /\/api\/media\/([A-Za-z0-9_-]+)\/(?:content|thumb)(?:[?#]|$)/.exec(url);
  return match?.[1] ?? null;
}

export function mediaUrlFragment(mediaId: string): string {
  return `/api/media/${mediaId}/`;
}

export const MEDIA_ACCEPT: Record<MediaKind, string> = {
  image: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml',
  video: 'video/mp4,video/webm,video/ogg',
  audio: 'audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/aac,audio/flac,.m4a,.mp3,.wav,.ogg,.aac,.flac',
  document: 'application/pdf,text/markdown,.md,.markdown',
};

export function acceptForKinds(kinds: MediaKind[] | undefined): string {
  const active = kinds && kinds.length > 0 ? kinds : MEDIA_KINDS;
  return active.map((kind) => MEDIA_ACCEPT[kind]).join(',');
}

export function kindAcceptable(kind: MediaKind, accept?: MediaKind[]): boolean {
  return !accept || accept.length === 0 || accept.includes(kind);
}

export function mediaFormattedDimensions(width: number | null, height: number | null): string | null {
  if (!width || !height) return null;
  return `${width} × ${height}`;
}

/** Human readable format label, e.g. "PNG" or "MP4". */
export function mediaFormatLabel(mimeType: string, filename?: string): string {
  const ext = filename && /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1];
  if (ext) return ext.toUpperCase();
  const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  const map: Record<string, string> = {
    'image/png': 'PNG',
    'image/jpeg': 'JPEG',
    'image/webp': 'WebP',
    'image/gif': 'GIF',
    'image/avif': 'AVIF',
    'image/svg+xml': 'SVG',
    'video/mp4': 'MP4',
    'video/webm': 'WebM',
    'video/ogg': 'OGG',
    'audio/mpeg': 'MP3',
    'audio/wav': 'WAV',
    'audio/ogg': 'OGG',
    'audio/mp4': 'M4A',
    'audio/aac': 'AAC',
    'audio/flac': 'FLAC',
    'application/pdf': 'PDF',
    'text/markdown': 'Markdown',
  };
  return map[base] ?? (base.split('/')[1]?.toUpperCase() ?? '文件');
}
