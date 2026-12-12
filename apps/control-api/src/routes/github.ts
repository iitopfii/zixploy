/**
 * GitHub App integration routes — manifest flow (สร้าง app จากระบบเราเอง)
 *
 * GET    /api/v1/github/status                          — public, configuration status
 * GET    /api/v1/github/apps                            — auth, list apps
 * POST   /api/v1/github/apps/manifest                   — auth+CSRF, สร้าง manifest form
 * GET    /api/v1/github/apps/callback                   — auth, manifest redirect (code+state)
 * GET    /api/v1/github/apps/:id/install-url            — auth
 * GET    /api/v1/github/apps/:id/setup                  — auth, post-install callback
 * DELETE /api/v1/github/apps/:id                        — auth+CSRF, ลบ app
 * GET    /api/v1/github/apps/:id/grants                 — auth, คนที่ได้รับสิทธิ์ + คนที่ให้สิทธิ์เพิ่มได้
 * PUT    /api/v1/github/apps/:id/grants/:userId         — auth+CSRF, ให้สิทธิ์ใช้ app
 * DELETE /api/v1/github/apps/:id/grants/:userId         — auth+CSRF, ถอนสิทธิ์
 * GET    /api/v1/github/installations                   — auth, list stored installations
 * GET    /api/v1/github/installations/:id/repositories  — auth, live from GitHub API
 * GET    /api/v1/github/branches                        — auth, query: installationId, repo
 * POST   /api/v1/projects/:id/source                    — auth + CSRF, connect repository
 * DELETE /api/v1/projects/:id/source                    — auth + CSRF, disconnect repository
 *
 * ห้าม endpoint ใดส่ง private key, webhook secret, installation token หรือ JWT ออก response
 *
 * สิทธิ์ราย app (0.1.29, github/access.ts): developer สร้าง app ของตัวเองได้ · คนอื่นไม่เห็น app
 * นั้นจนกว่าเจ้าของหรือ admin จะให้สิทธิ์ · admin เห็นและจัดการได้ทุก app
 */

import type { Database } from "bun:sqlite";
import { API_PREFIX, AppError, isUlid, ulid } from "@zixploy/shared";
import { Elysia, t } from "elysia";
import {
  appAccess,
  assertAppAccess,
  assertInstallationAccess,
  visibleAppIds,
} from "../github/access";
import type { GitHubAppRegistry } from "../github/registry";
import { log } from "../logger";
import { authPlugin, requireAuthenticated } from "../plugins/auth";

interface InstallationRow {
  id: string;
  installation_id: number;
  account_login: string;
  account_type: string;
  account_avatar_url: string;
  status: string;
  github_app_id: string | null;
  created_at: number;
  updated_at: number;
}

const installationSchema = t.Object({
  id: t.String(),
  installationId: t.Number(),
  accountLogin: t.String(),
  accountType: t.Union([t.Literal("User"), t.Literal("Organization")]),
  accountAvatarUrl: t.String(),
  status: t.Union([t.Literal("active"), t.Literal("suspended"), t.Literal("deleted")]),
  appId: t.Nullable(t.String()),
  appName: t.Nullable(t.String()),
  createdAt: t.Number(),
});

const appSchema = t.Object({
  id: t.String(),
  appId: t.Number(),
  slug: t.String(),
  name: t.String(),
  htmlUrl: t.String(),
  ownerLogin: t.Nullable(t.String()),
  /** ชื่อผู้ใช้ Zixploy ที่เป็นเจ้าของ — null = app ของระบบ (admin ดูแล) */
  ownerUsername: t.Nullable(t.String()),
  /** สิทธิ์ของผู้ใช้ปัจจุบันต่อ app นี้ — UI ซ่อนปุ่มติดตั้ง/ลบ/ให้สิทธิ์เมื่อเป็น use */
  access: t.Union([t.Literal("manage"), t.Literal("use")]),
  createdAt: t.Number(),
});

const grantUserSchema = t.Object({
  userId: t.String(),
  username: t.String(),
  role: t.String(),
});

