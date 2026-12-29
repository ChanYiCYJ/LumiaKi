-- Optional provider API keys saved from the admin UI.
-- Only AES-256-GCM ciphertext is stored here. The encryption key stays in the
-- Worker Secret CREDENTIALS_ENCRYPTION_KEY and never reaches D1 or the browser.
CREATE TABLE IF NOT EXISTS provider_credentials (
  provider_id TEXT PRIMARY KEY NOT NULL,
  base_url TEXT NOT NULL,
  secret_name TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
