-- AI translation jobs + one-translation-per-locale guarantees.
-- Jobs are queued when an original post is published (automatic) or when an
-- editor asks for a first/refresh translation (manual). Translating always
-- writes a draft revision of the target post; originals are never overwritten.

CREATE TABLE IF NOT EXISTS translation_jobs (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL DEFAULT 'post',
  source_post_id TEXT NOT NULL,
  translation_group_id TEXT NOT NULL,
  source_locale TEXT NOT NULL,
  source_revision_id TEXT NOT NULL,
  target_locale TEXT NOT NULL,
  target_post_id TEXT,
  target_revision_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  trigger TEXT NOT NULL DEFAULT 'manual',
  provider_id TEXT,
  model_id TEXT,
  optimize INTEGER NOT NULL DEFAULT 1,
  use_search INTEGER NOT NULL DEFAULT 0,
  instructions TEXT,
  actor_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_translation_jobs_group_target
  ON translation_jobs(translation_group_id, target_locale, created_at);
CREATE INDEX IF NOT EXISTS idx_translation_jobs_status
  ON translation_jobs(status, created_at);
CREATE INDEX IF NOT EXISTS idx_translation_jobs_source
  ON translation_jobs(source_post_id, source_revision_id);

-- Only one in-flight job per translation/locale/source revision. Completed or
-- failed jobs stay in history and never block a later manual retry.
CREATE UNIQUE INDEX IF NOT EXISTS idx_translation_jobs_active_unique
  ON translation_jobs(translation_group_id, target_locale, source_revision_id)
  WHERE status IN ('queued', 'running');

-- One persisted post/page per translation group and locale. This closes the
-- check-then-insert race in createTranslation.
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_translation_group_locale
  ON posts(translation_group_id, locale)
  WHERE translation_group_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_pages_translation_group_locale
  ON pages(translation_group_id, locale)
  WHERE translation_group_id IS NOT NULL;
