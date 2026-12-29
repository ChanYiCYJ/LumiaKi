import { describe, expect, it } from 'vitest';

import { resolvePublishedArticle } from '@/server/blog/public-detail';
import {
  getPublishedPostBySlug,
  getFeaturedPosts,
  listCategoryCounts,
  listPublishedPosts,
  listTagCounts,
} from '@/server/blog/repository';
import { PostRepository } from '@/server/db/post-repository';
import { TranslationJobRepository } from '@/server/db/translation-job-repository';
import { AiCoreError } from '@/ai/providers/provider-interface';
import {
  enqueueAutoPostTranslations,
  enqueuePostTranslationJob,
} from '@/server/services/translation-job-service';
import { NOW, TestD1, insertCategory, insertPost, insertTag } from './helpers/sqlite-d1';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function addProvider(db: TestD1) {
  const now = NOW;
  db.database
    .prepare(
      `INSERT INTO model_providers
        (id, name, kind, base_url, secret_name, enabled, is_builtin, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?)`,
    )
    .run('local-test', 'Local Test Upstream', 'openai-compatible', 'https://example.com/v1', 'CUSTOM_OPENAI_API_KEY', now, now);
  db.database
    .prepare(
      `INSERT INTO model_configs
        (id, provider_id, model_id, label, context_window, max_output_tokens, default_temperature,
         supports_streaming, supports_tools, supports_vision, enabled, created_at, updated_at)
       VALUES (?, 'local-test', ?, ?, 128000, 4096, 0.2, 1, 1, 0, 1, ?, ?)`,
    )
    .run('mc-test', 'lumia-test-model', 'Lumia Test Model', now, now);
}

function envFor(db: TestD1, secret = true): Cloudflare.Env {
  return {
    DB: asD1(db),
    ...(secret ? { CUSTOM_OPENAI_API_KEY: 'local-test-key' } : {}),
  } as unknown as Cloudflare.Env;
}

function originalPost(db: TestD1, id = 'src-1') {
  insertCategory(db, 'cat-1', 'engineering', '工程');
  insertTag(db, 'tag-1', 'ai', 'AI 标签');
  insertPost(db, {
    id,
    slug: 'hello',
    title: '中文原文',
    excerpt: '中文摘要',
    categoryId: 'cat-1',
    tags: ['tag-1'],
    publishedAt: '2026-07-20T08:00:00.000Z',
    featured: true,
    bodyText: '中文正文',
  });
}

