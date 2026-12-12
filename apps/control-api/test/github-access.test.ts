/**
 * สิทธิ์ราย GitHub App (0.1.29) — คนอื่นไม่เห็น app ของเจ้าของจนกว่าจะได้รับสิทธิ์
 */
import type { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { loadMigrations, migrateUp, migrationsDir, openDatabase } from "@zixploy/db";
import { ulid } from "@zixploy/shared";
import { buildApp } from "../src/app";
import { hashPassword } from "../src/auth/password";
import type { GitHubAppSummary } from "../src/github/registry";
import { createMockRegistry } from "./github-mock";
import { json } from "./helpers";

const PASSWORD = "correct horse battery staple";
const APP_A = "01JBQZX00000000000000APP0A";
const APP_SYS = "01JBQZX00000000000000APPSY";
const INST_A = 1001;
const INST_SYS = 1002;

type Call = (path: string, init?: RequestInit) => Promise<Response>;

async function addUser(db: Database, username: string, role: string): Promise<string> {
  const id = ulid();
  const now = Date.now();
  db.query(
    "INSERT INTO users (id, username, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(id, username, await hashPassword(PASSWORD), role, now, now);
  return id;
}

function addApp(db: Database, id: string, appId: number, ownerUserId: string | null): void {
  const now = Date.now();
  db.query(
    `INSERT INTO github_apps
      (id, app_id, slug, name, html_url, owner_login, owner_user_id, client_id,
       pem_ciphertext, webhook_secret_ciphertext, client_secret_ciphertext, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'https://github.com/apps/x', 'org', ?, 'Iv1.x', ?, ?, ?, ?, ?)`,
  ).run(
    id,
    appId,
    `app-${appId}`,
    `App ${appId}`,
    ownerUserId,
    new Uint8Array([1]),
    new Uint8Array([1]),
    new Uint8Array([1]),
    now,
    now,
  );
}

function addInstallation(db: Database, installationId: number, appRowId: string): void {
  const now = Date.now();
  db.query(
    `INSERT INTO github_installations
      (id, installation_id, account_login, account_type, account_avatar_url, status, github_app_id, created_at, updated_at)
     VALUES (?, ?, 'org', 'Organization', '', 'active', ?, ?, ?)`,
  ).run(ulid(), installationId, appRowId, now, now);
}

function summary(id: string, appId: number, ownerUserId: string | null): GitHubAppSummary {
  return {
    id,
    appId,
    slug: `app-${appId}`,
    name: `App ${appId}`,
    htmlUrl: "https://github.com/apps/x",
    ownerLogin: "org",
    ownerUserId,
    createdAt: 1700000000000,
  };
}

async function loginAs(app: ReturnType<typeof buildApp>, username: string): Promise<Call> {
  const res = await app.handle(
    new Request("http://localhost/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username, password: PASSWORD }),
    }),
  );
  expect(res.status).toBe(200);
  const cookies: Record<string, string> = {};
  for (const raw of res.headers.getSetCookie()) {
    const [pair] = raw.split(";");
    const eq = pair?.indexOf("=") ?? -1;
    if (pair && eq > 0) cookies[pair.slice(0, eq)] = decodeURIComponent(pair.slice(eq + 1));
  }
  const cookie = Object.entries(cookies)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("; ");
  return (path, init = {}) =>
    app.handle(
      new Request(`http://localhost/api/v1${path}`, {
        ...init,
        headers: {
          cookie,
          "x-csrf-token": cookies.zx_csrf ?? "",
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...(init.headers ?? {}),
        },
      }),
    );
}

async function setup() {
  const db = openDatabase({ path: ":memory:" });
  migrateUp(db, loadMigrations(migrationsDir()));
  await addUser(db, "admin", "admin");
  const ownerId = await addUser(db, "owner", "developer");
  const otherId = await addUser(db, "other", "developer");
  const viewerId = await addUser(db, "viewer", "viewer");
  addApp(db, APP_A, 111, ownerId);
  addApp(db, APP_SYS, 222, null);
  addInstallation(db, INST_A, APP_A);
  addInstallation(db, INST_SYS, APP_SYS);

  const registry = createMockRegistry({
    apps: [summary(APP_A, 111, ownerId), summary(APP_SYS, 222, null)],
  });
  const app = buildApp(db, { registry });
  return {
    db,
    ownerId,
    otherId,
    viewerId,
    admin: await loginAs(app, "admin"),
    owner: await loginAs(app, "owner"),
    other: await loginAs(app, "other"),
    viewer: await loginAs(app, "viewer"),
  };
}

async function appIds(call: Call): Promise<string[]> {
  const body = await json(await call("/github/apps"));
  return (body.items as { id: string }[]).map((a) => a.id).sort();
}

async function installationIds(call: Call): Promise<number[]> {
  const body = await json(await call("/github/installations"));
  return (body.items as { installationId: number }[]).map((i) => i.installationId).sort();
}

describe("การมองเห็น GitHub App", () => {
  test("admin เห็นทุก app · เจ้าของเห็นของตัวเอง · คนอื่นไม่เห็นอะไรเลย", async () => {
    const s = await setup();
    expect(await appIds(s.admin)).toEqual([APP_A, APP_SYS].sort());
    expect(await appIds(s.owner)).toEqual([APP_A]);
    expect(await appIds(s.other)).toEqual([]);

    expect(await installationIds(s.admin)).toEqual([INST_A, INST_SYS]);
    expect(await installationIds(s.owner)).toEqual([INST_A]);
    expect(await installationIds(s.other)).toEqual([]);
  });

  test("รายการบอกเจ้าของและสิทธิ์ของผู้ใช้ปัจจุบัน", async () => {
    const s = await setup();
    const body = await json(await s.owner("/github/apps"));
    expect(body.items[0]).toMatchObject({ id: APP_A, ownerUsername: "owner", access: "manage" });

    const adminBody = await json(await s.admin("/github/apps"));
    const sys = (adminBody.items as { id: string }[]).find((a) => a.id === APP_SYS);
    expect(sys).toMatchObject({ ownerUsername: null, access: "manage" });
  });

  test("viewer ใช้ส่วน GitHub ไม่ได้", async () => {
    const s = await setup();
    expect((await s.viewer("/github/apps")).status).toBe(403);
  });

  test("คนที่ไม่มีสิทธิ์ถูกตอบ 404 เหมือนไม่มี app/installation นั้น", async () => {
    const s = await setup();
    expect((await s.other(`/github/apps/${APP_A}/install-url`)).status).toBe(404);
    expect((await s.other(`/github/apps/${APP_A}`, { method: "DELETE" })).status).toBe(404);
    expect((await s.other(`/github/installations/${INST_A}/repositories`)).status).toBe(404);
    expect(
      (await s.other(`/github/branches?installationId=${INST_A}&repo=test-org/my-app`)).status,
    ).toBe(404);
    // app ของระบบ (ไม่มีเจ้าของ) — developer ก็ไม่เห็นเช่นกัน
    expect((await s.owner(`/github/installations/${INST_SYS}/repositories`)).status).toBe(404);
  });

  test("เจ้าของจัดการ app ของตัวเองได้", async () => {
    const s = await setup();
    expect((await s.owner(`/github/apps/${APP_A}/install-url`)).status).toBe(200);
    expect((await s.owner(`/github/installations/${INST_A}/repositories`)).status).toBe(200);
  });
});

describe("การให้สิทธิ์ใช้ GitHub App", () => {
  test("ให้สิทธิ์ → ผู้รับเห็นและเลือก repo ได้ แต่จัดการ app ไม่ได้ · ถอนสิทธิ์ → มองไม่เห็นอีก", async () => {
    const s = await setup();

    const before = await json(await s.owner(`/github/apps/${APP_A}/grants`));
    expect(before.grants).toEqual([]);
    expect((before.candidates as { username: string }[]).map((c) => c.username)).toEqual(["other"]);

    expect(
      (await s.owner(`/github/apps/${APP_A}/grants/${s.otherId}`, { method: "PUT" })).status,
    ).toBe(200);

    const list = await json(await s.other("/github/apps"));
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ id: APP_A, access: "use" });
    expect(await installationIds(s.other)).toEqual([INST_A]);
    expect((await s.other(`/github/installations/${INST_A}/repositories`)).status).toBe(200);

    // ใช้ได้ แต่จัดการไม่ได้
    expect((await s.other(`/github/apps/${APP_A}/install-url`)).status).toBe(403);
    expect((await s.other(`/github/apps/${APP_A}`, { method: "DELETE" })).status).toBe(403);
    expect((await s.other(`/github/apps/${APP_A}/grants`)).status).toBe(403);

    const after = await json(await s.owner(`/github/apps/${APP_A}/grants`));
    expect((after.grants as { username: string }[]).map((g) => g.username)).toEqual(["other"]);
    expect(after.candidates).toEqual([]);

    expect(
      (await s.owner(`/github/apps/${APP_A}/grants/${s.otherId}`, { method: "DELETE" })).status,
    ).toBe(200);
    expect(await appIds(s.other)).toEqual([]);
    expect((await s.other(`/github/installations/${INST_A}/repositories`)).status).toBe(404);
  });

  test("admin ให้สิทธิ์ app ของระบบแก่ developer ได้", async () => {
    const s = await setup();
    expect(
      (await s.admin(`/github/apps/${APP_SYS}/grants/${s.ownerId}`, { method: "PUT" })).status,
    ).toBe(200);
    expect(await appIds(s.owner)).toEqual([APP_A, APP_SYS].sort());
  });

  test("ให้สิทธิ์ viewer ไม่ได้ และคนที่ไม่ใช่เจ้าของให้สิทธิ์ไม่ได้", async () => {
    const s = await setup();
    expect(
      (await s.owner(`/github/apps/${APP_A}/grants/${s.viewerId}`, { method: "PUT" })).status,
    ).toBe(400);
    expect(
      (await s.other(`/github/apps/${APP_A}/grants/${s.otherId}`, { method: "PUT" })).status,
    ).toBe(404);
  });

  test("ผูก repo จาก app ของคนอื่นเข้าโปรเจกต์ไม่ได้ แม้เป็นสมาชิกโปรเจกต์", async () => {
    const s = await setup();
    const projectId = ulid();
    const now = Date.now();
    s.db
      .query(
        "INSERT INTO projects (id, name, status, created_at, updated_at) VALUES (?, 'p', 'new', ?, ?)",
      )
      .run(projectId, now, now);
    s.db
      .query("INSERT INTO project_members (project_id, user_id, created_at) VALUES (?, ?, ?)")
      .run(projectId, s.otherId, now);

    const body = JSON.stringify({
      installationId: INST_A,
      repoId: 99999,
      repoFullName: "test-org/my-app",
      branch: "main",
    });
    expect((await s.other(`/projects/${projectId}/source`, { method: "POST", body })).status).toBe(
      404,
    );

    await s.owner(`/github/apps/${APP_A}/grants/${s.otherId}`, { method: "PUT" });
    expect((await s.other(`/projects/${projectId}/source`, { method: "POST", body })).status).toBe(
      200,
    );
  });

  test("ลบบัญชีเจ้าของ → app กลายเป็นของระบบ (เห็นเฉพาะ admin)", async () => {
    const s = await setup();
    expect((await s.admin(`/members/${s.ownerId}`, { method: "DELETE" })).status).toBe(204);
    const row = s.db
      .query<{ owner_user_id: string | null }, [string]>(
        "SELECT owner_user_id FROM github_apps WHERE id = ?",
      )
      .get(APP_A);
    expect(row?.owner_user_id).toBeNull();
    const body = await json(await s.admin("/github/apps"));
    const appA = (body.items as { id: string }[]).find((a) => a.id === APP_A);
    expect(appA).toMatchObject({ ownerUsername: null, access: "manage" });
  });
});
