import { describe, expect, it } from 'vitest';
import { TestD1, insertPost } from './helpers/sqlite-d1';
import { PostRepository } from '@/server/db/post-repository';
import {
  countTranslationGroups,
  selectOtherLanguageDocs,
  translationGroupKey,
} from '@/lib/multilingual-docs';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

const docs = [
  {
    id: 'zh-current',
    title: '当前页面',
    status: 'draft' as const,
    updatedAt: '2026-12-30T10:00:00.000Z',
    locale: 'zh-CN' as const,
    translationGroupId: 'group-a',
  },
  {
    id: 'en-linked',
    title: 'Linked English',
    status: 'published' as const,
    updatedAt: '2026-12-30T11:00:00.000Z',
    locale: 'en' as const,
    translationGroupId: 'group-a',
  },
  {
    id: 'en-custom',
    title: 'Custom English',
    status: 'draft' as const,
    updatedAt: '2026-12-30T09:00:00.000Z',
    locale: 'en' as const,
    translationGroupId: 'en-custom',
  },
  {
    id: 'ja-custom',
    title: 'カスタム日本語',
    status: 'published' as const,
    updatedAt: '2026-12-30T12:00:00.000Z',
    locale: 'ja' as const,
    translationGroupId: 'ja-custom',
  },
  {
    id: 'en-newer-custom',
    title: 'Newer custom English',
    status: 'draft' as const,
    updatedAt: '2026-12-30T13:00:00.000Z',
    locale: 'en' as const,
    translationGroupId: 'en-newer',
  },
];

describe('selectOtherLanguageDocs', () => {
  it('lists independent documents from other locales and excludes the current group and locale', () => {
    const result = selectOtherLanguageDocs(docs, {
      currentId: 'zh-current',
      currentLocale: 'zh-CN',
      currentGroupId: 'group-a',
    });

    expect(result.map((doc) => doc.id)).toEqual(['en-newer-custom', 'en-custom', 'ja-custom']);
    expect(result.some((doc) => doc.id === 'zh-current')).toBe(false);
    expect(result.some((doc) => doc.id === 'en-linked')).toBe(false);
  });

  it('lets an independent English page jump back to the Chinese custom page', () => {
    const result = selectOtherLanguageDocs(docs, {
      currentId: 'en-custom',
      currentLocale: 'en',
      currentGroupId: 'en-custom',
    });

    expect(result.map((doc) => doc.id)).toEqual(['zh-current', 'ja-custom']);
  });

  it('falls back to the document id for legacy rows without a translation group', () => {
    const result = selectOtherLanguageDocs(
      [
        {
          id: 'legacy-en',
          title: 'Legacy EN',
          status: 'draft' as const,
          updatedAt: '2026-12-30T00:00:00.000Z',
          locale: 'en' as const,
        },
      ],
      { currentId: 'zh-current', currentLocale: 'zh-CN', currentGroupId: 'zh-current' },
    );
    expect(result.map((doc) => doc.id)).toEqual(['legacy-en']);
  });

  it('counts members per group so only independent docs are attachable', () => {
    const counts = countTranslationGroups(docs);
    expect(counts.get('group-a')).toBe(2);
    expect(counts.get('en-custom')).toBe(1);
    expect(counts.get('ja-custom')).toBe(1);
    expect(translationGroupKey(docs[2]!)).toBe('en-custom');
    expect(
      translationGroupKey({
        id: 'legacy',
        title: 'Legacy',
        status: 'draft',
        updatedAt: '2026-12-30T00:00:00.000Z',
        translationGroupId: null,
      }),
    ).toBe('legacy');
  });

  it('returns locale and translation group in post-list summaries', async () => {
    const db = new TestD1();
    insertPost(db, {
      id: 'post-zh',
      slug: 'guide',
      title: '指南',
      locale: 'zh-CN',
      translationGroupId: 'guide-group',
    });
    insertPost(db, {
      id: 'post-en',
      slug: 'guide',
      title: 'Guide',
      locale: 'en',
      translationGroupId: 'custom-english',
    });

    const posts = await new PostRepository(asD1(db)).listAll({ limit: 10 });
    expect(posts.find((post) => post.id === 'post-en')).toMatchObject({
      locale: 'en',
      translationGroupId: 'custom-english',
    });
    expect(posts.find((post) => post.id === 'post-zh')).toMatchObject({
      locale: 'zh-CN',
      translationGroupId: 'guide-group',
    });
  });
});
