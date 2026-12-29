import type { AccountPermission } from '@/config/account-permissions';
import { normalizeAccountPermissions } from '@/config/account-permissions';
import type { Db } from './repository';
import { isoNow, newId, parseJson, toJson } from './repository';

export type UserRole = 'admin' | 'editor' | 'viewer';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl: string | null;
  permissions: AccountPermission[];
  githubId: string | null;
  githubLogin: string | null;
  githubBoundAt: string | null;
  passwordHash: string;
  passwordSalt: string;
  passwordIterations: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatar_url: string | null;
  permissions_json: string | null;
  github_id: string | null;
  github_login: string | null;
  github_bound_at: string | null;
  password_hash: string;
  password_salt: string;
  password_iterations: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

function mapUser(row: UserRow): UserRecord {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    avatarUrl: row.avatar_url ?? null,
    permissions: normalizeAccountPermissions(parseJson<unknown>(row.permissions_json, [])),
    githubId: row.github_id ?? null,
    githubLogin: row.github_login ?? null,
    githubBoundAt: row.github_bound_at ?? null,
    passwordHash: row.password_hash,
    passwordSalt: row.password_salt,
    passwordIterations: row.password_iterations,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastLoginAt: row.last_login_at,
  };
}

export class UserRepository {
  constructor(private readonly db: Db) {}

  async count(): Promise<number> {
    const row = await this.db.prepare('SELECT COUNT(*) AS count FROM users').first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  async countAdmins(): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'")
      .first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  async list(): Promise<UserRecord[]> {
    const result = await this.db
      .prepare('SELECT * FROM users ORDER BY created_at ASC, email ASC')
      .all<UserRow>();
    return (result.results ?? []).map(mapUser);
  }

  async findById(id: string): Promise<UserRecord | null> {
    const row = await this.db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<UserRow>();
    return row ? mapUser(row) : null;
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE LIMIT 1')
      .bind(email)
      .first<UserRow>();
    return row ? mapUser(row) : null;
  }

  async findByGithubId(githubId: string): Promise<UserRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM users WHERE github_id = ? LIMIT 1')
      .bind(githubId)
      .first<UserRow>();
    return row ? mapUser(row) : null;
  }

  async create(input: {
    email: string;
    name: string;
    role: UserRole;
    passwordHash: string;
    passwordSalt: string;
    passwordIterations: number;
    avatarUrl?: string | null;
    permissions?: readonly AccountPermission[];
  }): Promise<UserRecord> {
    const id = newId();
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO users
          (id, email, name, role, avatar_url, permissions_json, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.email.trim().toLowerCase(),
        input.name.trim(),
        input.role,
        input.avatarUrl ?? null,
        toJson(normalizeAccountPermissions(input.permissions ?? [])),
        input.passwordHash,
        input.passwordSalt,
        input.passwordIterations,
        now,
        now,
      )
      .run();
    const user = await this.findById(id);
    if (!user) throw new Error('Failed to create user');
    return user;
  }

  async updateLastLogin(id: string, at = isoNow()): Promise<void> {
    await this.db
      .prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?')
      .bind(at, at, id)
      .run();
  }

  async bindGithub(id: string, input: { githubId: string; githubLogin: string }): Promise<UserRecord | null> {
    const now = isoNow();
    await this.db
      .prepare(
        `UPDATE users
         SET github_id = ?, github_login = ?, github_bound_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(input.githubId, input.githubLogin, now, now, id)
      .run();
    return this.findById(id);
  }

  async updateGithubLogin(id: string, githubLogin: string): Promise<void> {
    await this.db
      .prepare('UPDATE users SET github_login = ?, updated_at = ? WHERE id = ?')
      .bind(githubLogin, isoNow(), id)
      .run();
  }

  async unbindGithub(id: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE users
         SET github_id = NULL, github_login = NULL, github_bound_at = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .bind(isoNow(), id)
      .run();
  }

  async updateRole(id: string, role: UserRole): Promise<void> {
    await this.db
      .prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
      .bind(role, isoNow(), id)
      .run();
  }

  async updateAccount(
    id: string,
    input: {
      name: string;
      role: UserRole;
      avatarUrl: string | null;
      permissions: readonly AccountPermission[];
    },
  ): Promise<UserRecord | null> {
    await this.db
      .prepare(
        `UPDATE users
         SET name = ?, role = ?, avatar_url = ?, permissions_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        input.name.trim(),
        input.role,
        input.avatarUrl,
        toJson(normalizeAccountPermissions(input.permissions)),
        isoNow(),
        id,
      )
      .run();
    return this.findById(id);
  }
}
