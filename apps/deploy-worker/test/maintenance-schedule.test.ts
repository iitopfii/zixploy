/**
 * ตั้งเวลาล้าง cache อัตโนมัติ (0.1.31) — ตัดสินใจว่าถึงรอบหรือยัง และใส่งานลงคิว
 */

import { describe, expect, test } from "bun:test";
import { loadMigrations, migrateUp, migrationsDir, openDatabase } from "@zixploy/db";
import { AUTO_PRUNE_DEFAULTS, parseAutoPruneSettings, ulid } from "@zixploy/shared";
import { capArgs } from "../src/maintenance/prune";
import { dueSlot, lastSlot, maybeEnqueueAutoPrune } from "../src/maintenance/schedule";

const H = 60 * 60 * 1000;
const at = (iso: string) => Date.parse(iso);
const ON = { enabled: true, hourUtc: 20, maxCacheGb: 10 };

function freshDb() {
  const db = openDatabase({ path: ":memory:" });
  migrateUp(db, loadMigrations(migrationsDir()));
  return db;
}

function setSchedule(db: ReturnType<typeof freshDb>, value: unknown) {
  db.query("INSERT INTO system_settings (key, value, updated_at) VALUES ('auto_prune', ?, 0)").run(
    JSON.stringify(value),
  );
}

function jobs(db: ReturnType<typeof freshDb>) {
  return db
    .query<{ type: string; requested_by: string | null; status: string }, []>(
      "SELECT type, requested_by, status FROM maintenance_jobs ORDER BY created_at",
    )
    .all();
}

describe("parseAutoPruneSettings", () => {
  test("ไม่มีค่า/JSON เสีย → default", () => {
    expect(parseAutoPruneSettings(null)).toEqual(AUTO_PRUNE_DEFAULTS);
    expect(parseAutoPruneSettings("{bad")).toEqual(AUTO_PRUNE_DEFAULTS);
  });

  test("ช่องที่ผิดตกไป default ทีละช่อง", () => {
    expect(
      parseAutoPruneSettings(JSON.stringify({ enabled: false, hourUtc: 30, maxCacheGb: 2 })),
    ).toEqual({ enabled: false, hourUtc: AUTO_PRUNE_DEFAULTS.hourUtc, maxCacheGb: 2 });
  });
});

describe("dueSlot", () => {
  test("slot ล่าสุดคือวันนี้ถ้าเลยเวลาแล้ว ไม่งั้นเมื่อวาน", () => {
    expect(lastSlot(20, at("2026-12-12T21:00:00Z"))).toBe(at("2026-12-12T20:00:00Z"));
    expect(lastSlot(20, at("2026-12-12T10:00:00Z"))).toBe(at("2026-12-11T20:00:00Z"));
  });

  test("ถึงเวลาและยังไม่เคยทำ → ทำ", () => {
    expect(dueSlot(ON, at("2026-12-12T20:00:05Z"), null)).toBe(at("2026-12-12T20:00:00Z"));
  });

  test("ทำรอบนี้ไปแล้ว → ไม่ทำซ้ำ · รอบก่อนไม่นับ", () => {
    const now = at("2026-12-12T20:30:00Z");
    expect(dueSlot(ON, now, at("2026-12-12T20:00:05Z"))).toBeNull();
    expect(dueSlot(ON, now, at("2026-12-11T20:00:05Z"))).toBe(at("2026-12-12T20:00:00Z"));
  });

  test("เลยเวลาเกิน 6 ชม. (เพิ่งเปิดใช้ตอนบ่าย) → รอรอบถัดไป", () => {
    expect(dueSlot(ON, at("2026-12-12T20:00:00Z") + 5 * H, null)).not.toBeNull();
    expect(dueSlot(ON, at("2026-12-12T20:00:00Z") + 7 * H, null)).toBeNull();
  });

  test("ปิดอยู่ → ไม่ทำ", () => {
    expect(dueSlot({ ...ON, enabled: false }, at("2026-12-12T20:00:05Z"), null)).toBeNull();
  });
});

describe("maybeEnqueueAutoPrune", () => {
  test("ถึงเวลา → สร้างงาน prune_all ของ auto ครั้งเดียวต่อรอบ", () => {
    const db = freshDb();
    setSchedule(db, ON);
    const now = at("2026-12-12T20:01:00Z");
    expect(maybeEnqueueAutoPrune(db, now)).toBe(true);
    expect(maybeEnqueueAutoPrune(db, now + 60_000)).toBe(false);
    expect(jobs(db)).toEqual([{ type: "prune_all", requested_by: "auto", status: "pending" }]);
  });

  test("ไม่มีค่าใน DB ใช้ default (เปิด 20:00 UTC)", () => {
    const db = freshDb();
    expect(maybeEnqueueAutoPrune(db, at("2026-12-12T20:01:00Z"))).toBe(true);
    expect(maybeEnqueueAutoPrune(freshDb(), at("2026-12-12T12:00:00Z"))).toBe(false);
  });

  test("มีงานกดเองค้างอยู่ → ไม่ชน รอรอบ poll ถัดไปแล้วค่อยสร้าง", () => {
    const db = freshDb();
    setSchedule(db, ON);
    const now = at("2026-12-12T20:01:00Z");
    const manual = ulid();
    db.query(
      `INSERT INTO maintenance_jobs (id, type, status, requested_by, created_at, updated_at)
       VALUES (?, 'prune_all', 'pending', 'user1', ?, ?)`,
    ).run(manual, now, now);
    expect(maybeEnqueueAutoPrune(db, now)).toBe(false);

    db.query("UPDATE maintenance_jobs SET status = 'done' WHERE id = ?").run(manual);
    expect(maybeEnqueueAutoPrune(db, now + 5_000)).toBe(true);
  });

  test("ปิดอยู่ → ไม่สร้างงาน", () => {
    const db = freshDb();
    setSchedule(db, { ...ON, enabled: false });
    expect(maybeEnqueueAutoPrune(db, at("2026-12-12T20:01:00Z"))).toBe(false);
    expect(jobs(db)).toEqual([]);
  });
});

describe("capArgs", () => {
  test("buildx ใหม่ใช้ --max-used-space · รุ่นเก่าใช้ --keep-storage", () => {
    expect(capArgs(10, false)).toEqual(["buildx", "prune", "-f", "--max-used-space", "10gb"]);
    expect(capArgs(10, true)).toEqual(["buildx", "prune", "-f", "--keep-storage", "10gb"]);
  });
});
