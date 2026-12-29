import { describe, expect, it } from 'vitest';
import { TestD1 } from './helpers/sqlite-d1';
import { AuditRepository } from '@/server/db/audit-repository';
import { SessionRepository } from '@/server/db/session-repository';
import { UserRepository } from '@/server/db/user-repository';
import { appendQueryParams, sanitizeNextPath } from '@/server/http/redirect';
import { AccountService } from '@/server/services/account-service';
import { AuthService } from '@/server/services/auth-service';
import {
  GITHUB_OAUTH_CALLBACK_PATH,
  GITHUB_OAUTH_TOKEN_URL,
  GITHUB_OAUTH_USER_URL,
  GitHubAuthService,
  buildGitHubAuthorizeUrl,
  createGitHubOAuthState,
  getGitHubOAuthConfig,
  resolveGitHubRedirectUri,
  verifyGitHubOAuthState,
} from '@/server/services/github-auth-service';

const PASSWORD = 'LumiaGithub!2026';
const CONFIG = {
  clientId: 'Iv1.test-client-id',
  clientSecret: 'test-client-secret',
  redirectUri: `https://blog.example.com${GITHUB_OAUTH_CALLBACK_PATH}`,
};

function asD1(db: TestD1): D1Database {
  return db as unknown as D1Database;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

interface FetchCall {
  url: string;
  init?: RequestInit;
}

interface MockFetchOptions {
  tokenStatus?: number;
  tokenBody?: unknown;
  userStatus?: number;
  userBody?: unknown;
  accessToken?: string;
  failNetwork?: boolean;
  calls?: FetchCall[];
}

function mockGitHubFetch(profile: { id: number; login: string }, options: MockFetchOptions = {}) {
  const calls = options.calls ?? [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    if (options.failNetwork) throw new TypeError('network down');
    if (url === GITHUB_OAUTH_TOKEN_URL) {
      if (options.tokenBody !== undefined) {
        return jsonResponse(options.tokenBody, options.tokenStatus ?? 200);
      }
      if (options.tokenStatus && options.tokenStatus !== 200) {
        return jsonResponse({ error: 'bad_verification_code' }, options.tokenStatus);
      }
      return jsonResponse({
        access_token: options.accessToken ?? 'gho_test_token',
        token_type: 'bearer',
        scope: 'read:user',
      });
    }
    if (url === GITHUB_OAUTH_USER_URL) {
      if (options.userBody !== undefined) {
        return jsonResponse(options.userBody, options.userStatus ?? 200);
      }
      if (options.userStatus && options.userStatus !== 200) {
        return jsonResponse({ message: 'Bad credentials' }, options.userStatus);
      }
      return jsonResponse({ id: profile.id, login: profile.login, avatar_url: null });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

async function setupAccounts() {
  const db = new TestD1();
  const d1 = asD1(db);
  const users = new UserRepository(d1);
  const sessions = new SessionRepository(d1);
  const audit = new AuditRepository(d1);
  const accounts = new AccountService(users, audit);
  const admin = await accounts.createAccount({
    email: 'admin@example.com',
    name: 'Admin',
    password: PASSWORD,
    role: 'admin',
    actorId: 'bootstrap',
  });
  const editor = await accounts.createAccount({
    email: 'editor@example.com',
    name: 'Editor',
    password: PASSWORD,
    role: 'editor',
    actorId: admin.id,
  });
  const auth = new AuthService({ users, sessions, audit });
  return { db, users, sessions, audit, accounts, admin, editor, auth };
}

function stateFromAuthorizeUrl(authorizeUrl: string): string {
  const state = new URL(authorizeUrl).searchParams.get('state');
  if (!state) throw new Error('Missing state in authorize URL');
  return state;
}

describe('GitHub OAuth configuration and state', () => {
  it('detects configuration and resolves the callback URL from SITE_URL or the request origin', () => {
    expect(
      getGitHubOAuthConfig(
        { GITHUB_OAUTH_CLIENT_ID: '', GITHUB_OAUTH_CLIENT_SECRET: 'secret' },
        'http://localhost:4321/login',
      ),
    ).toBeNull();
    expect(
      getGitHubOAuthConfig(
        { GITHUB_OAUTH_CLIENT_ID: 'id', GITHUB_OAUTH_CLIENT_SECRET: '   ' },
        'http://localhost:4321/login',
      ),
    ).toBeNull();
    expect(
      getGitHubOAuthConfig(
        {
          GITHUB_OAUTH_CLIENT_ID: ' id ',
          GITHUB_OAUTH_CLIENT_SECRET: ' secret ',
          SITE_URL: 'https://blog.example.com/some/path',
        },
        'http://localhost:4321/login',
      ),
    ).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      redirectUri: `https://blog.example.com${GITHUB_OAUTH_CALLBACK_PATH}`,
    });
    expect(resolveGitHubRedirectUri('http://localhost:4321/login', undefined)).toBe(
      `http://localhost:4321${GITHUB_OAUTH_CALLBACK_PATH}`,
    );
    expect(resolveGitHubRedirectUri('http://localhost:4321/login', 'https://blog.example.com')).toBe(
      `https://blog.example.com${GITHUB_OAUTH_CALLBACK_PATH}`,
    );
  });

  it('builds a minimal-scope authorize URL with the configured redirect URI', () => {
    const url = new URL(buildGitHubAuthorizeUrl(CONFIG, 'state-token'));
    expect(`${url.origin}${url.pathname}`).toBe('https://github.com/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe(CONFIG.clientId);
    expect(url.searchParams.get('redirect_uri')).toBe(CONFIG.redirectUri);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toBe('read:user');
    expect(url.searchParams.get('state')).toBe('state-token');
    expect(url.searchParams.get('allow_signup')).toBe('false');
  });

  it('signs OAuth state and rejects tampering, wrong secrets and expiry', async () => {
    const now = 1_800_000_000_000;
    const state = await createGitHubOAuthState(CONFIG, {
      mode: 'bind',
      userId: 'user-1',
      next: '/admin/account',
      now,
    });
    const verified = await verifyGitHubOAuthState(CONFIG, state, now + 1_000);
    expect(verified).toMatchObject({
      v: 1,
      mode: 'bind',
      userId: 'user-1',
      next: '/admin/account',
    });
    expect(verified.nonce.length).toBeGreaterThan(10);

    const [encoded, signature] = state.split('.');
    await expect(verifyGitHubOAuthState(CONFIG, `${encoded}x.${signature}`, now)).rejects.toMatchObject({
      code: 'GITHUB_OAUTH_STATE_INVALID',
    });
    await expect(
      verifyGitHubOAuthState({ clientSecret: 'another-secret' }, state, now),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_STATE_INVALID' });
    await expect(
      verifyGitHubOAuthState(CONFIG, state, now + 10 * 60 * 1_000 + 1),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_STATE_INVALID' });
    await expect(verifyGitHubOAuthState(CONFIG, 'not-a-state', now)).rejects.toMatchObject({
      code: 'GITHUB_OAUTH_STATE_INVALID',
    });
    await expect(verifyGitHubOAuthState(CONFIG, '', now)).rejects.toMatchObject({
      code: 'GITHUB_OAUTH_STATE_INVALID',
    });

    const loginState = await createGitHubOAuthState(CONFIG, {
      mode: 'login',
      next: 'https://evil.example/steal',
      now,
    });
    const verifiedLogin = await verifyGitHubOAuthState(CONFIG, loginState, now);
    expect(verifiedLogin.next).toBe('/admin');
    expect(verifiedLogin.userId).toBeUndefined();
  });

  it('sanitizes next paths and appends query parameters without breaking existing params/hash', () => {
    expect(sanitizeNextPath('//evil.example', '/admin')).toBe('/admin');
    expect(sanitizeNextPath('https://evil.example', '/admin')).toBe('/admin');
    expect(sanitizeNextPath('/\\evil.example', '/admin')).toBe('/admin');
    expect(sanitizeNextPath('/login?next=/admin', '/admin')).toBe('/admin');
    expect(sanitizeNextPath('/api/posts', '/admin')).toBe('/admin');
    expect(sanitizeNextPath('/admin/posts?page=2', '/admin')).toBe('/admin/posts?page=2');
    expect(sanitizeNextPath(null, '/admin/account')).toBe('/admin/account');
    expect(appendQueryParams('/admin/account', { github: 'bound' })).toBe(
      '/admin/account?github=bound',
    );
    expect(
      appendQueryParams('/admin/account?tab=security#top', {
        github: 'error',
        github_reason: 'taken',
      }),
    ).toBe('/admin/account?tab=security&github=error&github_reason=taken#top');
  });
});

describe('GitHub identity repository', () => {
  it('stores GitHub identity and enforces one Lumiaki account per GitHub id', async () => {
    const db = new TestD1();
    const users = new UserRepository(asD1(db));
    const accounts = new AccountService(users);
    const first = await accounts.createAccount({
      email: 'first@example.com',
      name: 'First',
      password: PASSWORD,
      role: 'admin',
      actorId: 'bootstrap',
    });
    const second = await accounts.createAccount({
      email: 'second@example.com',
      name: 'Second',
      password: PASSWORD,
      role: 'editor',
      actorId: first.id,
    });

    const bound = await users.bindGithub(first.id, { githubId: '583231', githubLogin: 'octocat' });
    expect(bound?.githubId).toBe('583231');
    expect(bound?.githubLogin).toBe('octocat');
    expect(bound?.githubBoundAt).toBeTruthy();
    expect((await users.findByGithubId('583231'))?.id).toBe(first.id);

    await expect(
      users.bindGithub(second.id, { githubId: '583231', githubLogin: 'octocat' }),
    ).rejects.toThrow(/UNIQUE/i);

    await users.updateGithubLogin(first.id, 'octocat-renamed');
    expect((await users.findById(first.id))?.githubLogin).toBe('octocat-renamed');

    await users.unbindGithub(first.id);
    expect(await users.findByGithubId('583231')).toBeNull();
    const cleared = await users.findById(first.id);
    expect(cleared?.githubId).toBeNull();
    expect(cleared?.githubLogin).toBeNull();
    expect(cleared?.githubBoundAt).toBeNull();
  });
});

describe('GitHubAuthService', () => {
  it('binds a GitHub account to the signed-in user and refuses conflicting bindings', async () => {
    const { db, users, audit, admin, editor, auth } = await setupAccounts();
    const calls: FetchCall[] = [];
    const { fetchImpl } = mockGitHubFetch({ id: 583231, login: 'OctoCat' }, { calls });
    const service = new GitHubAuthService({ users, auth, audit, config: CONFIG, fetchImpl });

    const authorizeUrl = await service.buildAuthorizeUrl({
      mode: 'bind',
      userId: admin.id,
      next: '/admin/account',
    });
    const authorize = new URL(authorizeUrl);
    expect(authorize.searchParams.get('redirect_uri')).toBe(CONFIG.redirectUri);
    const state = stateFromAuthorizeUrl(authorizeUrl);

    const result = await service.complete({
      code: 'code-bind',
      state,
      currentUserId: admin.id,
      requestId: 'req-bind',
    });
    expect(result.mode).toBe('bind');
    if (result.mode !== 'bind') throw new Error('expected bind result');
    expect(result.next).toBe('/admin/account');
    expect(result.user.id).toBe(admin.id);
    expect(result.user.githubLogin).toBe('OctoCat');
    expect(result.user.githubBoundAt).toBeTruthy();

    const tokenCall = calls.find((call) => call.url === GITHUB_OAUTH_TOKEN_URL);
    const form = new URLSearchParams(String(tokenCall?.init?.body));
    expect(form.get('client_id')).toBe(CONFIG.clientId);
    expect(form.get('client_secret')).toBe(CONFIG.clientSecret);
    expect(form.get('code')).toBe('code-bind');
    expect(form.get('redirect_uri')).toBe(CONFIG.redirectUri);
    const userCall = calls.find((call) => call.url === GITHUB_OAUTH_USER_URL);
    expect(new Headers(userCall?.init?.headers).get('authorization')).toBe('Bearer gho_test_token');

    const stored = await users.findById(admin.id);
    expect(stored?.githubId).toBe('583231');
    expect(stored?.githubLogin).toBe('OctoCat');
    const row = db.database.prepare('SELECT * FROM users WHERE id = ?').get(admin.id) as Record<
      string,
      unknown
    >;
    expect(JSON.stringify(row)).not.toContain('gho_test_token');
    expect(
      (await audit.list({ limit: 20 })).some(
        (log) => log.action === 'auth.github.bind' && log.actorId === admin.id,
      ),
    ).toBe(true);

    // The same GitHub identity cannot be attached to another Lumiaki account.
    const secondState = stateFromAuthorizeUrl(
      await service.buildAuthorizeUrl({ mode: 'bind', userId: editor.id, next: '/admin/account' }),
    );
    await expect(
      service.complete({ code: 'code-2', state: secondState, currentUserId: editor.id }),
    ).rejects.toMatchObject({ code: 'GITHUB_ACCOUNT_TAKEN' });

    // Replacing an existing binding requires unbinding first.
    const otherFetch = mockGitHubFetch({ id: 777, login: 'other-gh' });
    const otherService = new GitHubAuthService({
      users,
      auth,
      audit,
      config: CONFIG,
      fetchImpl: otherFetch.fetchImpl,
    });
    const replaceState = stateFromAuthorizeUrl(
      await otherService.buildAuthorizeUrl({
        mode: 'bind',
        userId: admin.id,
        next: '/admin/account',
      }),
    );
    await expect(
      otherService.complete({ code: 'code-3', state: replaceState, currentUserId: admin.id }),
    ).rejects.toMatchObject({ code: 'GITHUB_ALREADY_BOUND_OTHER' });
    expect((await users.findById(admin.id))?.githubId).toBe('583231');
  });

  it('requires the session user to match bind state before contacting GitHub', async () => {
    const { users, audit, admin, editor, auth } = await setupAccounts();
    const calls: FetchCall[] = [];
    const { fetchImpl } = mockGitHubFetch({ id: 583231, login: 'octocat' }, { calls });
    const service = new GitHubAuthService({ users, auth, audit, config: CONFIG, fetchImpl });
    const state = stateFromAuthorizeUrl(
      await service.buildAuthorizeUrl({ mode: 'bind', userId: admin.id, next: '/admin/account' }),
    );

    await expect(
      service.complete({ code: 'code-1', state, currentUserId: editor.id }),
    ).rejects.toMatchObject({ code: 'GITHUB_BIND_SESSION_MISMATCH' });
    await expect(
      service.complete({ code: 'code-1', state, currentUserId: null }),
    ).rejects.toMatchObject({ code: 'GITHUB_BIND_SESSION_MISMATCH' });
    expect(calls).toHaveLength(0);
    expect((await users.findById(admin.id))?.githubId).toBeNull();
  });

  it('logs in via GitHub only for a bound identity and issues a normal D1 session', async () => {
    const { users, audit, admin, auth } = await setupAccounts();
    await users.bindGithub(admin.id, { githubId: '583231', githubLogin: 'octocat' });

    const stranger = mockGitHubFetch({ id: 999, login: 'stranger' });
    const strangerService = new GitHubAuthService({
      users,
      auth,
      audit,
      config: CONFIG,
      fetchImpl: stranger.fetchImpl,
    });
    const deniedState = stateFromAuthorizeUrl(
      await strangerService.buildAuthorizeUrl({ mode: 'login', next: '/admin' }),
    );
    await expect(
      strangerService.complete({
        code: 'code-stranger',
        state: deniedState,
        currentUserId: null,
        requestId: 'req-denied',
      }),
    ).rejects.toMatchObject({ code: 'GITHUB_ACCOUNT_NOT_BOUND' });
    const deniedLogs = await audit.list({ limit: 20 });
    expect(
      deniedLogs.some(
        (log) =>
          log.action === 'auth.github.login.denied' &&
          (log.metadata as { githubLogin?: string }).githubLogin === 'stranger',
      ),
    ).toBe(true);

    const bound = mockGitHubFetch({ id: 583231, login: 'OctoCatRenamed' });
    const service = new GitHubAuthService({
      users,
      auth,
      audit,
      config: CONFIG,
      fetchImpl: bound.fetchImpl,
    });
    const loginState = stateFromAuthorizeUrl(
      await service.buildAuthorizeUrl({ mode: 'login', next: '/admin/posts?status=draft' }),
    );
    const result = await service.complete({
      code: 'code-login',
      state: loginState,
      currentUserId: null,
      userAgent: 'vitest-agent',
      ip: '127.0.0.1',
      requestId: 'req-login',
    });
    expect(result.mode).toBe('login');
    if (result.mode !== 'login') throw new Error('expected login result');
    expect(result.next).toBe('/admin/posts?status=draft');
    expect(result.login.user.id).toBe(admin.id);
    expect(result.login.user.githubLogin).toBe('OctoCatRenamed');
    expect(result.login.token).toBeTruthy();
    expect(result.login.csrfToken.length).toBeGreaterThan(20);

    const authenticated = await auth.authenticate(result.login.token);
    expect(authenticated?.user.id).toBe(admin.id);
    expect(authenticated?.csrfToken).toBe(result.login.csrfToken);
    expect((await users.findById(admin.id))?.githubLogin).toBe('OctoCatRenamed');
    expect((await users.findById(admin.id))?.lastLoginAt).toBeTruthy();
    expect(
      (await audit.list({ limit: 30 })).some(
        (log) => log.action === 'auth.github.login' && log.actorId === admin.id,
      ),
    ).toBe(true);
  });

  it('maps GitHub token/profile failures to explicit AppErrors', async () => {
    const { users, audit, admin, auth } = await setupAccounts();
    const buildService = (fetchImpl: typeof fetch, config = CONFIG) =>
      new GitHubAuthService({ users, auth, audit, config, fetchImpl });

    const loginState = async (service: GitHubAuthService) =>
      stateFromAuthorizeUrl(await service.buildAuthorizeUrl({ mode: 'login', next: '/admin' }));

    const badCode = mockGitHubFetch(
      { id: 583231, login: 'octocat' },
      { tokenBody: { error: 'bad_verification_code', error_description: 'The code passed is incorrect or expired.' } },
    );
    const badCodeService = buildService(badCode.fetchImpl);
    await expect(
      badCodeService.complete({ code: 'wrong', state: await loginState(badCodeService), currentUserId: null }),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_FAILED' });

    const network = mockGitHubFetch({ id: 1, login: 'x' }, { failNetwork: true });
    const networkService = buildService(network.fetchImpl);
    await expect(
      networkService.complete({ code: 'code', state: await loginState(networkService), currentUserId: null }),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_UNAVAILABLE', retryable: true });

    const userApiError = mockGitHubFetch(
      { id: 583231, login: 'octocat' },
      { userStatus: 401 },
    );
    const userApiService = buildService(userApiError.fetchImpl);
    await expect(
      userApiService.complete({ code: 'code', state: await loginState(userApiService), currentUserId: null }),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_FAILED' });

    const invalidProfile = mockGitHubFetch(
      { id: 583231, login: 'octocat' },
      { userBody: { id: 'not-a-number', login: 'bad login' } },
    );
    const invalidProfileService = buildService(invalidProfile.fetchImpl);
    await expect(
      invalidProfileService.complete({ code: 'code', state: await loginState(invalidProfileService), currentUserId: null }),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_FAILED' });

    await users.bindGithub(admin.id, { githubId: '583231', githubLogin: 'octocat' });
    const noToken = mockGitHubFetch(
      { id: 583231, login: 'octocat' },
      { tokenBody: { token_type: 'bearer' } },
    );
    const noTokenService = buildService(noToken.fetchImpl);
    await expect(
      noTokenService.complete({ code: 'code', state: await loginState(noTokenService), currentUserId: null }),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_FAILED' });
  });

  it('unbinds GitHub identities and works without OAuth credentials configured', async () => {
    const { users, audit, admin, editor, auth } = await setupAccounts();
    await users.bindGithub(admin.id, { githubId: '583231', githubLogin: 'octocat' });
    const service = new GitHubAuthService({ users, auth, audit, config: null });

    await expect(
      service.buildAuthorizeUrl({ mode: 'login', next: '/admin' }),
    ).rejects.toMatchObject({ code: 'GITHUB_OAUTH_NOT_CONFIGURED' });

    const unbound = await service.unbind({
      userId: admin.id,
      actorId: editor.id,
      requestId: 'req-unbind',
    });
    expect(unbound.githubLogin).toBeNull();
    expect(unbound.githubBoundAt).toBeNull();
    const stored = await users.findById(admin.id);
    expect(stored?.githubId).toBeNull();
    expect(stored?.githubLogin).toBeNull();

    const logs = (await audit.list({ limit: 30 })).filter((log) => log.action === 'auth.github.unbind');
    expect(logs).toHaveLength(1);
    expect(logs[0]?.actorId).toBe(editor.id);
    expect(logs[0]?.metadata).toMatchObject({ githubLogin: 'octocat', byAdmin: true });

    // Unbinding again is a no-op that does not add another audit record.
    const again = await service.unbind({ userId: admin.id, actorId: admin.id });
    expect(again.githubLogin).toBeNull();
    expect(
      (await audit.list({ limit: 30 })).filter((log) => log.action === 'auth.github.unbind'),
    ).toHaveLength(1);

    await expect(
      service.unbind({ userId: 'missing-user', actorId: admin.id }),
    ).rejects.toThrow(/不存在/);
  });
});
