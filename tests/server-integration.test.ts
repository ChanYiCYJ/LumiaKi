import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import { AuthService } from '@/server/services/auth-service';
import { PASSWORD_ITERATIONS } from '@/server/services/crypto';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { PostRepository } from '@/server/db/post-repository';
import { ContentService } from '@/server/services/content-service';
import { ProviderRepository } from '@/server/db/provider-repository';
import { ProviderService } from '@/server/services/provider-service';
import { ApprovalRepository } from '@/server/db/approval-repository';
import { ApprovalService } from '@/server/services/approval-service';
import { GenerationRepository } from '@/server/db/generation-repository';
import { GenerationService } from '@/server/services/generation-service';
import { hashToolArgs } from '@/ai/tools/tool-guard';
import type { PageService } from '@/server/services/page-service';
import type { LexicalDocument } from '@/ai/types/tool';

const PASSWORD = 'LumiaTest!2026';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function document(text: string): LexicalDocument {
  return {
    lexicalState: {
      root: {
        type: 'root',
        format: '',
        indent: 0,
        version: 1,
        direction: 'ltr',
        children: [
          {
            type: 'paragraph',
            format: '',
            indent: 0,
            version: 1,
            direction: 'ltr',
            textFormat: 0,
            textStyle: '',
            children: [
              {
                type: 'text',
                text,
                format: 0,
                detail: 0,
                mode: 'normal',
                style: '',
                version: 1,
              },
            ],
          },
        ],
      },
    },
    litexml: `<doc><p>${text}</p></doc>`,
    markdown: text,
  };
}

describe('AuthService + D1 sessions', () => {
  it('keeps PBKDF2 iterations within the Workers Web Crypto limit', () => {
    expect(PASSWORD_ITERATIONS).toBeLessThanOrEqual(100_000);
  });

  it('bootstraps an admin, verifies PBKDF2 login, persists hashed session tokens and logs out', async () => {
    const db = new TestD1();
    const users = new UserRepository(asD1(db));
    const sessions = new SessionRepository(asD1(db));
    const audit = new AuditRepository(asD1(db));
    const auth = new AuthService({
      users,
      sessions,
      audit,
      adminBootstrapToken: 'bootstrap-secret',
    });

    await expect(
      auth.bootstrap({
        token: 'wrong',
        email: 'admin@example.com',
        password: PASSWORD,
      }),
    ).rejects.toThrow(/令牌/);

    const created = await auth.bootstrap({
      token: 'bootstrap-secret',
      email: 'Admin@Example.com',
      name: 'Admin',
      password: PASSWORD,
    });
    expect(created.role).toBe('admin');
    const stored = await users.findByEmail('ADMIN@example.com');
    expect(stored).not.toBeNull();
    expect(stored?.passwordHash).not.toContain(PASSWORD);
    expect(stored?.passwordSalt).toBeTruthy();
    expect(stored?.passwordIterations).toBe(PASSWORD_ITERATIONS);

    await expect(
      auth.bootstrap({
        token: 'bootstrap-secret',
        email: 'second-admin@example.com',
        password: PASSWORD,
      }),
    ).rejects.toThrow(/已初始化/);
    expect(await users.count()).toBe(1);

    await expect(
      auth.login({ email: 'admin@example.com', password: 'not-the-password' }),
    ).rejects.toThrow(/邮箱或密码/);

    const login = await auth.login({ email: 'admin@example.com', password: PASSWORD });
    expect(login.token).not.toBe(login.session.tokenHash);
    const sessionRow = db.database
      .prepare('SELECT token_hash FROM sessions WHERE token_hash = ?')
      .get(login.session.tokenHash) as { token_hash: string } | undefined;
    expect(sessionRow?.token_hash).toBe(login.session.tokenHash);
    expect(sessionRow?.token_hash).not.toBe(login.token);
    expect(login.csrfToken.length).toBeGreaterThan(20);

    const restored = await auth.authenticate(login.token);
    expect(restored?.user.email).toBe('admin@example.com');
    expect(restored?.csrfToken).toBe(login.csrfToken);
    expect(await auth.authenticate('bogus-token')).toBeNull();
    await auth.logout(login.token);
    expect(await auth.authenticate(login.token)).toBeNull();

    const logs = await audit.list({ limit: 20 });
    expect(logs.some((log) => log.action === 'auth.login')).toBe(true);
    expect(logs.some((log) => log.action === 'auth.login.failed')).toBe(true);
  });
});