const repoSchema = t.Object({
  id: t.Number(),
  name: t.String(),
  fullName: t.String(),
  private: t.Boolean(),
  defaultBranch: t.String(),
  description: t.Nullable(t.String()),
});

const branchSchema = t.Object({
  name: t.String(),
  protected: t.Boolean(),
  commitSha: t.String(),
});

const sourceBody = t.Object({
  installationId: t.Number({ description: "GitHub installation ID (numeric)" }),
  repoId: t.Number({ description: "GitHub repository ID (numeric, immutable)" }),
  repoFullName: t.String({
    minLength: 3,
    maxLength: 200,
    description: "owner/repo format — validated ผ่าน GitHub API ก่อนบันทึก",
  }),
  branch: t.String({ minLength: 1, maxLength: 255 }),
});

// project schema subset ที่ source endpoints คืน (ไม่ต้องคืน full project)
const projectSourceSchema = t.Object({
  id: t.String(),
  sourceType: t.Union([t.Literal("github"), t.Literal("dockerfile")]),
  installationId: t.Nullable(t.String()),
  repoId: t.Nullable(t.Number()),
  repoFullName: t.Nullable(t.String()),
  branch: t.Nullable(t.String()),
  updatedAt: t.Number(),
});

interface ProjectSourceRow {
  id: string;
  source_type: string;
  installation_id: string | null;
  repo_id: number | null;
  repo_full_name: string | null;
  branch: string | null;
  updated_at: number;
}

function assertValidRepoFullName(name: string): void {
  // owner/repo — ทั้งสองส่วนต้อง non-empty, ห้ามมี slash เกิน 1 ตัว
  const parts = name.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new AppError(
      "VALIDATION_ERROR",
      {
        th: "repoFullName ต้องอยู่ในรูปแบบ owner/repo",
        en: "repoFullName must be in the form owner/repo",
      },
      {
        field: "repoFullName",
      },
    );
  }
}

