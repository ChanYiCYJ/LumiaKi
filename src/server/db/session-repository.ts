import type { Db } from './repository';
import { isoNow } from './repository';

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  csrfToken: string;
  createdAt: string;
  expiresAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  ip: string | null;
}

function mapSession(row: SessionRow): SessionRecord {
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    csrfToken: row.csrf_token,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastSeenAt: row.last_seen_at,
    userAgent: row.user_agent,
    ip: row.ip,
  };
}

interface SessionRow {
  token_hash: string;
  user_id: string;
  csrf_token: string;
  created_at: string;
  expires_at: string;
  last_seen_at: string;
  user_agent: string | null;
  ip: string | null;
}

export class SessionRepository {
  constructor(private readonly db: Db) {}

  async create(input: {
    tokenHash: string;
    userId: string;
    csrfToken: string;
    expiresAt: string;
    userAgent?: string | null;
    ip?: string | null;
  }): Promise<SessionRecord> {
    const now = isoNow();
    await this.db
      .prepare(
        `INSERT INTO sessions
          (token_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, user_agent, ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.tokenHash,
        input.userId,
        input.csrfToken,
        now,
        input.expiresAt,
        now,
        input.userAgent ?? null,
        input.ip ?? null,
      )
      .run();
    const session = await this.findByTokenHash(input.tokenHash);
    if (!session) throw new Error('Failed to create session');
    return session;
  }

  async findByTokenHash(tokenHash: string): Promise<SessionRecord | null> {
    const row = await this.db
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .bind(tokenHash)
      .first<SessionRow>();
    return row ? mapSession(row) : null;
  }

  async touch(tokenHash: string, at = isoNow()): Promise<void> {
    await this.db
      .prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
      .bind(at, tokenHash)
      .run();
  }

  async deleteByTokenHash(tokenHash: string): Promise<void> {
    await this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }

  async deleteForUser(userId: string): Promise<void> {
    await this.db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();
  }

  async deleteExpired(now = isoNow()): Promise<void> {
    await this.db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run();
  }
}
