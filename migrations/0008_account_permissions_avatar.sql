-- Lumia Blog — 账号头像与附加权限（角色边界保持不变）
ALTER TABLE users ADD COLUMN avatar_url TEXT;
ALTER TABLE users ADD COLUMN permissions_json TEXT NOT NULL DEFAULT '[]';
