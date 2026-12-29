import { describe, expect, it } from 'vitest';
import { TestD1, insertCategory, insertPost, insertTag } from './helpers/sqlite-d1';
import { PostRepository } from '@/server/db/post-repository';
import { PageRepository } from '@/server/db/page-repository';
import { ConversationRepository } from '@/server/db/conversation-repository';
import { GenerationRepository } from '@/server/db/generation-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import { AdminSiteSettingsService } from '@/server/services/site-settings-service';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

describe('admin post listing and batch helpers', () => {
  function makeDb() {
    const db = new TestD1();
    insertCategory(db, 'cat-eng', 'engineering', '工程');
    insertCategory(db, 'cat-life', 'life', '随笔');
    insertTag(db, 'tag-ai', 'ai', 'AI');
    insertPost(db, {
      id: 'p1',
      slug: 'astro-content',
      title: 'Astro 内容系统',
      excerpt: '内容摘要一',
      categoryId: 'cat-eng',
      tags: ['tag-ai'],
    });
    insertPost(db, {
      id: 'p2',
      slug: 'quiet-interface',
      title: '安静的界面',
      status: 'draft',
      categoryId: 'cat-life',
    });
    insertPost(db, {
      id: 'p3',
      slug: 'third-post',
      title: '第三篇文章',
      categoryId: 'cat-eng',
    });
    return db;
  }

  it('paginates, filters and includes category metadata', async () => {
    const db = makeDb();
    const repo = new PostRepository(asD1(db));
    const page = await repo.listAdmin({ page: 1, pageSize: 1 });
    expect(page.total).toBe(3);
    expect(page.totalPages).toBe(3);
    expect(page.page).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.title).toBe('第三篇文章');
    expect(page.items[0]?.category?.slug).toBe('engineering');

    const lastPage = await repo.listAdmin({ page: 99, pageSize: 1 });
    expect(lastPage.page).toBe(3);
    expect(lastPage.items[0]?.title).toBe('Astro 内容系统');

    expect((await repo.listAdmin({ query: '安静', pageSize: 20 })).items.map((item) => item.id)).toEqual([
      'p2',
    ]);
    expect((await repo.listAdmin({ status: 'draft', pageSize: 20 })).items.map((item) => item.id)).toEqual([
      'p2',
    ]);
    expect(
      (await repo.listAdmin({ categorySlug: 'engineering', pageSize: 20 })).items.map((item) => item.id).sort(),
    ).toEqual(['p1', 'p3']);
    expect((await repo.listAdmin({ query: '不存在的关键词', pageSize: 20 })).total).toBe(0);
  });

  it('counts statuses and deletes revisions/tag links with a post', async () => {
    const db = makeDb();
    const repo = new PostRepository(asD1(db));
    expect(await repo.countByStatus()).toEqual({ total: 3, published: 2, draft: 1 });

    expect(await repo.deletePosts(['missing-id'])).toBe(0);
    expect(await repo.deletePosts(['p1'])).toBe(1);
    expect(await repo.countByStatus()).toEqual({ total: 2, published: 1, draft: 1 });
    const revisionCount = db.database
      .prepare('SELECT COUNT(*) AS count FROM post_revisions WHERE post_id = ?')
      .get('p1') as { count: number };
    const tagLinkCount = db.database
      .prepare('SELECT COUNT(*) AS count FROM post_tags WHERE post_id = ?')
      .get('p1') as { count: number };
    const remaining = db.database.prepare('SELECT COUNT(*) AS count FROM posts').get() as { count: number };
    expect(Number(revisionCount.count)).toBe(0);
    expect(Number(tagLinkCount.count)).toBe(0);
    expect(Number(remaining.count)).toBe(2);
  });
});

