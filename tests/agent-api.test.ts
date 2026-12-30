import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import {
  API_TOKEN_PRESETS,
  API_TOKEN_SCOPE_DEFS,
  API_TOKEN_SCOPE_NAMES,
  LEGACY_IMPORT_SCOPES,
  isApiTokenScope,
} from '@/config/api-token-scopes';
import { ApiTokenRepository } from '@/server/db/api-token-repository';
import { MediaRepository } from '@/server/db/media-repository';
import { PostRepository } from '@/server/db/post-repository';
import { UserRepository } from '@/server/db/user-repository';
import { ContentService } from '@/server/services/content-service';
import {
  ApiTokenService,
  parseApiToken,
  requireApiToken,
} from '@/server/services/api-token-service';
import { sha256Hex } from '@/server/services/crypto';
import { documentFromAgentInput, documentFromMarkdown } from '@/server/services/document-input';
import { MediaService } from '@/server/services/media-service';
import {
  agentPostBatchSchema,
  agentPostCreateSchema,
  agentPostUpdateSchema,
  sanitizeAgentSettingsPatch,
} from '@/server/validation/agent';
import { postUpdateSchema } from '@/server/validation/content';
import {
  defaultPageSchema,
  pageCreateSchema,
  pageUpdateSchema,
  resolvePageCreateSchema,
} from '@/server/validation/page';
import { siteSettingsUpdateSchema } from '@/server/validation/settings';
import { HaklexDocumentCodec } from '@/modules/editor/adapters/document-adapter';
import { GET as getSkillEndpoint } from '@/pages/skills/lumiaki';
import { GET as getLegacySkillEndpoint } from '@/pages/skills/lumia-blog';
import {
  getSkillArtifact,
  ifNoneMatchMatches,
  skillManifest,
} from '@/lib/skill-artifact';

const codec = new HaklexDocumentCodec();
const PASSWORD_ITERATIONS = 1;

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

async function createUser(db: TestD1, role: 'admin' | 'editor' | 'viewer' = 'admin') {
  return new UserRepository(asD1(db)).create({
    email: `${role}@example.com`,
    name: role,
    role,
    passwordHash: 'hash',
    passwordSalt: 'salt',
    passwordIterations: PASSWORD_ITERATIONS,
  });
}

class FakeR2 {
  readonly objects = new Map<string, unknown>();
  readonly deletedKeys: string[] = [];
  failDelete = false;

  async put(key: string, value: ArrayBuffer | Uint8Array): Promise<void> {
    this.objects.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.deletedKeys.push(key);
    if (this.failDelete) throw new Error('R2 unavailable');
    this.objects.delete(key);
  }
}

describe('API token scopes and presets', () => {
  it('publishes unique scopes and complete presets', () => {
    const names = API_TOKEN_SCOPE_DEFS.map((definition) => definition.scope);
    expect(names).toHaveLength(15);
    expect(new Set(names).size).toBe(names.length);
    expect(API_TOKEN_SCOPE_NAMES).toEqual(names);
    expect(names.every((scope) => isApiTokenScope(scope))).toBe(true);
    expect(isApiTokenScope('unknown:scope')).toBe(false);

    const full = API_TOKEN_PRESETS.find((preset) => preset.id === 'full');
    expect(full?.scopes).toEqual(names);
    const obsidian = API_TOKEN_PRESETS.find((preset) => preset.id === 'obsidian');
    expect(obsidian?.scopes).toEqual(LEGACY_IMPORT_SCOPES);
    expect(obsidian?.scopes).toEqual(['posts:write', 'assets:write']);
    const creator = API_TOKEN_PRESETS.find((preset) => preset.id === 'creator');
    expect(creator?.scopes).toEqual([
      'content:read',
      'posts:write',
      'assets:write',
      'taxonomy:write',
    ]);
    expect(creator?.scopes.includes('posts:publish' as never)).toBe(false);
  });
});

