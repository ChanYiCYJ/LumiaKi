import { describe, expect, it } from 'vitest';

import type { DocumentCodecPort, PageSchemaDocument } from '@/ai/types/tool';
import { PageRepository } from '@/server/db/page-repository';
import { PageService } from '@/server/services/page-service';
import { resolvePublishedArticle } from '@/server/blog/public-detail';
import { PostRepository } from '@/server/db/post-repository';
import { TaxonomyRepository } from '@/server/db/taxonomy-repository';
import {
  getFeaturedPosts,
  getPublishedPostBySlug,
  getPublishedTranslationsForGroup,
  getPublishedTranslationsForPost,
  listCategoryCounts,
  listPublishedPosts,
  listPublishedTranslationRows,
  listTagCounts,
} from '@/server/blog/repository';
import { NOW, TestD1, insertCategory, insertPost, insertTag } from './helpers/sqlite-d1';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

const pageSchema = (title: string, text = 'Module') =>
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

function seededDb() {
  const db = new TestD1();
  insertCategory(db, 'cat-eng', 'engineering', '工程', '中文分类描述');
  insertTag(db, 'tag-astro', 'astro', 'Astro 中文');
  insertTag(db, 'tag-ai', 'ai', 'AI');
  insertPost(db, {
    id: 'p-zh',
    slug: 'hello',
    title: '你好，世界',
    excerpt: '中文摘要',
    categoryId: 'cat-eng',
    tags: ['tag-astro', 'tag-ai'],
    publishedAt: '2026-07-20T08:00:00.000Z',
    featured: true,
    bodyText: '中文正文 静态渲染',
    translationGroupId: 'grp-1',
  });
  insertPost(db, {
    id: 'p-en',
    slug: 'hello',
    title: 'Hello, world',
    excerpt: 'English excerpt',
    locale: 'en',
    categoryId: 'cat-eng',
    tags: ['tag-astro', 'tag-ai'],
    publishedAt: '2026-07-21T08:00:00.000Z',
    featured: true,
    bodyText: 'English body static render',
    translationGroupId: 'grp-1',
    currentRevisionIsDraft: true,
  });
  insertPost(db, {
    id: 'p-ja',
    slug: 'hello-ja',
    title: 'こんにちは世界',
    excerpt: '日本語の要約',
    locale: 'ja',
    categoryId: 'cat-eng',
    tags: ['tag-astro', 'tag-ai'],
    publishedAt: '2026-07-22T08:00:00.000Z',
    bodyText: '日本語の本文',
    translationGroupId: 'grp-1',
  });
  insertPost(db, {
    id: 'p-en-draft',
    slug: 'draft-en',
    title: 'Draft translation',
    locale: 'en',
    status: 'draft',
    publishedAt: null,
    bodyText: 'Draft body',
    // A separate translation group: the unique (group, locale) constraint
    // keeps one persisted row per language, while drafts stay unlisted.
    translationGroupId: 'grp-1-draft',
  });
  return db;
}

