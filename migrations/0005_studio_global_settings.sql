-- Studio global settings: extend the existing site_settings key/value table.
-- No duplicate settings table or homepage JSON is introduced.

-- The legacy default description was English while the public site used the
-- Chinese site.description. Keep a single source of truth without overwriting
-- an admin-customized value.
UPDATE site_settings
SET value_json = '"Lumia 的个人博客与知识空间，记录 AI 工程、Web 开发与长期主义的思考。"'
WHERE key = 'description'
  AND value_json = '"An AI-native personal blog about ideas, code and writing."';

INSERT OR IGNORE INTO site_settings (key, value_json, updated_at) VALUES
  ('homeBio', '"写代码，也写关于代码的思考。这里存放一些可以被反复阅读的长文，关于智能系统、网页与知识的组织方式。"', CURRENT_TIMESTAMP),
  ('tagline', '"Personal Blog & Knowledge Space"', CURRENT_TIMESTAMP),
  ('footerNote', '"写作、代码与长期主义。"', CURRENT_TIMESTAMP),
  ('navigation', '[{"label":"Home","href":"/"},{"label":"Articles","href":"/articles"},{"label":"Categories","href":"/categories"},{"label":"Tags","href":"/tags"},{"label":"About","href":"/about"}]', CURRENT_TIMESTAMP),
  ('logoUrl', '""', CURRENT_TIMESTAMP),
  ('faviconUrl', '"/favicon.svg"', CURRENT_TIMESTAMP);
