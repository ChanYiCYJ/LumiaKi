import type { AccountPermission } from '@/config/account-permissions';
import type { AuditRepository } from '../db/audit-repository';
import type { SessionRepository, SessionRecord } from '../db/session-repository';
import type { UserRecord, UserRepository, UserRole } from '../db/user-repository';
import { BadRequestError, ConflictError, UnauthorizedError } from '../http/errors';
import {
  PASSWORD_ITERATIONS,
  createPasswordSalt,
  derivePassword,
  randomToken,
  sha256Hex,
  timingSafeEqualString,
} from './crypto';
import { SESSION_TTL_DAYS } from '../http/cookies';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
  permissions: AccountPermission[];
  githubLogin: string | null;
  githubBoundAt: string | null;
}

export interface AuthContext {
  user: PublicUser;
  session: SessionRecord;
  csrfToken: string;
}

export interface LoginResult {
  user: PublicUser;
  token: string;
  csrfToken: string;
  expiresAt: string;
  session: SessionRecord;
}

export function publicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    avatarUrl: user.avatarUrl,
    permissions: user.permissions,
    githubLogin: user.githubLogin,
    githubBoundAt: user.githubBoundAt,
  };
}

export function validatePassword(password: string): void {
  if (typeof password !== 'string' || password.length < 10) {
    throw new BadRequestError('密码至少需要 10 个字符');
  }
  if (password.length > 200) throw new BadRequestError('密码过长（最多 200 字符）');
}

export function validateEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized) || normalized.length > 254) {
    throw new BadRequestError('邮箱格式不合法');
  }
  return normalized;
}

export interface AuthServiceOptions {
  users: UserRepository;
  sessions: SessionRepository;
  audit?: AuditRepository;
  adminBootstrapToken?: string;
  defaultAdminEmail?: string;
}

/**
 * Password/session authentication with server-side sessions in D1.
 * Cookies are HttpOnly and sessions are stored only as SHA-256 token hashes.
 */
export class AuthService {
  constructor(private readonly options: AuthServiceOptions) {}

  async bootstrap(input: {
    token: string;
    email: string;
    name?: string;
    password: string;
    requestId?: string;
  }): Promise<PublicUser> {
    const expected = this.options.adminBootstrapToken;
    if (!expected) {
      throw new UnauthorizedError('未配置 ADMIN_BOOTSTRAP_TOKEN，无法初始化管理员');
    }
    if (!input.token || !timingSafeEqualString(input.token, expected)) {
      await this.audit('auth.bootstrap.denied', null, input.requestId);
      throw new UnauthorizedError('初始化令牌不正确');
    }
    if ((await this.options.users.count()) > 0) {
      throw new ConflictError('管理员已初始化，请直接登录');
    }
    const email = validateEmail(input.email);
    validatePassword(input.password);
    if (await this.options.users.findByEmail(email)) {
      throw new ConflictError('该邮箱已注册');
    }
    const salt = createPasswordSalt();
    const passwordHash = await derivePassword(input.password, salt, PASSWORD_ITERATIONS);
    const user = await this.options.users.create({
      email,
      name: input.name?.trim() || email.split('@')[0] || 'Admin',
      role: 'admin',
      passwordHash,
      passwordSalt: salt,
      passwordIterations: PASSWORD_ITERATIONS,
    });
    await this.audit('auth.bootstrap', user.id, input.requestId, { email: user.email });
    return publicUser(user);
  }

  async login(input: {
    email: string;
    password: string;
    userAgent?: string;
    ip?: string;
    requestId?: string;
  }): Promise<LoginResult> {
    const email = validateEmail(input.email);
    const user = await this.options.users.findByEmail(email);
    if (!user) {
      await this.options.sessions.deleteExpired();
      await this.audit('auth.login.failed', null, input.requestId, { email });
      throw new UnauthorizedError('邮箱或密码不正确');
    }
    const hash = await derivePassword(input.password, user.passwordSalt, user.passwordIterations);
    if (!timingSafeEqualString(hash, user.passwordHash)) {
      await this.audit('auth.login.failed', user.id, input.requestId);
      throw new UnauthorizedError('邮箱或密码不正确');
    }
    return this.issueSession(user, {
      userAgent: input.userAgent,
      ip: input.ip,
      requestId: input.requestId,
    });
  }