describe('ContentService + revision-backed posts', () => {
  it('creates drafts, keeps published content intact while editing, and normalizes taxonomy', async () => {
    const db = new TestD1();
    const repo = new PostRepository(asD1(db));
    const service = new ContentService(repo);

    const v1 = await service.createPostDraft({
      title: '第一篇文章',
      document: document('第一版'),
      metadata: { excerpt: '摘要', category: '工程', tags: ['AI', 'Agent'] },
      actorId: '',
    });
    expect(v1.status).toBe('draft');
    expect(v1.version).toBe(1);
    const taxonomy = await service.getTaxonomy(v1.id);
    expect(taxonomy.category?.name).toBe('工程');
    expect(taxonomy.tags.map((tag) => tag.name).sort()).toEqual(['AI', 'Agent']);
    expect(v1.metadata.category).toBeUndefined();
    expect(v1.metadata.tags).toBeUndefined();

    const v2 = await service.updatePostDraft({
      id: v1.id,
      document: document('第二版'),
      actorId: '',
    });
    expect(v2?.version).toBe(2);
    expect(v2?.markdown).toBe('第二版');
    // Updating content without metadata preserves the existing taxonomy.
    expect((await service.getTaxonomy(v1.id)).tags.map((tag) => tag.name).sort()).toEqual(['AI', 'Agent']);

    const published = await service.publishPostRow(v1.id);
    expect(published?.status).toBe('published');
    expect(published?.publishedRevisionId).toBe(published?.currentRevisionId);
    expect((await repo.getPublishedById(v1.id))?.markdown).toBe('第二版');

    const v3 = await service.updatePostDraft({
      id: v1.id,
      title: '未发布的标题',
      document: document('第三版草稿'),
      metadata: { tags: ['新标签'] },
      actorId: '',
    });
    expect(v3?.version).toBe(3);
    expect(v3?.status).toBe('published');
    const current = await repo.getCurrentById(v1.id);
    expect(current?.hasUnpublishedChanges).toBe(true);
    expect(current?.markdown).toBe('第三版草稿');
    // The public reader still sees the previously published revision.
    const publicPost = await repo.getPublishedById(v1.id);
    expect(publicPost?.markdown).toBe('第二版');
    expect(publicPost?.title).toBe('第一篇文章');
    expect((await service.getTaxonomy(v1.id)).tags.map((tag) => tag.name)).toEqual(['新标签']);

    const revisions = await service.listRevisions(v1.id);
    expect(revisions.map((revision) => revision.version)).toEqual([3, 2, 1]);
    expect(revisions.find((revision) => revision.version === 2)?.status).toBe('published');
    expect(revisions.find((revision) => revision.version === 1)?.status).toBe('superseded');

    const republished = await service.publishPostRow(v1.id);
    expect(republished?.version).toBe(3);
    expect(republished?.hasUnpublishedChanges).toBe(false);
    expect((await repo.getPublishedById(v1.id))?.title).toBe('未发布的标题');
  });

  it('changes a post publication time without creating a content revision', async () => {
    const db = new TestD1();
    const repo = new PostRepository(asD1(db));
    const service = new ContentService(repo);
    const draft = await service.createPostDraft({
      title: '时间测试',
      document: document('时间测试正文'),
      metadata: {},
      actorId: '',
    });
    const preset = await service.updatePostPublishedAt(draft.id, '2026-08-05T05:39:42.000Z');
    expect(preset?.publishedAt).toBe('2026-08-05T05:39:42.000Z');
    expect(preset?.version).toBe(1);
    expect((await service.listRevisions(draft.id)).map((revision) => revision.version)).toEqual([1]);

    const published = await service.publishPostRow(draft.id);
    expect(published?.publishedAt).toBe('2026-08-05T05:39:42.000Z');
    const changed = await service.updatePostPublishedAt(draft.id, '2026-09-01T00:00:00.000Z');
    expect(changed?.publishedAt).toBe('2026-09-01T00:00:00.000Z');
    expect(changed?.version).toBe(1);

    await expect(service.updatePostPublishedAt(draft.id, null)).rejects.toMatchObject({
      code: 'POST_PUBLISHED_AT_REQUIRED',
    });

    const emptyDraft = await service.createPostDraft({
      title: '清空时间测试',
      document: document('清空时间测试正文'),
      metadata: {},
      actorId: '',
    });
    expect(
      (await service.updatePostPublishedAt(emptyDraft.id, '2026-08-05T05:39:42.000Z'))
        ?.publishedAt,
    ).toBe('2026-08-05T05:39:42.000Z');
    expect((await service.updatePostPublishedAt(emptyDraft.id, null))?.publishedAt).toBeNull();
  });
});

