/**
 * Volume Routes API — HTTP round-trip tests (docs/phase-07-volumes.md M3)
 *
 * ครอบคลุม:
 * - GET /projects/:id/volumes → empty list
 * - POST /projects/:id/volumes → create volume, validate path/driver
 * - PATCH → update display name / mount path
 * - POST /detach → lifecycle เปลี่ยนเป็น detached
 * - DELETE → ปฏิเสธถ้า active; สำเร็จถ้า detached → deletion_pending
 * - POST /inspect → คืนสถานะปัจจุบัน
 * - Unauthenticated → 401
 * - Project/Volume ไม่มีอยู่ → 404
 */

import { describe, expect, test } from "bun:test";
import { loadMigrations, migrateUp, migrationsDir, openDatabase } from "@zixploy/db";
import { ulid } from "@zixploy/shared";
import { buildApp } from "../src/app";
import { hashPassword } from "../src/auth/password";
import { json } from "./helpers";

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

async function setup() {
  const db = openDatabase({ path: ":memory:" });
  migrateUp(db, loadMigrations(migrationsDir()));

  const now = Date.now();
  const userId = ulid();
  db.query(
    "INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (?, 'admin', ?, ?, ?)",
  ).run(userId, await hashPassword("adminpass123"), now, now);

  const projectId = ulid();
  db.query(
    `INSERT INTO projects
       (id, name, status, dockerfile_path, build_context, restart_policy, deploy_timeout_sec, created_at, updated_at)
     VALUES (?, 'vol-test', 'new', 'Dockerfile', '.', 'unless-stopped', 900, ?, ?)`,
  ).run(projectId, now, now);

  const app = buildApp(db);

  // Login
  const loginRes = await app.handle(
    new Request("http://localhost/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "adminpass123" }),
    }),
  );
  const cookies: Record<string, string> = {};
  for (const raw of loginRes.headers.getSetCookie()) {
    const [pair] = raw.split(";");
    const eq = pair?.indexOf("=") ?? -1;
    if (eq > 0) cookies[pair!.slice(0, eq)] = pair!.slice(eq + 1);
  }
  const cookieHeader = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  const csrf = cookies.zx_csrf ?? "";

  function request(path: string, init: RequestInit = {}) {
    return app.handle(
      new Request(`http://localhost${path}`, {
        ...init,
        headers: {
          cookie: cookieHeader,
          "x-csrf-token": csrf,
          ...(init.headers as Record<string, string>),
        },
      }),
    );
  }

  return { db, app, projectId, request };
}

// ---------------------------------------------------------------------------
// GET volumes
// ---------------------------------------------------------------------------

