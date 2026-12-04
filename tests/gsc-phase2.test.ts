import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { decryptSecret, encryptSecret, generateOpaqueToken } from "@/lib/crypto";
import {
  GOOGLE_STATE_COOKIE_NAME,
  verifySignedOAuthState,
} from "@/lib/google/oauth";
import { querySearchAnalyticsPaginated } from "@/lib/google/gsc-client";
import { claimNextSyncJob, processClaimedSyncJob } from "@/lib/workers/gsc-sync-worker";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { GET as googleConnectGet } from "@/app/api/integrations/google/connect/route";
import { GET as googleCallbackGet } from "@/app/api/integrations/google/callback/route";
import { POST as googleDisconnectPost } from "@/app/api/integrations/google/disconnect/route";
import { GET as gscStatusGet } from "@/app/api/projects/[projectId]/gsc/route";
import {
  GET as gscPropertiesGet,
  POST as gscPropertiesPost,
} from "@/app/api/projects/[projectId]/gsc/properties/route";
import {
  DELETE as gscSyncDelete,
  POST as gscSyncPost,
} from "@/app/api/projects/[projectId]/gsc/sync/route";
import { POST as cronSyncPost } from "@/app/api/cron/sync/route";

function jsonReq(url: string, method: string, body?: unknown, cookie?: string, ip = "10.0.1.1") {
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

describe("Phase 2: Encryption, Google OAuth, GSC API & Sync Worker", () => {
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

  it("encrypts and decrypts secrets with AES-256-GCM and rejects tampered ciphertext", () => {
    const key = generateOpaqueToken(32);
    const plaintext = "1//0g-refresh-token-secret-value";
    const encrypted = encryptSecret(plaintext, key);

    expect(encrypted).not.toContain(plaintext);
    expect(decryptSecret(encrypted, key)).toBe(plaintext);

    const parts = encrypted.split(":");
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${Buffer.from("tampered").toString(
      "base64"
    )}`;
    expect(() => decryptSecret(tampered, key)).toThrow();
    expect(() => decryptSecret(encrypted, generateOpaqueToken(32))).toThrow();
  });

  it("validates OAuth state, handles user cancellation, enforces isolation, and stores encrypted tokens", async () => {
    const userA = await createUserAndProject("gsc-a@example.com", "alpha.com");
    const userB = await createUserAndProject("gsc-b@example.com", "beta.com");

    // Cross-tenant connect blocked
    const crossConnect = await googleConnectGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/connect?workspaceId=${userA.workspaceId}&projectId=${userA.projectId}`,
        "GET",
        undefined,
        userB.cookie
      )
    );
    expect(crossConnect.status).toBe(403);

    // Valid connect generates signed state + CSRF cookie
    const connectRes = await googleConnectGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/connect?workspaceId=${userA.workspaceId}&projectId=${userA.projectId}&format=json`,
        "GET",
        undefined,
        userA.cookie
      )
    );
    expect(connectRes.status).toBe(200);
    const { authUrl, state } = (await connectRes.json()) as { authUrl: string; state: string };
    expect(authUrl).toContain("webmasters.readonly");
    expect(authUrl).toContain("access_type=offline");

    const stateCookie = extractCookieHeader(connectRes, GOOGLE_STATE_COOKIE_NAME);
    expect(stateCookie).toContain(`${GOOGLE_STATE_COOKIE_NAME}=`);

    // Tampered state rejected
    expect(() => verifySignedOAuthState(`${state}x`, "wrong")).toThrow();

    // User cancellation redirects with gsc_error and stores no connection
    const cancelRes = await googleCallbackGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/callback?state=${encodeURIComponent(
          state
        )}&error=access_denied`,
        "GET",
        undefined,
        `${userA.cookie}; ${stateCookie}`
      )
    );
    expect(cancelRes.status).toBe(307);
    expect(cancelRes.headers.get("location")).toContain("gsc_error=access_denied");
    expect(await prisma.googleConnection.count()).toBe(0);

    // Successful OAuth callback mocks token exchange + userinfo
    const connectRes2 = await googleConnectGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/connect?workspaceId=${userA.workspaceId}&projectId=${userA.projectId}&format=json`,
        "GET",
        undefined,
        userA.cookie
      )
    );
    const { state: state2 } = (await connectRes2.json()) as { state: string };
    const stateCookie2 = extractCookieHeader(connectRes2, GOOGLE_STATE_COOKIE_NAME);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({
            access_token: "ya29.mock-access-token",
            refresh_token: "1//mock-refresh-token",
            expires_in: 3600,
            scope: "https://www.googleapis.com/auth/webmasters.readonly",
          }),
          { status: 200 }
        );
      }
      if (target.includes("oauth2/v2/userinfo")) {
        return new Response(JSON.stringify({ email: "owner@alpha.com" }), { status: 200 });
      }
      if (target.includes("oauth2.googleapis.com/revoke")) {
        return new Response("", { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }) as typeof fetch;

    const cbRes = await googleCallbackGet(
      jsonReq(
        `http://localhost:3000/api/integrations/google/callback?state=${encodeURIComponent(
          state2
        )}&code=auth-code-123`,
        "GET",
        undefined,
        `${userA.cookie}; ${stateCookie2}`
      )
    );
    expect(cbRes.status).toBe(307);
    expect(cbRes.headers.get("location")).toContain("gsc_connected=1");

    const conn = await prisma.googleConnection.findFirstOrThrow({
      where: { workspaceId: userA.workspaceId },
    });
    expect(conn.googleEmail).toBe("owner@alpha.com");
    expect(conn.encryptedAccessToken).not.toContain("ya29.mock-access-token");
    expect(decryptSecret(conn.encryptedRefreshToken!)).toBe("1//mock-refresh-token");

    // Status API never exposes tokens and blocks User B
    const bStatus = await gscStatusGet(
      jsonReq(`http://localhost:3000/api/projects/${userA.projectId}/gsc`, "GET", undefined, userB.cookie),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(bStatus.status).toBe(403);

    const aStatus = await gscStatusGet(
      jsonReq(`http://localhost:3000/api/projects/${userA.projectId}/gsc`, "GET", undefined, userA.cookie),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(aStatus.status).toBe(200);
    const statusText = await aStatus.text();
    expect(statusText).not.toContain("mock-refresh-token");
    expect(statusText).not.toContain("mock-access-token");

    // Disconnect revokes and deletes connection
    const bDisc = await googleDisconnectPost(
      jsonReq(
        "http://localhost:3000/api/integrations/google/disconnect",
        "POST",
        { workspaceId: userA.workspaceId },
        userB.cookie
      )
    );
    expect(bDisc.status).toBe(403);

    const aDisc = await googleDisconnectPost(
      jsonReq(
        "http://localhost:3000/api/integrations/google/disconnect",
        "POST",
        { workspaceId: userA.workspaceId },
        userA.cookie
      )
    );
    expect(aDisc.status).toBe(200);
    expect(await prisma.googleConnection.count({ where: { workspaceId: userA.workspaceId } })).toBe(0);
  });

  it("refreshes expired tokens, marks REVOKED on invalid_grant, and lists/selects domain & URL-prefix properties", async () => {
    const userA = await createUserAndProject("prop@example.com", "gamma.com");

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "owner@gamma.com",
        encryptedAccessToken: encryptSecret("expired-access"),
        encryptedRefreshToken: encryptSecret("valid-refresh"),
        tokenExpiresAt: new Date(Date.now() - 60_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly",
        status: "ACTIVE",
      },
    });

    // Mock token refresh + sites.list
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes("oauth2.googleapis.com/token")) {
        return new Response(
          JSON.stringify({ access_token: "fresh-access-token", expires_in: 3600 }),
          { status: 200 }
        );
      }
      if (target.includes("webmasters/v3/sites")) {
        return new Response(
          JSON.stringify({
            siteEntry: [
              { siteUrl: "sc-domain:gamma.com", permissionLevel: "siteOwner" },
              { siteUrl: "https://gamma.com/", permissionLevel: "siteFullUser" },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch: ${target}`);
    }) as typeof fetch;

    const propsRes = await gscPropertiesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/properties`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(propsRes.status).toBe(200);
    const propsBody = await propsRes.json();
    expect(propsBody.properties).toHaveLength(2);
    expect(propsBody.properties.some((p: { propertyType: string }) => p.propertyType === "DOMAIN")).toBe(
      true
    );
    expect(
      propsBody.properties.some((p: { propertyType: string }) => p.propertyType === "URL_PREFIX")
    ).toBe(true);

    const domainProp = propsBody.properties.find(
      (p: { siteUrl: string }) => p.siteUrl === "sc-domain:gamma.com"
    );
    const selectRes = await gscPropertiesPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/properties`,
        "POST",
        { gscPropertyId: domainProp.id },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(selectRes.status).toBe(200);
    expect((await selectRes.json()).property.isSelected).toBe(true);

    // Simulate expired token + invalid_grant from Google
    await prisma.googleConnection.update({
      where: { id: conn.id },
      data: { tokenExpiresAt: new Date(Date.now() - 60_000) },
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("oauth2.googleapis.com/token")) {
        return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      }
      throw new Error("Unexpected fetch");
    }) as typeof fetch;

    const revokedRes = await gscPropertiesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/properties`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(revokedRes.status).toBe(401);

    const updatedConn = await prisma.googleConnection.findUniqueOrThrow({ where: { id: conn.id } });
    expect(updatedConn.status).toBe("REVOKED");
  });

  it("paginates searchAnalytics.query, handles empty responses, and syncs idempotently via SyncJob", async () => {
    // Direct pagination unit test (2 pages then empty)
    let callIdx = 0;
    globalThis.fetch = vi.fn(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            rows: [
              { keys: ["2026-11-01"], clicks: 10, impressions: 100, ctr: 0.1, position: 5.0 },
              { keys: ["2026-11-02"], clicks: 12, impressions: 120, ctr: 0.1, position: 4.5 },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    const paginated = await querySearchAnalyticsPaginated("tok", "sc-domain:test.com", {
      startDate: "2026-11-01",
      endDate: "2026-11-02",
      dimensions: ["date"],
      rowLimit: 2,
    });
    expect(paginated.rows).toHaveLength(2);
    expect(paginated.pagesFetched).toBe(2);

    // Full worker + duplicate prevention + CRON_SECRET test
    const userA = await createUserAndProject("sync@example.com", "delta.com");
    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "sync@delta.com",
        encryptedAccessToken: encryptSecret("valid-access"),
        encryptedRefreshToken: encryptSecret("valid-refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly",
        status: "ACTIVE",
      },
    });
    const prop = await prisma.gscProperty.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: conn.id,
        siteUrl: "sc-domain:delta.com",
        siteUrlHash: "0".repeat(64),
        propertyType: "DOMAIN",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    // Enqueue sync job & verify duplicate job prevention
    const enqueue1 = await gscSyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/sync`,
        "POST",
        { days: 28 },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(enqueue1.status).toBe(202);
    const job1 = (await enqueue1.json()).job;

    const enqueueDup = await gscSyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/sync`,
        "POST",
        { days: 28 },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(enqueueDup.status).toBe(409);

    // Unauthorized cron rejected
    const badCron = await cronSyncPost(
      jsonReq("http://localhost:3000/api/cron/sync", "POST", {}, undefined)
    );
    expect(badCron.status).toBe(401);

    // Atomic claim check: second claim returns null
    const claimed1 = await claimNextSyncJob("worker-1");
    const claimed2 = await claimNextSyncJob("worker-2");
    expect(claimed1?.id).toBe(job1.id);
    expect(claimed2).toBeNull();

    // Reset back to PENDING to test CRON_SECRET endpoint execution
    await prisma.syncJob.update({
      where: { id: job1.id },
      data: { status: "PENDING", attempts: 0, lockedAt: null, lockedBy: null },
    });

    const todayDate = new Date();
    todayDate.setUTCDate(todayDate.getUTCDate() - 2);
    const sampleDay = todayDate.toISOString().slice(0, 10);

    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? "{}")) as { dimensions?: string[] };
      const dims = parsedBody.dimensions ?? [];
      if (dims.length === 1 && dims[0] === "date") {
        return new Response(
          JSON.stringify({
            rows: [{ keys: [sampleDay], clicks: 50, impressions: 500, ctr: 0.1, position: 6.2 }],
          }),
          { status: 200 }
        );
      }
      if (dims.length === 2 && dims[1] === "page") {
        return new Response(
          JSON.stringify({
            rows: [
              {
                keys: [sampleDay, "https://delta.com/pricing"],
                clicks: 30,
                impressions: 300,
                ctr: 0.1,
                position: 4.1,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dims.length === 2 && dims[1] === "query") {
        return new Response(
          JSON.stringify({
            rows: [
              {
                keys: [sampleDay, "delta seo pricing"],
                clicks: 25,
                impressions: 200,
                ctr: 0.125,
                position: 3.5,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (dims.length === 3 && dims[1] === "page" && dims[2] === "query") {
        return new Response(
          JSON.stringify({
            rows: [
              {
                keys: [sampleDay, "https://delta.com/pricing", "delta seo pricing"],
                clicks: 25,
                impressions: 200,
                ctr: 0.125,
                position: 3.5,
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
              keys: [sampleDay, "usa", "DESKTOP"],
              clicks: 40,
              impressions: 400,
              ctr: 0.1,
              position: 6.0,
            },
          ],
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const cronRes = await cronSyncPost(
      new Request("http://localhost:3000/api/cron/sync", {
        method: "POST",
        headers: {
          authorization: `Bearer ${process.env.CRON_SECRET}`,
        },
      })
    );
    expect(cronRes.status).toBe(200);
    const cronData = await cronRes.json();
    expect(cronData.jobsProcessed).toBe(1);
    expect(cronData.results[0].status).toBe("COMPLETED");

    expect(await prisma.gscDailySiteMetric.count({ where: { projectId: userA.projectId } })).toBe(1);
    expect(await prisma.gscDailyPageMetric.count({ where: { projectId: userA.projectId } })).toBe(1);
    expect(await prisma.gscDailyQueryMetric.count({ where: { projectId: userA.projectId } })).toBe(1);
    expect(await prisma.gscPageQueryMetric.count({ where: { projectId: userA.projectId } })).toBe(1);
    expect(
      await prisma.gscCountryDeviceMetric.count({ where: { projectId: userA.projectId } })
    ).toBe(1);

    // Re-running identical date range is idempotent (row count stays 1, not duplicated)
    const job2 = await prisma.syncJob.create({
      data: {
        workspaceId: userA.workspaceId,
        projectId: userA.projectId,
        type: "GSC_SYNC",
        status: "PENDING",
        payload: {
          gscPropertyId: prop.id,
          siteUrl: prop.siteUrl,
          dateFrom: sampleDay,
          dateTo: sampleDay,
        },
      },
    });
    const claimedRetry = await claimNextSyncJob("worker-idempotent");
    expect(claimedRetry?.id).toBe(job2.id);
    await processClaimedSyncJob(claimedRetry!);
    expect(await prisma.gscDailySiteMetric.count({ where: { projectId: userA.projectId } })).toBe(1);

    // Retry behavior on transient failure
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: { message: "Temporary 503" } }), { status: 503 });
    }) as typeof fetch;

    const failJob = await prisma.syncJob.create({
      data: {
        workspaceId: userA.workspaceId,
        projectId: userA.projectId,
        type: "GSC_SYNC",
        status: "PENDING",
        payload: {
          gscPropertyId: prop.id,
          siteUrl: prop.siteUrl,
          dateFrom: sampleDay,
          dateTo: sampleDay,
        },
      },
    });
    const claimedFail = await claimNextSyncJob("worker-fail");
    const failOutcome = await processClaimedSyncJob(claimedFail!);
    expect(failOutcome.status).toBe("FAILED");
    const updatedJob = await prisma.syncJob.findUniqueOrThrow({ where: { id: failJob.id } });
    expect(updatedJob.attempts).toBe(1);
    expect(updatedJob.nextRunAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("recovers stale RUNNING jobs and cancels active jobs on DELETE or disconnect", async () => {
    const userA = await createUserAndProject("stale@example.com", "stale.com");
    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "owner@stale.com",
        encryptedAccessToken: encryptSecret("acc"),
        encryptedRefreshToken: encryptSecret("ref"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly",
        status: "ACTIVE",
      },
    });
    await prisma.gscProperty.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://stale.com/",
        siteUrlHash: "2".repeat(64),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    // Simulate a crashed worker leaving a stale RUNNING job locked 1 hour ago
    const staleJob = await prisma.syncJob.create({
      data: {
        workspaceId: userA.workspaceId,
        projectId: userA.projectId,
        type: "GSC_SYNC",
        status: "RUNNING",
        attempts: 1,
        lockedAt: new Date(Date.now() - 60 * 60 * 1000),
        lockedBy: "crashed-worker",
        payload: { siteUrl: "https://stale.com/" },
      },
    });

    // Enqueueing a new sync must supersede the stale RUNNING job cleanly instead of blocking with 409
    const enqRes = await gscSyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/sync`,
        "POST",
        { days: 28 },
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(enqRes.status).toBe(202);
    const oldAfter = await prisma.syncJob.findUniqueOrThrow({ where: { id: staleJob.id } });
    expect(oldAfter.status).toBe("FAILED");

    // Manual cancel via DELETE clears the pending job
    const delRes = await gscSyncDelete(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/gsc/sync`,
        "DELETE",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(delRes.status).toBe(200);
    expect((await delRes.json()).cancelledCount).toBe(1);
  });
});