describe('ProviderService + Model Gateway', () => {
  const providerInput = {
    id: 'local-test',
    name: 'Local Test',
    kind: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:4010/v1',
    secretName: 'CUSTOM_OPENAI_API_KEY',
    enabled: true,
    models: [
      {
        id: 'test-model',
        label: 'Test Model',
        contextWindow: 8_000,
        maxOutputTokens: 1_000,
        defaultTemperature: 0.2,
        capabilities: { streaming: true, tools: true, vision: false },
        enabled: true,
      },
    ],
  };

  function env(db: D1Database, withSecret: boolean): Cloudflare.Env {
    return {
      DB: db,
      ENVIRONMENT: 'development',
      ALLOW_INSECURE_PROVIDER_URLS: 'true',
      SITE_NAME: 'Lumia Test',
      SITE_URL: 'http://localhost:4321',
      ...(withSecret ? { CUSTOM_OPENAI_API_KEY: 'super-secret-value' } : {}),
    } as unknown as Cloudflare.Env;
  }

  it('merges built-ins and custom providers, reports missing credentials, and never exposes a key', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const service = new ProviderService(env(d1, true), new ProviderRepository(d1));
    const saved = await service.upsertProvider(providerInput);
    expect(saved.hasApiKey).toBe(true);
    expect(JSON.stringify(saved)).not.toContain('super-secret-value');

    const providers = await service.listProviderInfos();
    expect(providers.some((provider) => provider.id === 'openai' && !provider.hasApiKey)).toBe(true);
    expect(providers.some((provider) => provider.id === 'local-test' && provider.hasApiKey)).toBe(true);
    const models = await service.listModels();
    expect(models.find((model) => model.providerId === 'local-test')?.available).toBe(true);
    expect(models.find((model) => model.providerId === 'openai')?.available).toBe(false);

    const withoutKey = new ProviderService(env(d1, false), new ProviderRepository(d1));
    const unavailable = (await withoutKey.listModels()).find((model) => model.providerId === 'local-test');
    expect(unavailable?.available).toBe(false);
    expect(unavailable?.unavailableReason).toContain('CUSTOM_OPENAI_API_KEY');
  });

  it('rejects insecure HTTP provider URLs outside explicit local development', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const productionEnv = {
      ...env(d1, true),
      ENVIRONMENT: 'production',
      ALLOW_INSECURE_PROVIDER_URLS: 'false',
    } as unknown as Cloudflare.Env;
    const service = new ProviderService(productionEnv, new ProviderRepository(d1));
    await expect(service.upsertProvider(providerInput)).rejects.toThrow(/https/);
  });

  it('creates the DeepSeek official search gateway from stored providers and Worker Secrets', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const repo = new ProviderRepository(d1);

    const withoutKey = new ProviderService(env(d1, false), repo);
    const missing = await withoutKey.createSearchGateway();
    const missingState = missing.getAvailability();
    expect(missingState.available).toBe(false);
    expect(missingState.reason).toBe('缺少 API Key: DEEPSEEK_API_KEY');

    const secret = 'deepseek-super-secret-value';
    const withKeyEnv = {
      ...env(d1, false),
      DEEPSEEK_API_KEY: secret,
    } as unknown as Cloudflare.Env;
    const withKey = new ProviderService(withKeyEnv, repo);
    const readyGateway = await withKey.createSearchGateway();
    const readyState = readyGateway.getAvailability();
    expect(readyState).toEqual({
      available: true,
      providerId: 'deepseek',
      providerName: 'DeepSeek',
    });
    expect(JSON.stringify(readyState)).not.toContain(secret);

    await repo.upsert({
      id: 'deepseek',
      name: 'DeepSeek',
      kind: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      secretName: 'DEEPSEEK_API_KEY',
      enabled: false,
      builtin: true,
      models: [],
    });
    const disabledGateway = await withKey.createSearchGateway();
    const disabledState = disabledGateway.getAvailability();
    expect(disabledState.available).toBe(false);
    expect(disabledState.reason).toBe('DeepSeek Provider 已禁用');
    expect(JSON.stringify(disabledState)).not.toContain(secret);
  });
});

