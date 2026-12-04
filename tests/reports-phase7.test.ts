import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { addDaysUtc, formatIsoDateUtc } from "@/lib/analytics/date-ranges";
import { computeDelta } from "@/lib/analytics/calculations";
import { generateSeoReportPdf } from "@/lib/reports/pdf-generator";
import type { ReportSnapshotData } from "@/lib/reports/types";
import { getAnalyticsOverview } from "@/lib/services/analytics-service";
import { getAnalysisRunDetail } from "@/lib/services/analysis-service";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { POST as analysisRunsPost } from "@/app/api/projects/[projectId]/analysis/runs/route";
import {
  GET as reportsGet,
  POST as reportsPost,
} from "@/app/api/projects/[projectId]/reports/route";
import {
  DELETE as reportDelete,
  GET as reportDetailGet,
} from "@/app/api/projects/[projectId]/reports/[reportId]/route";
import { GET as reportPdfGet } from "@/app/api/projects/[projectId]/reports/[reportId]/pdf/route";

function jsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  ip = "10.0.7.1"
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

async function createUserAndProject(email: string, domain: string, ip: string) {
  const regRes = await registerPost(
    jsonReq(
      "http://localhost:3000/api/auth/register",
      "POST",
      {
        name: email.split("@")[0]!,
        email,
        password: "StrongPassword123!",
        workspaceName: `${domain} Workspace`,
      },
      undefined,
      ip
    )
  );
  const cookie = extractCookieHeader(regRes, SESSION_COOKIE_NAME);
  const regData = await regRes.json();
  const userId = regData.user.id as string;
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
      cookie,
      ip
    ),
    { params: Promise.resolve({ workspaceId }) }
  );
  const projData = await projRes.json();
  const projectId = projData.project.id as string;
  return { userId, workspaceId, projectId, cookie };
}

