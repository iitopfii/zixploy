/**
 * สิทธิ์ราย GitHub App (0.1.29)
 *
 *   manage  admin หรือเจ้าของ app — ติดตั้ง ลบ และให้/ถอนสิทธิ์คนอื่น
 *   use     ได้รับสิทธิ์จากเจ้าของหรือ admin — เห็น app/installation และเลือก repo/branch ได้
 *   null    มองไม่เห็นเลย — route ตอบ 404 เหมือนไม่มีอยู่ ไม่เปิดเผยว่ามี app นั้น
 *
 * app ที่ไม่มีเจ้าของ (สร้างก่อน 0.1.29 หรือเจ้าของถูกลบ) จัดการได้เฉพาะ admin
 * installation ที่ไม่ผูกกับ app (ยุค env-var) เห็นเฉพาะ admin
 */

import type { Database } from "bun:sqlite";
import { AppError } from "@zixploy/shared";
import type { CurrentUser } from "../auth/policy";

export type AppAccess = "manage" | "use";

export function appAccess(db: Database, user: CurrentUser, appRowId: string): AppAccess | null {
  const row = db
    .query<{ owner_user_id: string | null; granted: number | null }, [string, string]>(
      `SELECT ga.owner_user_id,
              (SELECT 1 FROM github_app_grants g WHERE g.app_id = ga.id AND g.user_id = ?) AS granted
         FROM github_apps ga WHERE ga.id = ?`,
    )
    .get(user.id, appRowId);
  if (!row) return null;
  if (user.role === "admin" || row.owner_user_id === user.id) return "manage";
  return row.granted ? "use" : null;
}

/** id ของ app ที่ user เห็น — "all" สำหรับ admin */
export function visibleAppIds(db: Database, user: CurrentUser): "all" | Set<string> {
  if (user.role === "admin") return "all";
  const rows = db
    .query<{ id: string }, [string, string]>(
      `SELECT id FROM github_apps WHERE owner_user_id = ?
       UNION SELECT app_id AS id FROM github_app_grants WHERE user_id = ?`,
    )
    .all(user.id, user.id);
  return new Set(rows.map((r) => r.id));
}

function appNotFound(): AppError {
  return new AppError("INSTALLATION_NOT_FOUND", {
    th: "ไม่พบ GitHub App นี้",
    en: "GitHub App not found",
  });
}

/** โยน 404 เมื่อ user ไม่มีสิทธิ์ระดับที่ต้องการ — ไม่แยก "ไม่มีสิทธิ์" ออกจาก "ไม่มีอยู่" */
export function assertAppAccess(
  db: Database,
  user: CurrentUser,
  appRowId: string,
  need: AppAccess,
): void {
  const access = appAccess(db, user, appRowId);
  if (!access) throw appNotFound();
  if (need === "manage" && access !== "manage") {
    throw new AppError("FORBIDDEN", {
      th: "เฉพาะเจ้าของ app หรือ admin เท่านั้นที่จัดการ app นี้ได้",
      en: "Only the app owner or an admin can manage this app",
    });
  }
}

/** ตรวจว่า user ใช้ installation (เลข GitHub) นี้ได้ — ผ่าน app ที่ installation ผูกอยู่ */
export function assertInstallationAccess(
  db: Database,
  user: CurrentUser,
  installationId: number,
): void {
  if (user.role === "admin") return;
  const row = db
    .query<{ github_app_id: string | null }, [number]>(
      "SELECT github_app_id FROM github_installations WHERE installation_id = ?",
    )
    .get(installationId);
  if (!row?.github_app_id || !appAccess(db, user, row.github_app_id)) {
    throw new AppError("INSTALLATION_NOT_FOUND", {
      th: "ไม่พบ GitHub installation นี้",
      en: "GitHub installation not found",
    });
  }
}
