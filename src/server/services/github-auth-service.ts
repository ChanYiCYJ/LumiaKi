import { AuditRepository } from '../db/audit-repository';
import { SessionRepository } from '../db/session-repository';
import { UserRepository } from '../db/user-repository';
import { AppError, NotFoundError } from '../http/errors';
import { sanitizeNextPath } from '../http/redirect';
import { AuthService, publicUser, type LoginResult, type PublicUser } from './auth-service';
import { recordAudit } from './audit-helper';
import { randomToken, timingSafeEqualString } from './crypto';

export const GITHUB_OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
export const GITHUB_OAUTH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
export const GITHUB_OAUTH_USER_URL = 'https://api.github.com/user';
export const GITHUB_OAUTH_SCOPE = 'read:user';
export const GITHUB_OAUTH_CALLBACK_PATH = '/api/auth/github/callback';
export const GITHUB_OAUTH_STATE_TTL_MS = 10 * 60 * 1_000;

export interface GitHubOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export type GitHubOAuthMode = 'login' | 'bind';

export interface GitHubProfile {
  /** GitHub numeric user id, stored as a string. */
  id: string;
  login: string;
}

export interface GitHubOAuthStatePayload {
  v: 1;
  mode: GitHubOAuthMode;
  nonce: string;
  next: string;
  exp: number;
  userId?: string;
}

export type GitHubCallbackResult =
  | { mode: 'login'; next: string; login: LoginResult }
  | { mode: 'bind'; next: string; user: PublicUser };

export interface GitHubAuthServiceOptions {
  users: UserRepository;
  auth: AuthService;
  audit?: AuditRepository;
  config: GitHubOAuthConfig | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveGitHubRedirectUri(requestUrl: string, siteUrl?: string): string {
  let origin = '';
  const configured = trimmed(siteUrl);
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') origin = parsed.origin;
    } catch {
      origin = '';
    }
  }
  if (!origin) {
    try {
      origin = new URL(requestUrl).origin;
    } catch {
      origin = '';
    }
  }
  return origin ? `${origin}${GITHUB_OAUTH_CALLBACK_PATH}` : GITHUB_OAUTH_CALLBACK_PATH;
}

export function getGitHubOAuthConfig(
  env: Pick<Cloudflare.Env, 'GITHUB_OAUTH_CLIENT_ID' | 'GITHUB_OAUTH_CLIENT_SECRET' | 'SITE_URL'>,
  requestUrl: string,
): GitHubOAuthConfig | null {
  const clientId = trimmed(env.GITHUB_OAUTH_CLIENT_ID);
  const clientSecret = trimmed(env.GITHUB_OAUTH_CLIENT_SECRET);
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    redirectUri: resolveGitHubRedirectUri(requestUrl, trimmed(env.SITE_URL)),
  };
}

export function isGitHubOAuthConfigured(
  env: Pick<Cloudflare.Env, 'GITHUB_OAUTH_CLIENT_ID' | 'GITHUB_OAUTH_CLIENT_SECRET'>,
): boolean {
  return Boolean(trimmed(env.GITHUB_OAUTH_CLIENT_ID) && trimmed(env.GITHUB_OAUTH_CLIENT_SECRET));
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function hmacBase64Url(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return base64UrlEncode(new Uint8Array(signature));
}

function stateInvalidError(): AppError {
  return new AppError(400, 'GITHUB_OAUTH_STATE_INVALID', 'GitHub 登录请求已失效，请重新发起');
}

/**
 * State is a stateless HMAC-signed token (keyed by the OAuth client secret), so
 * the callback survives Worker isolates without extra KV writes. The payload is
 * bound to the mode, an expiry, an optional Lumiaki user id (bind mode) and a
 * one-time nonce; the authorization code itself is single-use at GitHub.
 */
export async function createGitHubOAuthState(
  config: Pick<GitHubOAuthConfig, 'clientSecret'>,
  input: {
    mode: GitHubOAuthMode;
    userId?: string;
    next: string;
    now?: number;
    ttlMs?: number;
  },
): Promise<string> {
  const payload: GitHubOAuthStatePayload = {
    v: 1,
    mode: input.mode,
    nonce: randomToken(18),
    next: sanitizeNextPath(input.next, input.mode === 'bind' ? '/admin/account' : '/admin'),
    exp: (input.now ?? Date.now()) + (input.ttlMs ?? GITHUB_OAUTH_STATE_TTL_MS),
    ...(input.mode === 'bind' && input.userId ? { userId: input.userId } : {}),
  };
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await hmacBase64Url(config.clientSecret, encoded);
  return `${encoded}.${signature}`;
}

export async function verifyGitHubOAuthState(
  config: Pick<GitHubOAuthConfig, 'clientSecret'>,
  state: string,
  now = Date.now(),
): Promise<GitHubOAuthStatePayload> {
  const [encoded, signature, extra] = state.split('.');
  if (!encoded || !signature || extra !== undefined) throw stateInvalidError();
  const expected = await hmacBase64Url(config.clientSecret, encoded);
  if (!timingSafeEqualString(signature, expected)) throw stateInvalidError();

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded)));
  } catch {
    throw stateInvalidError();
  }
  if (!parsed || typeof parsed !== 'object') throw stateInvalidError();
  const candidate = parsed as Partial<GitHubOAuthStatePayload>;
  if (
    candidate.v !== 1 ||
    (candidate.mode !== 'login' && candidate.mode !== 'bind') ||
    typeof candidate.nonce !== 'string' ||
    !candidate.nonce ||
    typeof candidate.next !== 'string' ||
    typeof candidate.exp !== 'number' ||
    !Number.isFinite(candidate.exp)
  ) {
    throw stateInvalidError();
  }
  if (candidate.exp <= now) throw stateInvalidError();
  if (candidate.mode === 'bind' && (typeof candidate.userId !== 'string' || !candidate.userId)) {
    throw stateInvalidError();
  }
  return {
    v: 1,
    mode: candidate.mode,
    nonce: candidate.nonce,
    next: candidate.next,
    exp: candidate.exp,
    ...(typeof candidate.userId === 'string' ? { userId: candidate.userId } : {}),
  };
}

