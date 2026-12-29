-- Global media library metadata: original filename, description, category,
-- tags, thumbnails/posters, checksum for de-duplication and an update timestamp.
-- Existing rows are backfilled so the media table stays the single source of truth.

ALTER TABLE media ADD COLUMN original_filename TEXT;
ALTER TABLE media ADD COLUMN description TEXT;
ALTER TABLE media ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE media ADD COLUMN category TEXT NOT NULL DEFAULT 'uncategorized';
ALTER TABLE media ADD COLUMN thumbnail_r2_key TEXT;
ALTER TABLE media ADD COLUMN thumbnail_mime_type TEXT;
ALTER TABLE media ADD COLUMN checksum TEXT;
ALTER TABLE media ADD COLUMN updated_at TEXT;

UPDATE media SET original_filename = filename WHERE original_filename IS NULL;
UPDATE media SET updated_at = created_at WHERE updated_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_media_updated ON media(updated_at);
CREATE INDEX IF NOT EXISTS idx_media_category ON media(category);
CREATE INDEX IF NOT EXISTS idx_media_checksum ON media(checksum);
