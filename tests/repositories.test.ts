import { describe, expect, it } from 'vitest';

import {
  getAdjacentPosts,
  getFeaturedPosts,
  getPublishedPostBySlug,
  groupCategoryPosts,
  groupTagPosts,
  listCategoryCounts,
  listPublishedPostTagPairs,
  listPublishedPosts,
  listTagCounts,
  searchPublishedPosts,
} from '@/server/blog/repository';
import { NOW, TestD1, insertCategory, insertPost, insertTag } from './helpers/sqlite-d1';

function makeDb() {
  const db = new TestD1();
  insertCategory(db, 'cat-eng', 'engineering', '工程');
  insertCategory(db, 'cat-life', 'life', '随笔');
  insertTag(db, 'tag-astro', 'astro', 'Astro');
  insertTag(db, 'tag-ai', 'ai', 'AI');
  insertPost(db, {
    id: 'p1',
    slug: 'astro-content',
    title: 'Astro 中的内容系统',
    excerpt: '把内容当成长期资产。',
    categoryId: 'cat-eng',
    tags: ['tag-astro', 'tag-ai'],
    publishedAt: '2026-07-20T08:00:00.000Z',
    featured: true,
    bodyText: '静态渲染 让内容保持可移植。',
    currentRevisionIsDraft: true,
  });
  insertPost(db, {
    id: 'p2',
    slug: 'quiet-interface',
    title: '安静的界面',
    excerpt: '克制是一种设计能力。',
    categoryId: 'cat-life',
    tags: ['tag-ai'],
    publishedAt: '2026-07-10T08:00:00.000Z',
    bodyText: '留白 类比 装饰更重要。',
  });
  insertPost(db, {
    id: 'p3',
    slug: 'draft-post',
    title: '未发布文章',
    tags: ['tag-astro', 'tag-ai'],
    status: 'draft',
    publishedAt: null,
  });
  insertPost(db, {
    id: 'p4',
    slug: 'superseded-pointer',
    title: '过期发布指针',
    tags: ['tag-astro', 'tag-ai'],
    revisionStatus: 'superseded',
    publishedAt: '2026-07-01T08:00:00.000Z',
  });
  insertPost(db, {
    id: 'p6',
    slug: 'scheduled-post',
    title: '定时文章',
    tags: ['tag-astro', 'tag-ai'],
    publishedAt: '2026-09-01T08:00:00.000Z',
  });
  return db;
}

