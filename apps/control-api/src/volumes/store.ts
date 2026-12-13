/**
 * Volume store — DB operations สำหรับ Phase 7
 *
 * ทุกฟังก์ชันรับ db เป็น param (ไม่ใช้ singleton) เพื่อ testability
 * ไม่มี Docker logic ที่นี่ — control-api ไม่แตะ Docker ตาม ADR-0002
 */

import type { Database } from "bun:sqlite";
import {
  AppError,
  DEFAULT_INSTALL_DIR,
  ulid,
  VOLUME_ALLOWED_DRIVERS,
  validateHostPath,
  validateMountPath,
  volumeName,
} from "@zixploy/shared";

/**
 * โฟลเดอร์ติดตั้งจริงที่ต้องกันไม่ให้ bind mount — DEFAULT_INSTALL_DIR อยู่ใน list กลางแล้ว
 * ที่นี่เพิ่มเฉพาะกรณีย้ายที่ด้วย ZIXPLOY_INSTALL_DIR ซึ่งรู้ได้ตอน runtime เท่านั้น
 */
function installDirsToProtect(): string[] {
  const configured = process.env.ZIXPLOY_INSTALL_DIR?.trim();
  return configured && configured !== DEFAULT_INSTALL_DIR ? [configured] : [];
}

/** mount เพิ่มให้ component อื่นในโปรเจกต์ compose (0.1.32 — ตาราง volume_mounts) */
export interface VolumeMountDto {
  componentId: string;
  mountPath: string;
  readOnly: boolean;
  createdAt: number;
}

export interface VolumeDto {
  id: string;
  projectId: string;
  displayName: string;
  dockerName: string;
  mountPath: string;
  accessMode: "shared-safe" | "single-writer";
  driver: string;
  driverOpts: Record<string, string>;
  /** host path เมื่อเป็น bind mount (derive จาก driverOpts.device) — null = Docker จัดการที่เก็บเอง */
  hostPath: string | null;
  /** compose: component ที่ mount volume นี้ · null = single mode (ทั้งโปรเจกต์มี container เดียว) */
  componentId: string | null;
  readOnly: boolean;
  /** mount เพิ่มนอกจาก mount หลัก (componentId/mountPath/readOnly ข้างบน) — ว่าง = mount ที่เดียว */
  extraMounts: VolumeMountDto[];
  lifecycle: "active" | "detached" | "deletion_pending" | "deleted" | "error";
  lastAttachedAt: number | null;
  /** สาเหตุล่าสุดจาก reconciler (worker เขียน) — dashboard ใช้แสดงแทนข้อความ hardcode */
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
}

interface VolumeRow {
  id: string;
  project_id: string;
  display_name: string;
  docker_name: string;
  mount_path: string;
  access_mode: string;
  driver: string;
  driver_opts: string;
  read_only: number;
  lifecycle: string;
  last_attached_at: number | null;
  last_error: string | null;
  component_id: string | null;
  created_at: number;
  updated_at: number;
}

interface VolumeMountRow {
  volume_id: string;
  component_id: string;
  mount_path: string;
  read_only: number;
  created_at: number;
}

function toMountDto(r: VolumeMountRow): VolumeMountDto {
  return {
    componentId: r.component_id,
    mountPath: r.mount_path,
    readOnly: r.read_only === 1,
    createdAt: r.created_at,
  };
}

function loadMounts(db: Database, volumeId: string): VolumeMountDto[] {
  return db
    .query<VolumeMountRow, [string]>(
      `SELECT volume_id, component_id, mount_path, read_only, created_at
       FROM volume_mounts WHERE volume_id = ? ORDER BY created_at, component_id`,
    )
    .all(volumeId)
    .map(toMountDto);
}