describe("GET /projects/:id/volumes", () => {
  test("empty list สำหรับ project ใหม่", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volumes).toEqual([]);
  });

  test("project ไม่มีอยู่ → 404", async () => {
    const { request } = await setup();
    const res = await request(`/api/v1/projects/${ulid()}/volumes`);
    expect(res.status).toBe(404);
  });

  test("ไม่ล็อกอิน → 401", async () => {
    const { app, projectId } = await setup();
    const res = await app.handle(
      new Request(`http://localhost/api/v1/projects/${projectId}/volumes`),
    );
    expect(res.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// POST (create) volumes
// ---------------------------------------------------------------------------

describe("POST /projects/:id/volumes", () => {
  test("สร้าง volume สำเร็จ", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "my-data", mountPath: "/app/data" }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.displayName).toBe("my-data");
    expect(body.volume.mountPath).toBe("/app/data");
    expect(body.volume.lifecycle).toBe("active");
    expect(body.volume.driver).toBe("local");
    expect(body.volume.readOnly).toBe(false);
    expect(body.volume.dockerName).toMatch(/^zxvol-/);
    // volume ใหม่ยังไม่มี error จาก reconciler
    expect(body.volume.lastError).toBeNull();
  });

  test("ชี้ specific access_mode และ readOnly", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "readonly-assets",
        mountPath: "/app/assets",
        accessMode: "single-writer",
        readOnly: true,
      }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.accessMode).toBe("single-writer");
    expect(body.volume.readOnly).toBe(true);
  });

  test("mount path ไม่ absolute → 422", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "bad", mountPath: "relative/path" }),
    });
    expect(res.status).toBe(422);
  });

  test("mount path /proc → 422 (sensitive)", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "bad", mountPath: "/proc" }),
    });
    expect(res.status).toBe(422);
  });

  test("driver ไม่ได้รับอนุญาต → 422", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "nfs-vol", mountPath: "/data", driver: "nfs" }),
    });
    expect(res.status).toBe(422);
  });

  test("mount path ซ้ำใน project เดียวกัน → 409", async () => {
    const { projectId, request } = await setup();
    // สร้าง volume แรก
    await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol1", mountPath: "/app/data" }),
    });
    // volume ที่สองที่ mount path เดียวกัน
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol2", mountPath: "/app/data" }),
    });
    expect(res.status).toBe(409);
  });

  test("GET หลัง POST เห็น volume ใน list", async () => {
    const { projectId, request } = await setup();
    await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "data-vol", mountPath: "/app/storage" }),
    });
    const listRes = await request(`/api/v1/projects/${projectId}/volumes`);
    const body = await json(listRes);
    expect(body.volumes).toHaveLength(1);
    expect(body.volumes[0].mountPath).toBe("/app/storage");
    expect(body.volumes[0].lastError).toBeNull();
  });

  test("lastError ที่ worker เขียนไว้ ปรากฏทั้งใน list และ inspect", async () => {
    const { db, projectId, request } = await setup();
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "stuck-vol", mountPath: "/app/stuck" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    // จำลอง reconciler ใน worker เขียนสาเหตุที่ volume ค้าง (control-api อ่านอย่างเดียว)
    const reason = "ยังมี container ใช้ volume นี้อยู่ — จะถูกลบอัตโนมัติหลัง redeploy";
    db.query("UPDATE volumes SET last_error = ? WHERE id = ?").run(reason, volumeId);

    const listRes = await request(`/api/v1/projects/${projectId}/volumes`);
    const listBody = await json(listRes);
    expect(listBody.volumes[0].lastError).toBe(reason);

    const inspRes = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/inspect`, {
      method: "POST",
    });
    expect((await json(inspRes)).volume.lastError).toBe(reason);
  });
});

// ---------------------------------------------------------------------------
// POST (create) — bind mount (hostPath)
// ---------------------------------------------------------------------------

describe("POST /projects/:id/volumes — bind mount (hostPath)", () => {
  test("สร้างพร้อม hostPath → driverOpts/hostPath ถูกต้องทั้ง response และ DB", async () => {
    const { db, projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "cwie-db",
        mountPath: "/var/lib/mysql",
        hostPath: "/home/cwie-db",
      }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.hostPath).toBe("/home/cwie-db");
    // driver "local" + opts ชุดนี้คือท่า bind mount ของ Docker local driver
    expect(body.volume.driver).toBe("local");
    expect(body.volume.driverOpts).toEqual({
      type: "none",
      o: "bind",
      device: "/home/cwie-db",
    });

    // DB ต้องเก็บ JSON ตรงกัน — worker อ่าน driver_opts ไปส่ง docker volume create --opt
    const row = db
      .query<{ driver_opts: string }, [string]>("SELECT driver_opts FROM volumes WHERE id = ?")
      .get(body.volume.id as string);
    expect(JSON.parse(row!.driver_opts)).toEqual({
      type: "none",
      o: "bind",
      device: "/home/cwie-db",
    });
  });

  test("hostPath ถูก normalize ก่อนเก็บ (trailing slash)", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "v", mountPath: "/data", hostPath: "/home/data/" }),
    });
    expect(res.status).toBe(200);
    expect((await json(res)).volume.hostPath).toBe("/home/data");
  });

  test("ไม่ส่ง hostPath → hostPath=null และ driverOpts ว่าง (named volume ปกติ)", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "plain", mountPath: "/app/data" }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.hostPath).toBeNull();
    expect(body.volume.driverOpts).toEqual({});
  });

  test("hostPath ไม่ absolute → 422", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "bad", mountPath: "/data", hostPath: "home/data" }),
    });
    expect(res.status).toBe(422);
  });

  test("hostPath มี .. → 422", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "bad", mountPath: "/data", hostPath: "/home/../etc" }),
    });
    expect(res.status).toBe(422);
  });

  test("hostPath sensitive (/etc/cron.d) → 422", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "bad", mountPath: "/data", hostPath: "/etc/cron.d" }),
    });
    expect(res.status).toBe(422);
  });

  test("hostPath sensitive (/var/lib/docker) → 422", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "bad",
        mountPath: "/data",
        hostPath: "/var/lib/docker/volumes",
      }),
    });
    expect(res.status).toBe(422);
  });

  test("updateVolume ไม่รับ hostPath — PATCH ส่ง hostPath แล้ว driver_opts ไม่เปลี่ยน", async () => {
    const { projectId, request } = await setup();
    // สร้างแบบ named volume ปกติ (ไม่มี bind)
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "immutable", mountPath: "/app/data" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    // PATCH พยายามยัด hostPath — schema ไม่รู้จัก field นี้ (Elysia normalize ตัดทิ้ง)
    const patchRes = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "renamed", hostPath: "/home/sneaky" }),
    });
    expect(patchRes.status).toBe(200);
    const patched = await json(patchRes);
    expect(patched.volume.displayName).toBe("renamed");
    // bind mount ตั้งได้เฉพาะตอนสร้าง — docker volume opts เปลี่ยนหลังสร้างไม่ได้
    expect(patched.volume.hostPath).toBeNull();
    expect(patched.volume.driverOpts).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// PATCH (update) volumes
// ---------------------------------------------------------------------------

describe("PATCH /projects/:id/volumes/:volumeId", () => {
  async function createAndGetId(
    request: Awaited<ReturnType<typeof setup>>["request"],
    projectId: string,
    mountPath = "/app/data",
  ) {
    const res = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "initial", mountPath }),
    });
    return (await json(res)).volume.id as string;
  }

  test("update displayName สำเร็จ", async () => {
    const { projectId, request } = await setup();
    const id = await createAndGetId(request, projectId);
    const res = await request(`/api/v1/projects/${projectId}/volumes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "updated-name" }),
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.displayName).toBe("updated-name");
  });

  test("update mountPath สำเร็จ", async () => {
    const { projectId, request } = await setup();
    const id = await createAndGetId(request, projectId);
    const res = await request(`/api/v1/projects/${projectId}/volumes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mountPath: "/app/new-path" }),
    });
    expect(res.status).toBe(200);
    expect((await json(res)).volume.mountPath).toBe("/app/new-path");
  });

  test("update mountPath เป็น sensitive path → 422", async () => {
    const { projectId, request } = await setup();
    const id = await createAndGetId(request, projectId);
    const res = await request(`/api/v1/projects/${projectId}/volumes/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mountPath: "/etc/cron.d" }),
    });
    expect(res.status).toBe(422);
  });

  test("volume ไม่มีอยู่ → 404", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes/${ulid()}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "x" }),
    });
    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Detach
