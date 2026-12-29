-- One-time high-risk approvals: an approval may be verified during a tool call,
-- then consumed after the operation succeeds so it cannot be replayed.
ALTER TABLE approvals ADD COLUMN used_at TEXT;
