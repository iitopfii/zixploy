/**
 * Volume Routes — docs/phase-07-volumes.md
 *
 * GET    /api/v1/projects/:id/volumes
 * POST   /api/v1/projects/:id/volumes
 * PATCH  /api/v1/projects/:id/volumes/:volumeId
 * POST   /api/v1/projects/:id/volumes/:volumeId/detach
 * DELETE /api/v1/projects/:id/volumes/:volumeId
 * POST   /api/v1/projects/:id/volumes/:volumeId/inspect
 * PUT    /api/v1/projects/:id/volumes/:volumeId/mounts/:componentId   (0.1.32 mount ร่วมหลาย component)
 * DELETE /api/v1/projects/:id/volumes/:volumeId/mounts/:componentId
 *
 * Security:
 * - mount path ผ่าน validateMountPath() ก่อน store (reject /proc, /sys, /dev, /etc ฯลฯ)
 * - host path (bind mount) ผ่าน validateHostPath() ก่อน store — ตั้งได้เฉพาะตอนสร้างเท่านั้น
 * - docker_name สร้างจาก volumeName(projectId, volumeId) — ไม่ใช้ user input ใน Docker name
 * - ห้ามลบ active volume โดยตรง — ต้อง detach ก่อน
 * - control-api ไม่แตะ Docker (architecture.test.ts guard) — Worker ทำ docker volume create/rm
 * - inspect endpoint คืนสถานะจาก DB (last-known state) เท่านั้น
 */

import type { Database } from "bun:sqlite";
import { API_PREFIX, AppError, isUlid } from "@zixploy/shared";
import { Elysia, t } from "elysia";
import { getClientIp, recordAuditEvent } from "../audit/log";
import { assertAdmin } from "../auth/policy";
import { authPlugin, requireAuthenticated } from "../plugins/auth";
import {
  createVolume,
  detachVolume,
  getVolume,
  listVolumes,
  markVolumeForDeletion,
  removeVolumeMount,
  setVolumeMount,
  updateVolume,
} from "../volumes/store";

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const lifecycleSchema = t.Union([
  t.Literal("active"),
  t.Literal("detached"),
  t.Literal("deletion_pending"),
  t.Literal("deleted"),
  t.Literal("error"),
]);

const accessModeSchema = t.Union([t.Literal("shared-safe"), t.Literal("single-writer")]);