describe("Phase 7 — SEO Reporting, Snapshot Immutability, PDFKit Export & Isolation", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("assembles exact Phase 4 & 5 metrics into an immutable report snapshot, streams valid PDF, deletes cleanly, and enforces 403 isolation", async () => {
    const owner = await createUserAndProject(
      "report-owner@example.com",
      "report-site.com",
      "10.0.7.10"
    );
    const outsider = await createUserAndProject(
      "report-outsider@example.com",
      "other-site.com",
      "10.0.7.20"
    );

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: owner.workspaceId,
        userId: owner.userId,
        googleEmail: "gsc-report@example.com",
        encryptedAccessToken: encryptSecret("fake-access"),
        encryptedRefreshToken: encryptSecret("fake-refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes:
          "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: owner.projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://report-site.com/",
        siteUrlHash: sha256Hex("https://report-site.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const ga4Prop = await prisma.ga4Property.create({
      data: {
        projectId: owner.projectId,
        googleConnectionId: conn.id,
        propertyId: "properties/998877",
        displayName: "Report Site GA4",
        isSelected: true,
      },
    });

    const yesterday = addDaysUtc(formatIsoDateUtc(new Date()), -1);
    for (let offset = 0; offset < 28; offset++) {
      const dStr = addDaysUtc(yesterday, -offset);
      const dObj = new Date(`${dStr}T00:00:00.000Z`);

      await prisma.gscDailySiteMetric.create({
        data: {
          projectId: owner.projectId,
          gscPropertyId: gscProp.id,
          date: dObj,
          clicks: 10,
          impressions: 500,
          ctr: 0.02,
          position: 2.5,
        },
      });

      await prisma.gscDailyPageMetric.create({
        data: {
          projectId: owner.projectId,
          gscPropertyId: gscProp.id,
          date: dObj,
          pageUrl: "https://report-site.com/guide",
          pageHash: sha256Hex("https://report-site.com/guide"),
          clicks: 8,
          impressions: 400,
          ctr: 0.02,
          position: 2.4,
        },
      });

      await prisma.gscDailyQueryMetric.create({
        data: {
          projectId: owner.projectId,
          gscPropertyId: gscProp.id,
          date: dObj,
          query: "seo report template",
          queryHash: sha256Hex("seo report template"),
          clicks: 6,
          impressions: 300,
          ctr: 0.02,
          position: 2.2,
        },
      });

      await prisma.gscCountryDeviceMetric.create({
        data: {
          projectId: owner.projectId,
          gscPropertyId: gscProp.id,
          date: dObj,
          country: "USA",
          device: "DESKTOP",
          clicks: 10,
          impressions: 500,
          ctr: 0.02,
          position: 2.5,
        },
      });

      await prisma.ga4LandingPageMetric.create({
        data: {
          projectId: owner.projectId,
          ga4PropertyId: ga4Prop.id,
          date: dObj,
          landingPage: "/guide",
          landingPageHash: sha256Hex("/guide"),
          sessions: 12,
          engagedSessions: 3,
          engagementRate: 0.25,
          keyEvents: 1,
        },
      });

      await prisma.ga4CountryDeviceMetric.create({
        data: {
          projectId: owner.projectId,
          ga4PropertyId: ga4Prop.id,
          date: dObj,
          country: "United States",
          deviceCategory: "desktop",
          sessions: 12,
          engagedSessions: 3,
          engagementRate: 0.25,
          keyEvents: 1,
        },
      });
    }

    // Create Phase 5 AnalysisRun
    const runRes = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        owner.cookie,
        "10.0.7.10"
      ),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    const runBody = await runRes.json();
    const runId = runBody.run.id as string;

    // Fetch verbatim Phase 4 & 5 figures for parity assertion
    const [expectedOverview, expectedAnalysis] = await Promise.all([
      getAnalyticsOverview(owner.userId, owner.projectId, {
        preset: "28d",
        compare: "previous_period",
      }),
      getAnalysisRunDetail(owner.userId, owner.projectId, runId),
    ]);

    // Generate Report linking AnalysisRun
    const createRes = await reportsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports`,
        "POST",
        {
          title: "Monthly Organic SEO Snapshot",
          preset: "28d",
          compare: "previous_period",
          analysisRunId: runId,
        },
        owner.cookie,
        "10.0.7.10"
      ),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );

    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    const reportId = createdBody.report.id as string;
    const snap = createdBody.report.snapshotData as ReportSnapshotData;

    expect(snap.gscPerformance.kpis?.clicks.current).toBe(
      expectedOverview.gsc?.clicks.current
    );
    expect(snap.gscPerformance.kpis?.impressions.current).toBe(
      expectedOverview.gsc?.impressions.current
    );
    expect(snap.ga4Performance.kpis?.sessions.current).toBe(
      expectedOverview.ga4?.sessions.current
    );
    expect(snap.ga4Performance.kpis?.keyEvents.current).toBe(
      expectedOverview.ga4?.keyEvents.current
    );
    expect(snap.findingsAndRecommendations).toHaveLength(
      expectedAnalysis.findings.length
    );
    expect(snap.executiveSummary.source).toBe("deterministic_fallback");
    expect(snap.topPages.length).toBeGreaterThanOrEqual(1);
    expect(snap.topQueries.length).toBeGreaterThanOrEqual(1);

    // Snapshot immutability: mutate live DB rows to 9999 clicks & 9999 sessions
    await prisma.gscDailySiteMetric.updateMany({
      where: { projectId: owner.projectId },
      data: { clicks: 9999 },
    });
    await prisma.ga4LandingPageMetric.updateMany({
      where: { projectId: owner.projectId },
      data: { sessions: 9999 },
    });

    const immutableRes = await reportDetailGet(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports/${reportId}`,
        "GET",
        undefined,
        owner.cookie,
        "10.0.7.10"
      ),
      { params: Promise.resolve({ projectId: owner.projectId, reportId }) }
    );
    expect(immutableRes.status).toBe(200);
    const immutableBody = await immutableRes.json();
    expect(
      immutableBody.report.snapshotData.gscPerformance.kpis.clicks.current
    ).toBe(280);
    expect(
      immutableBody.report.snapshotData.ga4Performance.kpis.sessions.current
    ).toBe(336);

    // Download PDF via API endpoint
    const pdfRes = await reportPdfGet(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports/${reportId}/pdf`,
        "GET",
        undefined,
        owner.cookie,
        "10.0.7.10"
      ),
      { params: Promise.resolve({ projectId: owner.projectId, reportId }) }
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    expect(pdfRes.headers.get("cache-control")).toBe("private, no-store");
    expect(pdfRes.headers.get("content-disposition")).toContain(
      'attachment; filename="seo-report-report-site-com-'
    );
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfBytes.byteLength).toBeGreaterThan(2000);

    // List reports
    const listRes = await reportsGet(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports`,
        "GET",
        undefined,
        owner.cookie,
        "10.0.7.10"
      ),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.reports).toHaveLength(1);

    // Cross-tenant 403 checks across list, create, detail, pdf, delete
    const fList = await reportsGet(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports`,
        "GET",
        undefined,
        outsider.cookie,
        "10.0.7.20"
      ),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(fList.status).toBe(403);

    const fPost = await reportsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        outsider.cookie,
        "10.0.7.20"
      ),
      { params: Promise.resolve({ projectId: owner.projectId }) }
    );
    expect(fPost.status).toBe(403);

    const fDetail = await reportDetailGet(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports/${reportId}`,
        "GET",
        undefined,
        outsider.cookie,
        "10.0.7.20"
      ),
      { params: Promise.resolve({ projectId: owner.projectId, reportId }) }
    );
    expect(fDetail.status).toBe(403);

    const fPdf = await reportPdfGet(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports/${reportId}/pdf`,
        "GET",
        undefined,
        outsider.cookie,
        "10.0.7.20"
      ),
      { params: Promise.resolve({ projectId: owner.projectId, reportId }) }
    );
    expect(fPdf.status).toBe(403);

    const fDel = await reportDelete(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports/${reportId}`,
        "DELETE",
        undefined,
        outsider.cookie,
        "10.0.7.20"
      ),
      { params: Promise.resolve({ projectId: owner.projectId, reportId }) }
    );
    expect(fDel.status).toBe(403);

    // Owner deletes report cleanly + audit logs exist
    const delRes = await reportDelete(
      jsonReq(
        `http://localhost:3000/api/projects/${owner.projectId}/reports/${reportId}`,
        "DELETE",
        undefined,
        owner.cookie,
        "10.0.7.10"
      ),
      { params: Promise.resolve({ projectId: owner.projectId, reportId }) }
    );
    expect(delRes.status).toBe(200);

    const auditActions = await prisma.auditLog.findMany({
      where: { workspaceId: owner.workspaceId, entityId: reportId },
      select: { action: true },
    });
    expect(auditActions.map((a) => a.action)).toContain("report.generated");
    expect(auditActions.map((a) => a.action)).toContain("report.deleted");

    // Empty / no-GA4 project generates clean report + PDF without crashing
    const emptyReportRes = await reportsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${outsider.projectId}/reports`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        outsider.cookie,
        "10.0.7.20"
      ),
      { params: Promise.resolve({ projectId: outsider.projectId }) }
    );
    expect(emptyReportRes.status).toBe(201);
    const emptyBody = await emptyReportRes.json();
    expect(emptyBody.report.snapshotData.ga4Performance.connected).toBe(false);
    expect(emptyBody.report.snapshotData.findingsAndRecommendations).toEqual([]);
  });

  it("generates multi-page PDFKit buffers cleanly for long 55+ finding reports without overflow", async () => {
    const longSnapshot: ReportSnapshotData = {
      metadata: {
        reportVersion: "1.0",
        projectId: "proj_long",
        projectName: "Long Enterprise Site",
        websiteDomain: "enterprise-seo.example",
        websiteUrl: "https://enterprise-seo.example",
        country: "US",
        timezone: "UTC",
        preset: "28d",
        dateFrom: "2026-10-01",
        dateTo: "2026-10-28",
        compareMode: "previous_period",
        compareFrom: "2026-09-03",
        compareTo: "2026-09-30",
        totalDays: 28,
        generatedAt: "2026-12-04T12:00:00.000Z",
        linkedAnalysisRunId: "run_long_1",
        linkedAnalysisStartedAt: "2026-12-04T11:55:00.000Z",
        thresholdsVersion: "1.0.0",
      },
      executiveSummary: {
        source: "ai_summary",
        model: "gemini-2.5-flash",
        headline: "Enterprise Multi-Page Report",
        summaryText:
          "Verified deterministic analysis flagged 55 actionable items across landing pages, CTR compression, and multi-URL overlap.",
        priorityThemes: [
          {
            theme: "High-Impression Low-CTR Pages",
            rationale: "Significant ranking volume with below-band CTR.",
            affectedCount: 30,
          },
        ],
        dataCaveats: "Correlation does not prove causation.",
        severityCounts: { CRITICAL: 5, HIGH: 15, MEDIUM: 20, LOW: 15, INFO: 0 },
      },
      gscPerformance: {
        connected: true,
        siteUrl: "https://enterprise-seo.example/",
        kpis: {
          clicks: computeDelta(12400, 10800),
          impressions: computeDelta(410000, 350000),
          ctr: computeDelta(0.0302, 0.0308),
          position: computeDelta(6.4, 7.1),
        },
        dailySeries: [],
      },
      ga4Performance: {
        connected: true,
        displayName: "Enterprise GA4",
        hasData: true,
        hasKeyEventsConfigured: true,
        kpis: {
          sessions: computeDelta(14200, 12900),
          engagedSessions: computeDelta(8520, 7740),
          engagementRate: computeDelta(0.6, 0.6),
          keyEvents: computeDelta(310, 275),
        },
        statusNote: null,
      },
      topPages: Array.from({ length: 25 }).map((_, i) => ({
        normalizedPath: `/category/very-long-url-segment-number-${i}/seo-landing-page-analysis`,
        gscUrl: `https://enterprise-seo.example/category/very-long-url-segment-number-${i}`,
        ga4LandingPage: `/category/very-long-url-segment-number-${i}`,
        gsc: {
          clicks: computeDelta(500 - i * 10, 450 - i * 10),
          impressions: computeDelta(10000 - i * 200, 9000 - i * 200),
          ctr: computeDelta(0.05, 0.05),
          position: computeDelta(3.2 + i * 0.2, 3.5 + i * 0.2),
        },
        ga4: {
          sessions: computeDelta(600 - i * 12, 540 - i * 12),
          engagedSessions: computeDelta(360 - i * 6, 324 - i * 6),
          engagementRate: computeDelta(0.6, 0.6),
          keyEvents: computeDelta(12, 10),
        },
      })),
      topQueries: Array.from({ length: 25 }).map((_, i) => ({
        query: `enterprise organic search query number ${i} long tail phrase`,
        clicks: computeDelta(300 - i * 5, 250 - i * 5),
        impressions: computeDelta(8000 - i * 100, 7000 - i * 100),
        ctr: computeDelta(0.037, 0.035),
        position: computeDelta(4.1, 4.8),
      })),
      countriesAndDevices: {
        gscCountries: [
          {
            country: "USA",
            clicks: computeDelta(9000, 8000),
            impressions: computeDelta(300000, 270000),
            ctr: computeDelta(0.03, 0.0296),
            position: computeDelta(5.8, 6.2),
          },
        ],
        ga4Countries: [],
        devices: [
          {
            device: "DESKTOP",
            gsc: {
              clicks: computeDelta(8000, 7100),
              impressions: computeDelta(240000, 210000),
              ctr: computeDelta(0.033, 0.0338),
              position: computeDelta(5.2, 5.9),
            },
            ga4: {
              sessions: computeDelta(9200, 8500),
              engagedSessions: computeDelta(5800, 5200),
              engagementRate: computeDelta(0.63, 0.61),
              keyEvents: computeDelta(220, 190),
            },
          },
        ],
      },
      findingsAndRecommendations: Array.from({ length: 55 }).map((_, i) => ({
        id: `f_${i}`,
        ruleId: "PAGE_HIGH_IMPRESSIONS_LOW_CTR",
        category: "CTR_OPPORTUNITY",
        severity: i < 5 ? "CRITICAL" : i < 20 ? "HIGH" : "MEDIUM",
        confidence: "HIGH",
        title: `Finding #${i + 1}: Low CTR on /category/item-${i}`,
        measuredFact: `Page /category/item-${i} recorded 2,400 impressions and 18 clicks.`,
        calculatedObservation: "CTR 0.75% is below expected position band.",
        diagnosticHypothesis: "Title snippet may not reflect transactional intent.",
        recommendedNextStep: "Inspect SERP and align title tag.",
        affectedUrl: `https://enterprise-seo.example/category/item-${i}`,
        affectedQuery: null,
        dataLimitations: ["CTR benchmarks are heuristic estimates."],
        aiInterpretation:
          i < 15
            ? {
                plainEnglishExplanation:
                  "This landing page gets strong visibility but misses clicks.",
                whyItMatters: "Better titles capture high-intent searchers.",
                whatDataIndicates: "Metrics exceed noise floor cleanly.",
                whatItDoesNotProve: "Does not prove technical crawl errors.",
                recommendedAction: `Update title tag on /category/item-${i}.`,
                implementationPriority: i < 5 ? "P1" : "P2",
                expectedDirection: "Qualitative CTR uplift.",
                verificationMethod: "Check GSC 28-day CTR after reindex.",
                confidenceAndLimitations: "Subject to SERP layout shifts.",
              }
            : null,
      })),
      dataLimitations: [
        "GSC omits anonymized queries.",
        "Latest 2 days may be preliminary.",
      ],
    };

    const buffer = await generateSeoReportPdf({
      title: "Enterprise Long Multi-Page Report",
      snapshotData: longSnapshot,
    });

    expect(buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(buffer.byteLength).toBeGreaterThan(10000);
  });
});
