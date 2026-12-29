-- Lumia Blog — 外部内容导入令牌与导入映射
-- 应用方式：npm run db:migrate:local / npm run db:migrate:remote

-- 机器可用令牌：只存 SHA-256(secret) 与可检索的明文 prefix。
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  last_used_at TEXT,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_created_by ON api_tokens(created_by, created_at);

-- 导入幂等映射：同一来源的同一外部路径只对应一篇文章。
CREATE TABLE IF NOT EXISTS content_imports (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  external_id TEXT NOT NULL,
  checksum TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'imported',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(source, external_id)
);
CREATE INDEX IF NOT EXISTS idx_content_imports_target ON content_imports(target_type, target_id);
