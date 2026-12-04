import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { formatIsoDateUtc, addDaysUtc } from "@/lib/analytics/date-ranges";
import { evaluateSeoRules } from "@/lib/seo/engine";
import {
  DEFAULT_SEO_THRESHOLDS,
  THRESHOLDS_VERSION,
} from "@/lib/seo/thresholds";
import type { AnalysisDataset } from "@/lib/seo/types";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import {
  GET as analysisRunsGet,
  POST as analysisRunsPost,
} from "@/app/api/projects/[projectId]/analysis/runs/route";
import { GET as analysisRunDetailGet } from "@/app/api/projects/[projectId]/analysis/runs/[runId]/route";

function makeBaseDataset(
  overrides: Partial<AnalysisDataset> = {}
): AnalysisDataset {
  return {
    projectId: "proj_unit",
    workspaceId: "ws_unit",
    currentRange: { from: "2026-10-01", to: "2026-10-28", totalDays: 28 },
    compareRange: { from: "2026-09-03", to: "2026-09-30", totalDays: 28 },
    compareMode: "previous_period",
    coverage: {
      gscSiteDaysPresent: 28,
      gscCompareDaysPresent: 28,
      ga4DaysPresent: 28,
      ga4CompareDaysPresent: 28,
      expectedDays: 28,
      expectedCompareDays: 28,
      gscCoverageRatio: 1,
      gscCompareCoverageRatio: 1,
      ga4CoverageRatio: 1,
      ga4CompareCoverageRatio: 1,
      hasGscProperty: true,
      hasGa4Property: true,
      notes: [],
    },
    siteTotals: {
      gscCurrent: { clicks: 400, impressions: 10000, ctr: 0.04, avgPosition: 8 },
      gscCompare: { clicks: 380, impressions: 9500, ctr: 0.04, avgPosition: 8.2 },
      ga4Current: {
        sessions: 450,
        engagedSessions: 270,
        engagementRate: 0.6,
        keyEvents: 10,
      },
      ga4Compare: {
        sessions: 430,
        engagedSessions: 258,
        engagementRate: 0.6,
        keyEvents: 9,
      },
    },
    pages: [],
    queries: [],
    overlapCandidates: [],
    ...overrides,
  };
}

