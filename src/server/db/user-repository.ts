import type { Db } from './repository';
import { isoNow, newId } from './repository';

export type UserRole = 'admin' | 'editor' | 'viewer';

export interface UserRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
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

  async create(input: {
    email: string;
    name: string;
    role: UserRole;
    passwordHash: string;
    passwordSalt: string;
    passwordIterations: number;
  }): Promise<UserRecord> {
    const id = newId();
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO users
          (id, email, name, role, password_hash, password_salt, password_iterations, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.email.trim().toLowerCase(),
        input.name.trim(),
        input.role,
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

  async updateRole(id: string, role: UserRole): Promise<void> {
    await this.db
      .prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
      .bind(role, isoNow(), id)
      .run();
  }
}