describe('cross-language public fallback', () => {
  it('shows the original post on every locale list, archive, search, category and tag surface', async () => {
    const db = new TestD1();
    originalPost(db);
    const d1 = asD1(db);

    for (const locale of ['zh-CN', 'en', 'ja'] as const) {
      const list = await listPublishedPosts(d1, { locale, pageSize: 20 }, NOW);
      expect(list.items.map((item) => item.id)).toEqual(['src-1']);

      const featured = await getFeaturedPosts(d1, 5, NOW, locale);
      expect(featured.map((item) => item.id)).toEqual(['src-1']);

      const search = await listPublishedPosts(
        d1,
        { locale, query: '中文正文', pageSize: 20 },
        NOW,
      );
      expect(search.items.map((item) => item.id)).toEqual(['src-1']);

      const categories = await listCategoryCounts(d1, NOW, locale);
      expect(categories.map((item) => item.post_count)).toEqual([1]);

      const tags = await listTagCounts(d1, NOW, locale);
      expect(tags.map((item) => item.post_count)).toEqual([1]);
    }
  });

  it('keeps the requested locale names for category/tag labels on fallback content', async () => {
    const db = new TestD1();
    originalPost(db);
    db.database
      .prepare(
        'INSERT INTO category_translations (category_id, locale, name, description, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('cat-1', 'en', 'Engineering', 'EN category', NOW);
    db.database
      .prepare(
        'INSERT INTO tag_translations (tag_id, locale, name, updated_at) VALUES (?, ?, ?, ?)',
      )
      .run('tag-1', 'en', 'AI Tag', NOW);
    const d1 = asD1(db);
    const list = await listPublishedPosts(d1, { locale: 'en', pageSize: 20 }, NOW);
    expect(list.items[0]?.title).toBe('中文原文');
    expect(list.items[0]?.category?.name).toBe('Engineering');
    expect(list.items[0]?.tags[0]?.name).toBe('AI Tag');
  });

  it('falls back to the original on detail and never exposes a stale AI translation', async () => {
    const db = new TestD1();
    originalPost(db);
    insertPost(db, {
      id: 'src-en',
      slug: 'hello-en',
      title: 'English translation',
      locale: 'en',
      publishedAt: '2026-07-21T08:00:00.000Z',
      translationGroupId: 'src-1',
      aiTranslation: {
        sourceLocale: 'zh-CN',
        sourcePostId: 'src-1',
        sourceRevisionId: 'old-source-revision',
      },
    });
    const d1 = asD1(db);

    // The English row was generated from an older source revision, so the
    // English detail and list both fall back to the original.
    expect(await getPublishedPostBySlug(d1, 'hello-en', NOW, 'en')).toBeNull();
    const enList = await listPublishedPosts(d1, { locale: 'en', pageSize: 20 }, NOW);
    expect(enList.items.map((item) => item.id)).toEqual(['src-1']);
    const staleFallback = await resolvePublishedArticle(d1, 'hello-en', 'en', NOW);
    expect(staleFallback?.fallback).toBe(true);
    expect(staleFallback?.contentLocale).toBe('zh-CN');
    expect(staleFallback?.article.title).toBe('中文原文');
    expect(staleFallback?.redirectSlug).toBe('hello');

    // Recording the current original revision makes the translation fresh.
    db.database
      .prepare('UPDATE post_revisions SET metadata_json = ? WHERE id = ?')
      .run(
        JSON.stringify({
          excerpt: 'English excerpt',
          aiTranslation: {
            sourceLocale: 'zh-CN',
            sourcePostId: 'src-1',
            sourceRevisionId: 'src-1-rev-1',
          },
        }),
        'src-en-rev-1',
      );
    const enListFresh = await listPublishedPosts(d1, { locale: 'en', pageSize: 20 }, NOW);
    expect(enListFresh.items.map((item) => item.id)).toEqual(['src-en']);
    const fresh = await resolvePublishedArticle(d1, 'hello', 'en', NOW);
    expect(fresh?.fallback).toBe(false);
    expect(fresh?.contentLocale).toBe('en');
    expect(fresh?.article.title).toBe('English translation');
    expect(fresh?.redirectSlug).toBe('hello-en');
  });
});

describe('translation jobs', () => {
  it('is idempotent for active jobs, claims once, and allows a new job after completion', async () => {
    const db = new TestD1();
    const jobs = new TranslationJobRepository(asD1(db));
    const input = {
      sourcePostId: 'src-1',
      translationGroupId: 'src-1',
      sourceLocale: 'zh-CN' as const,
      sourceRevisionId: 'rev-1',
      targetLocale: 'en' as const,
      trigger: 'manual' as const,
      providerId: 'local-test',
      modelId: 'lumia-test-model',
      optimize: true,
      useSearch: false,
      instructions: null,
      actorId: null,
    };
    const first = await jobs.create(input);
    expect(first.created).toBe(true);
    const duplicate = await jobs.create(input);
    expect(duplicate.created).toBe(false);
    expect(duplicate.job.id).toBe(first.job.id);

    expect(await jobs.claim(first.job.id)).toBe(true);
    expect(await jobs.claim(first.job.id)).toBe(false);
    await jobs.complete(first.job.id, 'target-1', 'target-rev-1', 'local-test', 'lumia-test-model');
    const completed = await jobs.getById(first.job.id);
    expect(completed?.status).toBe('completed');
    expect(completed?.targetPostId).toBe('target-1');

    const retry = await jobs.create(input);
    expect(retry.created).toBe(true);
    expect(retry.job.id).not.toBe(first.job.id);
  });

  it('refuses to enqueue automatic or manual work when no AI model/key is configured', async () => {
    const db = new TestD1();
    originalPost(db);
    const env = envFor(db, false);
    expect(await enqueueAutoPostTranslations(env, 'src-1', null)).toEqual([]);

    let caught: unknown;
    try {
      await enqueuePostTranslationJob(env, {
        sourcePostId: 'src-1',
        targetLocale: 'en',
        trigger: 'manual',
        actorId: null,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AiCoreError);
    expect((caught as AiCoreError).code).toBe('MODEL_NOT_CONFIGURED');
    expect(
      db.database.prepare('SELECT COUNT(*) AS n FROM translation_jobs').get() as { n: number },
    ).toMatchObject({ n: 0 });
  });

  it('enqueues first translations after publish and skips manual translations', async () => {
    const db = new TestD1();
    originalPost(db);
    addProvider(db);
    insertPost(db, {
      id: 'src-en-manual',
      slug: 'hello-en',
      title: 'Manual English',
      locale: 'en',
      publishedAt: '2026-07-21T08:00:00.000Z',
      translationGroupId: 'src-1',
    });
    const env = envFor(db);
    const queued = await enqueueAutoPostTranslations(env, 'src-1', null);
    // English already exists as a human-maintained translation and is left
    // alone; Japanese has no row and gets a first translation job.
    expect(queued.map((job) => job.targetLocale)).toEqual(['ja']);
    expect(queued[0]?.trigger).toBe('source_published');
    expect(queued[0]?.sourceRevisionId).toBe('src-1-rev-1');
    expect(queued[0]?.providerId).toBe('local-test');
    expect(queued[0]?.modelId).toBe('lumia-test-model');
    expect(queued[0]?.targetPostId).toBeNull();
  });

  it('enqueues a refresh for an AI translation generated from an older source revision', async () => {
    const db = new TestD1();
    originalPost(db);
    addProvider(db);
    insertPost(db, {
      id: 'src-en-old',
      slug: 'hello-en',
      title: 'Old English',
      locale: 'en',
      publishedAt: '2026-07-21T08:00:00.000Z',
      translationGroupId: 'src-1',
      aiTranslation: {
        sourceLocale: 'zh-CN',
        sourcePostId: 'src-1',
        sourceRevisionId: 'an-older-revision',
      },
    });
    const env = envFor(db);
    const queued = await enqueueAutoPostTranslations(env, 'src-1', null);
    expect(queued.map((job) => job.targetLocale).sort()).toEqual(['en', 'ja']);
  });

  it('never targets the original locale and never writes to the original row', async () => {
    const db = new TestD1();
    originalPost(db);
    addProvider(db);
    const env = envFor(db);
    await expect(
      enqueuePostTranslationJob(env, {
        sourcePostId: 'src-1',
        targetLocale: 'zh-CN',
        trigger: 'manual',
        actorId: null,
      }),
    ).rejects.toMatchObject({ code: 'TRANSLATION_TARGET_IS_SOURCE' });
    const jobs = await new TranslationJobRepository(asD1(db)).listForGroup('src-1');
    expect(jobs).toHaveLength(0);
    const repo = new PostRepository(asD1(db));
    const source = await repo.getCurrentById('src-1');
    expect(source?.currentRevisionId).toBe('src-1-rev-1');
  });
});