describe('public repository boundaries', () => {
  it('only reads the published revision of published, public articles', async () => {
    const db = makeDb();
    const d1 = db as unknown as D1Database;
    const result = await listPublishedPosts(d1, { page: 1, pageSize: 10 }, NOW);
    expect(result.total).toBe(2);
    expect(result.items.map((post) => post.slug)).toEqual(['astro-content', 'quiet-interface']);
    // The newer draft revision must never leak its title or body.
    const article = await getPublishedPostBySlug(d1, 'astro-content', NOW);
    expect(article?.title).toBe('Astro 中的内容系统');
    expect(article?.content_json).toContain('正文内容');
    expect(article?.content_json).not.toContain('草稿正文');
    // Drafts, superseded pointers, scheduled posts and private candidates are hidden.
    expect(await getPublishedPostBySlug(d1, 'draft-post', NOW)).toBeNull();
    expect(await getPublishedPostBySlug(d1, 'superseded-pointer', NOW)).toBeNull();
    expect(await getPublishedPostBySlug(d1, 'scheduled-post', NOW)).toBeNull();
  });

  it('supports category, tag, search and pagination filters', async () => {
    const db = makeDb();
    const d1 = db as unknown as D1Database;
    expect((await listPublishedPosts(d1, { categorySlug: 'engineering' }, NOW)).items).toHaveLength(1);
    expect((await listPublishedPosts(d1, { tagSlug: 'ai' }, NOW)).items).toHaveLength(2);
    expect((await listPublishedPosts(d1, { query: '静态渲染' }, NOW)).items.map((p) => p.slug)).toEqual([
      'astro-content',
    ]);
    expect((await listPublishedPosts(d1, { query: 'AI' }, NOW)).items.map((p) => p.slug)).toEqual([
      'astro-content',
      'quiet-interface',
    ]);
    const page2 = await listPublishedPosts(d1, { page: 2, pageSize: 1 }, NOW);
    expect(page2.items.map((p) => p.slug)).toEqual(['quiet-interface']);
    expect(page2.totalPages).toBe(2);
  });

  it('returns featured and adjacent articles from the published set', async () => {
    const db = makeDb();
    const d1 = db as unknown as D1Database;
    const featured = await getFeaturedPosts(d1, 1, NOW);
    expect(featured.map((post) => post.slug)).toEqual(['astro-content']);
    const adjacent = await getAdjacentPosts(
      d1,
      { id: 'p1', publishedAt: '2026-07-20T08:00:00.000Z' },
      NOW,
    );
    expect(adjacent.newer).toBeNull();
    expect(adjacent.older?.slug).toBe('quiet-interface');
  });

  it('searches revision content, title, excerpt and taxonomy', async () => {
    const db = makeDb();
    const d1 = db as unknown as D1Database;
    const result = await searchPublishedPosts(d1, { query: 'Astro 内容' }, NOW);
    expect(result.total).toBe(1);
    expect(result.rows[0]?.slug).toBe('astro-content');
    const content = await searchPublishedPosts(d1, { query: '静态渲染' }, NOW);
    expect(content.total).toBe(1);
    expect(content.rows[0]?.content_snippet).toContain('静态渲染');
    const taxonomy = await searchPublishedPosts(d1, { query: '随笔' }, NOW);
    expect(taxonomy.rows[0]?.slug).toBe('quiet-interface');
    // Search must not match a draft revision's title.
    const draftTitle = await searchPublishedPosts(d1, { query: '草稿' }, NOW);
    expect(draftTitle.total).toBe(0);
  });

  it('counts only public taxonomy and groups latest articles', async () => {
    const db = makeDb();
    const d1 = db as unknown as D1Database;
    const categories = await listCategoryCounts(d1, NOW);
    expect(categories.map((category) => [category.slug, category.post_count])).toEqual([
      ['engineering', 1],
      ['life', 1],
    ]);
    const tags = await listTagCounts(d1, NOW);
    expect(tags.map((tag) => [tag.slug, tag.post_count])).toEqual([
      ['ai', 2],
      ['astro', 1],
    ]);
    const grouped = groupCategoryPosts(categories, [
      {
        id: 'p1',
        slug: 'astro-content',
        title: 'Astro 中的内容系统',
        summary: '',
        cover_image: null,
        cover_alt: null,
        author_name: 'Lumia',
        featured: 1,
        reading_minutes: 3,
        published_at: '2026-07-20T08:00:00.000Z',
        updated_at: NOW,
        category_id: 'cat-eng',
        category_name: '工程',
        category_slug: 'engineering',
        tags_json: '[]',
      },
    ]);
    expect(grouped.find((category) => category.slug === 'engineering')?.posts[0]?.slug).toBe(
      'astro-content',
    );
    expect(grouped.find((category) => category.slug === 'life')?.posts).toEqual([]);
    expect(groupTagPosts(tags, [])).toHaveLength(tags.length);
  });

  it('reads co-occurrence tag pairs only from public published posts', async () => {
    const db = makeDb();
    const d1 = db as unknown as D1Database;
    const pairs = await listPublishedPostTagPairs(d1, NOW);
    expect(pairs).toEqual([
      { post_id: 'p1', tag_id: 'tag-ai' },
      { post_id: 'p1', tag_id: 'tag-astro' },
      { post_id: 'p2', tag_id: 'tag-ai' },
    ]);
  });
});
