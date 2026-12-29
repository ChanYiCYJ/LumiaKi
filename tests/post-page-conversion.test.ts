import { describe, expect, it } from 'vitest';
import { TestD1, insertPost } from './helpers/sqlite-d1';
import { PostRepository } from '@/server/db/post-repository';
import { PageRepository } from '@/server/db/page-repository';
import { getDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import {
  PostPageConversionService,
  buildPageSchemaFromPost,
} from '@/server/services/post-page-conversion-service';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function withSourcePost(): TestD1 {
  const db = new TestD1();
  db.database
    .prepare(
      `INSERT INTO users (
        id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at
      ) VALUES (?, ?, ?, 'admin', 'hash', 'salt', 100000, ?, ?)`,
    )
    .run('admin-1', 'admin@example.test', 'Admin', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  insertPost(db, {
    id: 'article-1',
    slug: 'article-to-page',
    title: '从文章到页面',
    excerpt: '保留摘要与封面，正文成为一个可编辑模块。',
    coverImage: '/api/media/cover/content',
    bodyText: '这是文章正文。',
  });
  db.database
    .prepare('UPDATE post_revisions SET litexml = ? WHERE id = ?')
    .run('<doc><p>这是文章正文。</p></doc>', 'article-1-rev-1');
  return db;
}

describe('post to Studio page conversion', () => {
  it('maps title/excerpt/cover into a hero and keeps the body as a richText module', () => {
    const schema = buildPageSchemaFromPost({
      title: '标题',
      litexml: '<doc><p>正文</p></doc>',
      metadata: {
        excerpt: '摘要',
        coverImage: '/api/media/cover/content',
      },
    });

    expect(schema).toEqual({
      version: 1,
      title: '标题',
      description: '摘要',
      sections: [
        {
          type: 'hero',
          heading: '标题',
          subheading: '摘要',
          imageUrl: '/api/media/cover/content',
        },
        {
          type: 'richText',
          litexml: '<doc><p>正文</p></doc>',
          width: 'standard',
          spacing: 'normal',
        },
      ],
    });
  });

  it('caps copied metadata, drops unsafe cover URLs and falls back for an empty body', () => {
    const schema = buildPageSchemaFromPost({
      title: 'T'.repeat(180),
      litexml: '   ',
      metadata: {
        excerpt: 'E'.repeat(700),
        coverImage: 'javascript:alert(1)',
      },
    });

    expect(schema.title).toHaveLength(160);
    expect(schema.description).toHaveLength(600);
    expect(schema.sections[0]).not.toHaveProperty('imageUrl');
    expect(schema.sections[1]?.litexml).toBe('<doc><p></p></doc>');
    expect(() =>
      buildPageSchemaFromPost({ title: '   ', litexml: '<doc><p>x</p></doc>', metadata: {} }),
    ).toThrow('文章标题为空');
  });

  it('creates a draft page card without changing the source article', async () => {
    const db = withSourcePost();
    const posts = new PostRepository(asD1(db));
    const pages = new PageRepository(asD1(db));
    const service = new PostPageConversionService(posts, pages, getDocumentCodec());
    const sourceBefore = await posts.getCurrentById('article-1');

    const page = await service.convert('article-1', 'admin-1');
    expect(page.title).toBe('从文章到页面');
    expect(page.slug).toBe('article-to-page');
    expect(page.status).toBe('draft');
    expect(page.version).toBe(1);

    const stored = await pages.getCurrentById(page.id);
    expect(stored?.schema.sections[0]).toMatchObject({
      type: 'hero',
      heading: '从文章到页面',
      subheading: '保留摘要与封面，正文成为一个可编辑模块。',
      imageUrl: '/api/media/cover/content',
    });
    expect(stored?.schema.sections[1]).toMatchObject({
      type: 'richText',
      litexml: '<doc><p>这是文章正文。</p></doc>',
    });
    expect(await posts.getCurrentById('article-1')).toEqual(sourceBefore);

    const duplicate = await service.convert('article-1', 'admin-1');
    expect(duplicate.id).not.toBe(page.id);
    expect(duplicate.slug).toBe('article-to-page-2');
  });

  it('rejects missing articles', async () => {
    const db = withSourcePost();
    const service = new PostPageConversionService(
      new PostRepository(asD1(db)),
      new PageRepository(asD1(db)),
      getDocumentCodec(),
    );
    await expect(service.convert('missing', 'admin-1')).rejects.toThrow('文章不存在');
  });
});