  /**
   * Creates a server-side session for an already-verified identity. Used by
   * password login and server-side OAuth callbacks; callers must not expose it
   * without verifying the user first.
   */
  async issueSession(
    user: UserRecord,
    input: {
      userAgent?: string;
      ip?: string;
      requestId?: string;
      auditAction?: string;
      auditMetadata?: Record<string, unknown>;
    } = {},
  ): Promise<LoginResult> {
    const token = randomToken(32);
    const tokenHash = await sha256Hex(token);
    const csrfToken = randomToken(24);
    const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1_000).toISOString();
    const session = await this.options.sessions.create({
      tokenHash,
      userId: user.id,
      csrfToken,
      expiresAt,
      userAgent: input.userAgent?.slice(0, 300) ?? null,
      ip: input.ip?.slice(0, 80) ?? null,
    });
    await this.options.sessions.deleteExpired();
    await this.options.users.updateLastLogin(user.id);
    await this.audit(input.auditAction ?? 'auth.login', user.id, input.requestId, input.auditMetadata);
    return { user: publicUser(user), token, csrfToken, expiresAt, session };
  }

  async authenticate(token: string | null | undefined): Promise<AuthContext | null> {
    if (!token) return null;
    const tokenHash = await sha256Hex(token);
    const session = await this.options.sessions.findByTokenHash(tokenHash);
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      await this.options.sessions.deleteByTokenHash(tokenHash);
      return null;
    }
    const user = await this.options.users.findById(session.userId);
    if (!user) {
      await this.options.sessions.deleteByTokenHash(tokenHash);
      return null;
    }
    const lastSeen = new Date(session.lastSeenAt).getTime();
    if (Date.now() - lastSeen > 5 * 60_000) {
      await this.options.sessions.touch(tokenHash);
    }
    return { user: publicUser(user), session, csrfToken: session.csrfToken };
  }

  async logout(token: string | null | undefined): Promise<void> {
    if (!token) return;
    const hash = await sha256Hex(token);
    await this.options.sessions.deleteByTokenHash(hash);
  }

  async registerUser(input: {
    email: string;
    name: string;
    password: string;
    role: UserRole;
    avatarUrl?: string | null;
    permissions?: readonly AccountPermission[];
    actorId: string | null;
    requestId?: string;
  }): Promise<PublicUser> {
    // Only trusted server-side flows should call this. There is deliberately no
    // public self-registration endpoint in this single-owner product.
    const email = validateEmail(input.email);
    validatePassword(input.password);
    if (await this.options.users.findByEmail(email)) throw new ConflictError('该邮箱已注册');
    const salt = createPasswordSalt();
    const user = await this.options.users.create({
      email,
      name: input.name.trim() || email,
      role: input.role,
      avatarUrl: input.avatarUrl ?? null,
      ...(input.permissions ? { permissions: input.permissions } : {}),
      passwordHash: await derivePassword(input.password, salt, PASSWORD_ITERATIONS),
      passwordSalt: salt,
      passwordIterations: PASSWORD_ITERATIONS,
    });
    await this.audit('user.create', input.actorId, input.requestId, {
      userId: user.id,
      role: user.role,
      permissions: user.permissions,
    });
    return publicUser(user);
  }

  private async audit(
    action: string,
    actorId: string | null,
    requestId?: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await this.options.audit?.record({
        action,
        actorId,
        requestId,
        metadata,
      });
    } catch {
      // Audit failure must not turn a valid login into a 500, but it is logged.
      console.error('[auth] audit write failed', { action });
    }
  }
}
