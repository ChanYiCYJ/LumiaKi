import { describe, expect, it } from 'vitest';
import { PageRepository } from '@/server/db/page-repository';
import type { PageSchemaDocument } from '@/ai/types/tool';
import { TestD1 } from './helpers/sqlite-d1';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

const schema = (title: string, text = 'Module') =>
  ({
    version: 1,
    title,
    sections: [
      {
        type: 'richText',
        title: '模块',
        litexml: `<doc><p>${text}</p></doc>`,
        moduleType: 'text',
        background: 'none',
        spacing: 'normal',
        visible: true,
      },
    ],
  }) as unknown as PageSchemaDocument;

describe('page repository Studio extensions', () => {
  it('creates a page with a custom slug, looks it up while draft, and renames it uniquely', async () => {
    const db = new TestD1();
    const repo = new PageRepository(asD1(db));
    const page = await repo.createDraft({
      authorId: null,
      title: 'Homepage content',
      slug: 'home-modules',
      schema: schema('Homepage content'),
    });
    expect(page.slug).toBe('home-modules');
    expect(page.status).toBe('draft');
    expect((await repo.getCurrentBySlug('home-modules'))?.id).toBe(page.id);
    expect(await repo.getPublishedBySlug('home-modules')).toBeNull();

    const renamed = await repo.updateSlug(page.id, 'homepage-modules');
    expect(renamed?.slug).toBe('homepage-modules');
    // The next page asking for the same slug gets a unique suffix instead of
    // overwriting the first page; the original page keeps its path.
    const second = await repo.createDraft({
      authorId: null,
      title: 'Another page',
      slug: 'homepage-modules',
      schema: schema('Another page'),
    });
    expect(second.slug).not.toBe('homepage-modules');
    expect(second.slug.startsWith('homepage-modules-')).toBe(true);
  });

  it('deletes a page and its revisions', async () => {
    const db = new TestD1();
    const repo = new PageRepository(asD1(db));
    const page = await repo.createDraft({
      authorId: null,
      title: 'Delete me',
      schema: schema('Delete me'),
    });
    expect(await repo.delete(page.id)).toBe(true);
    expect(await repo.getCurrentById(page.id)).toBeNull();
    const revisions = db.database
      .prepare('SELECT COUNT(*) AS count FROM page_revisions WHERE page_id = ?')
      .get(page.id) as { count: number };
    expect(revisions.count).toBe(0);
    expect(await repo.delete(page.id)).toBe(false);
  });
});
