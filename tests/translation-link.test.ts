import { describe, expect, it } from 'vitest';
import { PostRepository } from '@/server/db/post-repository';
import { PageRepository } from '@/server/db/page-repository';
import {
  attachPageTranslation,
  attachPostTranslation,
} from '@/server/services/translation-link-service';
import { defaultPageSchema } from '@/server/validation/page';
import { TestD1, insertPost } from './helpers/sqlite-d1';

function envFor(db: TestD1): Cloudflare.Env {
  return { DB: db as unknown as D1Database } as unknown as Cloudflare.Env;
}

describe('attach existing documents to a translation group', () => {
  it('links independent other-language posts without changing their content', async () => {
    const db = new TestD1();
    const env = envFor(db);
    insertPost(db, {
      id: 'source-zh',
      slug: 'source',
      title: '中文原文',
      bodyText: '中文正文',
    });
    insertPost(db, {
      id: 'target-en',
      slug: 'english-target',
      title: 'English target',
      locale: 'en',
      bodyText: 'English body',
      publishedAt: '2026-07-21T08:00:00.000Z',
    });
    const repo = new PostRepository(env.DB);

    const attached = await attachPostTranslation(env, 'source-zh', 'target-en');
    expect(attached.attached).toBe(true);
    expect(attached.groupId).toBe('source-zh');
    expect(attached.target.translationGroupId).toBe('source-zh');
    expect(attached.target.title).toBe('English target');
    expect(attached.target.markdown).toBe('English body');
    expect(attached.target.status).toBe('published');

    const translations = await repo.listGroupTranslations('source-zh');
    expect(translations.map((entry) => entry.locale).sort()).toEqual(['en', 'zh-CN']);

    const repeated = await attachPostTranslation(env, 'source-zh', 'target-en');
    expect(repeated.attached).toBe(false);
  });

  it('rejects self, missing, same-locale, occupied and non-independent targets', async () => {
    const db = new TestD1();
    const env = envFor(db);
    insertPost(db, { id: 'source-zh', slug: 'source', title: '中文原文' });
    insertPost(db, { id: 'target-en', slug: 'target-en', title: 'English', locale: 'en' });
    insertPost(db, { id: 'other-en', slug: 'other-en', title: 'Other English', locale: 'en' });
    insertPost(db, { id: 'same-zh', slug: 'same-zh', title: '另一篇中文' });
    insertPost(db, {
      id: 'linked-a',
      slug: 'linked-a',
      title: 'Linked A',
      locale: 'ja',
      translationGroupId: 'linked-group',
    });
    insertPost(db, {
      id: 'linked-b',
      slug: 'linked-b',
      title: 'Linked B',
      locale: 'en',
      translationGroupId: 'linked-group',
    });

    await expect(attachPostTranslation(env, 'source-zh', 'source-zh')).rejects.toMatchObject({
      code: 'TRANSLATION_ATTACH_SELF',
    });
    await expect(attachPostTranslation(env, 'source-zh', 'missing')).rejects.toMatchObject({
      code: 'TRANSLATION_TARGET_NOT_FOUND',
    });
    await expect(attachPostTranslation(env, 'missing', 'target-en')).rejects.toMatchObject({
      code: 'TRANSLATION_SOURCE_NOT_FOUND',
    });
    await expect(attachPostTranslation(env, 'source-zh', 'same-zh')).rejects.toMatchObject({
      code: 'TRANSLATION_ATTACH_SAME_LOCALE',
    });
    await expect(attachPostTranslation(env, 'source-zh', 'linked-a')).rejects.toMatchObject({
      code: 'TRANSLATION_ATTACH_TARGET_LINKED',
    });

    await attachPostTranslation(env, 'source-zh', 'target-en');
    await expect(attachPostTranslation(env, 'source-zh', 'other-en')).rejects.toMatchObject({
      code: 'TRANSLATION_ATTACH_LOCALE_OCCUPIED',
    });
  });

  it('links independent pages and keeps published state intact', async () => {
    const db = new TestD1();
    const env = envFor(db);
    const pages = new PageRepository(env.DB);
    const source = await pages.createDraft({
      authorId: null,
      title: '关于',
      slug: 'about-source',
      locale: 'zh-CN',
      schema: defaultPageSchema('关于'),
    });
    const target = await pages.createDraft({
      authorId: null,
      title: 'About',
      slug: 'about-target',
      locale: 'en',
      schema: defaultPageSchema('About'),
    });
    await pages.publish(target.id);

    const attached = await attachPageTranslation(env, source.id, target.id);
    expect(attached.attached).toBe(true);
    expect(attached.target.translationGroupId).toBe(source.id);
    expect(attached.target.status).toBe('published');
    const group = await pages.listGroupTranslations(source.id);
    expect(group.map((entry) => entry.locale).sort()).toEqual(['en', 'zh-CN']);
    expect(group.find((entry) => entry.locale === 'en')?.title).toBe('About');
    expect((await attachPageTranslation(env, source.id, target.id)).attached).toBe(false);
  });
});