// ---------------------------------------------------------------------------

describe("POST /projects/:id/volumes/:volumeId/detach", () => {
  test("lifecycle เปลี่ยนเป็น detached", async () => {
    const { projectId, request } = await setup();
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol", mountPath: "/data" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    const res = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/detach`, {
      method: "POST",
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.lifecycle).toBe("detached");
  });

  test("detach volume ที่ detached แล้ว → 409", async () => {
    const { projectId, request } = await setup();
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol", mountPath: "/data2" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/detach`, { method: "POST" });
    // detach ซ้ำ → 409
    const res = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/detach`, {
      method: "POST",
    });
    expect(res.status).toBe(409);
  });
});

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

describe("DELETE /projects/:id/volumes/:volumeId", () => {
  test("ลบ active volume → 409 (ต้อง detach ก่อน)", async () => {
    const { projectId, request } = await setup();
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol", mountPath: "/app/storage" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    const res = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(409);
  });

  test("ลบ detached volume → 200, lifecycle = deletion_pending", async () => {
    const { projectId, request } = await setup();
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol", mountPath: "/app/del-test" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    // detach ก่อน
    await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/detach`, { method: "POST" });

    const res = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(200);

    // ตรวจ lifecycle ผ่าน inspect
    const inspRes = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/inspect`, {
      method: "POST",
    });
    expect((await json(inspRes)).volume.lifecycle).toBe("deletion_pending");
  });

  test("volume ไม่มีอยู่ → 404", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes/${ulid()}`, {
      method: "DELETE",
    });
    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Inspect
// ---------------------------------------------------------------------------

describe("POST /projects/:id/volumes/:volumeId/inspect", () => {
  test("คืนสถานะปัจจุบันจาก DB", async () => {
    const { projectId, request } = await setup();
    const createRes = await request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "vol", mountPath: "/app/inspect-test" }),
    });
    const volumeId = (await json(createRes)).volume.id as string;

    const res = await request(`/api/v1/projects/${projectId}/volumes/${volumeId}/inspect`, {
      method: "POST",
    });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.id).toBe(volumeId);
    expect(body.volume.lifecycle).toBe("active");
    expect(body.volume.lastError).toBeNull();
  });

  test("volume ไม่มีอยู่ → 404", async () => {
    const { projectId, request } = await setup();
    const res = await request(`/api/v1/projects/${projectId}/volumes/${ulid()}/inspect`, {
      method: "POST",
    });
    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// componentId (compose, 0.1.24)
// ---------------------------------------------------------------------------

describe("POST /projects/:id/volumes — componentId", () => {
  function insertComponent(
    db: Awaited<ReturnType<typeof setup>>["db"],
    projectId: string,
    name: string,
    sourceKind: "image" | "managed_ref" = "image",
  ): string {
    const id = ulid();
    const now = Date.now();
    db.query(
      `INSERT INTO project_components (id, project_id, name, role, source_kind, image_ref, created_at, updated_at)
       VALUES (?, ?, ?, 'app', ?, ?, ?, ?)`,
    ).run(
      id,
      projectId,
      name,
      sourceKind,
      sourceKind === "image" ? "ghcr.io/acme/x:1" : null,
      now,
      now,
    );
    return id;
  }

  const create = (
    request: Awaited<ReturnType<typeof setup>>["request"],
    projectId: string,
    body: Record<string, unknown>,
  ) =>
    request(`/api/v1/projects/${projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  test("ผูก component ได้ และ mount path เดียวกันซ้ำได้ถ้าคนละ component", async () => {
    const { db, projectId, request } = await setup();
    const tei = insertComponent(db, projectId, "tei");
    const ocr = insertComponent(db, projectId, "ocr");
    const a = await create(request, projectId, {
      displayName: "tei",
      mountPath: "/data",
      componentId: tei,
    });
    expect(a.status).toBe(200);
    expect((await json(a)).volume.componentId).toBe(tei);
    const b = await create(request, projectId, {
      displayName: "ocr",
      mountPath: "/data",
      componentId: ocr,
    });
    expect(b.status).toBe(200);
    const dup = await create(request, projectId, {
      displayName: "x",
      mountPath: "/data",
      componentId: tei,
    });
    expect(dup.status).toBe(409);
  });

  test("component แบบ managed_ref หรือของ project อื่น → ปฏิเสธ", async () => {
    const { db, projectId, request } = await setup();
    const ref = insertComponent(db, projectId, "pg", "managed_ref");
    expect(
      (await create(request, projectId, { displayName: "x", mountPath: "/d", componentId: ref }))
        .status,
    ).toBe(400);
    expect(
      (await create(request, projectId, { displayName: "x", mountPath: "/d", componentId: ulid() }))
        .status,
    ).toBe(404);
  });

  test("ลบ component → volume เป็น detached (ข้อมูลไม่หาย) และ env เฉพาะ component ถูกลบ", async () => {
    const { db, projectId, request } = await setup();
    const tei = insertComponent(db, projectId, "tei");
    const vol = (
      await json(
        await create(request, projectId, {
          displayName: "tei",
          mountPath: "/data",
          componentId: tei,
        }),
      )
    ).volume;
    const now = Date.now();
    db.query(
      `INSERT INTO environment_variables (id, project_id, key, value_ciphertext, is_secret, scope, enabled, version, component_id, created_at, updated_at)
       VALUES (?, ?, 'MODEL', ?, 0, 'runtime', 1, 1, ?, ?, ?)`,
    ).run(ulid(), projectId, new Uint8Array([1]), tei, now, now);

    const res = await request(`/api/v1/projects/${projectId}/components/${tei}`, {
      method: "DELETE",
    });
    expect(res.status).toBeLessThan(300);
    const row = db
      .query<{ lifecycle: string; component_id: string | null }, [string]>(
        "SELECT lifecycle, component_id FROM volumes WHERE id = ?",
      )
      .get(vol.id);
    expect(row).toEqual({ lifecycle: "detached", component_id: null });
    const envCount = db
      .query<{ n: number }, [string]>(
        "SELECT count(*) AS n FROM environment_variables WHERE project_id = ?",
      )
      .get(projectId);
    expect(envCount?.n).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// mount ร่วมหลาย component (0.1.32 — volume_mounts)
// ---------------------------------------------------------------------------

describe("PUT/DELETE /projects/:id/volumes/:volumeId/mounts/:componentId", () => {
  type Ctx = Awaited<ReturnType<typeof setup>>;

  function insertComponent(
    db: Ctx["db"],
    projectId: string,
    name: string,
    sourceKind: "image" | "managed_ref" = "image",
  ): string {
    const id = ulid();
    const now = Date.now();
    db.query(
      `INSERT INTO project_components (id, project_id, name, role, source_kind, image_ref, created_at, updated_at)
       VALUES (?, ?, ?, 'app', ?, ?, ?, ?)`,
    ).run(
      id,
      projectId,
      name,
      sourceKind,
      sourceKind === "image" ? "ghcr.io/acme/x:1" : null,
      now,
      now,
    );
    return id;
  }

  async function createVol(ctx: Ctx, body: Record<string, unknown>) {
    const res = await ctx.request(`/api/v1/projects/${ctx.projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return (await json(res)).volume as { id: string };
  }

  const putMount = (ctx: Ctx, volumeId: string, componentId: string, body: unknown) =>
    ctx.request(`/api/v1/projects/${ctx.projectId}/volumes/${volumeId}/mounts/${componentId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const delMount = (ctx: Ctx, volumeId: string, componentId: string) =>
    ctx.request(`/api/v1/projects/${ctx.projectId}/volumes/${volumeId}/mounts/${componentId}`, {
      method: "DELETE",
    });

  test("volume เดียว mount เข้า 3 component (ro) — list คืน extraMounts + บันทึก audit", async () => {
    const ctx = await setup();
    const app = insertComponent(ctx.db, ctx.projectId, "app");
    const worker = insertComponent(ctx.db, ctx.projectId, "worker");
    const pg = insertComponent(ctx.db, ctx.projectId, "postgres");
    const vol = await createVol(ctx, {
      displayName: "secrets",
      mountPath: "/run/otop-secrets",
      componentId: app,
      readOnly: true,
    });

    expect(
      (await putMount(ctx, vol.id, worker, { mountPath: "/run/otop-secrets", readOnly: true }))
        .status,
    ).toBe(200);
    const res = await putMount(ctx, vol.id, pg, { mountPath: "/run/otop-secrets", readOnly: true });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.volume.extraMounts.map((m: { componentId: string }) => m.componentId)).toEqual([
      worker,
      pg,
    ]);

    const list = await json(await ctx.request(`/api/v1/projects/${ctx.projectId}/volumes`));
    expect(list.volumes[0].extraMounts).toHaveLength(2);
    expect(list.volumes[0].extraMounts[0]).toMatchObject({
      mountPath: "/run/otop-secrets",
      readOnly: true,
    });
    const audits = ctx.db
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM audit_events WHERE action = 'volume_mount_set'",
      )
      .get();
    expect(audits?.n).toBe(2);
  });

  test("PUT ซ้ำ = แก้ path/read-only (upsert) · component หลัก/ path ชน → 409", async () => {
    const ctx = await setup();
    const app = insertComponent(ctx.db, ctx.projectId, "app");
    const worker = insertComponent(ctx.db, ctx.projectId, "worker");
    const uploads = await createVol(ctx, {
      displayName: "uploads",
      mountPath: "/app/.data/uploads",
      componentId: app,
    });
    await createVol(ctx, { displayName: "cache", mountPath: "/cache", componentId: worker });

    expect((await putMount(ctx, uploads.id, app, { mountPath: "/x" })).status).toBe(409);
    // worker มี volume อื่นที่ /cache อยู่แล้ว
    expect((await putMount(ctx, uploads.id, worker, { mountPath: "/cache" })).status).toBe(409);

    expect(
      (await putMount(ctx, uploads.id, worker, { mountPath: "/app/.data/uploads" })).status,
    ).toBe(200);
    const again = await putMount(ctx, uploads.id, worker, {
      mountPath: "/app/.data/uploads",
      readOnly: true,
    });
    expect(again.status).toBe(200);
    const mounts = (await json(again)).volume.extraMounts;
    expect(mounts).toHaveLength(1);
    expect(mounts[0].readOnly).toBe(true);

    // volume ใหม่ที่ mount หลักบน worker ชน path ของ mount ร่วม → 409
    const dup = await ctx.request(`/api/v1/projects/${ctx.projectId}/volumes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        displayName: "y",
        mountPath: "/app/.data/uploads",
        componentId: worker,
      }),
    });
    expect(dup.status).toBe(409);
  });

  test("single-writer: เขียนได้ component เดียว — rw ตัวที่สองถูกปฏิเสธ, ro ผ่าน", async () => {
    const ctx = await setup();
    const app = insertComponent(ctx.db, ctx.projectId, "app");
    const worker = insertComponent(ctx.db, ctx.projectId, "worker");
    const vol = await createVol(ctx, {
      displayName: "db",
      mountPath: "/data",
      componentId: app,
      accessMode: "single-writer",
    });
    const rw = await putMount(ctx, vol.id, worker, { mountPath: "/data" });
    expect(rw.status).toBe(409);
    expect((await json(rw)).error.code).toBe("VOLUME_SINGLE_WRITER_CONFLICT");
    expect(
      (await putMount(ctx, vol.id, worker, { mountPath: "/data", readOnly: true })).status,
    ).toBe(200);

    // shared-safe ที่มี 2 writer แล้ว เปลี่ยนเป็น single-writer ไม่ได้
    const shared = await createVol(ctx, { displayName: "up", mountPath: "/up", componentId: app });
    expect((await putMount(ctx, shared.id, worker, { mountPath: "/up" })).status).toBe(200);
    const patch = await ctx.request(`/api/v1/projects/${ctx.projectId}/volumes/${shared.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ accessMode: "single-writer" }),
    });
    expect(patch.status).toBe(409);
  });

  test("DELETE mount → หายจาก extraMounts · ลบซ้ำ 404 · volume ไม่มี component หลัก / managed_ref → 400", async () => {
    const ctx = await setup();
    const app = insertComponent(ctx.db, ctx.projectId, "app");
    const worker = insertComponent(ctx.db, ctx.projectId, "worker");
    const pg = insertComponent(ctx.db, ctx.projectId, "pg", "managed_ref");
    const vol = await createVol(ctx, { displayName: "d", mountPath: "/d", componentId: app });
    expect((await putMount(ctx, vol.id, worker, { mountPath: "/d" })).status).toBe(200);
    expect((await putMount(ctx, vol.id, pg, { mountPath: "/d" })).status).toBe(400);

    const del = await delMount(ctx, vol.id, worker);
    expect(del.status).toBe(200);
    expect((await json(del)).volume.extraMounts).toEqual([]);
    expect((await delMount(ctx, vol.id, worker)).status).toBe(404);

    const single = await createVol(ctx, { displayName: "s", mountPath: "/s" });
    expect((await putMount(ctx, single.id, worker, { mountPath: "/s" })).status).toBe(400);
  });

  test("ลบ component หลัก → mount ร่วมตัวแรกขึ้นเป็นหลัก volume ยัง active · ลบ component ร่วม → mount หาย", async () => {
    const ctx = await setup();
    const app = insertComponent(ctx.db, ctx.projectId, "app");
    const worker = insertComponent(ctx.db, ctx.projectId, "worker");
    const ocr = insertComponent(ctx.db, ctx.projectId, "ocr");
    const vol = await createVol(ctx, { displayName: "up", mountPath: "/app/up", componentId: app });
    expect(
      (await putMount(ctx, vol.id, worker, { mountPath: "/w/up", readOnly: true })).status,
    ).toBe(200);
    expect((await putMount(ctx, vol.id, ocr, { mountPath: "/o/up" })).status).toBe(200);

    const res = await ctx.request(`/api/v1/projects/${ctx.projectId}/components/${app}`, {
      method: "DELETE",
    });
    expect(res.status).toBeLessThan(300);
    const after = await json(
      await ctx.request(`/api/v1/projects/${ctx.projectId}/volumes/${vol.id}/inspect`, {
        method: "POST",
      }),
    );
    expect(after.volume).toMatchObject({
      lifecycle: "active",
      componentId: worker,
      mountPath: "/w/up",
      readOnly: true,
    });
    expect(after.volume.extraMounts.map((m: { componentId: string }) => m.componentId)).toEqual([
      ocr,
    ]);

    await ctx.request(`/api/v1/projects/${ctx.projectId}/components/${ocr}`, { method: "DELETE" });
    const n = ctx.db.query<{ n: number }, []>("SELECT count(*) AS n FROM volume_mounts").get();
    expect(n?.n).toBe(0);
  });
});