describe('admin taxonomy repository', () => {
  it('creates unique category slugs, counts posts and clears assignments on delete', async () => {
    const db = new TestD1();
    const repo = new TaxonomyRepository(asD1(db));
    const first = await repo.createCategory({ name: 'Design Notes', description: '  UI notes  ' });
    expect(first.slug).toBe('design-notes');
    expect(first.description).toBe('UI notes');
    const second = await repo.createCategory({ name: 'Design Notes' });
    expect(second.slug).toBe('design-notes-2');

    insertPost(db, {
      id: 'post-with-category',
      slug: 'post-with-category',
      title: '分类文章',
      categoryId: first.id,
    });
    const counted = await repo.getCategoryById(first.id);
    expect(counted?.postCount).toBe(1);

    const updated = await repo.updateCategory(first.id, {
      name: 'Design',
      slug: 'design',
      description: 'Updated',
    });
    expect(updated?.slug).toBe('design');
    expect(updated?.name).toBe('Design');
    expect(updated?.postCount).toBe(1);

    expect(await repo.deleteCategory(first.id)).toBe(true);
    const postRow = db.database
      .prepare('SELECT id, category_id FROM posts WHERE id = ?')
      .get('post-with-category') as { id: string; category_id: string | null };
    expect(postRow.id).toBe('post-with-category');
    expect(postRow.category_id).toBeNull();
    expect(await repo.getCategoryById(first.id)).toBeNull();
    expect(await repo.deleteCategory(first.id)).toBe(false);
  });

  it('creates, updates and deletes tags without deleting posts', async () => {
    const db = new TestD1();
    const repo = new TaxonomyRepository(asD1(db));
    const tag = await repo.createTag({ name: 'Cloudflare' });
    expect(tag.slug).toBe('cloudflare');
    insertPost(db, {
      id: 'post-with-tag',
      slug: 'post-with-tag',
      title: '标签文章',
      tags: [tag.id],
    });
    const listed = await repo.listTags();
    expect(listed.find((item) => item.id === tag.id)?.postCount).toBe(1);

    const updated = await repo.updateTag(tag.id, { name: 'Edge', slug: 'edge' });
    expect(updated?.slug).toBe('edge');
    expect(updated?.name).toBe('Edge');

    expect(await repo.deleteTag(tag.id)).toBe(true);
    const postLinkCount = db.database
      .prepare('SELECT COUNT(*) AS count FROM post_tags WHERE tag_id = ?')
      .get(tag.id) as { count: number };
    const postCount = db.database.prepare('SELECT COUNT(*) AS count FROM posts').get() as { count: number };
    expect(Number(postLinkCount.count)).toBe(0);
    expect(Number(postCount.count)).toBe(1);
    expect(await repo.deleteTag(tag.id)).toBe(false);
  });
});

