import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "@/next.config";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { logger } from "@/lib/logger";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { GET as healthGet } from "@/app/api/health/route";
import { POST as cronSyncPost } from "@/app/api/cron/sync/route";
import { GET as authMeGet } from "@/app/api/auth/me/route";
import { POST as registerPost } from "@/app/api/auth/register/route";
import { DELETE as accountDelete } from "@/app/api/account/profile/route";
import {
  GET as workspaceGet,
  PATCH as workspacePatch,
  DELETE as workspaceDelete,
} from "@/app/api/workspaces/[workspaceId]/route";
import { POST as workspaceSwitchPost } from "@/app/api/workspaces/[workspaceId]/switch/route";
import { GET as workspaceUsageGet } from "@/app/api/workspaces/[workspaceId]/usage/route";
import { POST as workspaceMembersPost } from "@/app/api/workspaces/[workspaceId]/members/route";
import {
  GET as workspaceProjectsGet,
  POST as workspaceProjectsPost,
} from "@/app/api/workspaces/[workspaceId]/projects/route";
import {
  GET as projectGet,
  PATCH as projectPatch,
  DELETE as projectDelete,
} from "@/app/api/projects/[projectId]/route";
import { GET as gscGet } from "@/app/api/projects/[projectId]/gsc/route";
import { GET as gscPropertiesGet } from "@/app/api/projects/[projectId]/gsc/properties/route";
import {
  POST as gscSyncPost,
  DELETE as gscSyncDelete,
} from "@/app/api/projects/[projectId]/gsc/sync/route";
import { GET as ga4Get } from "@/app/api/projects/[projectId]/ga4/route";
import { GET as ga4PropertiesGet } from "@/app/api/projects/[projectId]/ga4/properties/route";
import {
  POST as ga4SyncPost,
  DELETE as ga4SyncDelete,
} from "@/app/api/projects/[projectId]/ga4/sync/route";
import { GET as googleConnectGet } from "@/app/api/integrations/google/connect/route";
import { POST as googleDisconnectPost } from "@/app/api/integrations/google/disconnect/route";
import { GET as analyticsOverviewGet } from "@/app/api/projects/[projectId]/analytics/overview/route";
import { GET as analyticsPagesGet } from "@/app/api/projects/[projectId]/analytics/pages/route";
import { GET as analyticsQueriesGet } from "@/app/api/projects/[projectId]/analytics/queries/route";
import { GET as analyticsCountriesGet } from "@/app/api/projects/[projectId]/analytics/countries/route";
import { GET as analyticsDevicesGet } from "@/app/api/projects/[projectId]/analytics/devices/route";
import { GET as analyticsExportGet } from "@/app/api/projects/[projectId]/analytics/export/route";
import {
  GET as analysisRunsGet,
  POST as analysisRunsPost,
} from "@/app/api/projects/[projectId]/analysis/runs/route";
import { GET as analysisRunDetailGet } from "@/app/api/projects/[projectId]/analysis/runs/[runId]/route";
import { POST as analysisInterpretPost } from "@/app/api/projects/[projectId]/analysis/runs/[runId]/interpret/route";
import {
  GET as reportsGet,
  POST as reportsPost,
} from "@/app/api/projects/[projectId]/reports/route";
import {
  GET as reportDetailGet,
  DELETE as reportDelete,
} from "@/app/api/projects/[projectId]/reports/[reportId]/route";
import { GET as reportPdfGet } from "@/app/api/projects/[projectId]/reports/[reportId]/pdf/route";

