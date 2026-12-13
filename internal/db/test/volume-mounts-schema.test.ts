/**
 * volume_mounts schema (0037, 0.1.32) — volume เดียว mount ได้หลาย component
 *
 * ครอบคลุม: up สร้างตาราง + index · PK (volume_id, component_id) กันซ้ำ · CHECK read_only ·
 * ลบ component → แถวหายตาม (CASCADE) · down ลบตารางทิ้งโดย volumes เดิมไม่กระทบ
 */

import { describe, expect, test } from "bun:test";
import { loadMigrations, migrateDown, migrateUp, migrationsDir, openDatabase } from "../src";

const all = loadMigrations(migrationsDir());
const through0037 = all.filter((m) => m.version <= "0037");

function setup() {
  const db = openDatabase({ path: ":memory:" });
  migrateUp(db, through0037);
  db.query(
    `INSERT INTO projects (id, name, status, mode, dockerfile_path, build_context, restart_policy, deploy_timeout_sec, created_at, updated_at)
     VALUES ('p1', 'p', 'new', 'compose', 'Dockerfile', '.', 'unless-stopped', 900, 1, 1)`,
  ).run();
  for (const c of ["app", "worker"]) {
    db.query(
      `INSERT INTO project_components (id, project_id, name, role, source_kind, image_ref, created_at, updated_at)
       VALUES (?, 'p1', ?, 'app', 'image', 'x:1', 1, 1)`,
    ).run(c, c);
  }
  db.query(
    `INSERT INTO volumes (id, project_id, display_name, docker_name, mount_path, component_id, created_at, updated_at)
     VALUES ('v1', 'p1', 'uploads', 'zxvol-v1', '/app/up', 'app', 1, 1)`,
  ).run();
  return db;
}

const insertMount = (db: ReturnType<typeof setup>, componentId: string, readOnly = 0) =>
  db
    .query(
      `INSERT INTO volume_mounts (volume_id, component_id, mount_path, read_only, created_at)
       VALUES ('v1', ?, '/app/up', ?, 1)`,
    )
    .run(componentId, readOnly);

describe("0037 volume_mounts", () => {
  test("up: เพิ่ม mount ได้ · component เดียวกันซ้ำไม่ได้ · read_only ต้องเป็น 0/1", () => {
    const db = setup();
    insertMount(db, "worker", 1);
    expect(() => insertMount(db, "worker")).toThrow();
    expect(() => insertMount(db, "app", 2)).toThrow();
    const idx = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_volume_mounts_component'",
      )
      .get();
    expect(idx?.name).toBe("idx_volume_mounts_component");
  });

  test("ลบ component → mount ของ component นั้นหายตาม (ON DELETE CASCADE)", () => {
    const db = setup();
    insertMount(db, "worker");
    db.query("DELETE FROM project_components WHERE id = 'worker'").run();
    expect(db.query<{ n: number }, []>("SELECT count(*) AS n FROM volume_mounts").get()?.n).toBe(0);
  });

  test("down: ลบตาราง volume_mounts · volumes และ mount หลักเดิมยังอยู่ครบ", () => {
    const db = setup();
    insertMount(db, "worker");
    migrateDown(db, through0037, 1);
    const table = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'volume_mounts'",
      )
      .get();
    expect(table).toBeNull();
    const vol = db
      .query<{ component_id: string; mount_path: string }, []>(
        "SELECT component_id, mount_path FROM volumes WHERE id = 'v1'",
      )
      .get();
    expect(vol).toEqual({ component_id: "app", mount_path: "/app/up" });
    // up อีกรอบได้ (down สะอาด)
    migrateUp(db, through0037);
    insertMount(db, "worker");
  });
});