describe('ApiTokenService issue and Bearer authentication', () => {
  it('hashes secrets, dedupes scopes, keeps legacy default scopes and authenticates actors', async () => {
    const db = new TestD1();
    const user = await createUser(db);
    const tokens = new ApiTokenRepository(asD1(db));
    const users = new UserRepository(asD1(db));
    const service = new ApiTokenService(tokens, users);

    const issued = await service.issue({
      name: 'Agent',
      createdBy: user.id,
      scopes: ['content:read', 'posts:write', 'content:read'],
    });
    expect(issued.scopes).toEqual(['content:read', 'posts:write']);
    expect(issued.token).toMatch(/^lumi_[a-f0-9]{12}_[a-f0-9]{64}$/);
    expect(issued.expiresAt).toBeNull();
    const parsedIssued = parseApiToken(issued.token);
    expect(parsedIssued).toEqual({ prefix: issued.prefix, secret: expect.stringMatching(/^[a-f0-9]{64}$/) });

    const stored = await tokens.findSecretByPrefix(issued.prefix);
    expect(stored?.tokenHash).toBe(await sha256Hex(parseApiToken(issued.token)!.secret));
    expect(stored?.tokenHash).not.toContain(issued.token);
    expect(stored?.scopes).toEqual(['content:read', 'posts:write']);

    const legacy = await service.issue({ name: 'Legacy', createdBy: user.id });
    expect(legacy.scopes).toEqual(LEGACY_IMPORT_SCOPES);

    const expiring = await service.issue({
      name: 'Expiring',
      createdBy: user.id,
      scopes: ['content:read'],
      expiresInDays: 30,
    });
    expect(expiring.expiresAt).not.toBeNull();
    const remaining = new Date(expiring.expiresAt!).getTime() - Date.now();
    expect(remaining).toBeGreaterThan(29 * 24 * 60 * 60 * 1000);
    expect(remaining).toBeLessThanOrEqual(30 * 24 * 60 * 60 * 1000);

    const authenticated = await service.authenticate(issued.token);
    expect(authenticated?.user.id).toBe(user.id);
    expect(authenticated?.user.role).toBe('admin');
    expect(authenticated?.token.id).toBe(issued.id);
    expect(await service.authenticate(`${issued.token}x`)).toBeNull();
    expect(await service.authenticate('not-a-token')).toBeNull();

    const services = { tokens, users };
    const request = (token: string) =>
      new Request('https://example.com/api/agent/posts', {
        headers: { authorization: `Bearer ${token}` },
      });
    const actor = await requireApiToken(services, request(issued.token), 'content:read');
    expect(actor.tokenId).toBe(issued.id);
    expect(actor.tokenName).toBe('Agent');
    expect(actor.tokenPrefix).toBe(issued.prefix);
    expect(actor.scopes).toEqual(['content:read', 'posts:write']);
    expect(actor.user.id).toBe(user.id);
    await expect(
      requireApiToken(services, request(issued.token), 'posts:publish'),
    ).rejects.toThrow(/缺少 posts:publish 权限/);
    await expect(
      requireApiToken(services, new Request('https://example.com/api/agent/me')),
    ).rejects.toThrow(/缺少 Authorization/);
  });

  it('rejects expired, revoked and viewer-deleted tokens', async () => {
    const db = new TestD1();
    const user = await createUser(db, 'viewer');
    const tokens = new ApiTokenRepository(asD1(db));
    const users = new UserRepository(asD1(db));
    const service = new ApiTokenService(tokens, users);

    const expired = await tokens.create({
      name: 'Expired',
      prefix: 'expired1',
      tokenHash: await sha256Hex('expired-secret'),
      scopes: ['content:read'],
      createdBy: user.id,
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(await service.authenticate(`lumi_${expired.prefix}_expired-secret`)).toBeNull();

    const issued = await service.issue({
      name: 'Revoked',
      createdBy: user.id,
      scopes: ['content:read'],
    });
    expect(await service.revoke(issued.id)).toBe(true);
    expect(await service.revoke(issued.id)).toBe(false);
    expect(await service.authenticate(issued.token)).toBeNull();

    const noCreator = await tokens.create({
      name: 'Orphan',
      prefix: 'orphan01',
      tokenHash: await sha256Hex('orphan-secret'),
      scopes: ['content:read'],
      createdBy: null,
      expiresAt: null,
    });
    expect(await service.authenticate(`lumi_${noCreator.prefix}_orphan-secret`)).toBeNull();
  });

  it('permanently deletes only revoked tokens', async () => {
    const db = new TestD1();
    const user = await createUser(db);
    const tokens = new ApiTokenRepository(asD1(db));
    const users = new UserRepository(asD1(db));
    const service = new ApiTokenService(tokens, users);

    const active = await service.issue({
      name: 'Active',
      createdBy: user.id,
      scopes: ['content:read'],
    });
    expect(await service.deleteRevoked(active.id)).toBe(false);
    expect(await tokens.findById(active.id)).not.toBeNull();
    expect(await service.authenticate(active.token)).not.toBeNull();

    expect(await service.revoke(active.id)).toBe(true);
    expect(await service.deleteRevoked(active.id)).toBe(true);
    expect(await tokens.findById(active.id)).toBeNull();
    expect(await tokens.findSecretByPrefix(active.prefix)).toBeNull();
    expect(await service.deleteRevoked(active.id)).toBe(false);
    expect(await service.authenticate(active.token)).toBeNull();
  });
});

describe('documentFromAgentInput / documentFromMarkdown', () => {
  it('converts Markdown and strips a matching leading H1', async () => {
    const result = await documentFromMarkdown(codec, '# Hello\n\nBody **bold**', {
      title: 'Hello',
    });
    expect(result.warnings).toEqual([]);
    expect(result.document.litexml).toContain('Body');
    expect(result.document.litexml).not.toContain('<h1>Hello</h1>');
    expect(result.document.markdown).toContain('Body');
  });

  it('keeps a leading H1 when it does not match the title and reports missing embeds', async () => {
    const result = await documentFromMarkdown(codec, '# Other\n\n![[missing.png]]', {
      title: 'Hello',
    });
    expect(result.document.litexml).toContain('<h1>Other</h1>');
    expect(result.warnings.some((warning) => warning.code === 'image_missing')).toBe(true);
    expect(result.document.litexml).toContain('附件缺失');
  });

  it('accepts exactly one body format and enforces allowEmpty', async () => {
    const markdown = await documentFromAgentInput(
      codec,
      { markdown: 'Agent body' },
      { title: 'Agent' },
    );
    expect(markdown.document.litexml).toContain('Agent body');

    const litexml = await documentFromAgentInput(codec, {
      litexml: '<doc><p>Hello</p></doc>',
    });
    expect(litexml.document.markdown).toContain('Hello');

    const empty = await documentFromAgentInput(codec, {}, { allowEmpty: true });
    expect(empty.document.litexml).toBe('<doc><p></p></doc>');

    await expect(documentFromAgentInput(codec, {})).rejects.toThrow(/必须提供/);
    await expect(
      documentFromAgentInput(codec, { markdown: 'x', litexml: '<doc><p>x</p></doc>' }),
    ).rejects.toThrow(/只能提供一种/);
    await expect(
      documentFromAgentInput(codec, { lexicalState: { notRoot: true } }),
    ).rejects.toThrow(/lexicalState/);
  });
});

describe('Agent update helpers', () => {
  it('updates post slugs with unique allocation and no-op on the same slug', async () => {
    const db = new TestD1();
    const user = await createUser(db);
    const posts = new PostRepository(asD1(db));
    const service = new ContentService(posts);
    const { document } = await documentFromMarkdown(codec, 'Body');
    const first = await service.createPostDraft({
      title: 'First',
      slug: 'shared',
      document,
      metadata: {},
      actorId: user.id,
    });
    const second = await service.createPostDraft({
      title: 'Second',
      slug: 'other',
      document,
      metadata: {},
      actorId: user.id,
    });

    const collided = await service.updatePostSlug(second.id, 'shared');
    expect(collided?.slug).toBe('shared-2');
    const unchanged = await service.updatePostSlug(first.id, 'shared');
    expect(unchanged?.slug).toBe('shared');
    const renamed = await service.updatePostSlug(first.id, 'new-alpha');
    expect(renamed?.slug).toBe('new-alpha');
    expect(await service.updatePostSlug('missing-post', 'whatever')).toBeNull();
  });

  it('updates media alt text and deletes DB rows before best-effort R2 cleanup', async () => {
    const db = new TestD1();
    const user = await createUser(db);
    const r2 = new FakeR2();
    const repo = new MediaRepository(asD1(db));
    const env = { MEDIA: r2 } as unknown as Cloudflare.Env;
    const service = new MediaService(repo, env);
    const tinyPng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1,
    ]);
    const media = await service.upload({
      file: new File([tinyPng], 'cover.png', { type: 'image/png' }),
      uploadedBy: user.id,
    });
    const row = await repo.getById(media.id);
    expect(row).not.toBeNull();

    const updated = await service.updateAltText(media.id, '  Cover alt  ');
    expect(updated?.altText).toBe('Cover alt');
    const cleared = await service.updateAltText(media.id, '   ');
    expect(cleared?.altText).toBeNull();
    expect(await service.updateAltText('missing-media', 'x')).toBeNull();

    expect(await service.deleteMedia(media.id)).toBe(true);
    expect(await repo.getById(media.id)).toBeNull();
    expect(r2.deletedKeys).toContain(row!.r2Key);
    expect(await service.deleteMedia(media.id)).toBe(false);

    const failing = await service.upload({
      file: new File([tinyPng], 'fallback.png', { type: 'image/png' }),
      uploadedBy: user.id,
    });
    r2.failDelete = true;
    expect(await service.deleteMedia(failing.id)).toBe(true);
    expect(await repo.getById(failing.id)).toBeNull();
  });
});