describe('localized public post queries', () => {
  it('reads only the requested locale and keeps published revision semantics', async () => {
    const db = seededDb();
    const d1 = asD1(db);
    const repo = new TaxonomyRepository(d1);
    await repo.updateCategory('cat-eng', {
      name: '工程',
      translations: {
        en: { name: 'Engineering', description: 'EN category description' },
        ja: { name: 'エンジニアリング' },
      },
    });
    await repo.updateTag('tag-astro', {
      name: 'Astro 中文',
      translations: { en: { name: 'Astro EN' }, ja: { name: 'アストロ' } },
    });

    const defaultList = await listPublishedPosts(d1, { pageSize: 20 }, NOW);
    expect(defaultList.items.map((post) => post.id)).toEqual(['p-zh']);

    const enList = await listPublishedPosts(d1, { locale: 'en', pageSize: 20 }, NOW);
    expect(enList.items.map((post) => post.id)).toEqual(['p-en']);
    const enPost = enList.items[0]!;
    expect(enPost.title).toBe('Hello, world');
    expect(enPost.category?.name).toBe('Engineering');
    expect(enPost.tags.map((tag) => tag.name).sort()).toEqual(['AI', 'Astro EN']);
    // The draft translation must not leak into the English list.
    expect(enList.items.some((post) => post.id === 'p-en-draft')).toBe(false);

    const jaList = await listPublishedPosts(d1, { locale: 'ja', pageSize: 20 }, NOW);
    expect(jaList.items.map((post) => post.id)).toEqual(['p-ja']);
    expect(jaList.items[0]?.category?.name).toBe('エンジニアリング');
    expect(jaList.items[0]?.tags.map((tag) => tag.name).sort()).toEqual(['AI', 'アストロ']);

    // Same slug resolves per locale and uses the published revision only.
    const enArticle = await getPublishedPostBySlug(d1, 'hello', NOW, 'en');
    expect(enArticle?.title).toBe('Hello, world');
    expect(enArticle?.content_json).not.toContain('草稿');
    const zhArticle = await getPublishedPostBySlug(d1, 'hello', NOW);
    expect(zhArticle?.title).toBe('你好，世界');
    expect(await getPublishedPostBySlug(d1, 'hello', NOW, 'ja')).toBeNull();

    const enFeatured = await getFeaturedPosts(d1, 5, NOW, 'en');
    expect(enFeatured.map((post) => post.id)).toEqual(['p-en']);
    expect((await getFeaturedPosts(d1, 5, NOW)).map((post) => post.id)).toEqual(['p-zh']);
    expect((await getFeaturedPosts(d1, 5, NOW, 'ja')).map((post) => post.id)).toEqual([]);
  });

  it('localizes category and tag counts, search and fallback names', async () => {
    const db = seededDb();
    const d1 = asD1(db);
    // Only the category has translations; tags fall back to their base names.
    db.database
      .prepare(
        'INSERT INTO category_translations (category_id, locale, name, description, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('cat-eng', 'en', 'Engineering', 'EN category description', NOW);

    const enCategories = await listCategoryCounts(d1, NOW, 'en');
    expect(enCategories).toEqual([
      {
        id: 'cat-eng',
        slug: 'engineering',
        name: 'Engineering',
        description: 'EN category description',
        post_count: 1,
      },
    ]);
    const zhCategories = await listCategoryCounts(d1, NOW);
    expect(zhCategories[0]).toMatchObject({ name: '工程', description: '中文分类描述', post_count: 1 });

    const enTags = await listTagCounts(d1, NOW, 'en');
    expect(enTags.map((tag) => ({ slug: tag.slug, name: tag.name }))).toEqual([
      { slug: 'ai', name: 'AI' },
      { slug: 'astro', name: 'Astro 中文' },
    ]);

    const byLocalizedCategory = await listPublishedPosts(
      d1,
      { locale: 'en', query: 'Engineering', pageSize: 20 },
      NOW,
    );
    expect(byLocalizedCategory.items.map((post) => post.id)).toEqual(['p-en']);
    // Default-locale search must not accidentally match the English translation table.
    const zhSearchForEnglish = await listPublishedPosts(
      d1,
      { query: 'Engineering', pageSize: 20 },
      NOW,
    );
    expect(zhSearchForEnglish.items).toEqual([]);
  });

  it('exposes published translation rows per group for alternates and sitemaps', async () => {
    const db = seededDb();
    const d1 = asD1(db);

    const group = await getPublishedTranslationsForGroup(d1, 'grp-1', NOW);
    expect(group.map((row) => [row.locale, row.slug]).sort()).toEqual(
      [
        ['en', 'hello'],
        ['ja', 'hello-ja'],
        ['zh-CN', 'hello'],
      ].sort(),
    );
    const forPost = await getPublishedTranslationsForPost(d1, 'p-en', NOW);
    expect(forPost.map((row) => row.locale).sort()).toEqual(['en', 'ja', 'zh-CN']);

    const allRows = await listPublishedTranslationRows(d1, NOW);
    expect(allRows.filter((row) => row.translation_group_id === 'grp-1')).toHaveLength(3);
    // A draft translation without a published revision is never listed.
    expect(allRows.some((row) => row.slug === 'draft-en')).toBe(false);
  });
});

describe('public detail locale fallback', () => {
  it('redirects to a published translation slug or falls back to the source post', async () => {
    const db = seededDb();
    const d1 = asD1(db);

    // Requested Japanese, but the Japanese translation lives at another slug.
    const redirected = await resolvePublishedArticle(d1, 'hello', 'ja', NOW);
    expect(redirected?.redirectSlug).toBe('hello-ja');
    expect(redirected?.fallback).toBe(false);
    expect(redirected?.article.title).toBe('こんにちは世界');

    // Requested English from the Japanese slug redirects back to the English slug.
    const backToEn = await resolvePublishedArticle(d1, 'hello-ja', 'en', NOW);
    expect(backToEn?.redirectSlug).toBe('hello');
    expect(backToEn?.article.title).toBe('Hello, world');

    // No Japanese translation: serve the source article in fallback mode.
    insertPost(db, {
      id: 'p-only-zh',
      slug: 'only-zh',
      title: '只有中文',
      bodyText: '只有中文正文',
      translationGroupId: 'grp-only-zh',
    });
    const fallback = await resolvePublishedArticle(d1, 'only-zh', 'ja', NOW);
    expect(fallback?.fallback).toBe(true);
    expect(fallback?.contentLocale).toBe('zh-CN');
    expect(fallback?.redirectSlug).toBeNull();
    expect(fallback?.article.title).toBe('只有中文');
    expect(fallback?.translations.map((row) => row.locale)).toEqual(['zh-CN']);

    // A draft translation is never chosen as target or source.
    insertPost(db, {
      id: 'p-draft-target',
      slug: 'draft-target',
      title: '草稿译文',
      locale: 'en',
      status: 'draft',
      publishedAt: null,
      bodyText: 'Draft body',
      translationGroupId: 'grp-only-zh',
    });
    const stillFallback = await resolvePublishedArticle(d1, 'only-zh', 'en', NOW);
    expect(stillFallback?.fallback).toBe(true);
    expect(stillFallback?.contentLocale).toBe('zh-CN');
    expect(stillFallback?.article.title).toBe('只有中文');
    expect(stillFallback?.translations.map((row) => row.locale)).toEqual(['zh-CN']);
    expect(await resolvePublishedArticle(d1, 'draft-target', 'ja', NOW)).toBeNull();

    // Scheduled (future) posts stay hidden from fallback lookup.
    insertPost(db, {
      id: 'p-future',
      slug: 'future-fallback',
      title: '尚未发布',
      publishedAt: '2027-01-01T00:00:00.000Z',
      bodyText: '未来正文',
      translationGroupId: 'grp-future',
    });
    expect(await resolvePublishedArticle(d1, 'future-fallback', 'en', NOW)).toBeNull();
  });

  it('marks AI-translated versions with their source locale', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    insertPost(db, {
      id: 'p-ai-en',
      slug: 'ai-version',
      title: 'AI version',
      locale: 'en',
      bodyText: 'AI translated body',
      translationGroupId: 'grp-ai',
      aiTranslation: {
        sourcePostId: 'p-ai-zh',
        sourceLocale: 'zh-CN',
        providerId: 'deepseek',
        modelId: 'deepseek-chat',
        translatedAt: '2026-07-01T00:00:00.000Z',
      },
    });
    insertPost(db, {
      id: 'p-manual-en',
      slug: 'manual-version',
      title: 'Manual version',
      locale: 'en',
      bodyText: 'Manual body',
      translationGroupId: 'grp-manual',
    });

    const ai = await resolvePublishedArticle(d1, 'ai-version', 'en', NOW);
    expect(ai?.article.aiTranslation).toEqual({
      sourcePostId: 'p-ai-zh',
      sourceLocale: 'zh-CN',
      providerId: 'deepseek',
      modelId: 'deepseek-chat',
      translatedAt: '2026-07-01T00:00:00.000Z',
    });

    const manual = await resolvePublishedArticle(d1, 'manual-version', 'en', NOW);
    expect(manual?.article.aiTranslation).toBeNull();
  });

  it('resolves published pages with redirects, fallback and published-only translations', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const repo = new PageRepository(d1);
    const service = new PageService(repo, {} as DocumentCodecPort);

    const source = await repo.createDraft({
      authorId: null,
      title: '指南',
      slug: 'guide',
      schema: pageSchema('指南', '中文正文'),
    });
    const jaDraft = await repo.createTranslation(source.id, 'ja', null);
    const enDraft = await repo.createTranslation(source.id, 'en', null);
    await repo.publish(source.id);
    await repo.publish(jaDraft!.record.id);
    await repo.updateSlug(jaDraft!.record.id, 'guide-ja');

    // English translation is still a draft, so English falls back to Chinese.
    const fallback = await service.resolvePublishedPage('guide', 'en');
    expect(fallback?.fallbackLocale).toBe('zh-CN');
    expect(fallback?.redirectSlug).toBeNull();
    expect(fallback?.page.id).toBe(source.id);
    expect(fallback?.translations.map((row) => row.locale).sort()).toEqual(['ja', 'zh-CN']);

    // Japanese exists under another slug -> redirect target.
    const redirect = await service.resolvePublishedPage('guide', 'ja');
    expect(redirect?.redirectSlug).toBe('guide-ja');
    expect(redirect?.fallbackLocale).toBeNull();
    expect(redirect?.page.id).toBe(jaDraft!.record.id);

    // Draft pages are hidden from cross-locale lookup.
    expect(await service.resolvePublishedPage('guide', 'en').then((r) => r?.page.id)).toBe(source.id);
    expect(await repo.getPublishedBySlugAnyLocale('guide', 'en')).not.toBeNull();
    const missing = await service.resolvePublishedPage('missing', 'ja');
    expect(missing).toBeNull();

    // Publish English and confirm exact locale lookup wins.
    await repo.publish(enDraft!.record.id);
    const exact = await service.resolvePublishedPage('guide', 'en');
    expect(exact?.fallbackLocale).toBeNull();
    expect(exact?.redirectSlug).toBeNull();
    expect(exact?.page.id).toBe(enDraft!.record.id);
  });
});

