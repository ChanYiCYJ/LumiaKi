-- Default site metadata. No secrets are stored here; provider API keys live in
-- Cloudflare Worker Secrets or .dev.vars, never in D1.

INSERT OR IGNORE INTO site_settings (key, value_json, updated_at)
VALUES
  ('siteName', '"Lumia Blog"', CURRENT_TIMESTAMP),
  ('description', '"An AI-native personal blog about ideas, code and writing."', CURRENT_TIMESTAMP),
  ('defaultTheme', '"system"', CURRENT_TIMESTAMP),
  ('language', '"zh-CN"', CURRENT_TIMESTAMP),
  ('timezone', '"Asia/Hong_Kong"', CURRENT_TIMESTAMP);