export function githubRoutes(db: Database, registry: GitHubAppRegistry) {
  /**
   * Fully chained so Eden treaty picks up all route types.
   *
   * IMPORTANT: Each .get()/.post()/.delete() must be chained (not assigned to a variable
   * and then mutated) — Elysia types each call's return value; mutation-style registration
   * leaves the original variable's type unchanged and Eden treaty can't see the routes.
   */
  const app = new Elysia({ prefix: `${API_PREFIX}/github` })
    .use(authPlugin(db))

    // === Public endpoint — configuration status ===
    .get(
      "/status",
      () => {
        const apps = registry.listApps();
        const count =
          db
            .query<{ count: number }, []>(
              "SELECT COUNT(*) as count FROM github_installations WHERE status = 'active'",
            )
            .get()?.count ?? 0;
        return {
          configured: apps.length > 0,
          masterKeyConfigured: registry.isReady(),
          appCount: apps.length,
          activeInstallationCount: count,
        };
      },
      {
        response: t.Object({
          configured: t.Boolean(),
          masterKeyConfigured: t.Boolean(),
          appCount: t.Number(),
          activeInstallationCount: t.Number(),
        }),
      },
    )

    // === Auth-required endpoints ===
    .guard({ beforeHandle: requireAuthenticated })

    // list GitHub Apps — เฉพาะที่ผู้ใช้เป็นเจ้าของ ได้รับสิทธิ์ หรือทั้งหมดถ้าเป็น admin
    .get(
      "/apps",
      ({ requireUser }) => {
        const user = requireUser();
        const visible = visibleAppIds(db, user);
        const owners = new Map(
          db
            .query<{ id: string; username: string | null }, []>(
              `SELECT ga.id, u.username FROM github_apps ga
                 LEFT JOIN users u ON u.id = ga.owner_user_id`,
            )
            .all()
            .map((r) => [r.id, r.username]),
        );
        const items = registry
          .listApps()
          .filter((a) => visible === "all" || visible.has(a.id))
          .map((a) => ({
            id: a.id,
            appId: a.appId,
            slug: a.slug,
            name: a.name,
            htmlUrl: a.htmlUrl,
            ownerLogin: a.ownerLogin,
            ownerUsername: owners.get(a.id) ?? null,
            access: appAccess(db, user, a.id) ?? ("use" as const),
            createdAt: a.createdAt,
          }));
        return { items };
      },
      { response: t.Object({ items: t.Array(appSchema) }) },
    )

    // สร้าง manifest form — browser POST ไป GitHub เพื่อสร้าง app
    .post(
      "/apps/manifest",
      ({ body, requireUser }) => {
        const form = registry.createManifest(body.name, body.organization, requireUser().id);
        return { action: form.action, manifest: form.manifest, state: form.state };
      },
      {
        body: t.Object({
          name: t.String({ minLength: 1, maxLength: 34 }),
          organization: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
        }),
        response: t.Object({
          action: t.String(),
          manifest: t.String(),
          state: t.String(),
        }),
      },
    )

    // manifest redirect callback — GitHub ส่ง code+state กลับมา
    .get(
      "/apps/callback",
      async ({ query, set, requireUser }) => {
        const { code, state } = query;
        if (!code || !state) {
          set.status = 302;
          set.headers = { location: "/settings/github#github=manifest-error" };
          return;
        }

        try {
          const created = await registry.completeManifest(code, state, requireUser().id);
          set.status = 302;
          set.headers = {
            location: `/settings/github?github=app-created&app=${encodeURIComponent(created.name)}&id=${created.id}`,
          };
        } catch (err) {
          log.error("github manifest callback failed", {
            reason: err instanceof AppError ? err.code : "unknown",
          });
          set.status = 302;
          set.headers = { location: "/settings/github#github=manifest-error" };
        }
      },
      {
        query: t.Object({
          code: t.Optional(t.String()),
          state: t.Optional(t.String()),
        }),
      },
    )

    // install URL ของ app
    .get(
      "/apps/:id/install-url",
      ({ params, requireUser }) => {
        assertAppAccess(db, requireUser(), params.id, "manage");
        const url = registry.getInstallUrl(params.id);
        if (!url) {
          throw new AppError("INSTALLATION_NOT_FOUND", {
            th: "ไม่พบ GitHub App นี้",
            en: "GitHub App not found",
          });
        }
        return { url };
      },
      {
        params: t.Object({ id: t.String() }),
        response: t.Object({ url: t.String() }),
      },
    )

    // post-install setup callback — GitHub ส่ง installation_id มา
    .get(
      "/apps/:id/setup",
      async ({ params, query, set, requireUser }) => {
        const appRow = registry.getApp(params.id);
        if (!appRow || appAccess(db, requireUser(), params.id) !== "manage") {
          set.status = 302;
          set.headers = { location: "/settings/github#github=error" };
          return;
        }

        const installationId = Number(query.installation_id);
        if (!installationId || Number.isNaN(installationId)) {
          set.status = 302;
          set.headers = { location: "/settings/github#github=error" };
          return;
        }

        try {
          const service = await registry.getService(params.id);
          if (!service) {
            set.status = 302;
            set.headers = { location: "/settings/github#github=error" };
            return;
          }
          const data = await service.fetchInstallation(installationId);

          // upsert — ถ้า reinstall เดิม ให้ update ไม่สร้างซ้ำ
          const existing = db
            .query<{ id: string }, [number]>(
              "SELECT id FROM github_installations WHERE installation_id = ?",
            )
            .get(installationId);

          const now = Date.now();
          if (existing) {
            db.query(
              `UPDATE github_installations
               SET account_login = ?, account_type = ?, account_avatar_url = ?,
                   status = 'active', github_app_id = ?, updated_at = ?
               WHERE id = ?`,
            ).run(
              data.accountLogin,
              data.accountType,
              data.accountAvatarUrl,
              params.id,
              now,
              existing.id,
            );
            log.info("github installation updated", {
              installationId,
              accountLogin: data.accountLogin,
              appRowId: params.id,
            });
          } else {
            const id = ulid();
            db.query(
              `INSERT INTO github_installations
                (id, installation_id, account_login, account_type, account_avatar_url, status, github_app_id, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
            ).run(
              id,
              installationId,
              data.accountLogin,
              data.accountType,
              data.accountAvatarUrl,
              params.id,
              now,
              now,
            );
            log.info("github installation stored", {
              installationId,
              accountLogin: data.accountLogin,
              appRowId: params.id,
            });
          }

          set.status = 302;
          set.headers = {
            location: `/settings/github?github=installed&account=${encodeURIComponent(data.accountLogin)}`,
          };
        } catch (err) {
          log.error("github setup callback failed", {
            installationId,
            reason: err instanceof Error ? err.message : String(err),
          });
          set.status = 302;
          set.headers = { location: "/settings/github#github=error" };
        }
      },
      {
        params: t.Object({ id: t.String() }),
        query: t.Object({
          installation_id: t.Optional(t.String()),
          setup_action: t.Optional(t.String()),
        }),
      },
    )

    // ลบ GitHub App
    .delete(
      "/apps/:id",
      ({ params, requireUser }) => {
        assertAppAccess(db, requireUser(), params.id, "manage");
        registry.deleteApp(params.id);
        return { ok: true };
      },
      {
        params: t.Object({ id: t.String() }),
        response: t.Object({ ok: t.Boolean() }),
      },
    )

    // ใครใช้ app นี้ได้บ้าง + คนที่ให้สิทธิ์เพิ่มได้ (developer ที่ยังไม่มีสิทธิ์และไม่ใช่เจ้าของ)
    // admin ไม่อยู่ในรายการเพราะเห็นทุก app อยู่แล้ว · viewer ตั้ง source ไม่ได้จึงไม่มีประโยชน์
    .get(
      "/apps/:id/grants",
      ({ params, requireUser }) => {
        assertAppAccess(db, requireUser(), params.id, "manage");
        const grants = db
          .query<{ userId: string; username: string; role: string }, [string]>(
            `SELECT u.id AS userId, u.username, u.role FROM github_app_grants g
               JOIN users u ON u.id = g.user_id
              WHERE g.app_id = ? ORDER BY u.username`,
          )
          .all(params.id);
        const candidates = db
          .query<{ userId: string; username: string; role: string }, [string, string]>(
            `SELECT u.id AS userId, u.username, u.role FROM users u
              WHERE u.role = 'developer' AND u.disabled_at IS NULL
                AND u.id IS NOT (SELECT owner_user_id FROM github_apps WHERE id = ?)
                AND u.id NOT IN (SELECT user_id FROM github_app_grants WHERE app_id = ?)
              ORDER BY u.username`,
          )
          .all(params.id, params.id);
        return { grants, candidates };
      },
      {
        params: t.Object({ id: t.String() }),
        response: t.Object({
          grants: t.Array(grantUserSchema),
          candidates: t.Array(grantUserSchema),
        }),
      },
    )

    .put(
      "/apps/:id/grants/:userId",
      ({ params, requireUser }) => {
        const user = requireUser();
        assertAppAccess(db, user, params.id, "manage");
        const target = db
          .query<{ role: string; disabled_at: number | null }, [string]>(
            "SELECT role, disabled_at FROM users WHERE id = ?",
          )
          .get(params.userId);
        if (!target || target.disabled_at !== null) {
          throw new AppError("NOT_FOUND", { th: "ไม่พบผู้ใช้นี้", en: "User not found" });
        }
        if (target.role !== "developer") {
          throw new AppError(
            "VALIDATION_ERROR",
            {
              th: "ให้สิทธิ์ได้เฉพาะ developer — admin เห็นทุก app อยู่แล้ว ส่วน viewer ตั้ง source ไม่ได้",
              en: "Only developers can be granted access. Admins already see every app and viewers cannot set a source",
            },
            { field: "userId" },
          );
        }
        db.query(
          `INSERT OR IGNORE INTO github_app_grants (app_id, user_id, granted_by, created_at)
           VALUES (?, ?, ?, ?)`,
        ).run(params.id, params.userId, user.id, Date.now());
        log.info("github app access granted", { appRowId: params.id, userId: params.userId });
        return { ok: true };
      },
      {
        params: t.Object({ id: t.String(), userId: t.String() }),
        response: t.Object({ ok: t.Boolean() }),
      },
    )

    .delete(
      "/apps/:id/grants/:userId",
      ({ params, requireUser }) => {
        assertAppAccess(db, requireUser(), params.id, "manage");
        db.query("DELETE FROM github_app_grants WHERE app_id = ? AND user_id = ?").run(
          params.id,
          params.userId,
        );
        log.info("github app access revoked", { appRowId: params.id, userId: params.userId });
        return { ok: true };
      },
      {
        params: t.Object({ id: t.String(), userId: t.String() }),
        response: t.Object({ ok: t.Boolean() }),
      },
    )

    // list stored installations
    .get(
      "/installations",
      ({ requireUser }) => {
        const visible = visibleAppIds(db, requireUser());
        const rows = db
          .query<InstallationRow & { app_name: string | null }, []>(
            `SELECT gi.id, gi.installation_id, gi.account_login, gi.account_type,
                    gi.account_avatar_url, gi.status, gi.github_app_id, gi.created_at, gi.updated_at,
                    ga.name as app_name
             FROM github_installations gi
             LEFT JOIN github_apps ga ON gi.github_app_id = ga.id
             WHERE gi.status != 'deleted'
             ORDER BY gi.created_at DESC`,
          )
          .all()
          .filter(
            (row) =>
              visible === "all" || (row.github_app_id !== null && visible.has(row.github_app_id)),
          );
        return {
          items: rows.map((row) => ({
            id: row.id,
            installationId: row.installation_id,
            accountLogin: row.account_login,
            accountType: row.account_type as "User" | "Organization",
            accountAvatarUrl: row.account_avatar_url,
            status: row.status as "active" | "suspended" | "deleted",
            appId: row.github_app_id,
            appName: row.app_name,
            createdAt: row.created_at,
          })),
        };
      },
      { response: t.Object({ items: t.Array(installationSchema) }) },
    )

    // list repositories (live from GitHub API)
    .get(
      "/installations/:installationId/repositories",
      async ({ params, query, requireUser }) => {
        const installationId = Number(params.installationId);
        if (!installationId || Number.isNaN(installationId)) {
          throw new AppError("VALIDATION_ERROR", {
            th: "installationId ไม่ถูกต้อง",
            en: "Invalid installationId",
          });
        }
        assertInstallationAccess(db, requireUser(), installationId);

        // ตรวจว่า installation นี้อยู่ในระบบของเรา
        const row = db
          .query<{ status: string; github_app_id: string | null }, [number]>(
            "SELECT status, github_app_id FROM github_installations WHERE installation_id = ?",
          )
          .get(installationId);

        if (!row) {
          throw new AppError("INSTALLATION_NOT_FOUND", {
            th: "ไม่พบ GitHub installation นี้",
            en: "GitHub installation not found",
          });
        }
        if (row.status === "suspended") {
          throw new AppError("GITHUB_UNAVAILABLE", {
            th: "GitHub installation นี้ถูก suspend — ตรวจสอบ GitHub App settings",
            en: "This GitHub installation is suspended. Check the GitHub App settings",
          });
        }
        if (row.status === "deleted") {
          throw new AppError("INSTALLATION_NOT_FOUND", {
            th: "GitHub installation นี้ถูกถอนการติดตั้งแล้ว",
            en: "This GitHub installation has been uninstalled",
          });
        }

        const service = await registry.getServiceForInstallation(installationId);
        if (!service) {
          throw new AppError("GITHUB_UNAVAILABLE", {
            th: "GitHub App ของ installation นี้ไม่พร้อมใช้งาน",
            en: "The GitHub App for this installation is unavailable",
          });
        }

        const page = Math.max(1, Number(query.page ?? 1));
        const perPage = Math.min(100, Math.max(1, Number(query.per_page ?? 30)));

        const result = await service.listRepos(installationId, { page, perPage });
        return {
          items: result.items,
          totalCount: result.totalCount,
          page: result.page,
          perPage: result.perPage,
        };
      },
      {
        params: t.Object({ installationId: t.String() }),
        query: t.Object({
          page: t.Optional(t.String()),
          per_page: t.Optional(t.String()),
        }),
        response: t.Object({
          items: t.Array(repoSchema),
          totalCount: t.Number(),
          page: t.Number(),
          perPage: t.Number(),
        }),
      },
    )

    // list branches (live from GitHub API)
    .get(
      "/branches",
      async ({ query, requireUser }) => {
        const installationId = Number(query.installationId);
        if (!installationId || Number.isNaN(installationId)) {
          throw new AppError("VALIDATION_ERROR", {
            th: "installationId ไม่ถูกต้อง",
            en: "Invalid installationId",
          });
        }
        assertInstallationAccess(db, requireUser(), installationId);

        const { repo } = query;
        if (!repo) {
          throw new AppError("VALIDATION_ERROR", {
            th: "ต้องระบุ repo (owner/repo)",
            en: "repo (owner/repo) is required",
          });
        }
        assertValidRepoFullName(repo);

        const service = await registry.getServiceForInstallation(installationId);
        if (!service) {
          throw new AppError("GITHUB_UNAVAILABLE", {
            th: "GitHub App ของ installation นี้ไม่พร้อมใช้งาน",
            en: "The GitHub App for this installation is unavailable",
          });
        }

        const page = Math.max(1, Number(query.page ?? 1));
        const perPage = Math.min(100, Math.max(1, Number(query.per_page ?? 100)));

        const branches = await service.listBranches(installationId, repo, { page, perPage });
        return { items: branches };
      },
      {
        query: t.Object({
          installationId: t.String(),
          repo: t.String(),
          page: t.Optional(t.String()),
          per_page: t.Optional(t.String()),
        }),
        response: t.Object({ items: t.Array(branchSchema) }),
      },
    );

  // === Project source endpoints — separate prefix, auth + CSRF required ===
  // Fully chained so Eden treaty picks up POST/DELETE /api/v1/projects/:id/source.
  const projectApp = new Elysia({ prefix: `${API_PREFIX}/projects` })
    .use(authPlugin(db))
    .guard({ beforeHandle: requireAuthenticated })

    .post(
      "/:id/source",
      async ({ params, body, requireUser }) => {
        if (!isUlid(params.id)) {
          throw new AppError("PROJECT_NOT_FOUND", {
            th: "ไม่พบ project นี้",
            en: "Project not found",
          });
        }

        const project = db
          .query<{ id: string; archived_at: number | null }, [string]>(
            "SELECT id, archived_at FROM projects WHERE id = ?",
          )
          .get(params.id);

        if (!project)
          throw new AppError("PROJECT_NOT_FOUND", {
            th: "ไม่พบ project นี้",
            en: "Project not found",
          });
        if (project.archived_at !== null) {
          throw new AppError("PROJECT_ARCHIVED", {
            th: "project นี้ถูก archive แล้ว",
            en: "This project is archived",
          });
        }

        assertValidRepoFullName(body.repoFullName);
        // ต้องมีสิทธิ์ใช้ app ของ installation นี้ — ไม่งั้นเอา repo จาก app ของคนอื่นมาผูกได้
        assertInstallationAccess(db, requireUser(), body.installationId);

        // ตรวจสอบ installation และสิทธิ์เข้าถึง repo ผ่าน GitHub API จริง
        const installRow = db
          .query<{ id: string; status: string }, [number]>(
            "SELECT id, status FROM github_installations WHERE installation_id = ?",
          )
          .get(body.installationId);

        if (!installRow) {
          throw new AppError("INSTALLATION_NOT_FOUND", {
            th: "ไม่พบ GitHub installation นี้ในระบบ",
            en: "GitHub installation not found in the system",
          });
        }
        if (installRow.status !== "active") {
          throw new AppError("GITHUB_UNAVAILABLE", {
            th: "GitHub installation ไม่ได้ active — reinstall หรือ unsuspend ก่อน",
            en: "The GitHub installation is not active. Reinstall or unsuspend it first",
          });
        }

        const service = await registry.getServiceForInstallation(body.installationId);
        if (!service) {
          throw new AppError("GITHUB_UNAVAILABLE", {
            th: "GitHub App ของ installation นี้ไม่พร้อมใช้งาน",
            en: "The GitHub App for this installation is unavailable",
          });
        }

        // validate repo access ผ่าน GitHub API
        const validatedRepo = await service.validateRepo(body.installationId, body.repoFullName);
        if (validatedRepo.id !== body.repoId) {
          throw new AppError(
            "VALIDATION_ERROR",
            {
              th: "repoId ไม่ตรงกับ repository — ส่ง ID ที่ได้จาก GitHub API โดยตรง",
              en: "repoId does not match the repository. Send the ID returned by the GitHub API",
            },
            { field: "repoId" },
          );
        }

        // validate branch
        await service.validateBranch(body.installationId, body.repoFullName, body.branch);

        // อัปเดต project — เชื่อม GitHub ทับ source แบบ dockerfile-paste ที่อาจตั้งไว้ก่อนหน้า (mutual exclusive)
        const now = Date.now();
        db.query(
          `UPDATE projects SET
            source_type = 'github',
            dockerfile_content = NULL,
            installation_id = ?,
            repo_id = ?,
            repo_full_name = ?,
            branch = ?,
            updated_at = ?
          WHERE id = ?`,
        ).run(installRow.id, body.repoId, body.repoFullName, body.branch, now, params.id);

        log.info("project source connected", {
          projectId: params.id,
          installationId: body.installationId,
          repoFullName: body.repoFullName,
          branch: body.branch,
        });

        const updated = db
          .query<ProjectSourceRow, [string]>(
            "SELECT id, source_type, installation_id, repo_id, repo_full_name, branch, updated_at FROM projects WHERE id = ?",
          )
          .get(params.id)!;

        return {
          id: updated.id,
          sourceType: updated.source_type as "github" | "dockerfile",
          installationId: updated.installation_id,
          repoId: updated.repo_id,
          repoFullName: updated.repo_full_name,
          branch: updated.branch,
          updatedAt: updated.updated_at,
        };
      },
      { body: sourceBody, response: projectSourceSchema },
    )

    .delete(
      "/:id/source",
      ({ params }) => {
        if (!isUlid(params.id)) {
          throw new AppError("PROJECT_NOT_FOUND", {
            th: "ไม่พบ project นี้",
            en: "Project not found",
          });
        }

        const project = db
          .query<{ id: string; archived_at: number | null }, [string]>(
            "SELECT id, archived_at FROM projects WHERE id = ?",
          )
          .get(params.id);

        if (!project)
          throw new AppError("PROJECT_NOT_FOUND", {
            th: "ไม่พบ project นี้",
            en: "Project not found",
          });
        if (project.archived_at !== null) {
          throw new AppError("PROJECT_ARCHIVED", {
            th: "project นี้ถูก archive แล้ว",
            en: "This project is archived",
          });
        }

        // reset กลับเป็น baseline 'github' ที่ยังไม่เชื่อม — ล้าง dockerfile_content ด้วยเผื่อเคยตั้งไว้
        const now = Date.now();
        db.query(
          `UPDATE projects SET
            source_type = 'github',
            dockerfile_content = NULL,
            installation_id = NULL,
            repo_id = NULL,
            repo_full_name = NULL,
            branch = NULL,
            updated_at = ?
          WHERE id = ?`,
        ).run(now, params.id);

        log.info("project source disconnected", { projectId: params.id });

        const updated = db
          .query<ProjectSourceRow, [string]>(
            "SELECT id, source_type, installation_id, repo_id, repo_full_name, branch, updated_at FROM projects WHERE id = ?",
          )
          .get(params.id)!;

        return {
          id: updated.id,
          sourceType: updated.source_type as "github" | "dockerfile",
          installationId: updated.installation_id,
          repoId: updated.repo_id,
          repoFullName: updated.repo_full_name,
          branch: updated.branch,
          updatedAt: updated.updated_at,
        };
      },
      { response: projectSourceSchema },
    );

  return new Elysia().use(app).use(projectApp);
}