describe('post translation drafts', () => {
  it('creates an independent draft copy once and allocates a free slug on conflict', async () => {
    const db = new TestD1();
    insertCategory(db, 'cat-eng', 'engineering', '工程');
    insertTag(db, 'tag-astro', 'astro', 'Astro');
    insertPost(db, {
      id: 'p-source',
      slug: 'guide',
      title: '指南',
      status: 'draft',
      publishedAt: null,
      categoryId: 'cat-eng',
      tags: ['tag-astro'],
      bodyText: '指南正文',
    });
    insertPost(db, {
      id: 'p-conflict-source',
      slug: 'contact',
      title: '联系',
      bodyText: '联系正文',
    });
    insertPost(db, {
      id: 'p-existing-en',
      slug: 'contact',
      title: 'Existing contact',
      locale: 'en',
      translationGroupId: 'grp-other',
      bodyText: 'Other group',
    });
    const d1 = asD1(db);
    const repo = new PostRepository(d1);

    const first = await repo.createTranslation('p-source', 'en', null);
    expect(first?.created).toBe(true);
    const translated = first!.record;
    expect(translated.locale).toBe('en');
    expect(translated.status).toBe('draft');
    expect(translated.publishedRevisionId).toBeNull();
    expect(translated.slug).toBe('guide');
    expect(translated.translationGroupId).toBe('p-source');
    expect(translated.title).toBe('指南');
    expect(translated.markdown).toBe('指南正文');
    expect(await repo.getTaxonomy(translated.id)).toEqual({
      category: { id: 'cat-eng', name: '工程', slug: 'engineering' },
      tags: [{ id: 'tag-astro', name: 'Astro', slug: 'astro' }],
    });

    const repeated = await repo.createTranslation('p-source', 'en', null);
    expect(repeated?.created).toBe(false);
    expect(repeated?.record.id).toBe(translated.id);
    const sameLocale = await repo.createTranslation('p-source', 'zh-CN', null);
    expect(sameLocale?.created).toBe(false);
    expect(sameLocale?.record.id).toBe('p-source');
    expect(await repo.createTranslation('missing', 'en', null)).toBeNull();

    const translations = await repo.listGroupTranslations('p-source');
    expect(
      translations
        .map((row) => ({ id: row.id, locale: row.locale, group: row.localeGroupId }))
        .sort((a, b) => a.locale.localeCompare(b.locale)),
    ).toEqual([
      { id: translated.id, locale: 'en', group: 'p-source' },
      { id: 'p-source', locale: 'zh-CN', group: 'p-source' },
    ]);

    const conflict = await repo.createTranslation('p-conflict-source', 'en', null);
    expect(conflict?.created).toBe(true);
    expect(conflict?.record.slug).toBe('contact-2');
    expect(conflict?.record.translationGroupId).toBe('p-conflict-source');

    // The translation stays hidden from the public site until published.
    expect(await getPublishedPostBySlug(d1, 'guide', NOW, 'en')).toBeNull();
    await repo.publish(translated.id);
    const futureNow = '2099-01-01T00:00:00.000Z';
    const published = await getPublishedPostBySlug(d1, 'guide', futureNow, 'en');
    expect(published?.title).toBe('指南');
    // Publishing the translation does not publish the draft source or other locales.
    expect(await getPublishedPostBySlug(d1, 'guide', futureNow, 'zh-CN')).toBeNull();

    const adminEn = await repo.listAdmin({ locale: 'en', pageSize: 20 });
    expect(adminEn.items.map((item) => item.id).sort()).toEqual(
      [translated.id, 'p-existing-en', conflict!.record.id].sort(),
    );
    expect(adminEn.items.every((item) => item.locale === 'en')).toBe(true);
  });
});

