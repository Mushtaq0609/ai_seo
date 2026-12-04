import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, generateOpaqueToken } from "@/lib/crypto";
import { GOOGLE_STATE_COOKIE_NAME } from "@/lib/google/oauth";
import { runGa4OrganicReportPaginated } from "@/lib/google/ga4-client";
import { claimNextSyncJob } from "@/lib/workers/sync-utils";
import { processClaimedGa4SyncJob } from "@/lib/workers/ga4-sync-worker";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { GET as googleConnectGet } from "@/app/api/integrations/google/connect/route";
import { GET as googleCallbackGet } from "@/app/api/integrations/google/callback/route";
import { GET as ga4StatusGet } from "@/app/api/projects/[projectId]/ga4/route";
import {
  GET as ga4PropertiesGet,
  POST as ga4PropertiesPost,
} from "@/app/api/projects/[projectId]/ga4/properties/route";
import { POST as ga4SyncPost } from "@/app/api/projects/[projectId]/ga4/sync/route";
import { POST as cronSyncPost } from "@/app/api/cron/sync/route";

function jsonReq(url: string, method: string, body?: unknown, cookie?: string, ip = "10.0.2.1") {
  const headers = new Headers({
    "content-type": "application/json",
    "x-forwarded-for": ip,
  });
  if (cookie) headers.set("cookie", cookie);
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function createUserAndProject(email: string, domain: string) {
  const regRes = await registerPost(
    jsonReq("http://localhost:3000/api/auth/register", "POST", {
      name: email.split("@")[0]!,
      email,
      password: "StrongPassword123!",
      workspaceName: `${domain} Workspace`,
    })
  );
  const cookie = extractCookieHeader(regRes, SESSION_COOKIE_NAME);
  const regData = await regRes.json();
  const workspaceId = regData.workspace.id as string;

  const projRes = await workspaceProjectsPost(
    jsonReq(
      `http://localhost:3000/api/workspaces/${workspaceId}/projects`,
      "POST",
      {
        name: `${domain} Project`,
        websiteDomain: domain,
        websiteUrl: `https://${domain}`,
        timezone: "UTC",
        country: "US",
      },
      cookie
    ),
    { params: Promise.resolve({ workspaceId }) }
  );
  const projData = await projRes.json();

  return {
    userId: regData.user.id as string,
    workspaceId,
    projectId: projData.project.id as string,
    cookie,
  };
}

describe("Phase 3: GA4 OAuth Scope, Admin API, Data API & Unified Sync Worker", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(async () => {
    process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "test-google-client-secret";
    process.env.GOOGLE_REDIRECT_URI = "http://localhost:3000/api/integrations/google/callback";
    process.env.ENCRYPTION_KEY = generateOpaqueToken(32);
    process.env.CRON_SECRET = generateOpaqueToken(32);
    await resetTestDatabase();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("detects missing analytics.readonly scope and upgrades connection incrementally", async () => {
    const userA = await createUserAndProject("ga4-scope@example.com", "scope.com");

    // Existing GSC-only connection
    await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "owner@scope.com",
        encryptedAccessToken: encryptSecret("gsc-access"),
        encryptedRefreshToken: encryptSecret("gsc-refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/userinfo.email",
        status: "ACTIVE",
      },
    });

    const statusBefore = await ga4StatusGet(
      jsonReq(`http://localhost:3000/api/projects/${userA.projectId}/ga4`, "GET", undefined, userA.cookie),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(statusBefore.status).toBe(200);
    expect((await statusBefore.json()).hasGa4Scope).toBe(false);

    const missingScopeProps = await ga4PropertiesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/properties`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(missingScopeProps.status).toBe(403);

    // Incremental consent upgrade with scope=ga4
    const connectRes = await googleConnectGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/connect?workspaceId=${userA.workspaceId}&projectId=${userA.projectId}&scope=ga4&format=json`,
        "GET",
        undefined,
        userA.cookie
      )
    );
    expect(connectRes.status).toBe(200);
    const { authUrl, state } = (await connectRes.json()) as { authUrl: string; state: string };
    expect(authUrl).toContain("analytics.readonly");
    expect(authUrl).toContain("include_granted_scopes=true");
    const stateCookie = extractCookieHeader(connectRes, GOOGLE_STATE_COOKIE_NAME);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({
            access_token: "upgraded-access",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/analytics.readonly",
          }),
          { status: 200 }
        );
      }
      if (target.includes("oauth2/v2/userinfo")) {
        return new Response(JSON.stringify({ email: "owner@scope.com" }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }) as typeof fetch;

    const cbRes = await googleCallbackGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/callback?state=${encodeURIComponent(
          state
        )}&code=upgrade-code`,
        "GET",
        undefined,
        `${userA.cookie}; ${stateCookie}`
      )
    );
    expect(cbRes.status).toBe(307);

    const statusAfter = await ga4StatusGet(
      jsonReq(`http://localhost:3000/api/projects/${userA.projectId}/ga4`, "GET", undefined, userA.cookie),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    const afterData = await statusAfter.json();
    expect(afterData.hasGa4Scope).toBe(true);

    const updatedConn = await prisma.googleConnection.findFirstOrThrow({
      where: { workspaceId: userA.workspaceId },
    });
    expect(updatedConn.scopes).toContain("webmasters.readonly");
    expect(updatedConn.scopes).toContain("analytics.readonly");
  });

  it("paginates GA4 accountSummaries, selects/unlinks properties, and enforces cross-tenant isolation", async () => {
    const userA = await createUserAndProject("ga4-a@example.com", "a-site.com");
    const userB = await createUserAndProject("ga4-b@example.com", "b-site.com");

    await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "owner@a-site.com",
        encryptedAccessToken: encryptSecret("valid-ga4-token"),
        encryptedRefreshToken: encryptSecret("valid-ga4-refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });

    // Cross-tenant isolation checks
    const bStatus = await ga4StatusGet(
      jsonReq(`http://localhost:3000/api/projects/${userA.projectId}/ga4`, "GET", undefined, userB.cookie),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(bStatus.status).toBe(403);

    const bProps = await ga4PropertiesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/properties`,
        "GET",
        undefined,
        userB.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(bProps.status).toBe(403);

    // Mock 2-page accountSummaries response
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("analyticsadmin.googleapis.com/v1beta/accountSummaries")) {
        callCount += 1;
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              accountSummaries: [
                {
                  displayName: "Main Account",
                  propertySummaries: [
                    { property: "properties/111111", displayName: "A-Site Prod" },
                  ],
                },
              ],
              nextPageToken: "page-2-token",
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            accountSummaries: [
              {
                displayName: "Staging Account",
                propertySummaries: [
                  { property: "properties/222222", displayName: "A-Site Staging" },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }) as typeof fetch;

    const listRes = await ga4PropertiesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/properties`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.properties).toHaveLength(2);
    expect(callCount).toBe(2);

    const targetProp = listData.properties.find(
      (p: { propertyId: string }) => p.propertyId === "properties/111111"
    );

    const selectRes = await ga4PropertiesPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/properties`,
        "POST",
        { ga4PropertyId: targetProp.id },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(selectRes.status).toBe(200);
    expect((await selectRes.json()).property.isSelected).toBe(true);

    const unlinkRes = await ga4PropertiesPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/properties`,
        "POST",
        { action: "disconnect" },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(unlinkRes.status).toBe(200);
    expect(
      await prisma.ga4Property.count({ where: { projectId: userA.projectId, isSelected: true } })
    ).toBe(0);
  });

  it("paginates runReport with Organic Search filter and handles empty/zero keyEvents", async () => {
    let reportCalls = 0;
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      reportCalls += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        dimensionFilter?: { filter?: { fieldName?: string; stringFilter?: { value?: string } } };
      };
      expect(body.dimensionFilter?.filter?.fieldName).toBe("sessionDefaultChannelGroup");
      expect(body.dimensionFilter?.filter?.stringFilter?.value).toBe("Organic Search");

      if (reportCalls === 1) {
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [{ value: "20261101" }, { value: "/pricing" }],
                metricValues: [{ value: "40" }, { value: "30" }, { value: "0.75" }, {}],
              },
              {
                dimensionValues: [{ value: "20261101" }, { value: "/features" }],
                metricValues: [{ value: "20" }, { value: "10" }, { value: "0.5" }, { value: "0" }],
              },
            ],
            metadata: { dataLossFromOtherRow: true },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }) as typeof fetch;

    const paginated = await runGa4OrganicReportPaginated("tok", "properties/999", {
      startDate: "2026-11-01",
      endDate: "2026-11-01",
      dimensions: ["date", "landingPagePlusQueryString"],
      limit: 2,
    });
    expect(paginated.rows).toHaveLength(2);
    expect(paginated.rows[0]!.keyEvents).toBe(0);
    expect(paginated.dataLossFromOtherRow).toBe(true);
    expect(paginated.pagesFetched).toBe(2);
  });

  it("validates date ranges, runs unified GSC+GA4 cron, and handles idempotent re-syncs + 429 quota retries", async () => {
    const userA = await createUserAndProject("ga4-sync@example.com", "unified.com");
    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "owner@unified.com",
        encryptedAccessToken: encryptSecret("valid-access"),
        encryptedRefreshToken: encryptSecret("valid-refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: conn.id,
        siteUrl: "sc-domain:unified.com",
        siteUrlHash: "1".repeat(64),
        propertyType: "DOMAIN",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const ga4Prop = await prisma.ga4Property.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: conn.id,
        propertyId: "properties/555555",
        displayName: "Unified GA4",
        isSelected: true,
      },
    });

    // Invalid date range rejected with 400
    const badRange = await ga4SyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/sync`,
        "POST",
        { dateFrom: "2026-11-10", dateTo: "2026-11-01" },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(badRange.status).toBe(400);

    // Valid GA4 enqueue + duplicate rejection
    const todayMinus2 = new Date();
    todayMinus2.setUTCDate(todayMinus2.getUTCDate() - 2);
    const sampleDay = todayMinus2.toISOString().slice(0, 10);
    const sampleDayCompact = sampleDay.replace(/-/g, "");

    const enq1 = await ga4SyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/sync`,
        "POST",
        { dateFrom: sampleDay, dateTo: sampleDay },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(enq1.status).toBe(202);

    const enqDup = await ga4SyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/ga4/sync`,
        "POST",
        { dateFrom: sampleDay, dateTo: sampleDay },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(enqDup.status).toBe(409);

    // Also enqueue a GSC_SYNC job so unified cron processes both
    await prisma.syncJob.create({
      data: {
        workspaceId: userA.workspaceId,
        projectId: userA.projectId,
        type: "GSC_SYNC",
        status: "PENDING",
        payload: {
          gscPropertyId: gscProp.id,
          siteUrl: gscProp.siteUrl,
          dateFrom: sampleDay,
          dateTo: sampleDay,
        },
      },
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = String(input);
      if (target.includes("searchAnalytics/query")) {
        const b = JSON.parse(String(init?.body ?? "{}")) as { dimensions?: string[] };
        if (b.dimensions?.length === 1) {
          return new Response(
            JSON.stringify({
              rows: [{ keys: [sampleDay], clicks: 15, impressions: 150, ctr: 0.1, position: 5.0 }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ rows: [] }), { status: 200 });
      }
      if (target.includes("analyticsdata.googleapis.com/v1beta/properties/555555:runReport")) {
        const b = JSON.parse(String(init?.body ?? "{}")) as {
          dimensions?: Array<{ name: string }>;
        };
        const dimNames = (b.dimensions ?? []).map((d) => d.name);
        if (dimNames.includes("landingPagePlusQueryString")) {
          return new Response(
            JSON.stringify({
              rows: [
                {
                  dimensionValues: [{ value: sampleDayCompact }, { value: "/blog/seo-guide" }],
                  metricValues: [
                    { value: "85" },
                    { value: "60" },
                    { value: "0.7058" },
                    { value: "0" },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            rows: [
              {
                dimensionValues: [
                  { value: sampleDayCompact },
                  { value: "United States" },
                  { value: "desktop" },
                ],
                metricValues: [
                  { value: "85" },
                  { value: "60" },
                  { value: "0.7058" },
                  { value: "0" },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }) as typeof fetch;

    const cronRes = await cronSyncPost(
      new Request("http://localhost:3000/api/cron/sync", {
        method: "POST",
        headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
      })
    );
    expect(cronRes.status).toBe(200);
    const cronData = await cronRes.json();
    expect(cronData.jobsProcessed).toBe(2);
    expect(cronData.results.map((r: { type: string }) => r.type).sort()).toEqual([
      "GA4_SYNC",
      "GSC_SYNC",
    ]);

    expect(await prisma.ga4LandingPageMetric.count({ where: { projectId: userA.projectId } })).toBe(1);
    expect(
      await prisma.ga4CountryDeviceMetric.count({ where: { projectId: userA.projectId } })
    ).toBe(1);
    expect(await prisma.gscDailySiteMetric.count({ where: { projectId: userA.projectId } })).toBe(1);

    // Check GA4 status summary + zero keyEvents SyncLog note
    const statusRes = await ga4StatusGet(
      jsonReq(`http://localhost:3000/api/projects/${userA.projectId}/ga4`, "GET", undefined, userA.cookie),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    const statusJson = await statusRes.json();
    expect(statusJson.organicSummary.sessions).toBe(85);
    expect(statusJson.organicSummary.keyEvents).toBe(0);
    expect(statusJson.recentLogs[0].message).toContain("No key events recorded");

    // Idempotent re-sync keeps count at 1
    const jobDup = await prisma.syncJob.create({
      data: {
        workspaceId: userA.workspaceId,
        projectId: userA.projectId,
        type: "GA4_SYNC",
        status: "PENDING",
        payload: {
          ga4PropertyId: ga4Prop.id,
          propertyId: ga4Prop.propertyId,
          dateFrom: sampleDay,
          dateTo: sampleDay,
        },
      },
    });
    const claimedDup = await claimNextSyncJob("worker-ga4-idem");
    expect(claimedDup?.id).toBe(jobDup.id);
    await processClaimedGa4SyncJob(claimedDup!);
    expect(await prisma.ga4LandingPageMetric.count({ where: { projectId: userA.projectId } })).toBe(1);

    // 429 quota error triggers FAILED with backoff nextRunAt
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: { status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for property" },
        }),
        { status: 429 }
      );
    }) as typeof fetch;

    const quotaJob = await prisma.syncJob.create({
      data: {
        workspaceId: userA.workspaceId,
        projectId: userA.projectId,
        type: "GA4_SYNC",
        status: "PENDING",
        payload: {
          ga4PropertyId: ga4Prop.id,
          propertyId: ga4Prop.propertyId,
          dateFrom: sampleDay,
          dateTo: sampleDay,
        },
      },
    });
    const claimedQuota = await claimNextSyncJob("worker-ga4-quota");
    const quotaOutcome = await processClaimedGa4SyncJob(claimedQuota!);
    expect(quotaOutcome.status).toBe("FAILED");
    const updatedQuotaJob = await prisma.syncJob.findUniqueOrThrow({ where: { id: quotaJob.id } });
    expect(updatedQuotaJob.attempts).toBe(1);
    expect(updatedQuotaJob.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(updatedQuotaJob.lastError).toContain("Quota exceeded");
  });
});
