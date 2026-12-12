-- migrate:up

-- GitHub App แยกตามเจ้าของ (0.1.29) — developer สร้างและเชื่อม app ของตัวเองได้
--   เจ้าของ (owner_user_id) และ admin  จัดการได้ทุกอย่าง: ติดตั้ง ลบ ให้สิทธิ์คนอื่น
--   คนที่ได้รับสิทธิ์ (github_app_grants)  เห็นและเลือก repo จาก app นั้นตอนตั้ง source ได้
--   คนอื่น                                 ไม่เห็น app นั้นเลย
-- app ที่มีอยู่ก่อนรุ่นนี้ไม่มีเจ้าของ (NULL) = app ของระบบ เห็นเฉพาะ admin จนกว่าจะให้สิทธิ์
-- ลบบัญชีเจ้าของ → owner กลายเป็น NULL (app ไม่หาย โปรเจกต์ที่ใช้อยู่ยัง deploy ได้)
ALTER TABLE github_apps ADD COLUMN owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX idx_github_apps_owner ON github_apps(owner_user_id);

CREATE TABLE github_app_grants (
  app_id TEXT NOT NULL REFERENCES github_apps(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- ใครเป็นคนให้สิทธิ์ — NULL เมื่อบัญชีนั้นถูกลบไปแล้ว
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, user_id)
);

CREATE INDEX idx_github_app_grants_user ON github_app_grants(user_id);

-- migrate:down

DROP INDEX IF EXISTS idx_github_app_grants_user;
DROP TABLE IF EXISTS github_app_grants;
DROP INDEX IF EXISTS idx_github_apps_owner;
ALTER TABLE github_apps DROP COLUMN owner_user_id;