describe('page translations', () => {
  it('creates locale-scoped pages and copies a draft translation with slug handling', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const repo = new PageRepository(d1);

    const source = await repo.createDraft({
      authorId: null,
      title: '指南',
      slug: 'guide',
      schema: pageSchema('指南', '正文'),
    });
    expect(source.locale).toBe('zh-CN');
    expect(source.translationGroupId).toBe(source.id);
    // The same slug can be reused in another locale.
    const otherLocale = await repo.createDraft({
      authorId: null,
      title: 'About',
      slug: 'guide',
      locale: 'en',
      schema: pageSchema('About'),
    });
    expect(otherLocale.slug).toBe('guide');
    expect(otherLocale.locale).toBe('en');
    expect((await repo.getCurrentBySlug('guide', 'en'))?.id).toBe(otherLocale.id);
    expect((await repo.getCurrentBySlug('guide'))?.id).toBe(source.id);

    // Same-locale collision still gets a unique suffix.
    const duplicate = await repo.createDraft({
      authorId: null,
      title: 'Another guide',
      slug: 'guide',
      schema: pageSchema('Another guide'),
    });
    expect(duplicate.slug).toBe('guide-2');

    const translation = await repo.createTranslation(source.id, 'ja', null);
    expect(translation?.created).toBe(true);
    const jaPage = translation!.record;
    expect(jaPage.locale).toBe('ja');
    expect(jaPage.status).toBe('draft');
    expect(jaPage.slug).toBe('guide');
    expect(jaPage.translationGroupId).toBe(source.id);
    expect(jaPage.schema).toEqual(source.schema);
    expect(jaPage.title).toBe('指南');

    const repeated = await repo.createTranslation(source.id, 'ja', null);
    expect(repeated?.created).toBe(false);
    expect(repeated?.record.id).toBe(jaPage.id);
    const sameLocale = await repo.createTranslation(source.id, 'zh-CN', null);
    expect(sameLocale?.created).toBe(false);
    expect(sameLocale?.record.id).toBe(source.id);

    const group = await repo.listGroupTranslations(source.id);
    expect(group.map((row) => [row.locale, row.id, row.slug]).sort()).toEqual(
      [
        ['zh-CN', source.id, 'guide'],
        ['ja', jaPage.id, 'guide'],
      ].sort(),
    );

    // Slug conflict with an existing page in the target locale.
    const conflictSource = await repo.createDraft({
      authorId: null,
      title: 'Contact',
      slug: 'contact',
      schema: pageSchema('Contact'),
    });
    await repo.createDraft({
      authorId: null,
      title: 'Contact EN',
      slug: 'contact',
      locale: 'en',
      schema: pageSchema('Contact EN'),
    });
    const conflict = await repo.createTranslation(conflictSource.id, 'en', null);
    expect(conflict?.created).toBe(true);
    expect(conflict?.record.slug).toBe('contact-2');

    // Published translation rows only include published pages and skip home-modules.
    expect(await repo.getPublishedTranslationsForGroup(source.id)).toEqual([]);
    await repo.publish(source.id);
    await repo.publish(jaPage.id);
    expect((await repo.getPublishedTranslationsForGroup(source.id)).map((row) => row.locale).sort()).toEqual([
      'ja',
      'zh-CN',
    ]);
    expect((await repo.getPublishedBySlug('guide', 'ja'))?.id).toBe(jaPage.id);
    const home = await repo.createDraft({
      authorId: null,
      title: 'Home',
      slug: 'home-modules',
      schema: pageSchema('Home'),
    });
    await repo.publish(home.id);
    const publishedRows = await repo.listPublishedTranslationRows();
    expect(publishedRows.some((row) => row.slug === 'home-modules')).toBe(false);
    expect(publishedRows.filter((row) => row.translation_group_id === source.id)).toHaveLength(2);
    const forPage = await repo.getPublishedTranslationsForPage(source.id);
    expect(forPage.map((row) => row.locale).sort()).toEqual(['ja', 'zh-CN']);
  });
});

