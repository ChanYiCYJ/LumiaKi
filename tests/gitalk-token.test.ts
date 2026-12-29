import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import { AdminSiteSettingsService } from '@/server/services/site-settings-service';
import { SiteSettingsRepository } from '@/server/db/site-settings-repository';
import {
  exchangeGitalkOAuthCode,
  resolveGitalkOAuthCredentials,
} from '@/server/services/gitalk-token-service';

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

describe('Gitalk token proxy configuration', () => {
  it('uses OAuth app credentials saved in Settings instead of requiring env secrets', async () => {
    const db = new TestD1();
    insertAdmin(db);
    const d1 = asD1(db);
    const env = {};
    const settings = new AdminSiteSettingsService(new SiteSettingsRepository(d1), env);
    await settings.save(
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

    await expect(resolveGitalkOAuthCredentials(d1, env)).resolves.toEqual({
      clientID: 'db-client',
      clientSecret: 'db-secret',
    });
  });

  it('falls back to env values, lets saved values override them, and refuses disabled/incomplete config', async () => {
    const db = new TestD1();
    insertAdmin(db);
    const d1 = asD1(db);
    const env = {
      GITALK_CLIENT_ID: 'env-client',
      GITALK_CLIENT_SECRET: 'env-secret',
      GITALK_REPO: 'env-repo',
      GITALK_OWNER: 'env-owner',
    };
    await expect(resolveGitalkOAuthCredentials(d1, env)).resolves.toEqual({
      clientID: 'env-client',
      clientSecret: 'env-secret',
    });

    const settings = new AdminSiteSettingsService(new SiteSettingsRepository(d1), env);
    await settings.save(
      {
        gitalk: {
          clientID: 'saved-client',
          clientSecret: 'saved-secret',
          repo: 'saved-repo',
          owner: 'saved-owner',
        },
      },
      'user-1',
    );
    await expect(resolveGitalkOAuthCredentials(d1, env)).resolves.toEqual({
      clientID: 'saved-client',
      clientSecret: 'saved-secret',
    });

    await settings.save({ gitalk: { enabled: false } }, 'user-1');
    await expect(resolveGitalkOAuthCredentials(d1, env)).resolves.toBeNull();
    await expect(
      resolveGitalkOAuthCredentials(d1, { GITALK_CLIENT_ID: 'partial' }),
    ).resolves.toBeNull();
  });
});

describe('Gitalk OAuth code exchange', () => {
  it('posts server-side credentials and the code, ignoring client-supplied secrets', async () => {
    let requestUrl = '';
    let init: RequestInit | undefined;
    const fetchImpl = (async (input: RequestInfo | URL, options?: RequestInit) => {
      requestUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      init = options;
      return new Response(JSON.stringify({ access_token: 'gho_test', token_type: 'bearer' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const result = await exchangeGitalkOAuthCode(
      { clientID: 'server-client', clientSecret: 'server-secret' },
      'oauth-code',
      fetchImpl,
    );
    expect(result).toMatchObject({ ok: true, status: 200, data: { access_token: 'gho_test' } });
    expect(requestUrl).toBe('https://github.com/login/oauth/access_token');
    expect(init?.method).toBe('POST');
    const body = init?.body as URLSearchParams;
    expect(body.get('client_id')).toBe('server-client');
    expect(body.get('client_secret')).toBe('server-secret');
    expect(body.get('code')).toBe('oauth-code');
  });

  it('returns upstream errors without treating them as success, and rejects unreadable responses', async () => {
    const upstreamError = (async () =>
      new Response(JSON.stringify({ error: 'bad_verification_code' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })) as unknown as typeof fetch;
    await expect(
      exchangeGitalkOAuthCode(
        { clientID: 'client', clientSecret: 'secret' },
        'bad-code',
        upstreamError,
      ),
    ).resolves.toEqual({
      ok: false,
      status: 400,
      data: { error: 'bad_verification_code' },
    });

    const unreadable = (async () =>
      new Response('<html>oops</html>', { status: 200 })) as unknown as typeof fetch;
    await expect(
      exchangeGitalkOAuthCode(
        { clientID: 'client', clientSecret: 'secret' },
        'code',
        unreadable,
      ),
    ).rejects.toMatchObject({ code: 'GITALK_OAUTH_INVALID_RESPONSE', status: 502 });

    const networkFailure = (async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    await expect(
      exchangeGitalkOAuthCode(
        { clientID: 'client', clientSecret: 'secret' },
        'code',
        networkFailure,
      ),
    ).rejects.toMatchObject({ code: 'GITALK_OAUTH_UNAVAILABLE', status: 502 });
  });
});
