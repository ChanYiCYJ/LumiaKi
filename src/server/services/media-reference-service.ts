import type { Db } from '../db/repository';
import { parseJson } from '../db/repository';
import type { MediaReference } from '@/lib/media';

const MEDIA_URL_PATTERN = /\/api\/media\/([A-Za-z0-9_-]+)\/(?:content|thumb)(?:[?#"'\s)]|$)/g;

const SECTION_LABELS: Record<string, string> = {
  hero: '首屏',
  richText: '富文本',
  callout: '提示块',
  steps: '步骤列表',
  faq: '常见问题',
  chart: '图表',
  featureGrid: '特性网格',
  bookList: '书单',
  friendLinks: '友链',
  cardList: '卡片列表',
  cta: '行动号召',
  mediaGallery: '媒体图集',
  mediaShowcase: '媒体展示',
  gallery: '图库',
};

const FIELD_LABELS: Record<string, string> = {
  imageUrl: '图片',
  coverUrl: '封面',
  avatarUrl: '头像',
  posterUrl: '视频封面',
  backgroundImage: '背景图',
  backgroundImageUrl: '背景图',
  poster: '封面图',
  src: '媒体',
  url: '媒体地址',
  items: '媒体项',
  media: '媒体项',
  images: '图片',
  mediaId: '媒体',
};

const SETTING_LABELS: Record<string, string> = {
  logoUrl: '站点 Logo',
  faviconUrl: '网站图标',
  focus: '首页写作主题图标',
  socialLinks: '社交链接图标',
  homeHeroImage: '首页主视觉',
  homeBannerImage: '首页横幅',
  homeBackgroundImage: '首页背景',
  authorAvatar: '站点作者头像',
  defaultCover: '默认封面',
  shareImage: '分享图',
};

export function extractMediaIds(value: string): string[] {
  const ids = new Set<string>();
  for (const match of value.matchAll(MEDIA_URL_PATTERN)) {
    if (match[1]) ids.add(match[1]);
  }
  return [...ids];
}

function walkStrings(
  value: unknown,
  path: string,
  visit: (path: string, text: string) => void,
): void {
  if (typeof value === 'string') {
    if (value.includes('/api/media/')) visit(path, value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkStrings(item, `${path}[${index}]`, visit));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      walkStrings(item, path ? `${path}.${key}` : key, visit);
    }
  }
}

function lastPathKey(path: string): string {
  const parts = path.split('.');
  const raw = parts[parts.length - 1] ?? path;
  return raw.replace(/\[\d+\]$/, '');
}

function settingFieldLabel(key: string, path: string): string {
  const base = SETTING_LABELS[key] ?? `站点设置 · ${key}`;
  const leaf = lastPathKey(path);
  if (leaf && leaf !== key && !(key in SETTING_LABELS && (leaf === 'iconUrl' || leaf === 'url'))) {
    return `${base} · ${FIELD_LABELS[leaf] ?? leaf}`;
  }
  return base;
}

function pageFieldLabel(schema: unknown, path: string): string {
  const sectionMatch = /^sections\[(\d+)\](?:\.(.*))?$/.exec(path);
  if (!sectionMatch) {
    const leaf = lastPathKey(path);
    return FIELD_LABELS[leaf] ?? (path || '页面内容');
  }
  const index = Number(sectionMatch[1]);
  const section =
    schema && typeof schema === 'object' && Array.isArray((schema as { sections?: unknown[] }).sections)
      ? (schema as { sections: unknown[] }).sections[index]
      : null;
  const sectionObj =
    section && typeof section === 'object' ? (section as Record<string, unknown>) : {};
  const type = typeof sectionObj.type === 'string' ? sectionObj.type : 'section';
  const title = typeof sectionObj.title === 'string' ? sectionObj.title.trim() : '';
  const sectionLabel = title || SECTION_LABELS[type] || `区块 ${index + 1}`;
  const leaf = lastPathKey(path);
  const fieldLabel = FIELD_LABELS[leaf] ?? (leaf || '媒体');
  return `${sectionLabel} · ${fieldLabel}`;
}

interface RefAccumulator {
  requested: Set<string>;
  byMedia: Map<string, Map<string, MediaReference>>;
}

function addReference(acc: RefAccumulator, mediaId: string, ref: MediaReference): void {
  if (!acc.requested.has(mediaId)) return;
  let bucket = acc.byMedia.get(mediaId);
  if (!bucket) {
    bucket = new Map();
    acc.byMedia.set(mediaId, bucket);
  }
  const key = `${ref.type}:${ref.id}:${ref.field}`;
  if (!bucket.has(key)) bucket.set(key, ref);
}

function addFromText(
  acc: RefAccumulator,
  text: string,
  makeRef: (mediaId: string) => MediaReference,
): void {
  for (const mediaId of extractMediaIds(text)) {
    addReference(acc, mediaId, makeRef(mediaId));
  }
}

/**
 * Tracks where a media asset is referenced across posts, pages, site settings,
 * user avatars and AI chat attachments. Scans current + published revisions so
 * drafts and the live site are both protected from broken media.
 */
export class MediaReferenceService {
  constructor(private readonly db: Db) {}

  async findMany(mediaIds: string[]): Promise<Map<string, MediaReference[]>> {
    const requested = new Set(mediaIds.filter(Boolean));
    const acc: RefAccumulator = { requested, byMedia: new Map() };
    if (requested.size === 0) return new Map();

    await Promise.all([
      this.scanPosts(acc),
      this.scanPages(acc),
      this.scanSettings(acc),
      this.scanUsers(acc),
      this.scanMessages(acc),
    ]);

    const output = new Map<string, MediaReference[]>();
    for (const mediaId of requested) {
      output.set(mediaId, [...(acc.byMedia.get(mediaId)?.values() ?? [])]);
    }
    return output;
  }

  async findForMedia(mediaId: string): Promise<MediaReference[]> {
    const map = await this.findMany([mediaId]);
    return map.get(mediaId) ?? [];
  }

  async usageCounts(mediaIds: string[]): Promise<Map<string, number>> {
    const map = await this.findMany(mediaIds);
    const counts = new Map<string, number>();
    for (const [mediaId, refs] of map) counts.set(mediaId, refs.length);
    return counts;
  }

  private async scanPosts(acc: RefAccumulator): Promise<void> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.slug, p.status, r.title, r.metadata_json, r.lexical_state_json, r.litexml
         FROM posts p
         JOIN post_revisions r
           ON r.id = p.current_revision_id OR r.id = p.published_revision_id`,
      )
      .all<{
        id: string;
        slug: string;
        status: string;
        title: string;
        metadata_json: string;
        lexical_state_json: string;
        litexml: string;
      }>();
    const seen = new Set<string>();
    for (const row of results ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const href = `/admin/posts/${encodeURIComponent(row.id)}/edit`;
      const metadata = parseJson<Record<string, unknown>>(row.metadata_json, {});
      walkStrings(metadata, '', (path, text) => {
        const leaf = lastPathKey(path);
        const label =
          path === 'coverImage' ? '文章封面' : `文章元数据 · ${FIELD_LABELS[leaf] ?? (path || leaf)}`;
        addFromText(acc, text, () => ({
          type: 'post',
          id: row.id,
          title: row.title || row.slug,
          field: `metadata.${path}`,
          fieldLabel: label,
          href,
        }));
      });

      const bodyText = `${row.lexical_state_json}\n${row.litexml}`;
      if (bodyText.includes('/api/media/')) {
        addFromText(acc, bodyText, () => ({
          type: 'post',
          id: row.id,
          title: row.title || row.slug,
          field: 'content',
          fieldLabel: '文章正文',
          href,
        }));
      }
    }
  }

  private async scanPages(acc: RefAccumulator): Promise<void> {
    const { results } = await this.db
      .prepare(
        `SELECT p.id, p.slug, p.status, r.title, r.schema_json
         FROM pages p
         JOIN page_revisions r
           ON r.id = p.current_revision_id OR r.id = p.published_revision_id`,
      )
      .all<{
        id: string;
        slug: string;
        status: string;
        title: string;
        schema_json: string;
      }>();
    const seen = new Set<string>();
    for (const row of results ?? []) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const schema = parseJson<unknown>(row.schema_json, null);
      if (!schema) continue;
      const isHome = row.slug === 'home-modules';
      const title = isHome ? '首页模块' : row.title || row.slug;
      const href = isHome ? '/admin/studio' : `/admin/studio?page=${encodeURIComponent(row.id)}`;
      walkStrings(schema, '', (path, text) => {
        const label = pageFieldLabel(schema, path);
        addFromText(acc, text, () => ({
          type: 'page',
          id: row.id,
          title,
          field: `schema.${path}`,
          fieldLabel: label,
          href,
        }));
      });
    }
  }

  private async scanSettings(acc: RefAccumulator): Promise<void> {
    const { results } = await this.db
      .prepare('SELECT key, value_json FROM site_settings ORDER BY key')
      .all<{ key: string; value_json: string }>();
    for (const row of results ?? []) {
      const parsed = parseJson<unknown>(row.value_json, null);
      if (parsed === null) continue;
      walkStrings(parsed, '', (path, text) => {
        addFromText(acc, text, () => ({
          type: 'setting',
          id: row.key,
          title: '站点设置',
          field: path || row.key,
          fieldLabel: settingFieldLabel(row.key, path),
          href: '/admin/settings',
        }));
      });
    }
  }

  private async scanUsers(acc: RefAccumulator): Promise<void> {
    const { results } = await this.db
      .prepare(
        "SELECT id, name, email, avatar_url FROM users WHERE avatar_url IS NOT NULL AND avatar_url LIKE '%/api/media/%'",
      )
      .all<{ id: string; name: string; email: string; avatar_url: string }>();
    for (const row of results ?? []) {
      addFromText(acc, row.avatar_url, () => ({
        type: 'user',
        id: row.id,
        title: row.name || row.email,
        field: 'avatarUrl',
        fieldLabel: '账号头像',
        href: '/admin/account',
      }));
    }
  }

  private async scanMessages(acc: RefAccumulator): Promise<void> {
    const { results } = await this.db
      .prepare(
        `SELECT m.id, m.attachments_json, c.title AS conversation_title
         FROM messages m
         LEFT JOIN conversations c ON c.id = m.conversation_id
         WHERE m.attachments_json IS NOT NULL AND m.attachments_json LIKE '%/api/media/%'`,
      )
      .all<{
        id: string;
        attachments_json: string;
        conversation_title: string | null;
      }>();
    for (const row of results ?? []) {
      addFromText(acc, row.attachments_json, () => ({
        type: 'message',
        id: row.id,
        title: row.conversation_title || 'AI 对话',
        field: 'attachments',
        fieldLabel: '对话附件',
        href: '/admin/ai',
      }));
    }
  }
}
