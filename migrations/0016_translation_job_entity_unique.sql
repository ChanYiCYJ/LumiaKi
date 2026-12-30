-- A page and a post may share a translation group id shape; active job
-- de-duplication must include the entity type now that pages use the table.
DROP INDEX IF EXISTS idx_translation_jobs_active_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_translation_jobs_active_unique
  ON translation_jobs(entity_type, translation_group_id, target_locale, source_revision_id)
  WHERE status IN ('queued', 'running');