function jsonReq(
  url: string,
  method: string,
  body?: unknown,
  cookie?: string,
  ip = "10.0.5.1"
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

describe("Phase 5 — Deterministic SEO Rules Unit Tests", () => {
  it("detects page high-impressions low-CTR and filters out small/out-of-band noise", () => {
    const dataset = makeBaseDataset({
      pages: [
        {
          pageUrl: "https://example.com/pricing",
          normalizedPath: "/pricing",
          current: { clicks: 15, impressions: 1200, ctr: 0.0125, avgPosition: 2.4 },
          compare: null,
          ga4Current: null,
          ga4Compare: null,
        },
        {
          pageUrl: "https://example.com/tiny-noise",
          normalizedPath: "/tiny-noise",
          current: { clicks: 0, impressions: 50, ctr: 0, avgPosition: 2.0 },
          compare: null,
          ga4Current: null,
          ga4Compare: null,
        },
        {
          pageUrl: "https://example.com/deep-serp",
          normalizedPath: "/deep-serp",
          current: { clicks: 1, impressions: 800, ctr: 0.00125, avgPosition: 26.0 },
          compare: null,
          ga4Current: null,
          ga4Compare: null,
        },
        {
          pageUrl: "https://example.com/healthy",
          normalizedPath: "/healthy",
          current: { clicks: 120, impressions: 1000, ctr: 0.12, avgPosition: 2.1 },
          compare: null,
          ga4Current: null,
          ga4Compare: null,
        },
      ],
    });

    const findings = evaluateSeoRules(dataset);
    const lowCtr = findings.filter((f) => f.ruleId === "PAGE_HIGH_IMPRESSIONS_LOW_CTR");
    expect(lowCtr).toHaveLength(1);
    expect(lowCtr[0]!.affectedUrl).toBe("https://example.com/pricing");
    expect(lowCtr[0]!.measuredFact).toContain("1,200 impressions");
    expect(lowCtr[0]!.calculatedObservation).toContain("Positions 1.0–3.0");
    expect(lowCtr[0]!.dataLimitations.length).toBeGreaterThan(0);
  });

  it("detects page click decline, impression decline, impressions-up/clicks-down, and position decline without tiny-baseline false positives", () => {
    const dataset = makeBaseDataset({
      pages: [
        // Severe click & impression & position decline
        {
          pageUrl: "https://example.com/dropped-guide",
          normalizedPath: "/dropped-guide",
          current: { clicks: 40, impressions: 600, ctr: 0.0667, avgPosition: 8.5 },
          compare: { clicks: 120, impressions: 1500, ctr: 0.08, avgPosition: 3.1 },
          ga4Current: null,
          ga4Compare: null,
        },
        // Impressions up + clicks down (CTR compression)
        {
          pageUrl: "https://example.com/broadening",
          normalizedPath: "/broadening",
          current: { clicks: 50, impressions: 2500, ctr: 0.02, avgPosition: 6.0 },
          compare: { clicks: 80, impressions: 1500, ctr: 0.0533, avgPosition: 5.5 },
          ga4Current: null,
          ga4Compare: null,
        },
        // Tiny baseline should NOT trigger decline
        {
          pageUrl: "https://example.com/tiny-drop",
          normalizedPath: "/tiny-drop",
          current: { clicks: 1, impressions: 40, ctr: 0.025, avgPosition: 10.0 },
          compare: { clicks: 8, impressions: 120, ctr: 0.0667, avgPosition: 5.0 },
          ga4Current: null,
          ga4Compare: null,
        },
      ],
    });

    const findings = evaluateSeoRules(dataset);
    const ruleIds = findings.map((f) => `${f.ruleId}:${f.affectedUrl}`);

    expect(ruleIds).toContain("PAGE_CLICK_DECLINE:https://example.com/dropped-guide");
    expect(ruleIds).toContain("PAGE_IMPRESSION_DECLINE:https://example.com/dropped-guide");
    expect(ruleIds).toContain("PAGE_POSITION_DECLINE:https://example.com/dropped-guide");
    expect(ruleIds).toContain("PAGE_IMPRESSIONS_UP_CLICKS_DOWN:https://example.com/broadening");
    expect(ruleIds).not.toContain("PAGE_CLICK_DECLINE:https://example.com/tiny-drop");
    expect(ruleIds).not.toContain("PAGE_IMPRESSION_DECLINE:https://example.com/tiny-drop");
  });

  it("gates PAGE_ORGANIC_TRAFFIC_LOW_KEY_EVENTS strictly on site-wide keyEvents >= 1", () => {
    const pageFixture = {
      pageUrl: "https://example.com/demo",
      normalizedPath: "/demo",
      current: { clicks: 90, impressions: 900, ctr: 0.1, avgPosition: 2.0 },
      compare: null,
      ga4Current: {
        sessions: 200,
        engagedSessions: 40,
        engagementRate: 0.2,
        keyEvents: 0,
      },
      ga4Compare: null,
    };

    const zeroSiteConversions = makeBaseDataset({
      siteTotals: {
        gscCurrent: { clicks: 90, impressions: 900, ctr: 0.1, avgPosition: 2.0 },
        gscCompare: null,
        ga4Current: {
          sessions: 200,
          engagedSessions: 40,
          engagementRate: 0.2,
          keyEvents: 0,
        },
        ga4Compare: null,
      },
      pages: [pageFixture],
    });

    const zeroFindings = evaluateSeoRules(zeroSiteConversions);
    expect(
      zeroFindings.some((f) => f.ruleId === "PAGE_STRONG_VISIBILITY_WEAK_ENGAGEMENT")
    ).toBe(true);
    expect(
      zeroFindings.some((f) => f.ruleId === "PAGE_ORGANIC_TRAFFIC_LOW_KEY_EVENTS")
    ).toBe(false);

    const activeSiteConversions = makeBaseDataset({
      siteTotals: {
        gscCurrent: { clicks: 200, impressions: 2000, ctr: 0.1, avgPosition: 2.0 },
        gscCompare: null,
        ga4Current: {
          sessions: 400,
          engagedSessions: 200,
          engagementRate: 0.5,
          keyEvents: 12,
        },
        ga4Compare: null,
      },
      pages: [pageFixture],
    });

    const activeFindings = evaluateSeoRules(activeSiteConversions);
    expect(
      activeFindings.some((f) => f.ruleId === "PAGE_ORGANIC_TRAFFIC_LOW_KEY_EVENTS")
    ).toBe(true);
  });

  it("evaluates query CTR, click decline, impression growth, and position improvement rules", () => {
    const dataset = makeBaseDataset({
      queries: [
        {
          query: "enterprise seo audit",
          current: { clicks: 5, impressions: 600, ctr: 0.0083, avgPosition: 3.5 },
          compare: { clicks: 40, impressions: 550, ctr: 0.0727, avgPosition: 3.4 },
        },
        {
          query: "technical seo checklist",
          current: { clicks: 45, impressions: 900, ctr: 0.05, avgPosition: 6.2 },
          compare: { clicks: 20, impressions: 400, ctr: 0.05, avgPosition: 10.8 },
        },
      ],
    });

    const findings = evaluateSeoRules(dataset);
    const rules = new Set(findings.map((f) => f.ruleId));

    expect(rules.has("QUERY_HIGH_IMPRESSIONS_LOW_CTR")).toBe(true);
    expect(rules.has("QUERY_CLICK_DECLINE")).toBe(true);
    expect(rules.has("QUERY_IMPRESSION_GROWTH")).toBe(true);
    expect(rules.has("QUERY_POSITION_IMPROVING")).toBe(true);
  });

  it("flags split QUERY_MULTI_PAGE_OVERLAP with cautious label and ignores clear single dominant URL", () => {
    const dataset = makeBaseDataset({
      overlapCandidates: [
        {
          query: "bvi luxury villas",
          totalCurrentImpressions: 500,
          totalCurrentClicks: 35,
          currentPages: [
            {
              pageUrl: "https://example.com/villas",
              normalizedPath: "/villas",
              clicks: 18,
              impressions: 280,
              ctr: 18 / 280,
              avgPosition: 5.2,
            },
            {
              pageUrl: "https://example.com/virgin-gorda-villas",
              normalizedPath: "/virgin-gorda-villas",
              clicks: 17,
              impressions: 220,
              ctr: 17 / 220,
              avgPosition: 6.1,
            },
          ],
          comparePages: [],
        },
        {
          query: "brand dominant term",
          totalCurrentImpressions: 1000,
          totalCurrentClicks: 200,
          currentPages: [
            {
              pageUrl: "https://example.com/",
              normalizedPath: "/",
              clicks: 196,
              impressions: 950,
              ctr: 196 / 950,
              avgPosition: 1.1,
            },
            {
              pageUrl: "https://example.com/about",
              normalizedPath: "/about",
              clicks: 4,
              impressions: 50,
              ctr: 4 / 50,
              avgPosition: 4.5,
            },
          ],
          comparePages: [
            {
              pageUrl: "https://example.com/",
              normalizedPath: "/",
              clicks: 180,
              impressions: 900,
              ctr: 0.2,
              avgPosition: 1.2,
            },
          ],
        },
      ],
    });

    const findings = evaluateSeoRules(dataset);
    const overlap = findings.filter((f) => f.ruleId === "QUERY_MULTI_PAGE_OVERLAP");
    expect(overlap).toHaveLength(1);
    expect(overlap[0]!.affectedQuery).toBe("bvi luxury villas");
    expect(overlap[0]!.title).toContain("Potential Page Overlap (Requires Review)");
    expect(overlap[0]!.relatedEntities?.length).toBe(2);
    expect(overlap[0]!.diagnosticHypothesis.toLowerCase()).toContain(
      "does not automatically mean"
    );
  });

  it("detects GSC vs GA4 divergence and downgrades confidence on partial comparison coverage", () => {
    const dataset = makeBaseDataset({
      coverage: {
        gscSiteDaysPresent: 28,
        gscCompareDaysPresent: 10,
        ga4DaysPresent: 28,
        ga4CompareDaysPresent: 10,
        expectedDays: 28,
        expectedCompareDays: 28,
        gscCoverageRatio: 1,
        gscCompareCoverageRatio: 10 / 28,
        ga4CoverageRatio: 1,
        ga4CompareCoverageRatio: 10 / 28,
        hasGscProperty: true,
        hasGa4Property: true,
        notes: [],
      },
      siteTotals: {
        gscCurrent: { clicks: 650, impressions: 12000, ctr: 0.054, avgPosition: 7.0 },
        gscCompare: { clicks: 500, impressions: 10000, ctr: 0.05, avgPosition: 7.5 },
        ga4Current: {
          sessions: 380,
          engagedSessions: 200,
          engagementRate: 0.526,
          keyEvents: 5,
        },
        ga4Compare: {
          sessions: 500,
          engagedSessions: 270,
          engagementRate: 0.54,
          keyEvents: 8,
        },
      },
    });

    const findings = evaluateSeoRules(dataset, DEFAULT_SEO_THRESHOLDS);
    const divergence = findings.find((f) => f.ruleId === "GSC_GA4_DIVERGENCE");
    expect(divergence).toBeDefined();
    expect(divergence!.confidence).toBe("LOW");
    expect(
      divergence!.dataLimitations.some((l) => l.includes("10 of 28 expected days"))
    ).toBe(true);

    // Reproducibility check
    const secondRun = evaluateSeoRules(dataset, DEFAULT_SEO_THRESHOLDS);
    expect(JSON.stringify(secondRun)).toBe(JSON.stringify(findings));
  });
});

describe("Phase 5 — Analysis API Integration, Persistence & Tenant Isolation", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("executes deterministic analysis runs, persists findings + history, filters results, and blocks cross-tenant access", async () => {
    const userA = await createUserAndProject(
      "owner-a@example.com",
      "tenant-a.com",
      "10.0.5.10"
    );
    const userB = await createUserAndProject(
      "owner-b@example.com",
      "tenant-b.com",
      "10.0.5.20"
    );

    const connA = await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "gsc-a@example.com",
        encryptedAccessToken: encryptSecret("fake-access"),
        encryptedRefreshToken: encryptSecret("fake-refresh"),
        tokenExpiresAt: new Date(Date.now() + 3600_000),
        scopes:
          "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly",
        status: "ACTIVE",
      },
    });

    const gscPropA = await prisma.gscProperty.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: connA.id,
        siteUrl: "https://tenant-a.com/",
        siteUrlHash: sha256Hex("https://tenant-a.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const ga4PropA = await prisma.ga4Property.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: connA.id,
        propertyId: "properties/123456",
        displayName: "Tenant A GA4",
        isSelected: true,
      },
    });

    // Build dates matching preset "28d" (from yesterday - 27 days through yesterday)
    const now = new Date();
    const todayUtcStr = formatIsoDateUtc(now);
    const yesterday = addDaysUtc(todayUtcStr, -1);

    // Seed 28 days of current window + 28 days of compare window
    for (let offset = 0; offset < 56; offset++) {
      const dateStr = addDaysUtc(yesterday, -offset);
      const dateObj = new Date(`${dateStr}T00:00:00.000Z`);
      const isCurrent = offset < 28;

      // Site totals diverge: GSC clicks rose (~25/day vs ~10/day), GA4 sessions dropped (~8/day vs ~20/day)
      await prisma.gscDailySiteMetric.create({
        data: {
          projectId: userA.projectId,
          gscPropertyId: gscPropA.id,
          date: dateObj,
          clicks: isCurrent ? 25 : 10,
          impressions: isCurrent ? 500 : 400,
          ctr: isCurrent ? 0.05 : 0.025,
          position: 4.5,
        },
      });

      // Low-CTR high-impression page in current window
      await prisma.gscDailyPageMetric.create({
        data: {
          projectId: userA.projectId,
          gscPropertyId: gscPropA.id,
          date: dateObj,
          pageUrl: "https://tenant-a.com/services",
          pageHash: sha256Hex("https://tenant-a.com/services"),
          clicks: isCurrent ? 1 : 3,
          impressions: isCurrent ? 40 : 35,
          ctr: isCurrent ? 1 / 40 : 3 / 35,
          position: 2.5,
        },
      });

      // Split query across two URLs in page+query metrics
      await prisma.gscPageQueryMetric.createMany({
        data: [
          {
            projectId: userA.projectId,
            gscPropertyId: gscPropA.id,
            date: dateObj,
            pageUrl: "https://tenant-a.com/services",
            pageHash: sha256Hex("https://tenant-a.com/services"),
            query: "managed seo agency",
            queryHash: sha256Hex("managed seo agency"),
            clicks: 1,
            impressions: 12,
            ctr: 1 / 12,
            position: 4.0,
          },
          {
            projectId: userA.projectId,
            gscPropertyId: gscPropA.id,
            date: dateObj,
            pageUrl: "https://tenant-a.com/consulting",
            pageHash: sha256Hex("https://tenant-a.com/consulting"),
            query: "managed seo agency",
            queryHash: sha256Hex("managed seo agency"),
            clicks: 1,
            impressions: 10,
            ctr: 0.1,
            position: 5.0,
          },
        ],
      });

      await prisma.gscDailyQueryMetric.create({
        data: {
          projectId: userA.projectId,
          gscPropertyId: gscPropA.id,
          date: dateObj,
          query: "managed seo agency",
          queryHash: sha256Hex("managed seo agency"),
          clicks: 2,
          impressions: 22,
          ctr: 2 / 22,
          position: 4.4,
        },
      });

      await prisma.ga4LandingPageMetric.create({
        data: {
          projectId: userA.projectId,
          ga4PropertyId: ga4PropA.id,
          date: dateObj,
          landingPage: "/services",
          landingPageHash: sha256Hex("/services"),
          sessions: isCurrent ? 8 : 20,
          engagedSessions: isCurrent ? 2 : 12,
          engagementRate: isCurrent ? 0.25 : 0.6,
          keyEvents: isCurrent ? 0 : 1,
        },
      });
    }

    // Add 1 key event on another landing page in current period so conversion rule can fire
    await prisma.ga4LandingPageMetric.create({
      data: {
        projectId: userA.projectId,
        ga4PropertyId: ga4PropA.id,
        date: new Date(`${yesterday}T00:00:00.000Z`),
        landingPage: "/contact",
        landingPageHash: sha256Hex("/contact"),
        sessions: 20,
        engagedSessions: 15,
        engagementRate: 0.75,
        keyEvents: 3,
      },
    });

    // Run 1: 28d analysis
    const run1Res = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        userA.cookie,
        "10.0.5.10"
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );

    expect(run1Res.status).toBe(201);
    const run1Body = await run1Res.json();
    expect(run1Body.run.status).toBe("COMPLETED");
    expect(run1Body.run.thresholdsVersion).toBe(THRESHOLDS_VERSION);
    expect(run1Body.run.findingsCount).toBeGreaterThanOrEqual(4);

    const ruleIdsRun1 = new Set<string>(
      run1Body.findings.map((f: { ruleId: string }) => f.ruleId)
    );
    expect(ruleIdsRun1.has("PAGE_HIGH_IMPRESSIONS_LOW_CTR")).toBe(true);
    expect(ruleIdsRun1.has("QUERY_MULTI_PAGE_OVERLAP")).toBe(true);
    expect(ruleIdsRun1.has("PAGE_STRONG_VISIBILITY_WEAK_ENGAGEMENT")).toBe(true);
    expect(ruleIdsRun1.has("PAGE_ORGANIC_TRAFFIC_LOW_KEY_EVENTS")).toBe(true);
    expect(ruleIdsRun1.has("GSC_GA4_DIVERGENCE")).toBe(true);

    // Every persisted finding must preserve the 4-part epistemic fields
    for (const f of run1Body.findings) {
      expect(f.measuredFact.length).toBeGreaterThan(10);
      expect(f.calculatedObservation.length).toBeGreaterThan(10);
      expect(f.diagnosticHypothesis.length).toBeGreaterThan(10);
      expect(f.recommendedNextStep.length).toBeGreaterThan(10);
    }

    // Run 2: 7d analysis (verify historical run 1 is preserved!)
    const run2Res = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs`,
        "POST",
        { preset: "7d", compare: "previous_period" },
        userA.cookie,
        "10.0.5.10"
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(run2Res.status).toBe(201);

    // List runs
    const listRes = await analysisRunsGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs`,
        "GET",
        undefined,
        userA.cookie,
        "10.0.5.10"
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.runs).toHaveLength(2);

    // Filter detail by category
    const filteredRes = await analysisRunDetailGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs/${run1Body.run.id}?category=PAGE_OVERLAP`,
        "GET",
        undefined,
        userA.cookie,
        "10.0.5.10"
      ),
      {
        params: Promise.resolve({
          projectId: userA.projectId,
          runId: run1Body.run.id,
        }),
      }
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = await filteredRes.json();
    expect(filteredBody.findings).toHaveLength(1);
    expect(filteredBody.findings[0].ruleId).toBe("QUERY_MULTI_PAGE_OVERLAP");
    // Unfiltered severity counts remain intact on run summary
    expect(filteredBody.run.findingsCount).toBe(run1Body.run.findingsCount);

    // AuditLog check
    const audit = await prisma.auditLog.findFirst({
      where: {
        workspaceId: userA.workspaceId,
        action: "analysis.run_completed",
        entityId: run1Body.run.id,
      },
    });
    expect(audit).not.toBeNull();

    // Cross-tenant isolation: User B must get 403 on all endpoints for Project A
    const forbiddenPost = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        userB.cookie,
        "10.0.5.20"
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(forbiddenPost.status).toBe(403);

    const forbiddenList = await analysisRunsGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs`,
        "GET",
        undefined,
        userB.cookie,
        "10.0.5.20"
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(forbiddenList.status).toBe(403);

    const forbiddenDetail = await analysisRunDetailGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analysis/runs/${run1Body.run.id}`,
        "GET",
        undefined,
        userB.cookie,
        "10.0.5.20"
      ),
      {
        params: Promise.resolve({
          projectId: userA.projectId,
          runId: run1Body.run.id,
        }),
      }
    );
    expect(forbiddenDetail.status).toBe(403);

    // Project B with no GSC/GA4 properties runs gracefully and discloses limitations
    const emptyProjRunRes = await analysisRunsPost(
      jsonReq(
        `http://localhost:3000/api/projects/${userB.projectId}/analysis/runs`,
        "POST",
        { preset: "28d", compare: "previous_period" },
        userB.cookie,
        "10.0.5.20"
      ),
      { params: Promise.resolve({ projectId: userB.projectId }) }
    );
    expect(emptyProjRunRes.status).toBe(201);
    const emptyBody = await emptyProjRunRes.json();
    expect(emptyBody.run.status).toBe("COMPLETED");
    expect(emptyBody.run.findingsCount).toBe(0);
    expect(emptyBody.run.dataQualitySnapshot.coverage.notes.length).toBeGreaterThan(0);
  });
});
