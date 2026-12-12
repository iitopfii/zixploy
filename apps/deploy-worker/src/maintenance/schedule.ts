/**
 * ตั้งเวลาล้าง cache อัตโนมัติ (0.1.31)
 *
 * worker ตรวจทุกรอบ poll ว่าถึงเวลาที่ตั้งไว้ (system_settings.auto_prune) หรือยัง
 * ถ้าถึงและวันนี้ยังไม่มีงานอัตโนมัติ → ใส่งาน prune_all ลงคิวเดียวกับปุ่มกดเอง
 * loop เดิมจึง claim และรันให้ ผลไปโผล่ในหน้า Monitoring เหมือนกดเอง
 *
 * ไม่ใช้ cron ของ host — ติดตั้ง zixploy แล้วได้เลยโดยไม่ต้อง SSH ไปตั้งอะไรเพิ่ม
 */

import type { Database } from "bun:sqlite";
import {
  AUTO_PRUNE_KEY,
  type AutoPruneSettings,
  MAINTENANCE,
  parseAutoPruneSettings,
  ulid,
} from "@zixploy/shared";

export function readAutoPrune(db: Database): AutoPruneSettings {
  const row = db
    .query<{ value: string }, [string]>("SELECT value FROM system_settings WHERE key = ?")
    .get(AUTO_PRUNE_KEY);
  return parseAutoPruneSettings(row?.value);
}

/** เวลาที่ตั้งไว้รอบล่าสุดที่ผ่านมาแล้ว (≤ now) */
export function lastSlot(hourUtc: number, now: number): number {
  const d = new Date(now);
  const today = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hourUtc);
  return today <= now ? today : today - 24 * 60 * 60 * 1000;
}

/**
 * รอบนี้ควรสั่งล้างไหม — คืนเวลาของรอบ (slot) ถ้าควร ไม่งั้น null
 *
 * - เลย slot มาไม่เกิน autoCatchUpMs: worker ที่ restart ช่วงเวลานั้นยังตามทำได้
 *   แต่การเพิ่งเปิดใช้ตอนบ่ายจะไม่ล้างทันที (รอ slot ถัดไป)
 * - มีงานอัตโนมัติสร้างหลัง slot แล้ว = รอบนี้ทำไปแล้ว (สำเร็จหรือพังก็ไม่ทำซ้ำ)
 */
export function dueSlot(
  settings: AutoPruneSettings,
  now: number,
  lastAutoCreatedAt: number | null,
): number | null {
  if (!settings.enabled) return null;
  const slot = lastSlot(settings.hourUtc, now);
  if (now - slot > MAINTENANCE.autoCatchUpMs) return null;
  if (lastAutoCreatedAt !== null && lastAutoCreatedAt >= slot) return null;
  return slot;
}

/** ใส่งานลงคิวถ้าถึงเวลา — คืน true ถ้าสร้างงาน */
export function maybeEnqueueAutoPrune(db: Database, now: number): boolean {
  const settings = readAutoPrune(db);
  if (!settings.enabled) return false;

  const last = db
    .query<{ created_at: number }, [string]>(
      "SELECT max(created_at) AS created_at FROM maintenance_jobs WHERE requested_by = ?",
    )
    .get(MAINTENANCE.autoRequester);
  if (dueSlot(settings, now, last?.created_at ?? null) === null) return false;

  try {
    db.query(
      `INSERT INTO maintenance_jobs (id, type, status, requested_by, created_at, updated_at)
       VALUES (?, 'prune_all', 'pending', ?, ?, ?)`,
    ).run(ulid(), MAINTENANCE.autoRequester, now, now);
    return true;
  } catch (err) {
    // มีงานอื่นค้างอยู่ (unique index หนึ่งงานต่อระบบ) — ลองใหม่รอบ poll ถัดไป
    if (err instanceof Error && err.message.includes("UNIQUE")) return false;
    throw err;
  }
}
