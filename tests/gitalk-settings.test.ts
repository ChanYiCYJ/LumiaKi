import { describe, expect, it } from 'vitest';
import { resolveGitalkConfig } from '@/config/gitalk';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import { AdminSiteSettingsService } from '@/server/services/site-settings-service';
import { TestD1 } from './helpers/sqlite-d1';

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function insertAdmin(db: TestD1): void {
  db.database
    .prepare(
      `INSERT INTO users (id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at)
       VALUES ('user-1', 'admin@example.com', 'Admin', 'admin', 'x', 'x', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    )
    .run();
}

const env = {
  SITE_NAME: 'Lumia Blog',
  SITE_URL: 'https://example.com',
  GITALK_CLIENT_ID: 'env-client',
  GITALK_CLIENT_SECRET: 'env-secret',
  GITALK_REPO: 'env-repo',
  GITALK_OWNER: 'env-owner',
} as const;

const post = { path: '/posts/hello', title: 'Hello', body: 'Body' };

describe('Gitalk settings service', () => {
  it('reads env fallbacks and hides the client secret from admin reads', async () => {
    const db = new TestD1();
    const service = new AdminSiteSettingsService(new SiteSettingsRepository(asD1(db)), env);
    const { settings } = await service.get();
    expect(settings.gitalk).toMatchObject({
      configured: true,
      enabled: true,
      clientID: 'env-client',
      clientSecret: '',
      hasClientSecret: true,
      repo: 'env-repo',
      owner: 'env-owner',
      admin: 'env-owner',
      proxy: '/api/comments/gitalk/token',
    });
  });

  it('saves D1 overrides, preserves a stored secret on blank updates, and can disable Gitalk', async () => {
    const db = new TestD1();
    insertAdmin(db);
    const repo = new SiteSettingsRepository(asD1(db));
    const service = new AdminSiteSettingsService(repo, {});

    const saved = await service.save(
      {
        gitalk: {
          enabled: true,
          clientID: 'db-client',
          clientSecret: 'db-secret',
          repo: 'db-repo',
          owner: 'db-owner',
        },
      },
      'user-1',
    );
    expect(saved.gitalk).toMatchObject({
      configured: true,
      enabled: true,
      clientID: 'db-client',
      clientSecret: '',
      hasClientSecret: true,
      repo: 'db-repo',
      owner: 'db-owner',
    });

    const firstStored = (await repo.get('gitalk')) as Record<string, unknown>;
    expect(firstStored.clientSecret).toBe('db-secret');
    expect(
      resolveGitalkConfig({}, post, firstStored),
    ).toMatchObject({ clientID: 'db-client', clientSecret: 'db-secret' });

    // A subsequent save with a blank secret (the admin form never echoes it)
    // must not erase the stored secret.
    await service.save(
      {
        gitalk: {
          enabled: true,
          clientID: 'db-client',
          clientSecret: '',
          repo: 'db-repo',
          owner: 'db-owner',
        },
      },
      'user-1',
    );
    const secondStored = (await repo.get('gitalk')) as Record<string, unknown>;
    expect(secondStored.clientSecret).toBe('db-secret');

    const disabled = await service.save({ gitalk: { enabled: false } }, 'user-1');
    expect(disabled.gitalk.enabled).toBe(false);
    const storedAfterDisable = await repo.get('gitalk');
    expect(resolveGitalkConfig({}, post, storedAfterDisable)).toBeNull();
  });
});
