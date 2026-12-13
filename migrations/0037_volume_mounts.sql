-- migrate:up

-- volume เดียว mount ได้หลาย component ในโปรเจกต์ compose (0.1.32)
--
-- ADDITIVE ล้วน: mount หลักยังอยู่ที่ volumes.component_id + mount_path + read_only เหมือนเดิม
-- (single mode และ volume ที่มีอยู่ทำงานแบบเดิมเป๊ะ ไม่ต้องย้ายข้อมูล) ตารางนี้เก็บ
-- "mount เพิ่ม" ให้ component อื่นในโปรเจกต์เดียวกัน — mount path และ read-only แยกต่อ component
-- เช่น secrets → app (ro) เป็น mount หลัก, worker (ro) และ postgres (ro) เป็น mount เพิ่ม
--
-- กฎที่ control-api บังคับ (volumes/store.ts):
--   - volume ต้องมี mount หลัก (component_id ไม่ว่าง) ก่อนจึงเพิ่ม mount ได้
--   - component หนึ่ง mount volume เดียวกันได้ครั้งเดียว (รวม mount หลัก)
--   - access_mode 'single-writer' → มี mount แบบเขียนได้ (read_only = 0) ได้ component เดียว
--
-- ลบ component → mount เพิ่มของ component นั้นหายตาม (CASCADE) · ลบ volume (soft delete
-- ด้วย lifecycle) แถวยังอยู่แต่ไม่ถูกโหลด เพราะ loader อ่านเฉพาะ volume ที่ active

CREATE TABLE volume_mounts (
  volume_id TEXT NOT NULL REFERENCES volumes(id) ON DELETE CASCADE,
  component_id TEXT NOT NULL REFERENCES project_components(id) ON DELETE CASCADE,
  mount_path TEXT NOT NULL,
  read_only INTEGER NOT NULL DEFAULT 0 CHECK (read_only IN (0, 1)),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (volume_id, component_id)
);

CREATE INDEX idx_volume_mounts_component ON volume_mounts(component_id);

-- migrate:down

DROP INDEX IF EXISTS idx_volume_mounts_component;
DROP TABLE IF EXISTS volume_mounts;