describe('admin overview repository stats', () => {
  function insertUser(db: TestD1, id: string) {
    db.database
      .prepare(
        `INSERT INTO users (id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES (?, ?, ?, 'admin', 'x', 'x', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run(id, `${id}@example.com`, id);
  }

  it('counts pages by status and detects unpublished changes', async () => {
    const db = new TestD1();
    const insertPage = (
      id: string,
      status: 'draft' | 'published',
      currentRevisionId: string,
      publishedRevisionId: string | null,
    ) => {
      db.database
        .prepare(
          `INSERT INTO pages (id, author_id, slug, status, current_revision_id, published_revision_id, created_at, updated_at, published_at)
           VALUES (?, NULL, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ?)`,
        )
        .run(id, id, status, currentRevisionId, publishedRevisionId, status === 'published' ? '2026-01-01T00:00:00.000Z' : null);
    };
    insertPage('pg-draft', 'draft', 'rev-draft', null);
    insertPage('pg-published', 'published', 'rev-pub', 'rev-pub');
    insertPage('pg-dirty', 'published', 'rev-dirty-2', 'rev-dirty-1');
    insertPage('pg-unpublished', 'published', 'rev-null', null);

    const repo = new PageRepository(asD1(db));
    expect(await repo.countByStatus()).toEqual({
      total: 4,
      published: 3,
      draft: 1,
      unpublishedChanges: 2,
    });
  });

  it('counts conversations per user', async () => {
    const db = new TestD1();
    insertUser(db, 'user-a');
    insertUser(db, 'user-b');
    const repo = new ConversationRepository(asD1(db));
    await repo.create({ userId: 'user-a', title: '第一段对话' });
    await repo.create({ userId: 'user-a', title: '第二段对话' });
    await repo.create({ userId: 'user-b', title: '别人的对话' });

    expect(await repo.countByUser('user-a')).toBe(2);
    expect(await repo.countByUser('user-b')).toBe(1);
    expect(await repo.countByUser('user-missing')).toBe(0);
  });

  it('counts generations per user and status', async () => {
    const db = new TestD1();
    insertUser(db, 'user-a');
    insertUser(db, 'user-b');
    const repo = new GenerationRepository(asD1(db));
    await repo.create({ kind: 'article', title: '草稿一', createdBy: 'user-a' });
    await repo.create({ kind: 'page', title: '草稿二', createdBy: 'user-a' });
    await repo.create({ kind: 'article', title: '已应用', status: 'applied', createdBy: 'user-a' });
    await repo.create({ kind: 'article', title: '他人草稿', createdBy: 'user-b' });

    expect(await repo.countByUserAndStatus('user-a', 'draft')).toBe(2);
    expect(await repo.countByUserAndStatus('user-a', 'applied')).toBe(1);
    expect(await repo.countByUserAndStatus('user-b', 'draft')).toBe(1);
    expect(await repo.countByUserAndStatus('user-missing', 'draft')).toBe(0);
  });
});

describe('admin site settings service', () => {
  const env = {
    SITE_NAME: 'Environment Site',
    SITE_URL: 'https://example.com',
  } as Pick<Cloudflare.Env, 'SITE_NAME' | 'SITE_URL'>;

  it('falls back to env/defaults and persists only the typed keys', async () => {
    const db = new TestD1();
    db.database.prepare("DELETE FROM site_settings WHERE key = 'siteName'").run();
    db.database
      .prepare(
        `INSERT INTO users (id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES ('user-1', 'admin@example.com', 'Admin', 'admin', 'x', 'x', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
      )
      .run();
    db.database
      .prepare("INSERT INTO site_settings (key, value_json, updated_at) VALUES ('futureKey', '\"keep\"', CURRENT_TIMESTAMP)")
      .run();

    const service = new AdminSiteSettingsService(new SiteSettingsRepository(asD1(db)), env);
    const initial = await service.get();
    expect(initial.siteNameSource).toBe('environment');
    expect(initial.settings.siteName).toBe('Environment Site');
    expect(initial.settings.siteUrl).toBe('https://example.com');
    expect(initial.settings.description).toContain('Lumia');
    expect(initial.settings.defaultTheme).toBe('system');
    expect(initial.settings.backgroundTint).toBe('#2563eb');
    expect(initial.settings.focus.map((item) => item.label)).toEqual([
      'AI Engineering',
      'Web Development',
      'Knowledge Systems',
    ]);

    const focus = [
      { label: 'AI Engineering', icon: 'cpu', iconUrl: '/api/media/logo/content' },
      { label: 'Web Development', icon: 'code' },
    ];
    const saved = await service.save(
      {
        siteName: 'Saved Site',
        authorName: 'Lumia',
        defaultTheme: 'dark',
        backgroundTint: '#10B981',
        socialLinks: [{ label: 'GitHub', url: 'https://github.com/example' }],
        focus,
      },
      'user-1',
    );
    expect(saved.siteName).toBe('Saved Site');
    expect(saved.authorName).toBe('Lumia');
    expect(saved.defaultTheme).toBe('dark');
    expect(saved.backgroundTint).toBe('#10b981');
    expect(saved.socialLinks).toEqual([{ label: 'GitHub', url: 'https://github.com/example' }]);
    expect(saved.focus).toEqual(focus);

    const fresh = await service.get();
    expect(fresh.siteNameSource).toBe('database');
    expect(fresh.settings.siteName).toBe('Saved Site');
    expect(fresh.settings.backgroundTint).toBe('#10b981');
    expect(fresh.settings.focus).toEqual(focus);
    const futureRow = db.database
      .prepare("SELECT value_json, updated_by FROM site_settings WHERE key = 'futureKey'")
      .get() as { value_json: string; updated_by: string | null };
    expect(futureRow.value_json).toBe('"keep"');
    expect(futureRow.updated_by).toBeNull();
    const savedRow = db.database
      .prepare("SELECT updated_by FROM site_settings WHERE key = 'siteName'")
      .get() as { updated_by: string | null };
    expect(savedRow.updated_by).toBe('user-1');
  });
});