export function buildGitHubAuthorizeUrl(config: GitHubOAuthConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: GITHUB_OAUTH_SCOPE,
    state,
    allow_signup: 'false',
  });
  return `${GITHUB_OAUTH_AUTHORIZE_URL}?${params.toString()}`;
}

async function readJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const data = (await response.json()) as unknown;
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint/i.test(error.message);
}

function networkTimeoutSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(10_000)
    : undefined;
}

export class GitHubAuthService {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: GitHubAuthServiceOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
  }

  get configured(): boolean {
    return this.options.config !== null;
  }

  private requireConfig(): GitHubOAuthConfig {
    const config = this.options.config;
    if (!config) {
      throw new AppError(
        503,
        'GITHUB_OAUTH_NOT_CONFIGURED',
        '站点尚未配置 GitHub 登录（GITHUB_OAUTH_CLIENT_ID / GITHUB_OAUTH_CLIENT_SECRET）',
      );
    }
    return config;
  }

  async buildAuthorizeUrl(input: {
    mode: GitHubOAuthMode;
    userId?: string;
    next: string;
  }): Promise<string> {
    const config = this.requireConfig();
    if (input.mode === 'bind' && !input.userId) {
      throw new AppError(400, 'GITHUB_OAUTH_STATE_INVALID', '绑定 GitHub 需要先登录');
    }
    const state = await createGitHubOAuthState(config, {
      mode: input.mode,
      ...(input.userId ? { userId: input.userId } : {}),
      next: input.next,
      now: this.now(),
    });
    return buildGitHubAuthorizeUrl(config, state);
  }

  /**
   * Completes the OAuth callback. Login mode only signs in an existing Lumiaki
   * account whose GitHub identity is bound; bind mode attaches the GitHub
   * identity to the currently authenticated Lumiaki account (never creates users).
   */
  async complete(input: {
    code: string;
    state: string;
    currentUserId: string | null;
    userAgent?: string;
    ip?: string;
    requestId?: string;
  }): Promise<GitHubCallbackResult> {
    const config = this.requireConfig();
    const state = await verifyGitHubOAuthState(config, input.state, this.now());
    if (state.mode === 'bind') {
      if (!input.currentUserId || input.currentUserId !== state.userId) {
        throw new AppError(
          401,
          'GITHUB_BIND_SESSION_MISMATCH',
          '登录状态已失效，请重新登录后再绑定 GitHub',
        );
      }
    }

    const profile = await this.fetchGitHubProfile(await this.exchangeCode(config, input.code));
    const next = sanitizeNextPath(
      state.next,
      state.mode === 'bind' ? '/admin/account' : '/admin',
    );

    if (state.mode === 'login') {
      const user = await this.options.users.findByGithubId(profile.id);
      if (!user) {
        if (this.options.audit) {
          await recordAudit(this.options.audit, {
            action: 'auth.github.login.denied',
            actorId: null,
            requestId: input.requestId,
            metadata: { githubLogin: profile.login },
          });
        }
        throw new AppError(
          401,
          'GITHUB_ACCOUNT_NOT_BOUND',
          '该 GitHub 账号尚未绑定 Lumiaki 账号，请先使用邮箱密码登录后在个人资料中绑定',
        );
      }
      let sessionUser = user;
      if (user.githubLogin !== profile.login) {
        await this.options.users.updateGithubLogin(user.id, profile.login);
        sessionUser = { ...user, githubLogin: profile.login };
      }
      const login = await this.options.auth.issueSession(sessionUser, {
        userAgent: input.userAgent,
        ip: input.ip,
        requestId: input.requestId,
        auditAction: 'auth.github.login',
        auditMetadata: { githubLogin: profile.login },
      });
      return { mode: 'login', next, login };
    }

    const user = await this.options.users.findById(state.userId ?? '');
    if (!user) throw new NotFoundError('账号不存在');
    const existing = await this.options.users.findByGithubId(profile.id);
    if (existing && existing.id !== user.id) {
      throw new AppError(409, 'GITHUB_ACCOUNT_TAKEN', '该 GitHub 账号已绑定到其他 Lumiaki 账号');
    }
    if (user.githubId && user.githubId !== profile.id) {
      throw new AppError(
        409,
        'GITHUB_ALREADY_BOUND_OTHER',
        '当前账号已绑定其他 GitHub 账号，请先解除绑定',
      );
    }
    let updated;
    try {
      updated = await this.options.users.bindGithub(user.id, {
        githubId: profile.id,
        githubLogin: profile.login,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new AppError(409, 'GITHUB_ACCOUNT_TAKEN', '该 GitHub 账号已绑定到其他 Lumiaki 账号');
      }
      throw error;
    }
    if (!updated) throw new NotFoundError('账号不存在');
    if (this.options.audit) {
      await recordAudit(this.options.audit, {
        action: 'auth.github.bind',
        actorId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        requestId: input.requestId,
        metadata: { githubLogin: profile.login },
      });
    }
    return { mode: 'bind', next, user: publicUser(updated) };
  }

  async unbind(input: {
    userId: string;
    actorId: string | null;
    requestId?: string;
  }): Promise<PublicUser> {
    const user = await this.options.users.findById(input.userId);
    if (!user) throw new NotFoundError('账号不存在');
    if (!user.githubId) return publicUser(user);
    await this.options.users.unbindGithub(user.id);
    const updated = (await this.options.users.findById(user.id)) ?? user;
    if (this.options.audit) {
      await recordAudit(this.options.audit, {
        action: 'auth.github.unbind',
        actorId: input.actorId,
        resourceType: 'user',
        resourceId: user.id,
        requestId: input.requestId,
        metadata: {
          githubLogin: user.githubLogin,
          byAdmin: Boolean(input.actorId && input.actorId !== user.id),
        },
      });
    }
    return publicUser(updated);
  }

  private async exchangeCode(config: GitHubOAuthConfig, code: string): Promise<string> {
    const trimmedCode = code.trim();
    if (!trimmedCode) {
      throw new AppError(400, 'GITHUB_OAUTH_FAILED', 'GitHub 授权码缺失');
    }
    let response: Response;
    try {
      response = await this.fetchImpl(GITHUB_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Lumiaki',
        },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          code: trimmedCode,
          redirect_uri: config.redirectUri,
        }),
        signal: networkTimeoutSignal(),
      });
    } catch {
      throw new AppError(502, 'GITHUB_OAUTH_UNAVAILABLE', 'GitHub 授权服务暂时不可用，请稍后重试', {
        retryable: true,
      });
    }
    const payload = await readJsonObject(response);
    if (!response.ok || !payload) {
      throw new AppError(502, 'GITHUB_OAUTH_FAILED', 'GitHub 授权失败，请稍后重试', {
        retryable: response.status >= 500,
      });
    }
    if (typeof payload.error === 'string') {
      throw new AppError(400, 'GITHUB_OAUTH_FAILED', 'GitHub 授权失败，请重新发起登录');
    }
    const token = typeof payload.access_token === 'string' ? payload.access_token.trim() : '';
    if (!token) {
      throw new AppError(502, 'GITHUB_OAUTH_FAILED', 'GitHub 授权响应缺少 access token');
    }
    return token;
  }

  private async fetchGitHubProfile(token: string): Promise<GitHubProfile> {
    let response: Response;
    try {
      response = await this.fetchImpl(GITHUB_OAUTH_USER_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'Lumiaki',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: networkTimeoutSignal(),
      });
    } catch {
      throw new AppError(502, 'GITHUB_OAUTH_UNAVAILABLE', 'GitHub 服务暂时不可用，请稍后重试', {
        retryable: true,
      });
    }
    const payload = await readJsonObject(response);
    if (!response.ok || !payload) {
      throw new AppError(502, 'GITHUB_OAUTH_FAILED', '无法读取 GitHub 账号信息，请稍后重试', {
        retryable: response.status >= 500,
      });
    }
    const rawId = payload.id;
    const id =
      typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId > 0
        ? String(rawId)
        : typeof rawId === 'string' && /^\d+$/.test(rawId)
          ? rawId
          : '';
    const login = typeof payload.login === 'string' ? payload.login.trim() : '';
    if (!id || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(login)) {
      throw new AppError(502, 'GITHUB_OAUTH_FAILED', 'GitHub 返回了无法识别的账号信息');
    }
    return { id, login };
  }
}

/**
 * Builds the service from Worker env/request. `config` is null when the OAuth
 * app is not configured; unbind still works without credentials.
 */
export function createGitHubAuthService(
  env: Cloudflare.Env,
  requestUrl: string,
  fetchImpl?: typeof fetch,
): GitHubAuthService {
  const users = new UserRepository(env.DB);
  const audit = new AuditRepository(env.DB);
  const auth = new AuthService({
    users,
    sessions: new SessionRepository(env.DB),
    audit,
  });
  return new GitHubAuthService({
    users,
    auth,
    audit,
    config: getGitHubOAuthConfig(env, requestUrl),
    ...(fetchImpl ? { fetchImpl } : {}),
  });
}
