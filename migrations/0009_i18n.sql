-- Multilingual public site: per-locale posts/pages grouped by translation_group_id,
-- plus translation tables for shared categories and tags.

ALTER TABLE posts ADD COLUMN locale TEXT NOT NULL DEFAULT 'zh-CN';
ALTER TABLE posts ADD COLUMN translation_group_id TEXT;
UPDATE posts SET translation_group_id = id WHERE translation_group_id IS NULL;
DROP INDEX IF EXISTS idx_posts_slug;
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_locale_slug ON posts(locale, slug);
CREATE INDEX IF NOT EXISTS idx_posts_translation_group ON posts(translation_group_id);
CREATE INDEX IF NOT EXISTS idx_posts_locale_status_updated ON posts(locale, status, updated_at);

ALTER TABLE pages ADD COLUMN locale TEXT NOT NULL DEFAULT 'zh-CN';
ALTER TABLE pages ADD COLUMN translation_group_id TEXT;
UPDATE pages SET translation_group_id = id WHERE translation_group_id IS NULL;
DROP INDEX IF EXISTS idx_pages_slug;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pages_locale_slug ON pages(locale, slug);
CREATE INDEX IF NOT EXISTS idx_pages_translation_group ON pages(translation_group_id);
CREATE INDEX IF NOT EXISTS idx_pages_locale_status_updated ON pages(locale, status, updated_at);

CREATE TABLE IF NOT EXISTS category_translations (
  category_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  description TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (category_id, locale),
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_category_translations_locale ON category_translations(locale);

CREATE TABLE IF NOT EXISTS tag_translations (
  tag_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (tag_id, locale),
  FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_tag_translations_locale ON tag_translations(locale);