describe('Agent validation and settings hardening', () => {
  it('rejects unknown fields and mixed/empty update shapes', () => {
    expect(agentPostCreateSchema.safeParse({ title: 'Hi', markdown: '# Hi', extra: true }).success).toBe(false);
    expect(agentPostCreateSchema.safeParse({ title: 'Hi', markdown: '# Hi' }).success).toBe(true);
    expect(agentPostUpdateSchema.safeParse({}).success).toBe(false);
    expect(agentPostUpdateSchema.safeParse({ slug: 'new-slug' }).success).toBe(true);
    expect(agentPostBatchSchema.safeParse({ action: 'publish', ids: [] }).success).toBe(false);
    expect(agentPostBatchSchema.safeParse({ action: 'drop', ids: ['a'] }).success).toBe(false);
    expect(agentPostBatchSchema.safeParse({ action: 'publish', ids: ['a'] }).success).toBe(true);
  });

  it('accepts offset ISO publication times and normalizes them to UTC', () => {
    const parsed = agentPostUpdateSchema.parse({
      publishedAt: '2026-08-05T13:39:42+08:00',
    });
    expect(parsed.publishedAt).toBe('2026-08-05T05:39:42.000Z');
    expect(
      postUpdateSchema.parse({ publishedAt: '2026-08-05T13:39:42+08:00' }).publishedAt,
    ).toBe('2026-08-05T05:39:42.000Z');
    expect(agentPostUpdateSchema.safeParse({ publishedAt: null }).success).toBe(true);
    expect(postUpdateSchema.safeParse({ publishedAt: null }).success).toBe(true);
    expect(agentPostUpdateSchema.safeParse({ publishedAt: '2026-08-05' }).success).toBe(false);
    expect(postUpdateSchema.safeParse({ publishedAt: '2026-08-05T13:39' }).success).toBe(false);
  });

  it('validates page input and provides a valid default richText page schema', () => {
    const schema = defaultPageSchema('About');
    expect(schema.version).toBe(1);
    expect(schema.title).toBe('About');
    expect(schema.sections[0]?.type).toBe('richText');
    expect(schema.sections[0]?.type === 'richText' ? schema.sections[0].litexml : '').toBe(
      '<doc><p></p></doc>',
    );
    expect(pageCreateSchema.safeParse({ title: 'About' }).success).toBe(true);
    expect(pageCreateSchema.safeParse({ title: 'About', template: 'article' }).success).toBe(true);
    expect(
      pageCreateSchema.safeParse({ title: 'Guide', locale: 'en', template: 'guide' }).success,
    ).toBe(true);
    expect(pageCreateSchema.safeParse({ title: 'Guide', template: 'unknown' }).success).toBe(false);
    expect(pageCreateSchema.safeParse({ title: 'Guide', locale: 'fr' }).success).toBe(false);
    expect(
      pageCreateSchema.safeParse({
        title: 'Both',
        template: 'article',
        schema: defaultPageSchema('Both'),
      }).success,
    ).toBe(false);
    expect(pageCreateSchema.safeParse({ title: 'About', extra: 1 }).success).toBe(false);
    expect(pageCreateSchema.safeParse({ title: 'About', slug: 'Bad Slug' }).success).toBe(false);

    const fromTemplate = resolvePageCreateSchema({
      title: 'Structured',
      locale: 'en',
      template: 'article',
    });
    expect(fromTemplate.title).toBe('Structured');
    expect(fromTemplate.sections[0]?.type).toBe('hero');
    expect(fromTemplate.sections.some((section) => section.type === 'callout')).toBe(true);
    expect(fromTemplate.sections[fromTemplate.sections.length - 1]?.type).toBe('cta');
    const defaultTitle = resolvePageCreateSchema({ title: 'Default' });
    expect(defaultTitle.sections[0]?.type).toBe('richText');
    expect(pageUpdateSchema.safeParse({}).success).toBe(false);
    expect(pageUpdateSchema.safeParse({ slug: 'about-2' }).success).toBe(true);

    const listSchema = {
      version: 1,
      title: 'Lists',
      sections: [
        { type: 'bookList', title: 'Books', books: [{ title: 'A Book', rating: 5 }] },
        {
          type: 'friendLinks',
          title: 'Friends',
          links: [{ name: 'Friend', url: 'https://example.com' }],
        },
        { type: 'cardList', title: 'Cards', items: [{ title: 'Card', href: '/posts' }] },
      ],
    };
    expect(
      pageCreateSchema.safeParse({ title: 'Lists', slug: 'lists', schema: listSchema }).success,
    ).toBe(true);
    expect(
      pageCreateSchema.safeParse({
        title: 'Bad',
        schema: {
          version: 1,
          title: 'Bad',
          sections: [
            { type: 'friendLinks', links: [{ name: 'Bad', url: 'javascript:alert(1)' }] },
          ],
        },
      }).success,
    ).toBe(false);
    expect(
      pageUpdateSchema.safeParse({
        schema: {
          version: 1,
          title: 'Bad',
          sections: [{ type: 'bookList', books: [] }],
        },
      }).success,
    ).toBe(false);
  });

  it('allows non-secret settings patches but forbids non-empty Gitalk clientSecret', () => {
    const allowed = sanitizeAgentSettingsPatch(
      siteSettingsUpdateSchema.parse({
        siteName: 'Lumia',
        gitalk: { enabled: true, clientSecret: '' },
      }),
    );
    expect(allowed).toEqual({ siteName: 'Lumia', gitalk: { enabled: true } });

    const onlyEmptySecret = sanitizeAgentSettingsPatch(
      siteSettingsUpdateSchema.parse({ gitalk: { clientSecret: '   ' } }),
    );
    expect(onlyEmptySecret).toEqual({});

    expect(() =>
      sanitizeAgentSettingsPatch(
        siteSettingsUpdateSchema.parse({ gitalk: { clientSecret: 'super-secret' } }),
      ),
    ).toThrow(/不能|不允许.*clientSecret/);

    expect(
      siteSettingsUpdateSchema.parse({
        focus: [
          { label: 'AI Engineering', icon: 'cpu', iconUrl: '/api/media/logo/content' },
          { label: 'Web Development', iconUrl: 'https://cdn.example.com/logo.png' },
        ],
      }).focus,
    ).toEqual([
      { label: 'AI Engineering', icon: 'cpu', iconUrl: '/api/media/logo/content' },
      { label: 'Web Development', iconUrl: 'https://cdn.example.com/logo.png' },
    ]);
    expect(siteSettingsUpdateSchema.safeParse({ focus: [{ label: 'AI', icon: 'unknown' }] }).success).toBe(false);
    expect(
      siteSettingsUpdateSchema.safeParse({ focus: [{ label: 'AI', iconUrl: 'javascript:alert(1)' }] }).success,
    ).toBe(false);

    expect(
      siteSettingsUpdateSchema.parse({
        authorAvatar: '/api/media/avatar/content',
        homeHeroImage: '/api/media/hero/content',
        homeBackgroundImage: 'https://cdn.example.com/bg.jpg',
        shareImage: '/api/media/share/content',
      }),
    ).toEqual({
      authorAvatar: '/api/media/avatar/content',
      homeHeroImage: '/api/media/hero/content',
      homeBackgroundImage: 'https://cdn.example.com/bg.jpg',
      shareImage: '/api/media/share/content',
    });
    expect(siteSettingsUpdateSchema.safeParse({ authorAvatar: 'javascript:alert(1)' }).success).toBe(false);
    expect(siteSettingsUpdateSchema.safeParse({ homeHeroImage: '//evil.example/x.png' }).success).toBe(false);
    expect(siteSettingsUpdateSchema.safeParse({ homeBackgroundImage: 'data:image/png;base64,AA' }).success).toBe(false);
    expect(siteSettingsUpdateSchema.safeParse({ shareImage: 'ftp://example.com/x.png' }).success).toBe(false);

    expect(siteSettingsUpdateSchema.parse({ backgroundTint: ' #10B981 ' }).backgroundTint).toBe(
      '#10b981',
    );
    expect(siteSettingsUpdateSchema.safeParse({ backgroundTint: 'blue' }).success).toBe(false);
    expect(siteSettingsUpdateSchema.safeParse({ backgroundTint: '#12345' }).success).toBe(false);
    expect(siteSettingsUpdateSchema.safeParse({ backgroundTint: '#1234567' }).success).toBe(false);
  });
});