function buildReq(
  url: string,
  method: string,
  options?: {
    body?: unknown;
    cookie?: string;
    origin?: string;
    authorization?: string;
    ip?: string;
  }
) {
  const headers = new Headers({
    "x-forwarded-for": options?.ip ?? "10.0.9.1",
  });
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options?.cookie) headers.set("cookie", options.cookie);
  if (options?.origin) headers.set("origin", options.origin);
  if (options?.authorization) headers.set("authorization", options.authorization);

  return new Request(url, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function createTenantUser(email: string, name: string, ip: string) {
  const res = await registerPost(
    buildReq("http://localhost:3000/api/auth/register", "POST", {
      ip,
      body: {
        name,
        email,
        password: "StrongPassword123!",
        workspaceName: `${name} Workspace`,
      },
    })
  );
  const cookie = extractCookieHeader(res, SESSION_COOKIE_NAME);
  const body = await res.json();
  return {
    userId: body.user.id as string,
    workspaceId: body.workspace.id as string,
    cookie,
    email,
  };
}

describe("Phase 9 — Security, Multi-Tenant Isolation, Deletion Cleanup & Hostinger Readiness", () => {
  const originalEnv = { ...process.env };

  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    process.env = { ...originalEnv };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("enforces cross-tenant 403 isolation across all Phase 1–8 API routes", async () => {
    const tenantA = await createTenantUser("tenant-a@example.com", "Tenant A", "10.0.9.10");
    const tenantB = await createTenantUser("tenant-b@example.com", "Tenant B", "10.0.9.11");

    const projRes = await workspaceProjectsPost(
      buildReq(
        `http://localhost:3000/api/workspaces/${tenantA.workspaceId}/projects`,
        "POST",
        {
          cookie: tenantA.cookie,
          body: {
            name: "Tenant A Site",
            websiteDomain: "tenanta.com",
            websiteUrl: "https://tenanta.com",
            timezone: "UTC",
            country: "US",
          },
        }
      ),
      { params: Promise.resolve({ workspaceId: tenantA.workspaceId }) }
    );
    expect(projRes.status).toBe(201);
    const projectId = (await projRes.json()).project.id as string;

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: tenantA.workspaceId,
        userId: tenantA.userId,
        googleEmail: "gsc-a@gmail.com",
        encryptedAccessToken: encryptSecret("access-a"),
        encryptedRefreshToken: encryptSecret("refresh-a"),
        scopes:
          "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });

    await prisma.gscProperty.create({
      data: {
        projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://tenanta.com/",
        siteUrlHash: sha256Hex("https://tenanta.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    await prisma.ga4Property.create({
      data: {
        projectId,
        googleConnectionId: conn.id,
        propertyId: "properties/123456",
        displayName: "Tenant A GA4",
        isSelected: true,
      },
    });

    const run = await prisma.analysisRun.create({
      data: {
        workspaceId: tenantA.workspaceId,
        projectId,
        triggeredByUserId: tenantA.userId,
        status: "COMPLETED",
        preset: "28d",
        dateFrom: new Date("2026-10-01T00:00:00.000Z"),
        dateTo: new Date("2026-10-28T00:00:00.000Z"),
        compareMode: "previous_period",
        compareFrom: new Date("2026-09-03T00:00:00.000Z"),
        compareTo: new Date("2026-09-30T00:00:00.000Z"),
        thresholdsVersion: "1.0.0",
        dataQualitySnapshot: { limitations: [] },
        findingsCount: 0,
      },
    });

    const reportRes = await reportsPost(
      buildReq(`http://localhost:3000/api/projects/${projectId}/reports`, "POST", {
        cookie: tenantA.cookie,
        body: {
          title: "Tenant A Report",
          preset: "28d",
          compareMode: "previous_period",
          analysisRunId: run.id,
          includedSections: {
            executiveSummary: true,
            kpis: true,
            topPages: true,
            topQueries: true,
            findings: true,
            aiActionPlan: false,
            methodologyLimitations: true,
          },
        },
      }),
      { params: Promise.resolve({ projectId }) }
    );
    expect(reportRes.status).toBe(201);
    const reportId = (await reportRes.json()).report.id as string;

    const wsCtx = { params: Promise.resolve({ workspaceId: tenantA.workspaceId }) };
    const projCtx = { params: Promise.resolve({ projectId }) };
    const runCtx = { params: Promise.resolve({ projectId, runId: run.id }) };
    const repCtx = { params: Promise.resolve({ projectId, reportId }) };

    const forbiddenChecks: Array<[string, Promise<Response>]> = [
      ["GET workspace", workspaceGet(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}`, "GET", { cookie: tenantB.cookie }), wsCtx)],
      ["PATCH workspace", workspacePatch(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}`, "PATCH", { cookie: tenantB.cookie, body: { name: "Hijacked" } }), wsCtx)],
      ["DELETE workspace", workspaceDelete(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}`, "DELETE", { cookie: tenantB.cookie }), wsCtx)],
      ["POST workspace switch", workspaceSwitchPost(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}/switch`, "POST", { cookie: tenantB.cookie }), wsCtx)],
      ["GET workspace usage", workspaceUsageGet(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}/usage`, "GET", { cookie: tenantB.cookie }), wsCtx)],
      ["POST workspace members", workspaceMembersPost(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}/members`, "POST", { cookie: tenantB.cookie, body: { email: tenantB.email, role: "ADMIN" } }), wsCtx)],
      ["GET workspace projects", workspaceProjectsGet(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}/projects`, "GET", { cookie: tenantB.cookie }), wsCtx)],
      ["POST workspace projects", workspaceProjectsPost(buildReq(`http://localhost:3000/api/workspaces/${tenantA.workspaceId}/projects`, "POST", { cookie: tenantB.cookie, body: { name: "Cross Tenant Project", websiteDomain: "crosstenant.com", websiteUrl: "https://crosstenant.com", timezone: "UTC", country: "US" } }), wsCtx)],
      ["GET project", projectGet(buildReq(`http://localhost:3000/api/projects/${projectId}`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["PATCH project", projectPatch(buildReq(`http://localhost:3000/api/projects/${projectId}`, "PATCH", { cookie: tenantB.cookie, body: { name: "Hijack" } }), projCtx)],
      ["DELETE project", projectDelete(buildReq(`http://localhost:3000/api/projects/${projectId}`, "DELETE", { cookie: tenantB.cookie }), projCtx)],
      ["GET gsc", gscGet(buildReq(`http://localhost:3000/api/projects/${projectId}/gsc`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET gsc properties", gscPropertiesGet(buildReq(`http://localhost:3000/api/projects/${projectId}/gsc/properties`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["POST gsc sync", gscSyncPost(buildReq(`http://localhost:3000/api/projects/${projectId}/gsc/sync`, "POST", { cookie: tenantB.cookie, body: { days: 28 } }), projCtx)],
      ["DELETE gsc sync", gscSyncDelete(buildReq(`http://localhost:3000/api/projects/${projectId}/gsc/sync`, "DELETE", { cookie: tenantB.cookie }), projCtx)],
      ["GET ga4", ga4Get(buildReq(`http://localhost:3000/api/projects/${projectId}/ga4`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET ga4 properties", ga4PropertiesGet(buildReq(`http://localhost:3000/api/projects/${projectId}/ga4/properties`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["POST ga4 sync", ga4SyncPost(buildReq(`http://localhost:3000/api/projects/${projectId}/ga4/sync`, "POST", { cookie: tenantB.cookie, body: { days: 28 } }), projCtx)],
      ["DELETE ga4 sync", ga4SyncDelete(buildReq(`http://localhost:3000/api/projects/${projectId}/ga4/sync`, "DELETE", { cookie: tenantB.cookie }), projCtx)],
      ["GET google connect", googleConnectGet(buildReq(`http://localhost:3000/api/integrations/google/connect?workspaceId=${tenantA.workspaceId}&projectId=${projectId}&format=json`, "GET", { cookie: tenantB.cookie }))],
      ["POST google disconnect", googleDisconnectPost(buildReq("http://localhost:3000/api/integrations/google/disconnect", "POST", { cookie: tenantB.cookie, body: { workspaceId: tenantA.workspaceId } }))],
      ["GET analytics overview", analyticsOverviewGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analytics/overview?preset=28d`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET analytics pages", analyticsPagesGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analytics/pages?preset=28d`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET analytics queries", analyticsQueriesGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analytics/queries?preset=28d`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET analytics countries", analyticsCountriesGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analytics/countries?preset=28d`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET analytics devices", analyticsDevicesGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analytics/devices?preset=28d`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET analytics export", analyticsExportGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analytics/export?preset=28d&type=queries`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["GET analysis runs", analysisRunsGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analysis/runs`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["POST analysis runs", analysisRunsPost(buildReq(`http://localhost:3000/api/projects/${projectId}/analysis/runs`, "POST", { cookie: tenantB.cookie, body: { preset: "28d", compareMode: "previous_period" } }), projCtx)],
      ["GET analysis run detail", analysisRunDetailGet(buildReq(`http://localhost:3000/api/projects/${projectId}/analysis/runs/${run.id}`, "GET", { cookie: tenantB.cookie }), runCtx)],
      ["POST analysis interpret", analysisInterpretPost(buildReq(`http://localhost:3000/api/projects/${projectId}/analysis/runs/${run.id}/interpret`, "POST", { cookie: tenantB.cookie, body: {} }), runCtx)],
      ["GET reports", reportsGet(buildReq(`http://localhost:3000/api/projects/${projectId}/reports`, "GET", { cookie: tenantB.cookie }), projCtx)],
      ["POST reports", reportsPost(buildReq(`http://localhost:3000/api/projects/${projectId}/reports`, "POST", { cookie: tenantB.cookie, body: { title: "B", preset: "28d", compareMode: "previous_period" } }), projCtx)],
      ["GET report detail", reportDetailGet(buildReq(`http://localhost:3000/api/projects/${projectId}/reports/${reportId}`, "GET", { cookie: tenantB.cookie }), repCtx)],
      ["DELETE report", reportDelete(buildReq(`http://localhost:3000/api/projects/${projectId}/reports/${reportId}`, "DELETE", { cookie: tenantB.cookie }), repCtx)],
      ["GET report pdf", reportPdfGet(buildReq(`http://localhost:3000/api/projects/${projectId}/reports/${reportId}/pdf`, "GET", { cookie: tenantB.cookie }), repCtx)],
    ];

    for (const [label, promise] of forbiddenChecks) {
      const response = await promise;
      expect(response.status, `Expected 403 for cross-tenant ${label}`).toBe(403);
    }
  });

  it("cleanly deletes workspaces and accounts with Google token revocation, CSRF checks, and secret redaction", async () => {
    const revokeCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        if (String(input) === "https://oauth2.googleapis.com/revoke") {
          revokeCalls.push(String(init?.body ?? ""));
          return new Response(null, { status: 200 });
        }
        throw new Error(`Unexpected external fetch: ${String(input)}`);
      })
    );

    const owner = await createTenantUser("owner-del@example.com", "Owner Del", "10.0.9.20");
    const extraWs = await prisma.workspace.create({
      data: {
        name: "Extra Workspace",
        slug: `extra-${Date.now()}`,
        ownerId: owner.userId,
        members: { create: { userId: owner.userId, role: "OWNER" } },
      },
    });

    await prisma.googleConnection.createMany({
      data: [
        {
          workspaceId: owner.workspaceId,
          userId: owner.userId,
          googleEmail: "primary@gmail.com",
          encryptedAccessToken: encryptSecret("access-primary"),
          encryptedRefreshToken: encryptSecret("refresh-primary"),
          scopes: "https://www.googleapis.com/auth/webmasters.readonly",
          status: "ACTIVE",
        },
        {
          workspaceId: extraWs.id,
          userId: owner.userId,
          googleEmail: "extra@gmail.com",
          encryptedAccessToken: encryptSecret("access-extra"),
          encryptedRefreshToken: encryptSecret("refresh-extra"),
          scopes: "https://www.googleapis.com/auth/webmasters.readonly",
          status: "ACTIVE",
        },
      ],
    });

    // Cross-origin CSRF rejection on state-changing delete
    const csrfBlocked = await workspaceDelete(
      buildReq(`http://localhost:3000/api/workspaces/${extraWs.id}`, "DELETE", {
        cookie: owner.cookie,
        origin: "https://evil-attacker.example",
      }),
      { params: Promise.resolve({ workspaceId: extraWs.id }) }
    );
    expect(csrfBlocked.status).toBe(403);
    expect((await csrfBlocked.json()).error.code).toBe("FORBIDDEN_ORIGIN");

    // Delete Extra Workspace
    const wsDelRes = await workspaceDelete(
      buildReq(`http://localhost:3000/api/workspaces/${extraWs.id}`, "DELETE", {
        cookie: owner.cookie,
      }),
      { params: Promise.resolve({ workspaceId: extraWs.id }) }
    );
    expect(wsDelRes.status).toBe(200);
    expect(revokeCalls.some((b) => b.includes("refresh-extra"))).toBe(true);
    expect(await prisma.workspace.findUnique({ where: { id: extraWs.id } })).toBeNull();
    expect(
      await prisma.googleConnection.count({ where: { workspaceId: extraWs.id } })
    ).toBe(0);

    // Wrong password rejected before account deletion
    const wrongPassRes = await accountDelete(
      buildReq("http://localhost:3000/api/account/profile", "DELETE", {
        cookie: owner.cookie,
        body: { password: "WrongPassword999!" },
      })
    );
    expect(wrongPassRes.status).toBe(401);

    // Account deletion revokes remaining tokens and deletes workspace + sessions + user
    const accDelRes = await accountDelete(
      buildReq("http://localhost:3000/api/account/profile", "DELETE", {
        cookie: owner.cookie,
        body: { password: "StrongPassword123!" },
      })
    );
    expect(accDelRes.status).toBe(200);
    expect(revokeCalls.some((b) => b.includes("refresh-primary"))).toBe(true);
    expect(await prisma.user.findUnique({ where: { id: owner.userId } })).toBeNull();
    expect(await prisma.session.count({ where: { userId: owner.userId } })).toBe(0);
    expect(
      await prisma.googleConnection.count({ where: { userId: owner.userId } })
    ).toBe(0);

    // Deleted session token is immediately invalid
    const meAfter = await authMeGet(
      buildReq("http://localhost:3000/api/auth/me", "GET", { cookie: owner.cookie })
    );
    expect(meAfter.status).toBe(401);

    // Logger never exposes secrets or connection passwords
    const infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
    logger.info("security_log_test", {
      GEMINI_API_KEY: "AIzaFakeSecretKey1234567890123456789",
      OPENAI_API_KEY: "sk-proj-FakeOpenAiKey12345678901234",
      CRON_SECRET: "super-secret-cron-token",
      SMTP_PASS: "smtp-password-123",
      authorization: "Bearer top-secret-oauth-token",
      dbErr: "Connection failed: mysql://root:MySecretPass123@localhost:3306/prod",
      nestedErr: "Failed with AIzaAnotherFakeKey123456789012345 and sk-AnotherOpenAiKey1234567890",
    });

    expect(infoSpy).toHaveBeenCalledTimes(1);
    const logged = String(infoSpy.mock.calls[0]?.[0] ?? "");
    expect(logged).not.toContain("AIzaFakeSecretKey");
    expect(logged).not.toContain("sk-proj-FakeOpenAiKey");
    expect(logged).not.toContain("super-secret-cron-token");
    expect(logged).not.toContain("smtp-password-123");
    expect(logged).not.toContain("top-secret-oauth-token");
    expect(logged).not.toContain("MySecretPass123");
    expect(logged).not.toContain("AIzaAnotherFakeKey");
    expect(logged).not.toContain("sk-AnotherOpenAiKey");
  });

  it("verifies /api/health, defensive security headers, CRON_SECRET rejection, and zero leaked repo secrets", async () => {
    const healthRes = await healthGet();
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ status: "ok", db: "connected" });

    // Defensive HTTP headers configured in next.config.ts
    expect(nextConfig.poweredByHeader).toBe(false);
    const headerRules = await nextConfig.headers?.();
    const globalHeaders = headerRules?.[0]?.headers ?? [];
    const headerMap = new Map(globalHeaders.map((h) => [h.key, h.value]));
    expect(headerMap.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headerMap.get("X-Frame-Options")).toBe("DENY");
    expect(headerMap.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headerMap.get("Permissions-Policy")).toBeTruthy();

    // CRON_SECRET enforcement
    delete process.env.CRON_SECRET;
    const unconfiguredCron = await cronSyncPost(
      buildReq("http://localhost:3000/api/cron/sync", "POST")
    );
    expect(unconfiguredCron.status).toBe(503);

    process.env.CRON_SECRET = "phase9-cron-secret-value-at-least-32-chars";
    const missingAuthCron = await cronSyncPost(
      buildReq("http://localhost:3000/api/cron/sync", "POST")
    );
    expect(missingAuthCron.status).toBe(401);

    const invalidAuthCron = await cronSyncPost(
      buildReq("http://localhost:3000/api/cron/sync", "POST", {
        authorization: "Bearer wrong-cron-secret",
      })
    );
    expect(invalidAuthCron.status).toBe(401);

    const validAuthCron = await cronSyncPost(
      buildReq("http://localhost:3000/api/cron/sync", "POST", {
        authorization: `Bearer ${process.env.CRON_SECRET}`,
      })
    );
    expect(validAuthCron.status).toBe(200);

    // .env never tracked in git & .env.example free of real credentials
    const gitTrackedEnv = execSync("git ls-files .env", { encoding: "utf8" }).trim();
    expect(gitTrackedEnv).toBe("");

    const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
    expect(envExample).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    expect(envExample).not.toMatch(/sk-(?:proj-)?[0-9A-Za-z_-]{16,}/);
    expect(envExample).toContain('SMTP_PASS=""');
    expect(envExample).toContain('GEMINI_API_KEY=""');
    expect(envExample).toContain('GOOGLE_CLIENT_SECRET=""');
  });
});