function toDto(row: VolumeRow, extraMounts: VolumeMountDto[] = []): VolumeDto {
  let driverOpts: Record<string, string> = {};
  try {
    driverOpts = JSON.parse(row.driver_opts) as Record<string, string>;
  } catch {
    // fallback to empty (ไม่ควรเกิด ถ้า DB schema ถูกต้อง)
  }
  // bind mount เมื่อ o มี "bind" และมี device — เผื่อ opts ที่ตั้งมือใน DB เป็น "bind,uid=1000"
  const isBind = (driverOpts.o ?? "").split(",").includes("bind") && !!driverOpts.device;
  return {
    id: row.id,
    projectId: row.project_id,
    displayName: row.display_name,
    dockerName: row.docker_name,
    mountPath: row.mount_path,
    accessMode: row.access_mode as VolumeDto["accessMode"],
    driver: row.driver,
    driverOpts,
    hostPath: isBind ? (driverOpts.device ?? null) : null,
    componentId: row.component_id,
    readOnly: row.read_only === 1,
    extraMounts,
    lifecycle: row.lifecycle as VolumeDto["lifecycle"],
    lastAttachedAt: row.last_attached_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listVolumes(db: Database, projectId: string): VolumeDto[] {
  // mount เพิ่มของทั้งโปรเจกต์ในคิวรีเดียว แล้วจับกลุ่มตาม volume
  const mounts = new Map<string, VolumeMountDto[]>();
  for (const r of db
    .query<VolumeMountRow, [string]>(
      `SELECT m.volume_id, m.component_id, m.mount_path, m.read_only, m.created_at
       FROM volume_mounts m JOIN volumes v ON v.id = m.volume_id
       WHERE v.project_id = ?
       ORDER BY m.created_at, m.component_id`,
    )
    .all(projectId)) {
    const list = mounts.get(r.volume_id) ?? [];
    list.push(toMountDto(r));
    mounts.set(r.volume_id, list);
  }
  return db
    .query<VolumeRow, [string]>(
      `SELECT id, project_id, display_name, docker_name, mount_path, access_mode, driver,
              driver_opts, read_only, lifecycle, last_attached_at, last_error, component_id, created_at, updated_at
       FROM volumes
       WHERE project_id = ? AND lifecycle != 'deleted'
       ORDER BY created_at`,
    )
    .all(projectId)
    .map((row) => toDto(row, mounts.get(row.id) ?? []));
}

export function getVolume(db: Database, volumeId: string): VolumeDto | null {
  const row = db
    .query<VolumeRow, [string]>(
      `SELECT id, project_id, display_name, docker_name, mount_path, access_mode, driver,
              driver_opts, read_only, lifecycle, last_attached_at, last_error, component_id, created_at, updated_at
       FROM volumes WHERE id = ?`,
    )
    .get(volumeId);
  return row ? toDto(row, loadMounts(db, row.id)) : null;
}

/**
 * mount path นี้ใน container ของ component นี้ถูกใช้แล้วหรือยัง — นับทั้ง mount หลักและ mount เพิ่ม
 * ของ volume ที่ active (container แต่ละ component แยกกัน: path ซ้ำได้ถ้าคนละ component)
 * componentId null = single mode (ทั้งโปรเจกต์มี container เดียว ไม่มี mount เพิ่ม)
 */
function mountPathTaken(
  db: Database,
  projectId: string,
  componentId: string | null,
  mountPath: string,
  excludeVolumeId = "",
): boolean {
  const primary = db
    .query<{ id: string }, [string, string, string, string]>(
      `SELECT id FROM volumes
       WHERE project_id = ? AND mount_path = ? AND lifecycle = 'active'
         AND ifnull(component_id, '') = ? AND id != ?`,
    )
    .get(projectId, mountPath, componentId ?? "", excludeVolumeId);
  if (primary) return true;
  if (!componentId) return false;
  return (
    db
      .query<{ id: string }, [string, string, string, string]>(
        `SELECT v.id FROM volume_mounts m JOIN volumes v ON v.id = m.volume_id
         WHERE v.project_id = ? AND m.component_id = ? AND m.mount_path = ?
           AND v.lifecycle = 'active' AND v.id != ?`,
      )
      .get(projectId, componentId, mountPath, excludeVolumeId) !== null
  );
}

function duplicateMountError(mountPath: string, inComponent: boolean): AppError {
  return new AppError(
    "VOLUME_DUPLICATE_MOUNT",
    {
      th: `mount path '${mountPath}' มี active volume อยู่แล้วใน${inComponent ? " component" : " project"} นี้`,
      en: `Mount path '${mountPath}' already has an active volume in this ${inComponent ? "component" : "project"}`,
    },
    { mountPath },
  );
}

/**
 * single-writer: เขียนได้จาก component เดียว — นับ mount หลัก (ถ้าไม่ read-only) + mount เพิ่มที่เขียนได้
 * shared-safe ไม่จำกัด (แอปต้องรับมือการเขียนพร้อมกันเอง เช่น uploads ที่ app + worker ใช้ร่วม)
 */
function assertSingleWriter(
  accessMode: VolumeDto["accessMode"],
  primaryWritable: boolean,
  extraMounts: ReadonlyArray<{ readOnly: boolean }>,
): void {
  if (accessMode !== "single-writer") return;
  const writers = (primaryWritable ? 1 : 0) + extraMounts.filter((m) => !m.readOnly).length;
  if (writers > 1) {
    throw new AppError("VOLUME_SINGLE_WRITER_CONFLICT", {
      th: "volume แบบ single-writer เขียนได้จาก component เดียว — ตั้ง component อื่นเป็น read-only หรือเปลี่ยนเป็น shared-safe",
      en: "A single-writer volume can be written by one component only. Make the other mounts read-only or switch to shared-safe",
    });
  }
}

export interface CreateVolumeParams {
  displayName: string;
  mountPath: string;
  accessMode?: "shared-safe" | "single-writer";
  driver?: string;
  readOnly?: boolean;
  /**
   * Host path สำหรับ bind mount — ตั้งได้เฉพาะตอนสร้าง (Docker ไม่รองรับเปลี่ยน volume opts
   * หลังสร้าง — updateVolume จึงห้ามรับ field นี้) ไม่ระบุ = Docker จัดการที่เก็บเอง
   */
  hostPath?: string;
  /** compose: component ที่จะ mount — caller ตรวจแล้วว่าเป็นของ project นี้และรันเป็น container */
  componentId?: string | null;
}

export function createVolume(
  db: Database,
  projectId: string,
  params: CreateVolumeParams,
): VolumeDto {
  // Validate mount path
  const pathCheck = validateMountPath(params.mountPath);
  if (!pathCheck.ok) {
    throw new AppError("VOLUME_INVALID_PATH", pathCheck.reasonText, {
      field: "mountPath",
    });
  }

  // Validate driver
  const driver = params.driver ?? "local";
  if (!(VOLUME_ALLOWED_DRIVERS as readonly string[]).includes(driver)) {
    throw new AppError(
      "VOLUME_DRIVER_NOT_ALLOWED",
      {
        th: `driver '${driver}' ไม่ได้รับอนุญาต — ใช้ได้เฉพาะ: ${VOLUME_ALLOWED_DRIVERS.join(", ")}`,
        en: `Driver '${driver}' is not allowed. Allowed drivers: ${VOLUME_ALLOWED_DRIVERS.join(", ")}`,
      },
      { field: "driver", allowed: VOLUME_ALLOWED_DRIVERS },
    );
  }

  // Bind mount (host path) — Docker "local" driver รองรับผ่าน opts {type:none, o:bind, device:<path>}
  // validate + normalize ที่นี่ที่เดียว: driver_opts เขียนได้ทางเดียวผ่าน create เท่านั้น
  // (installDirsToProtect กันเคสย้ายโฟลเดอร์ติดตั้งไปที่อื่น — ค่า default อยู่ใน list กลางแล้ว)
  let driverOpts = "{}";
  if (params.hostPath !== undefined && params.hostPath !== "") {
    const hostCheck = validateHostPath(params.hostPath, installDirsToProtect());
    if (!hostCheck.ok) {
      throw new AppError(hostCheck.code ?? "VOLUME_INVALID_PATH", hostCheck.reasonText, {
        field: "hostPath",
      });
    }
    driverOpts = JSON.stringify({
      type: "none",
      o: "bind",
      device: hostCheck.normalized ?? params.hostPath,
    });
  }

  // ตรวจ duplicate mount path ใน project เดียวกัน (active volumes เท่านั้น)
  // compose: container แต่ละ component แยกกัน — mount path ซ้ำได้ถ้าคนละ component
  const componentId = params.componentId ?? null;
  if (mountPathTaken(db, projectId, componentId, params.mountPath)) {
    throw duplicateMountError(params.mountPath, componentId !== null);
  }

  const id = ulid();
  const dockerName = volumeName(projectId, id);
  const now = Date.now();

  db.query(
    `INSERT INTO volumes
       (id, project_id, display_name, docker_name, mount_path, access_mode, driver,
        driver_opts, read_only, lifecycle, component_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
  ).run(
    id,
    projectId,
    params.displayName,
    dockerName,
    params.mountPath,
    params.accessMode ?? "shared-safe",
    driver,
    driverOpts,
    params.readOnly ? 1 : 0,
    componentId,
    now,
    now,
  );

  return getVolume(db, id)!;
}

/** ไม่มี hostPath โดยตั้งใจ — docker volume opts เปลี่ยนหลังสร้างไม่ได้ ต้องลบแล้วสร้างใหม่เท่านั้น */
export interface UpdateVolumeParams {
  displayName?: string;
  mountPath?: string;
  accessMode?: "shared-safe" | "single-writer";
  readOnly?: boolean;
}

export function updateVolume(
  db: Database,
  volumeId: string,
  projectId: string,
  params: UpdateVolumeParams,
): VolumeDto {
  const vol = getVolume(db, volumeId);
  if (!vol || vol.projectId !== projectId) {
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  }
  if (vol.lifecycle === "deleted") {
    throw new AppError("VOLUME_NOT_FOUND", {
      th: "ไม่พบ volume นี้ (ถูกลบแล้ว)",
      en: "Volume not found (already deleted)",
    });
  }

  // Validate new mount path
  if (params.mountPath !== undefined) {
    const pathCheck = validateMountPath(params.mountPath);
    if (!pathCheck.ok) {
      throw new AppError("VOLUME_INVALID_PATH", pathCheck.reasonText, {
        field: "mountPath",
      });
    }
    // ตรวจ duplicate (ยกเว้น volume ตัวเอง)
    if (
      params.mountPath !== vol.mountPath &&
      mountPathTaken(db, projectId, vol.componentId, params.mountPath, volumeId)
    ) {
      throw duplicateMountError(params.mountPath, vol.componentId !== null);
    }
  }

  const now = Date.now();
  const newDisplayName = params.displayName ?? vol.displayName;
  const newMountPath = params.mountPath ?? vol.mountPath;
  const newAccessMode = params.accessMode ?? vol.accessMode;
  const newReadOnly =
    params.readOnly !== undefined ? (params.readOnly ? 1 : 0) : vol.readOnly ? 1 : 0;
  assertSingleWriter(newAccessMode, newReadOnly === 0, vol.extraMounts);

  db.query(
    `UPDATE volumes
     SET display_name = ?, mount_path = ?, access_mode = ?, read_only = ?, updated_at = ?
     WHERE id = ?`,
  ).run(newDisplayName, newMountPath, newAccessMode, newReadOnly, now, volumeId);

  return getVolume(db, volumeId)!;
}

export interface VolumeMountParams {
  componentId: string;
  mountPath: string;
  readOnly?: boolean;
}

/**
 * เพิ่ม (หรือแก้) mount ของ volume ให้ component อื่นในโปรเจกต์ compose — upsert ตาม component
 * caller ตรวจแล้วว่า component เป็นของโปรเจกต์นี้และรันเป็น container (requireMountableComponent)
 * มีผลใน deploy ถัดไป เหมือนการแก้ volume อื่น ๆ
 */
export function setVolumeMount(
  db: Database,
  volumeId: string,
  projectId: string,
  params: VolumeMountParams,
): VolumeDto {
  const vol = getVolume(db, volumeId);
  if (!vol || vol.projectId !== projectId || vol.lifecycle === "deleted") {
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  }
  if (!vol.componentId) {
    throw new AppError(
      "VALIDATION_ERROR",
      {
        th: "volume นี้ยังไม่มี component หลัก — mount ร่วมได้เฉพาะ volume ของโปรเจกต์ compose ที่ผูก component แล้ว",
        en: "This volume has no primary component. Only volumes attached to a component in a compose project can be shared",
      },
      { field: "componentId" },
    );
  }
  if (params.componentId === vol.componentId) {
    throw new AppError(
      "VOLUME_DUPLICATE_MOUNT",
      {
        th: "component นี้เป็น mount หลักของ volume อยู่แล้ว — แก้ mount path ที่ตัว volume แทน",
        en: "This component is already the volume's primary mount. Edit the volume itself instead",
      },
      { field: "componentId" },
    );
  }

  const pathCheck = validateMountPath(params.mountPath);
  if (!pathCheck.ok) {
    throw new AppError("VOLUME_INVALID_PATH", pathCheck.reasonText, { field: "mountPath" });
  }

  const existing = vol.extraMounts.find((m) => m.componentId === params.componentId);
  // path ซ้ำใน container ของ component เดียวกัน (ยกเว้นแก้ mount เดิมของ volume นี้ที่ path เดิม)
  if (
    existing?.mountPath !== params.mountPath &&
    mountPathTaken(db, projectId, params.componentId, params.mountPath)
  ) {
    throw duplicateMountError(params.mountPath, true);
  }

  const readOnly = params.readOnly ?? false;
  assertSingleWriter(vol.accessMode, !vol.readOnly, [
    ...vol.extraMounts.filter((m) => m.componentId !== params.componentId),
    { readOnly },
  ]);

  db.query(
    `INSERT INTO volume_mounts (volume_id, component_id, mount_path, read_only, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (volume_id, component_id)
     DO UPDATE SET mount_path = excluded.mount_path, read_only = excluded.read_only`,
  ).run(volumeId, params.componentId, params.mountPath, readOnly ? 1 : 0, Date.now());
  db.query("UPDATE volumes SET updated_at = ? WHERE id = ?").run(Date.now(), volumeId);
  return reloadVolume(db, volumeId);
}

/** อ่าน volume หลังเขียน — แถวต้องมีอยู่เพราะเพิ่งตรวจไปในธุรกรรมเดียวกัน */
function reloadVolume(db: Database, volumeId: string): VolumeDto {
  const vol = getVolume(db, volumeId);
  if (!vol) throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  return vol;
}

/** เอา mount เพิ่มของ component ออก — container ของ component นั้นจะไม่ mount ตั้งแต่ deploy ถัดไป */
export function removeVolumeMount(
  db: Database,
  volumeId: string,
  projectId: string,
  componentId: string,
): VolumeDto {
  const vol = getVolume(db, volumeId);
  if (!vol || vol.projectId !== projectId || vol.lifecycle === "deleted") {
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  }
  const result = db
    .query("DELETE FROM volume_mounts WHERE volume_id = ? AND component_id = ?")
    .run(volumeId, componentId);
  if (result.changes === 0) {
    throw new AppError("NOT_FOUND", {
      th: "component นี้ไม่ได้ mount volume นี้",
      en: "This component does not mount this volume",
    });
  }
  db.query("UPDATE volumes SET updated_at = ? WHERE id = ?").run(Date.now(), volumeId);
  return reloadVolume(db, volumeId);
}

/** lifecycle: active → detached (volume จะไม่ถูก mount บน deploy ถัดไป) */
export function detachVolume(db: Database, volumeId: string, projectId: string): VolumeDto {
  const vol = getVolume(db, volumeId);
  if (!vol || vol.projectId !== projectId) {
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  }
  if (vol.lifecycle !== "active" && vol.lifecycle !== "error") {
    throw new AppError("VOLUME_NOT_DETACHED", {
      th: `volume อยู่ใน state '${vol.lifecycle}' ไม่สามารถ detach ได้`,
      en: `Volume is in state '${vol.lifecycle}' and cannot be detached`,
    });
  }

  db.query("UPDATE volumes SET lifecycle = 'detached', updated_at = ? WHERE id = ?").run(
    Date.now(),
    volumeId,
  );
  return getVolume(db, volumeId)!;
}

/**
 * lifecycle: detached → deletion_pending
 * Worker จะเรียก docker volume rm จริงใน reconcile loop
 * ต้อง detach ก่อน — ห้ามลบ active volume โดยตรง (อาจกำลัง mount อยู่)
 */
export function markVolumeForDeletion(db: Database, volumeId: string, projectId: string): void {
  const vol = getVolume(db, volumeId);
  if (!vol || vol.projectId !== projectId) {
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  }
  if (vol.lifecycle === "active") {
    throw new AppError("VOLUME_NOT_DETACHED", {
      th: "ต้อง detach volume ก่อนจึงจะลบได้ (lifecycle ต้องเป็น detached)",
      en: "Detach the volume before deleting it (lifecycle must be detached)",
    });
  }
  if (vol.lifecycle === "deleted") {
    throw new AppError("VOLUME_NOT_FOUND", {
      th: "ไม่พบ volume นี้ (ถูกลบแล้ว)",
      en: "Volume not found (already deleted)",
    });
  }

  db.query("UPDATE volumes SET lifecycle = 'deletion_pending', updated_at = ? WHERE id = ?").run(
    Date.now(),
    volumeId,
  );
}

/** ทำเครื่องหมาย lifecycle = 'error' (reconciler เรียกเมื่อ Docker volume ไม่มีอยู่จริง) */
export function setVolumeError(db: Database, volumeId: string): void {
  db.query("UPDATE volumes SET lifecycle = 'error', updated_at = ? WHERE id = ?").run(
    Date.now(),
    volumeId,
  );
}

/** ทำเครื่องหมาย lifecycle = 'deleted' (reconciler เรียกหลัง docker volume rm สำเร็จ) */
export function setVolumeDeleted(db: Database, volumeId: string): void {
  db.query("UPDATE volumes SET lifecycle = 'deleted', updated_at = ? WHERE id = ?").run(
    Date.now(),
    volumeId,
  );
}

/** อัป last_attached_at (worker เรียกหลัง createContainer สำเร็จ — Phase 7 M4) */
export function touchVolumeAttached(db: Database, volumeId: string): void {
  db.query("UPDATE volumes SET last_attached_at = ?, updated_at = ? WHERE id = ?").run(
    Date.now(),
    Date.now(),
    volumeId,
  );
}
