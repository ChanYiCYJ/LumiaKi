-- Homepage "Writing about" focus items stored in the existing site_settings table.
-- Missing keys fall back to the defaults in src/config/site.ts.
INSERT OR IGNORE INTO site_settings (key, value_json, updated_at) VALUES
  ('focus', '[{"label":"AI Engineering"},{"label":"Web Development"},{"label":"Knowledge Systems"}]', CURRENT_TIMESTAMP);