describe('Public Skill download endpoint', () => {
  function skillRequest(headers?: HeadersInit) {
    return {
      request: new Request('https://example.com/skills/lumiaki', { headers }),
    } as never;
  }

  it('serves the canonical SKILL.md with download headers', async () => {
    const response = await getSkillEndpoint(skillRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/markdown');
    expect(response.headers.get('content-disposition')).toContain('SKILL.md');
    expect(response.headers.get('cache-control')).toBe('no-cache, must-revalidate');
    expect(response.headers.get('etag')).toMatch(/^"sha256-[a-f0-9]{64}"$/);
    expect(response.headers.get('x-lumiaki-skill-version')).toMatch(/^[a-f0-9]{64}$/);
    const body = await response.text();
    expect(body).toContain('name: lumiaki');
    expect(body).toContain('LUMIAKI_BASE_URL');
    expect(body).toContain('LUMIAKI_API_TOKEN');
    expect(body).toContain('/api/agent/posts');
    expect(body).toContain('/api/agent/providers');
    expect(body).toContain('/api/agent/pages/schema');
    expect(body).toContain('bookList');
    expect(body).toContain('friendLinks');
    expect(body).toContain('cardList');
    expect(body).toContain('home-modules');
    expect(body).toContain('## 0. First Run');
    expect(body).toContain('templates');
    expect(body).toContain('guidelines');
    expect(body).toContain('Standard article page authoring rules');
    expect(body).toContain('callout');
    expect(body).toContain('steps');
    expect(body).toContain('faq');
    expect(body).toContain('template');
    expect(body).not.toContain('lumi_abc');
  });

  it('keeps the legacy /skills/lumia-blog alias serving the same document', async () => {
    const [canonical, legacy] = await Promise.all([
      getSkillEndpoint(skillRequest()),
      getLegacySkillEndpoint(skillRequest()),
    ]);
    expect(legacy.status).toBe(200);
    expect(legacy.headers.get('content-disposition')).toContain('SKILL.md');
    expect(await legacy.text()).toBe(await canonical.text());
  });

  it('revalidates with ETag and returns 304 when the Skill is unchanged', async () => {
    const first = await getSkillEndpoint(skillRequest());
    const etag = first.headers.get('etag');
    expect(etag).toBeTruthy();
    const revalidated = await getSkillEndpoint(skillRequest({ 'if-none-match': etag! }));
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    expect(revalidated.headers.get('etag')).toBe(etag);
    const changed = await getSkillEndpoint(skillRequest({ 'if-none-match': '"sha256-old"' }));
    expect(changed.status).toBe(200);
  });

  it('exposes a stable hot-update manifest calculated from the Skill content', async () => {
    const artifact = await getSkillArtifact();
    expect(artifact.version).toMatch(/^[a-f0-9]{64}$/);
    expect(artifact.etag).toBe(`"sha256-${artifact.version}"`);
    const manifest = skillManifest(artifact, 'https://blog.example.com/');
    expect(manifest).toMatchObject({
      name: 'lumiaki',
      version: artifact.version,
      etag: artifact.etag,
      downloadUrl: 'https://blog.example.com/skills/lumiaki',
      legacyDownloadUrl: 'https://blog.example.com/skills/lumia-blog',
      manifestUrl: 'https://blog.example.com/api/agent/skill',
    });
    expect(ifNoneMatchMatches(artifact.etag, artifact.etag)).toBe(true);
    expect(ifNoneMatchMatches(`W/${artifact.etag}`, artifact.etag)).toBe(true);
    expect(ifNoneMatchMatches('"sha256-other"', artifact.etag)).toBe(false);
  });
});