describe('ApprovalService', () => {
  it('binds approval to user/tool/args/conversation and consumes it after execution', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const users = new UserRepository(d1);
    const user = await users.create({
      email: 'approver@example.com',
      name: 'Approver',
      role: 'admin',
      passwordHash: 'x',
      passwordSalt: 'x',
      passwordIterations: 1,
    });
    const service = new ApprovalService(
      new ApprovalRepository(d1),
      new AuditRepository(d1),
    );
    const args = { patch: { siteName: 'Approved' }, reason: 'test' };
    const argsHash = await hashToolArgs(args);
    const created = await service.createApproval({
      runId: 'run-1',
      conversationId: 'conversation-1',
      toolCallId: 'call-1',
      toolName: 'update_site_config',
      args,
      argsHash,
      userId: user.id,
      reason: 'needs confirm',
    });
    const verify = {
      approvalId: created.id,
      runId: 'run-2',
      conversationId: 'conversation-1',
      toolName: 'update_site_config',
      argsHash,
      userId: user.id,
    };
    expect(await service.verifyApproval(verify)).toBe(false);
    await expect(
      service.decide({
        id: created.id,
        decision: 'approved',
        userId: 'someone-else',
        userRole: 'editor',
      }),
    ).rejects.toThrow(/无权/);
    const approved = await service.decide({
      id: created.id,
      decision: 'approved',
      userId: user.id,
      userRole: 'admin',
    });
    expect(approved.status).toBe('approved');
    expect(await service.verifyApproval({ ...verify, argsHash: await hashToolArgs({ patch: { siteName: 'Other' } }) })).toBe(false);
    expect(await service.verifyApproval({ ...verify, conversationId: 'conversation-2' })).toBe(false);
    expect(await service.verifyApproval(verify)).toBe(true);
    expect(await service.consumeApproval(created.id)).toBe(true);
    expect(await service.verifyApproval(verify)).toBe(false);
    expect(await service.consumeApproval(created.id)).toBe(false);
    expect((await service.listForUser(user.id, 'approved')).some((item) => item.id === created.id)).toBe(false);
    expect((await service.listForUser(user.id, 'pending'))).toHaveLength(0);
  });
});

describe('GenerationService', () => {
  it('applies an article generation draft as a new draft post and refuses double-apply', async () => {
    const db = new TestD1();
    const d1 = asD1(db);
    const posts = new PostRepository(d1);
    const content = new ContentService(posts);
    const generationRepo = new GenerationRepository(d1);
    // PageService is not used for article generations.
    const service = new GenerationService(generationRepo, content, {} as PageService);
    const generation = await generationRepo.create({
      kind: 'article',
      title: '生成的文章',
      lexicalState: document('生成正文').lexicalState,
      litexml: '<doc><p>生成正文</p></doc>',
      markdown: '生成正文',
      metadata: { topic: 'generation test' },
    });
    const applied = await service.apply({ id: generation.id, actorId: '' });
    expect(applied.targetType).toBe('post');
    expect(applied.generation.status).toBe('applied');
    const post = await posts.getCurrentById(applied.targetId);
    expect(post?.status).toBe('draft');
    expect(post?.title).toBe('生成的文章');
    expect(post?.metadata.generationId).toBe(generation.id);
    await expect(service.apply({ id: generation.id, actorId: '' })).rejects.toThrow(/不能再次应用/);
  });
});