describe('taxonomy translations', () => {
  it('saves, updates and clears category and tag translations', async () => {
    const db = new TestD1();
    const repo = new TaxonomyRepository(asD1(db));
    const category = await repo.createCategory({
      name: '工程',
      description: '中文描述',
      translations: {
        en: { name: 'Engineering', description: 'EN description' },
        ja: { name: 'エンジニアリング' },
      },
    });
    expect(category.translations).toEqual({
      en: { name: 'Engineering', description: 'EN description' },
      ja: { name: 'エンジニアリング', description: null },
    });

    const tag = await repo.createTag({
      name: '知识管理',
      translations: { en: { name: 'Knowledge' }, ja: { name: 'ナレッジ' } },
    });
    expect(tag.translations).toEqual({
      en: { name: 'Knowledge' },
      ja: { name: 'ナレッジ' },
    });

    // Partial update merges into existing translation fields.
    const updated = await repo.updateCategory(category.id, {
      name: '工程',
      translations: { en: { description: 'Updated EN description' } },
    });
    expect(updated?.translations).toEqual({
      en: { name: 'Engineering', description: 'Updated EN description' },
      ja: { name: 'エンジニアリング', description: null },
    });

    const updatedTag = await repo.updateTag(tag.id, {
      name: '知识管理',
      translations: { en: { name: '  ' } },
    });
    expect(updatedTag?.translations.en).toBeUndefined();
    expect(updatedTag?.translations.ja).toEqual({ name: 'ナレッジ' });

    const cleared = await repo.updateCategory(category.id, {
      name: '工程',
      translations: { ja: null, en: { name: '', description: null } },
    });
    expect(cleared?.translations).toEqual({});
    const listed = await repo.listCategories();
    expect(listed.find((item) => item.id === category.id)?.translations).toEqual({});
    const listedTags = await repo.listTags();
    expect(listedTags.find((item) => item.id === tag.id)?.translations).toEqual({
      ja: { name: 'ナレッジ' },
    });
  });
});
