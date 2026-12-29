-- Chat attachments reference uploaded media rows. The descriptor is stored on
-- the message so history renders the same image/file chips without re-querying
-- R2 or trusting client-supplied URLs. Existing messages default to no files.
ALTER TABLE messages ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]';