const volumeSchema = t.Object({
  id: t.String(),
  projectId: t.String(),
  displayName: t.String(),
  dockerName: t.String(),
  mountPath: t.String(),
  accessMode: accessModeSchema,
  driver: t.String(),
  driverOpts: t.Record(t.String(), t.String()),
  // host path เมื่อเป็น bind mount (derive จาก driverOpts.device) — null = Docker จัดการที่เก็บเอง
  hostPath: t.Nullable(t.String()),
  componentId: t.Nullable(t.String()),
  readOnly: t.Boolean(),
  // mount เพิ่มให้ component อื่น (compose) — mount หลักคือ componentId/mountPath/readOnly ข้างบน
  extraMounts: t.Array(
    t.Object({
      componentId: t.String(),
      mountPath: t.String(),
      readOnly: t.Boolean(),
      createdAt: t.Number(),
    }),
  ),
  lifecycle: lifecycleSchema,
  lastAttachedAt: t.Nullable(t.Number()),
  lastError: t.Nullable(t.String()),
  createdAt: t.Number(),
  updatedAt: t.Number(),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requireProject(db: Database, id: string): void {
  if (!isUlid(id))
    throw new AppError("PROJECT_NOT_FOUND", { th: "ไม่พบ project นี้", en: "Project not found" });
  const row = db
    .query<{ id: string }, [string]>("SELECT id FROM projects WHERE id = ? AND archived_at IS NULL")
    .get(id);
  if (!row)
    throw new AppError("PROJECT_NOT_FOUND", { th: "ไม่พบ project นี้", en: "Project not found" });
}

/** volume ของ compose ต้องผูกกับ component ที่รันเป็น container ของโปรเจกต์นี้ (managed_ref ไม่มี container) */
function requireMountableComponent(db: Database, projectId: string, componentId: string): void {
  const row = isUlid(componentId)
    ? db
        .query<{ source_kind: string }, [string, string]>(
          "SELECT source_kind FROM project_components WHERE id = ? AND project_id = ?",
        )
        .get(componentId, projectId)
    : null;
  if (!row) {
    throw new AppError(
      "COMPONENT_NOT_FOUND",
      { th: "ไม่พบ component นี้ในโปรเจกต์", en: "Component not found in this project" },
      {
        field: "componentId",
      },
    );
  }
  if (row.source_kind === "managed_ref") {
    throw new AppError(
      "VALIDATION_ERROR",
      {
        th: "component แบบ managed database ไม่มี container ให้ mount — จัดการ volume ที่หน้า Databases",
        en: "A managed database component has no container to mount into. Manage its volume on the Databases page",
      },
      { field: "componentId" },
    );
  }
}

function requireVolume(db: Database, volumeId: string, projectId: string) {
  if (!isUlid(volumeId))
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  const vol = getVolume(db, volumeId);
  if (!vol || vol.projectId !== projectId) {
    throw new AppError("VOLUME_NOT_FOUND", { th: "ไม่พบ volume นี้", en: "Volume not found" });
  }
  return vol;
}

// ---------------------------------------------------------------------------
// Route module
// ---------------------------------------------------------------------------

export function volumeRoutes(db: Database) {
  return (
    new Elysia()
      .use(authPlugin(db))
      .guard({ beforeHandle: requireAuthenticated })

      // GET /api/v1/projects/:id/volumes
      .get(
        `${API_PREFIX}/projects/:id/volumes`,
        ({ params }) => {
          requireProject(db, params.id);
          return { volumes: listVolumes(db, params.id) };
        },
        { response: t.Object({ volumes: t.Array(volumeSchema) }) },
      )

      // POST /api/v1/projects/:id/volumes
      .post(
        `${API_PREFIX}/projects/:id/volumes`,
        ({ params, body, requireUser }) => {
          requireProject(db, params.id);
          // bind mount เปิด path ของ host ให้ container — เกินขอบเขตโปรเจกต์ จึงเป็นของ admin
          if (body.hostPath !== undefined && body.hostPath !== "") {
            assertAdmin(requireUser(), {
              th: "ต้องเป็น admin จึงจะสร้าง volume แบบ bind mount ได้",
              en: "Only an admin can create a bind-mount volume",
            });
          }
          if (body.componentId) requireMountableComponent(db, params.id, body.componentId);
          const vol = createVolume(db, params.id, {
            displayName: body.displayName,
            mountPath: body.mountPath,
            ...(body.accessMode !== undefined ? { accessMode: body.accessMode } : {}),
            ...(body.driver !== undefined ? { driver: body.driver } : {}),
            ...(body.readOnly !== undefined ? { readOnly: body.readOnly } : {}),
            ...(body.hostPath !== undefined ? { hostPath: body.hostPath } : {}),
            ...(body.componentId ? { componentId: body.componentId } : {}),
          });
          return { volume: vol };
        },
        {
          body: t.Object({
            displayName: t.String({ minLength: 1, maxLength: 100 }),
            mountPath: t.String({ minLength: 1 }),
            accessMode: t.Optional(accessModeSchema),
            driver: t.Optional(t.String()),
            readOnly: t.Optional(t.Boolean()),
            // bind mount ตั้งได้เฉพาะตอนสร้าง — PATCH ไม่รับ hostPath (docker volume opts เปลี่ยนไม่ได้)
            hostPath: t.Optional(t.String({ maxLength: 4096 })),
            // compose: component ที่ mount — ตั้งได้เฉพาะตอนสร้าง (ย้ายข้าม component = ลบแล้วสร้างใหม่)
            componentId: t.Optional(t.Nullable(t.String())),
          }),
          response: t.Object({ volume: volumeSchema }),
        },
      )

      // PATCH /api/v1/projects/:id/volumes/:volumeId
      .patch(
        `${API_PREFIX}/projects/:id/volumes/:volumeId`,
        ({ params, body }) => {
          requireProject(db, params.id);
          requireVolume(db, params.volumeId, params.id);
          const vol = updateVolume(db, params.volumeId, params.id, {
            ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
            ...(body.mountPath !== undefined ? { mountPath: body.mountPath } : {}),
            ...(body.accessMode !== undefined ? { accessMode: body.accessMode } : {}),
            ...(body.readOnly !== undefined ? { readOnly: body.readOnly } : {}),
          });
          return { volume: vol };
        },
        {
          body: t.Object({
            displayName: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
            mountPath: t.Optional(t.String({ minLength: 1 })),
            accessMode: t.Optional(accessModeSchema),
            readOnly: t.Optional(t.Boolean()),
          }),
          response: t.Object({ volume: volumeSchema }),
        },
      )

      // POST /api/v1/projects/:id/volumes/:volumeId/detach
      .post(
        `${API_PREFIX}/projects/:id/volumes/:volumeId/detach`,
        ({ params }) => {
          requireProject(db, params.id);
          requireVolume(db, params.volumeId, params.id);
          const vol = detachVolume(db, params.volumeId, params.id);
          return { volume: vol };
        },
        { response: t.Object({ volume: volumeSchema }) },
      )

      // DELETE /api/v1/projects/:id/volumes/:volumeId
      // ตั้ง lifecycle = 'deletion_pending'; Worker ทำ docker volume rm จริงใน reconcile loop
      .delete(
        `${API_PREFIX}/projects/:id/volumes/:volumeId`,
        ({ params, request, requireSession }) => {
          const session = requireSession();
          requireProject(db, params.id);
          requireVolume(db, params.volumeId, params.id);
          markVolumeForDeletion(db, params.volumeId, params.id);
          recordAuditEvent(db, {
            actorUserId: session.userId,
            action: "volume_delete_requested",
            resourceType: "volume",
            resourceId: params.volumeId,
            metadata: { projectId: params.id },
            ip: getClientIp(request),
          });
          return { ok: true };
        },
        { response: t.Object({ ok: t.Boolean() }) },
      )

      // PUT /api/v1/projects/:id/volumes/:volumeId/mounts/:componentId
      // mount volume เดียวกันเข้า component อื่นของโปรเจกต์ (upsert: เรียกซ้ำ = แก้ path/read-only)
      .put(
        `${API_PREFIX}/projects/:id/volumes/:volumeId/mounts/:componentId`,
        ({ params, body, request, requireSession }) => {
          const session = requireSession();
          requireProject(db, params.id);
          requireVolume(db, params.volumeId, params.id);
          requireMountableComponent(db, params.id, params.componentId);
          const vol = setVolumeMount(db, params.volumeId, params.id, {
            componentId: params.componentId,
            mountPath: body.mountPath,
            ...(body.readOnly !== undefined ? { readOnly: body.readOnly } : {}),
          });
          recordAuditEvent(db, {
            actorUserId: session.userId,
            action: "volume_mount_set",
            resourceType: "volume",
            resourceId: params.volumeId,
            metadata: {
              projectId: params.id,
              componentId: params.componentId,
              mountPath: body.mountPath,
              readOnly: body.readOnly ?? false,
            },
            ip: getClientIp(request),
          });
          return { volume: vol };
        },
        {
          body: t.Object({
            mountPath: t.String({ minLength: 1 }),
            readOnly: t.Optional(t.Boolean()),
          }),
          response: t.Object({ volume: volumeSchema }),
        },
      )

      // DELETE /api/v1/projects/:id/volumes/:volumeId/mounts/:componentId
      .delete(
        `${API_PREFIX}/projects/:id/volumes/:volumeId/mounts/:componentId`,
        ({ params, request, requireSession }) => {
          const session = requireSession();
          requireProject(db, params.id);
          requireVolume(db, params.volumeId, params.id);
          const vol = removeVolumeMount(db, params.volumeId, params.id, params.componentId);
          recordAuditEvent(db, {
            actorUserId: session.userId,
            action: "volume_mount_removed",
            resourceType: "volume",
            resourceId: params.volumeId,
            metadata: { projectId: params.id, componentId: params.componentId },
            ip: getClientIp(request),
          });
          return { volume: vol };
        },
        { response: t.Object({ volume: volumeSchema }) },
      )

      // POST /api/v1/projects/:id/volumes/:volumeId/inspect
      // คืนสถานะจาก DB เท่านั้น (last-known Docker state ที่ worker อัปเดตไว้)
      // control-api ไม่เรียก Docker ตาม architecture.test.ts guard
      .post(
        `${API_PREFIX}/projects/:id/volumes/:volumeId/inspect`,
        ({ params }) => {
          requireProject(db, params.id);
          const vol = requireVolume(db, params.volumeId, params.id);
          return { volume: vol };
        },
        { response: t.Object({ volume: volumeSchema }) },
      )
  );
}
