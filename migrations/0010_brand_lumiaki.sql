-- Rename the default site name if it still uses the legacy brand.
-- Existing deployments keep all custom site names unchanged.
UPDATE site_settings
SET value_json = '"Lumiaki"', updated_at = CURRENT_TIMESTAMP
WHERE key = 'siteName' AND value_json = '"Lumia Blog"';
