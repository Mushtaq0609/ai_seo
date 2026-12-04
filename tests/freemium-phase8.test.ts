import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { getBillingProvider } from "@/lib/billing/provider";
import { runProjectAnalysis } from "@/lib/services/analysis-service";
import {
  getEffectiveWorkspacePlan,
  PlanLimitError,
} from "@/lib/services/usage-service";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { GET as plansGet } from "@/app/api/plans/route";
import { PATCH as workspacePatch } from "@/app/api/workspaces/[workspaceId]/route";
import { GET as workspaceUsageGet } from "@/app/api/workspaces/[workspaceId]/usage/route";
import { POST as workspaceMembersPost } from "@/app/api/workspaces/[workspaceId]/members/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { POST as gscSyncPost } from "@/app/api/projects/[projectId]/gsc/sync/route";
import { POST as ga4SyncPost } from "@/app/api/projects/[projectId]/ga4/sync/route";
import { POST as analysisRunsPost } from "@/app/api/projects/[projectId]/analysis/runs/route";
import { POST as reportsPost } from "@/app/api/projects/[projectId]/reports/route";

function jsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  ip = "10.0.8.1"
) {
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

async function createUserAndWorkspace(email: string, name: string, ip: string) {
  const res = await registerPost(
    jsonReq(
      "http://localhost:3000/api/auth/register",
      "POST",
      {
        name,
        email,
        password: "StrongPassword123!",
        workspaceName: `${name} Workspace`,
      },
      undefined,
      ip
    )
  );
  const cookie = extractCookieHeader(res, SESSION_COOKIE_NAME);
  const body = await res.json();
  return {
    userId: body.user.id as string,
    workspaceId: body.workspace.id as string,
    cookie,
  };
}

describe("Phase 8 — Freemium Plans, Usage Limits, Monthly Reset & Billing Foundation", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("enforces Free plan limits across projects, sync history & monthly quotas, YoY analysis, reports, and members", async () => {
    const owner = await createUserAndWorkspace(
      "free-owner@example.com",
      "Free Owner",
      "10.0.8.10"
    );
    const secondUser = await createUserAndWorkspace(
      "invitee@example.com",
      "Invitee",
      "10.0.8.11"
    );

    // 1. Auto-provisioned free subscription exists
    const sub = await prisma.workspaceSubscription.findUnique({
      where: { workspaceId: owner.workspaceId },
      include: { plan: true },
    });
    expect(sub).not.toBeNull();
    expect(sub!.plan.code).toBe("free");
    expect(sub!.status).toBe("ACTIVE");

    // 2. Create 1st project (allowed), 2nd project blocked (maxProjects: 1)
    const p1Res = await workspaceProjectsPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/projects`,
        "POST",
        {
          name: "Primary Site",
          websiteDomain: "primary.example.com",
          websiteUrl: "https://primary.example.com",
          timezone: "UTC",
          country: "US",
        },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(p1Res.status).toBe(201);
    const projectId = (await p1Res.json()).project.id as string;

    const p2Res = await workspaceProjectsPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/projects`,
        "POST",
        {
          name: "Second Site",
          websiteDomain: "second.example.com",
          websiteUrl: "https://second.example.com",
          timezone: "UTC",
          country: "US",
        },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(p2Res.status).toBe(403);
    const p2Body = await p2Res.json();
    expect(p2Body.error.code).toBe("PLAN_LIMIT_REACHED");
    expect(p2Body.error.limitKey).toBe("maxProjects");

    // 3. Team member limit enforced (Free maxMembers: 1)
    const memberRes = await workspaceMembersPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/members`,
        "POST",
        { email: "invitee@example.com", role: "MEMBER" },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(memberRes.status).toBe(403);
    const memberBody = await memberRes.json();
    expect(memberBody.error.code).toBe("PLAN_LIMIT_REACHED");
    expect(memberBody.error.limitKey).toBe("maxMembers");

    // Connect GSC & GA4 properties to test sync limits
    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        googleEmail: "gsc@example.com",
        encryptedAccessToken: encryptSecret("tok"),
        encryptedRefreshToken: encryptSecret("ref"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes:
          "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });
    await prisma.gscProperty.create({
      data: {
        projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://primary.example.com/",
        siteUrlHash: sha256Hex("https://primary.example.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });
    await prisma.ga4Property.create({
      data: {
        projectId,
        googleConnectionId: conn.id,
        propertyId: "properties/111222",
        displayName: "Primary GA4",
        isSelected: true,
      },
    });

    // 4. 90-day GSC & GA4 sync blocked on Free (maxHistoryDays: 28)
    const gsc90 = await gscSyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/gsc/sync`,
        "POST",
        { days: 90 },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(gsc90.status).toBe(403);
    expect((await gsc90.json()).error.limitKey).toBe("maxHistoryDays");

    const ga4_90 = await ga4SyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/ga4/sync`,
        "POST",
        { days: 90 },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(ga4_90.status).toBe(403);
    expect((await ga4_90.json()).error.limitKey).toBe("maxHistoryDays");

    // 28-day GSC sync allowed; 9th monthly sync blocked (maxSyncJobsPerMonth: 8)
    const gsc28 = await gscSyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/gsc/sync`,
        "POST",
        { days: 28 },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(gsc28.status).toBe(202);
    await prisma.syncJob.updateMany({
      where: { projectId },
      data: { status: "COMPLETED" },
    });
    await prisma.monthlyUsage.updateMany({
      where: { workspaceId: owner.workspaceId },
      data: { syncJobsCount: 8 },
    });
    const syncQuotaBlocked = await gscSyncPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/gsc/sync`,
        "POST",
        { days: 28 },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(syncQuotaBlocked.status).toBe(403);
    expect((await syncQuotaBlocked.json()).error.limitKey).toBe(
      "maxSyncJobsPerMonth"
    );

    // 5. previous_year comparison blocked on Free analysis
    const yoyAnalysis = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_year" },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(yoyAnalysis.status).toBe(403);
    expect((await yoyAnalysis.json()).error.limitKey).toBe(
      "allowPreviousYearComparison"
    );

    // 6. Report monthly cap (Free maxReportsPerMonth: 1 -> 2nd blocked)
    const rep1 = await reportsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/reports`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(rep1.status).toBe(201);

    const rep2 = await reportsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/reports`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(rep2.status).toBe(403);
    expect((await rep2.json()).error.limitKey).toBe("maxReportsPerMonth");

    // 7. Usage & Plans endpoints + cross-tenant 403 isolation
    const plansRes = await plansGet();
    expect(plansRes.status).toBe(200);
    const plansBody = await plansRes.json();
    expect(plansBody.plans.map((p: { code: string }) => p.code)).toEqual([
      "free",
      "pro",
      "agency",
    ]);

    const usageRes = await workspaceUsageGet(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/usage`,
        "GET",
        undefined,
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(usageRes.status).toBe(200);
    const usageBody = await usageRes.json();
    expect(usageBody.effectivePlan.code).toBe("free");
    expect(usageBody.usage.projects).toBe(1);
    expect(usageBody.usage.reportsThisMonth).toBe(1);

    const outsiderUsage = await workspaceUsageGet(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/usage`,
        "GET",
        undefined,
        secondUser.cookie,
        "10.0.8.11"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(outsiderUsage.status).toBe(403);

    // 8. Users cannot self-upgrade workspace plan via workspace PATCH; BillingProvider stays decoupled
    await workspacePatch(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}`,
        "PATCH",
        { name: "Renamed", planId: "agency" },
        owner.cookie,
        "10.0.8.10"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    const effAfterPatch = await getEffectiveWorkspacePlan(owner.workspaceId);
    expect(effAfterPatch.effectivePlanCode).toBe("free");

    const billingProvider = getBillingProvider();
    const checkout = await billingProvider.createCheckoutSession({
      workspaceId: owner.workspaceId,
      targetPlanCode: "pro",
      userId: owner.userId,
      successUrl: "http://localhost:3000/app/settings/billing",
      cancelUrl: "http://localhost:3000/app/settings/billing",
    });
    expect(checkout.supported).toBe(false);
  });

  it("resets monthly quotas across periodKey boundaries and falls back to Free when paid subscription is EXPIRED or CANCELED", async () => {
    const owner = await createUserAndWorkspace(
      "pro-owner@example.com",
      "Pro Owner",
      "10.0.8.30"
    );
    const teammate = await createUserAndWorkspace(
      "teammate-pro@example.com",
      "Teammate",
      "10.0.8.31"
    );

    const p1Res = await workspaceProjectsPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/projects`,
        "POST",
        {
          name: "Site 1",
          websiteDomain: "site1.example.com",
          websiteUrl: "https://site1.example.com",
          timezone: "UTC",
          country: "US",
        },
        owner.cookie,
        "10.0.8.30"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    const projectId = (await p1Res.json()).project.id as string;

    // 1. Test monthly boundary reset on analysis runs (2026-12 -> 2027-01)
    const decDate = new Date("2026-12-31T23:55:00.000Z");
    const janDate = new Date("2027-01-01T00:05:00.000Z");

    for (let i = 0; i < 4; i++) {
      await runProjectAnalysis(owner.userId, projectId, {
        preset: "28d",
        compare: "previous_period",
        now: decDate,
      });
    }

    await expect(
      runProjectAnalysis(owner.userId, projectId, {
        preset: "28d",
        compare: "previous_period",
        now: decDate,
      })
    ).rejects.toBeInstanceOf(PlanLimitError);

    // Crossing into 2027-01 succeeds immediately with fresh monthly counter!
    const janRun = await runProjectAnalysis(owner.userId, projectId, {
      preset: "28d",
      compare: "previous_period",
      now: janDate,
    });
    expect(janRun.run.status).toBe("COMPLETED");

    // 2. Assign active PRO subscription -> unlocks multi-project, members, and YoY comparison
    const proPlan = await prisma.plan.findUniqueOrThrow({ where: { code: "pro" } });
    await prisma.workspaceSubscription.update({
      where: { workspaceId: owner.workspaceId },
      data: {
        planId: proPlan.id,
        status: "ACTIVE",
        provider: "MANUAL",
      },
    });

    const p2Pro = await workspaceProjectsPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/projects`,
        "POST",
        {
          name: "Site 2",
          websiteDomain: "site2.example.com",
          websiteUrl: "https://site2.example.com",
          timezone: "UTC",
          country: "US",
        },
        owner.cookie,
        "10.0.8.30"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(p2Pro.status).toBe(201);

    const addMemberPro = await workspaceMembersPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${owner.workspaceId}/members`,
        "POST",
        { email: "teammate-pro@example.com", role: "MEMBER" },
        owner.cookie,
        "10.0.8.30"
      ),
      { params: Promise.resolve({ workspaceId: owner.workspaceId }) }
    );
    expect(addMemberPro.status).toBe(201);
    expect(teammate.userId).toBeTruthy();

    const yoyPro = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_year" },
        owner.cookie,
        "10.0.8.30"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(yoyPro.status).toBe(201);

    // 3. Mark Pro subscription EXPIRED -> automatic fallback to Free limits
    await prisma.workspaceSubscription.update({
      where: { workspaceId: owner.workspaceId },
      data: { status: "EXPIRED" },
    });

    const effExpired = await getEffectiveWorkspacePlan(owner.workspaceId);
    expect(effExpired.effectivePlanCode).toBe("free");
    expect(effExpired.isFallbackToFree).toBe(true);

    const yoyAfterExpiry = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_year" },
        owner.cookie,
        "10.0.8.30"
      ),
      { params: Promise.resolve({ projectId }) }
    );
    expect(yoyAfterExpiry.status).toBe(403);
    expect((await yoyAfterExpiry.json()).error.code).toBe("PLAN_LIMIT_REACHED");

    // CANCELED also falls back to Free
    await prisma.workspaceSubscription.update({
      where: { workspaceId: owner.workspaceId },
      data: { status: "CANCELED" },
    });
    const effCanceled = await getEffectiveWorkspacePlan(owner.workspaceId);
    expect(effCanceled.effectivePlanCode).toBe("free");
    expect(effCanceled.isFallbackToFree).toBe(true);
  });
});
