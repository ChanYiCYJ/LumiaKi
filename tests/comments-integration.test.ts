import { describe, expect, it } from 'vitest';
import {
  PAGE_SECTION_TYPES,
  pageSchemaDocumentSchema,
  type PageSchemaDocument,
} from '@/ai/generators/schema-generator';
import type { DocumentCodecPort } from '@/ai/types/tool';
import { isGitalkAvailable } from '@/config/gitalk';
import { resolvePublishedArticle } from '@/server/blog/public-detail';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import { pageSchemaToRenderModel } from '@/server/services/page-render';
import { resolvePublicCommentsConfig } from '@/server/services/public-comments';
import { postMetadataInputSchema } from '@/server/validation/content';
import { TestD1, insertPost, NOW } from './helpers/sqlite-d1';

const codec = {
  litexmlToLexical: async () => ({ root: { type: 'root', children: [] } }),
} as unknown as DocumentCodecPort;

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function schemaWith(sections: unknown[]): unknown {
  return { version: 1, title: 'Comments page', sections };
}

describe('Studio comment section schema', () => {
  it('accepts presentation and layout fields but no credentials', () => {
    const parsed = pageSchemaDocumentSchema.parse(
      schemaWith([
        {
          type: 'comments',
          title: 'Join the discussion',
          description: 'Leave a note with your GitHub account.',
          width: 'narrow',
          widthPercent: 72,
          align: 'center',
          background: 'subtle',
          spacing: 'spacious',
          visible: true,
        },
      ]),
    );
    expect(parsed.sections[0]).toMatchObject({
      type: 'comments',
      title: 'Join the discussion',
      width: 'narrow',
      widthPercent: 72,
      align: 'center',
      background: 'subtle',
      spacing: 'spacious',
    });
    expect(PAGE_SECTION_TYPES).toContain('comments');
    expect(() =>
      pageSchemaDocumentSchema.parse(
        schemaWith([{ type: 'comments', clientSecret: 'must-not-be-stored' }]),
      ),
    ).toThrow();
  });

  it('allows at most one comments section per page', () => {
    expect(() =>
      pageSchemaDocumentSchema.parse(schemaWith([{ type: 'comments' }, { type: 'comments' }])),
    ).toThrow(/评论区/);
    const single = pageSchemaDocumentSchema.parse(schemaWith([{ type: 'comments' }]));
    expect(single.sections).toHaveLength(1);
  });

  it('keeps the comments section in the render model', async () => {
    const schema = pageSchemaDocumentSchema.parse(
      schemaWith([{ type: 'comments', title: 'Discussion', width: 'narrow' }]),
    ) as PageSchemaDocument;
    const model = await pageSchemaToRenderModel(schema, codec);
    expect(model.sections).toEqual([
      { type: 'comments', title: 'Discussion', width: 'narrow' },
    ]);
  });
});

describe('public comments configuration', () => {
  const gitalkEnv = {
    GITALK_CLIENT_ID: 'client-id',
    GITALK_CLIENT_SECRET: 'client-secret',
    GITALK_REPO: 'lumia-comments',
    GITALK_OWNER: 'owner',
    SITE_URL: 'https://example.com/',
  };

  it('builds one config for pages from the public URL, title and summary', async () => {
    const db = new TestD1();
    const config = await resolvePublicCommentsConfig(
      { DB: asD1(db), ...gitalkEnv },
      {
        path: '/pages/about',
        title: 'About',
        description: 'About this site',
        locale: 'zh-CN',
        siteName: 'Lumiaki',
        siteUrl: 'https://example.com',
      },
    );
    expect(config).toMatchObject({
      id: 'lumia-pages-about',
      title: 'About · Lumiaki',
      body: 'https://example.com/pages/about\n\nAbout this site',
      clientID: 'client-id',
      repo: 'lumia-comments',
      owner: 'owner',
    });
  });

  it('uses the site name alone for the homepage and respects the stored switch', async () => {
    const db = new TestD1();
    const env = { DB: asD1(db), ...gitalkEnv };
    const home = await resolvePublicCommentsConfig(env, {
      path: '/',
      title: 'Lumiaki',
      description: 'Notes',
      locale: 'en',
      siteUrl: 'https://example.com',
    });
    expect(home?.id).toBe('lumia-home');
    expect(home?.title).toBe('Lumiaki');

    await new SiteSettingsRepository(asD1(db)).setMany({ gitalk: { enabled: false } }, null);
    expect(
      await resolvePublicCommentsConfig(env, {
        path: '/pages/about',
        title: 'About',
        locale: 'zh-CN',
        siteName: 'Lumiaki',
        siteUrl: 'https://example.com',
      }),
    ).toBeNull();
  });

  it('reports availability only when enabled and complete', () => {
    expect(isGitalkAvailable({})).toBe(false);
    expect(isGitalkAvailable(gitalkEnv)).toBe(true);
    expect(isGitalkAvailable(gitalkEnv, { enabled: false })).toBe(false);
    expect(isGitalkAvailable({ GITALK_CLIENT_ID: 'only-id' })).toBe(false);
  });
});

describe('per-article comments flag', () => {
  it('defaults legacy posts to showing comments and reads explicit opt-out', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    insertPost(db, { id: 'legacy', slug: 'legacy', title: 'Legacy' });
    insertPost(db, {
      id: 'opted-out',
      slug: 'opted-out',
      title: 'Opted out',
      commentsEnabled: false,
    });
    insertPost(db, {
      id: 'opted-in',
      slug: 'opted-in',
      title: 'Opted in',
      commentsEnabled: true,
    });

    const [legacy, optedOut, optedIn] = await Promise.all([
      resolvePublishedArticle(d1, 'legacy', 'zh-CN', NOW),
      resolvePublishedArticle(d1, 'opted-out', 'zh-CN', NOW),
      resolvePublishedArticle(d1, 'opted-in', 'zh-CN', NOW),
    ]);
    expect(legacy?.article.commentsEnabled).toBe(true);
    expect(optedOut?.article.commentsEnabled).toBe(false);
    expect(optedIn?.article.commentsEnabled).toBe(true);
  });

  it('validates the metadata flag through the editor API schema', () => {
    expect(postMetadataInputSchema.parse({ commentsEnabled: false })).toEqual({
      commentsEnabled: false,
    });
    expect(() => postMetadataInputSchema.parse({ commentsEnabled: 'false' })).toThrow();
  });
});
