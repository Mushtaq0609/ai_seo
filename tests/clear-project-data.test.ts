import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { POST as clearDataPost } from "@/app/api/projects/[projectId]/clear-data/route";

function buildReq(
  url: string,
  method: string,
  options?: { body?: unknown; cookie?: string; origin?: string; ip?: string }
) {
  const headers = new Headers({
    "x-forwarded-for": options?.ip ?? "10.0.11.1",
  });
  if (options?.body !== undefined) {
    headers.set("content-type", "application/json");
  }
  if (options?.cookie) headers.set("cookie", options.cookie);
  if (options?.origin) headers.set("origin", options.origin);

  return new Request(url, {
    method,
    headers,
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
}

async function createUserProject(email: string, name: string, domain: string, ip: string) {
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
  const userId = body.user.id as string;
  const workspaceId = body.workspace.id as string;

  const projRes = await workspaceProjectsPost(
    buildReq(`http://localhost:3000/api/workspaces/${workspaceId}/projects`, "POST", {
      cookie,
      ip,
      body: {
        name: `${name} Project`,
        websiteDomain: domain,
        websiteUrl: `https://${domain}`,
        timezone: "UTC",
        country: "US",
      },
    }),
    { params: Promise.resolve({ workspaceId }) }
  );
  expect(projRes.status).toBe(201);
  const projectId = (await projRes.json()).project.id as string;

  return { userId, workspaceId, projectId, cookie };
}

describe("Clear Project Synced Data", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("deletes all project-scoped synced/analysis/report records, preserves project & Google properties, writes audit log, and enforces 403 isolation", async () => {
    const owner = await createUserProject("clear-a@example.com", "Owner A", "clear-a.com", "10.0.11.10");
    const otherTenant = await createUserProject("clear-b@example.com", "Owner B", "clear-b.com", "10.0.11.11");
    const memberOnly = await createUserProject("clear-m@example.com", "Member M", "member-m.com", "10.0.11.12");

    await prisma.workspaceMember.create({
      data: {
        workspaceId: owner.workspaceId,
        userId: memberOnly.userId,
        role: "MEMBER",
      },
    });

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        googleEmail: "owner@gmail.com",
        encryptedAccessToken: encryptSecret("acc"),
        encryptedRefreshToken: encryptSecret("ref"),
        scopes:
          "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: owner.projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://clear-a.com/",
        siteUrlHash: sha256Hex("https://clear-a.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const ga4Prop = await prisma.ga4Property.create({
      data: {
        projectId: owner.projectId,
        googleConnectionId: conn.id,
        propertyId: "properties/999001",
        displayName: "Clear A GA4",
        isSelected: true,
      },
    });

    const day = new Date("2026-10-10T00:00:00.000Z");

    await prisma.gscDailySiteMetric.create({
      data: {
        projectId: owner.projectId,
        gscPropertyId: gscProp.id,
        date: day,
        clicks: 50,
        impressions: 500,
        ctr: 0.1,
        position: 4.2,
      },
    });
    await prisma.gscDailyPageMetric.create({
      data: {
        projectId: owner.projectId,
        gscPropertyId: gscProp.id,
        date: day,
        pageUrl: "https://clear-a.com/",
        pageHash: sha256Hex("https://clear-a.com/"),
        clicks: 50,
        impressions: 500,
        ctr: 0.1,
        position: 4.2,
      },
    });
    await prisma.gscDailyQueryMetric.create({
      data: {
        projectId: owner.projectId,
        gscPropertyId: gscProp.id,
        date: day,
        query: "clear a seo",
        queryHash: sha256Hex("clear a seo"),
        clicks: 25,
        impressions: 250,
        ctr: 0.1,
        position: 3.1,
      },
    });
    await prisma.gscPageQueryMetric.create({
      data: {
        projectId: owner.projectId,
        gscPropertyId: gscProp.id,
        date: day,
        pageUrl: "https://clear-a.com/",
        pageHash: sha256Hex("https://clear-a.com/"),
        query: "clear a seo",
        queryHash: sha256Hex("clear a seo"),
        clicks: 25,
        impressions: 250,
        ctr: 0.1,
        position: 3.1,
      },
    });
    await prisma.gscCountryDeviceMetric.create({
      data: {
        projectId: owner.projectId,
        gscPropertyId: gscProp.id,
        date: day,
        country: "usa",
        device: "DESKTOP",
        clicks: 50,
        impressions: 500,
        ctr: 0.1,
        position: 4.2,
      },
    });
    await prisma.ga4LandingPageMetric.create({
      data: {
        projectId: owner.projectId,
        ga4PropertyId: ga4Prop.id,
        date: day,
        landingPage: "/",
        landingPageHash: sha256Hex("/"),
        sessions: 40,
        engagedSessions: 30,
        engagementRate: 0.75,
        keyEvents: 2,
      },
    });
    await prisma.ga4CountryDeviceMetric.create({
      data: {
        projectId: owner.projectId,
        ga4PropertyId: ga4Prop.id,
        date: day,
        country: "United States",
        deviceCategory: "desktop",
        sessions: 40,
        engagedSessions: 30,
        engagementRate: 0.75,
        keyEvents: 2,
      },
    });

    const syncJob = await prisma.syncJob.create({
      data: {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
        type: "GSC_SYNC",
        status: "COMPLETED",
        payload: { days: 28 },
      },
    });
    await prisma.syncLog.create({
      data: {
        projectId: owner.projectId,
        syncJobId: syncJob.id,
        source: "GSC",
        status: "COMPLETED",
        dateFrom: day,
        dateTo: day,
        rowsImported: 1,
      },
    });

    const run = await prisma.analysisRun.create({
      data: {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
        triggeredByUserId: owner.userId,
        status: "COMPLETED",
        preset: "28d",
        dateFrom: day,
        dateTo: day,
        compareMode: "previous_period",
        compareFrom: day,
        compareTo: day,
        thresholdsVersion: "1.0.0",
        dataQualitySnapshot: {},
        findingsCount: 1,
      },
    });
    const finding = await prisma.seoFinding.create({
      data: {
        analysisRunId: run.id,
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
        ruleId: "PAGE_LOW_CTR",
        category: "CTR",
        severity: "MEDIUM",
        confidence: "HIGH",
        title: "Low CTR",
        measuredFact: "Measured",
        calculatedObservation: "Observed",
        diagnosticHypothesis: "Hypothesis",
        recommendedNextStep: "Next step",
        evidence: {},
      },
    });
    await prisma.aiRunSummary.create({
      data: {
        analysisRunId: run.id,
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
        model: "gemini-2.5-flash",
        promptVersion: "v1",
        inputHash: sha256Hex("summary-input"),
        executiveSummary: "Summary",
        priorityThemes: [],
        dataCaveats: "None",
      },
    });
    await prisma.aiFindingInterpretation.create({
      data: {
        seoFindingId: finding.id,
        analysisRunId: run.id,
        workspaceId: owner.workspaceId,
        model: "gemini-2.5-flash",
        inputHash: sha256Hex("finding-input"),
        plainEnglishExplanation: "Plain",
        whyItMatters: "Matters",
        whatDataIndicates: "Indicates",
        whatItDoesNotProve: "Does not prove",
        recommendedAction: "Action",
        implementationPriority: "P2",
        expectedDirection: "Up",
        verificationMethod: "Check GSC",
        confidenceAndLimitations: "Medium",
      },
    });
    await prisma.aiUsageLog.create({
      data: {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
        analysisRunId: run.id,
        model: "gemini-2.5-flash",
        promptTokens: 100,
        completionTokens: 50,
        totalTokens: 150,
      },
    });
    await prisma.report.create({
      data: {
        workspaceId: owner.workspaceId,
        projectId: owner.projectId,
        createdByUserId: owner.userId,
        analysisRunId: run.id,
        title: "Monthly Report",
        preset: "28d",
        dateFrom: day,
        dateTo: day,
        compareMode: "previous_period",
        compareFrom: day,
        compareTo: day,
        includedSections: {},
        snapshotData: {},
      },
    });

    // Cross-tenant 403
    const crossTenantRes = await clearDataPost(
      buildReq(`http://localhost:3000/api/projects/${owner.projectId}/clear-data`, "POST", {
        cookie: otherTenant.cookie,
      }),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(crossTenantRes.status).toBe(403);

    // Non-admin workspace member 403
    const memberRes = await clearDataPost(
      buildReq(`http://localhost:3000/api/projects/${owner.projectId}/clear-data`, "POST", {
        cookie: memberOnly.cookie,
      }),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(memberRes.status).toBe(403);

    // Cross-origin CSRF 403
    const csrfRes = await clearDataPost(
      buildReq(`http://localhost:3000/api/projects/${owner.projectId}/clear-data`, "POST", {
        cookie: owner.cookie,
        origin: "https://evil.example",
      }),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(csrfRes.status).toBe(403);

    // Authorized owner clears project synced data
    const clearRes = await clearDataPost(
      buildReq(`http://localhost:3000/api/projects/${owner.projectId}/clear-data`, "POST", {
        cookie: owner.cookie,
      }),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(clearRes.status).toBe(200);
    const body = await clearRes.json();
    expect(body.cleared).toBe(true);
    expect(body.deletedCounts).toMatchObject({
      reports: 1,
      aiUsageLogs: 1,
      aiInterpretations: 1,
      aiRunSummaries: 1,
      seoFindings: 1,
      analysisRuns: 1,
      gscDailySite: 1,
      gscDailyPage: 1,
      gscDailyQuery: 1,
      gscPageQuery: 1,
      gscCountryDevice: 1,
      ga4LandingPage: 1,
      ga4CountryDevice: 1,
      syncLogs: 1,
      syncJobs: 1,
    });

    // Verify all deleted tables have 0 rows for this project
    expect(await prisma.report.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.aiUsageLog.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(
      await prisma.aiFindingInterpretation.count({ where: { workspaceId: owner.workspaceId } })
    ).toBe(0);
    expect(await prisma.aiRunSummary.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.seoFinding.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.analysisRun.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.gscDailySiteMetric.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.gscDailyPageMetric.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.gscDailyQueryMetric.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.gscPageQueryMetric.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(
      await prisma.gscCountryDeviceMetric.count({ where: { projectId: owner.projectId } })
    ).toBe(0);
    expect(await prisma.ga4LandingPageMetric.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(
      await prisma.ga4CountryDeviceMetric.count({ where: { projectId: owner.projectId } })
    ).toBe(0);
    expect(await prisma.syncLog.count({ where: { projectId: owner.projectId } })).toBe(0);
    expect(await prisma.syncJob.count({ where: { projectId: owner.projectId } })).toBe(0);

    // Verify project, Google connection, GSC property, and GA4 property remain intact
    expect(await prisma.project.findUnique({ where: { id: owner.projectId } })).not.toBeNull();
    expect(
      await prisma.googleConnection.findUnique({ where: { id: conn.id } })
    ).not.toBeNull();
    expect(await prisma.gscProperty.findUnique({ where: { id: gscProp.id } })).not.toBeNull();
    expect(await prisma.ga4Property.findUnique({ where: { id: ga4Prop.id } })).not.toBeNull();

    // Verify audit log recorded project.data_cleared
    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        workspaceId: owner.workspaceId,
        entityId: owner.projectId,
        action: "project.data_cleared",
      },
    });
    expect(auditEntry).not.toBeNull();
  });
});
