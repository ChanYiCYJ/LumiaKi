-- A Studio Pilot conversation is bound to one page. Global Pilot history keeps
-- scope_page_id NULL and never lists page-scoped conversations.
ALTER TABLE conversations ADD COLUMN scope_page_id TEXT;
CREATE INDEX IF NOT EXISTS idx_conversations_user_scope_updated
  ON conversations(user_id, scope_page_id, updated_at);
