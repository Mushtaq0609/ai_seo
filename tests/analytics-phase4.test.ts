import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { resolveDateRanges } from "@/lib/analytics/date-ranges";
import {
  computeCtr,
  computeDelta,
  computeEngagementRate,
  computeWeightedPosition,
  escapeCsvCell,
  normalizeUrlPath,
} from "@/lib/analytics/calculations";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { GET as overviewGet } from "@/app/api/projects/[projectId]/analytics/overview/route";
import { GET as queriesGet } from "@/app/api/projects/[projectId]/analytics/queries/route";
import { GET as pagesGet } from "@/app/api/projects/[projectId]/analytics/pages/route";
import { GET as countriesGet } from "@/app/api/projects/[projectId]/analytics/countries/route";
import { GET as devicesGet } from "@/app/api/projects/[projectId]/analytics/devices/route";
import { GET as exportGet } from "@/app/api/projects/[projectId]/analytics/export/route";

function jsonReq(url: string, method: string, body?: unknown, cookie?: string, ip = "10.0.4.1") {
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

describe("Phase 4: Analytics Calculations, Date Ranges, Joining & Endpoints", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("computes deterministic date presets and comparison windows", () => {
    const fixedNow = new Date("2026-03-15T10:00:00.000Z");

    const r7 = resolveDateRanges({ preset: "7d", compare: "previous_period", now: fixedNow });
    expect(r7.current).toEqual({ from: "2026-03-08", to: "2026-03-14", days: 7 });
    expect(r7.previous).toEqual({ from: "2026-03-01", to: "2026-03-07", days: 7 });

    const r28 = resolveDateRanges({ preset: "28d", compare: "previous_period", now: fixedNow });
    expect(r28.current).toEqual({ from: "2026-02-15", to: "2026-03-14", days: 28 });
    expect(r28.previous).toEqual({ from: "2026-01-18", to: "2026-02-14", days: 28 });

    const r90 = resolveDateRanges({ preset: "90d", compare: "previous_period", now: fixedNow });
    expect(r90.current.days).toBe(90);
    expect(r90.previous.days).toBe(90);

    const prevMonth = resolveDateRanges({
      preset: "prev_month",
      compare: "previous_period",
      now: fixedNow,
    });
    expect(prevMonth.current).toEqual({ from: "2026-02-01", to: "2026-02-28", days: 28 });
    expect(prevMonth.previous).toEqual({ from: "2026-01-04", to: "2026-01-31", days: 28 });

    const yoy = resolveDateRanges({
      preset: "custom",
      from: "2024-02-29",
      to: "2024-02-29",
      compare: "previous_year",
      now: fixedNow,
    });
    expect(yoy.previous).toEqual({ from: "2023-02-28", to: "2023-02-28", days: 1 });

    expect(() =>
      resolveDateRanges({ preset: "custom", from: "2026-03-10", to: "2026-03-01" })
    ).toThrow();
  });

  it("computes impression-weighted position, CTR, engagement rate, zero-denominator deltas, URL normalization, and CSV escaping", () => {
    // Weighted position: (1 * 900 + 10 * 100) / 1000 = 1.9 (NOT unweighted (1+10)/2 = 5.5)
    expect(computeWeightedPosition(1 * 900 + 10 * 100, 1000)).toBeCloseTo(1.9, 5);
    expect(computeCtr(50, 1000)).toBeCloseTo(0.05, 5);
    expect(computeCtr(0, 0)).toBe(0);
    expect(computeEngagementRate(75, 100)).toBeCloseTo(0.75, 5);

    const zeroToPositive = computeDelta(20, 0);
    expect(zeroToPositive.percentChange).toBeNull();
    expect(zeroToPositive.absoluteChange).toBe(20);

    const zeroToZero = computeDelta(0, 0);
    expect(zeroToZero.percentChange).toBe(0);

    expect(normalizeUrlPath("https://Example.com/Blog/Post/?utm_source=google#top")).toBe(
      "/blog/post"
    );
    expect(normalizeUrlPath("/blog/post/")).toBe("/blog/post");
    expect(normalizeUrlPath("https://example.com/")).toBe("/");
    expect(normalizeUrlPath("/search?b=2&a=1&gclid=xyz")).toBe("/search?a=1&b=2");

    expect(escapeCsvCell("=CMD('calc')")).toBe("'=CMD('calc')");
    expect(escapeCsvCell("+1+1")).toBe("'+1+1");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(escapeCsvCell('hello, "world"')).toBe('"hello, ""world"""');
  });

  it("aggregates seeded MySQL GSC+GA4 metrics accurately, supports search/sort/pagination/export, and enforces cross-tenant 403", async () => {
    const userA = await createUserAndProject("ana-a@example.com", "alpha-seo.com");
    const userB = await createUserAndProject("ana-b@example.com", "beta-seo.com");

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: userA.workspaceId,
        userId: userA.userId,
        googleEmail: "owner@alpha-seo.com",
        encryptedAccessToken: encryptSecret("acc"),
        encryptedRefreshToken: encryptSecret("ref"),
        scopes: "webmasters.readonly analytics.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: conn.id,
        siteUrl: "sc-domain:alpha-seo.com",
        siteUrlHash: sha256Hex("sc-domain:alpha-seo.com"),
        propertyType: "DOMAIN",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const ga4Prop = await prisma.ga4Property.create({
      data: {
        projectId: userA.projectId,
        googleConnectionId: conn.id,
        propertyId: "properties/777777",
        displayName: "Alpha GA4",
        isSelected: true,
      },
    });

    // Seed current window (2026-10-08 .. 2026-10-14) and previous window (2026-10-01 .. 2026-10-07)
    const dCurr1 = new Date("2026-10-08T00:00:00.000Z");
    const dCurr2 = new Date("2026-10-09T00:00:00.000Z");
    const dPrev1 = new Date("2026-10-01T00:00:00.000Z");

    await prisma.gscDailySiteMetric.createMany({
      data: [
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dCurr1,
          clicks: 90,
          impressions: 900,
          ctr: 0.1,
          position: 1.0,
        },
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dCurr2,
          clicks: 10,
          impressions: 100,
          ctr: 0.1,
          position: 10.0,
        },
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dPrev1,
          clicks: 50,
          impressions: 500,
          ctr: 0.1,
          position: 4.0,
        },
      ],
    });

    await prisma.gscDailyPageMetric.createMany({
      data: [
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dCurr1,
          pageUrl: "https://alpha-seo.com/Pricing/",
          pageHash: sha256Hex("https://alpha-seo.com/Pricing/"),
          clicks: 80,
          impressions: 800,
          ctr: 0.1,
          position: 2.0,
        },
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dCurr2,
          pageUrl: "https://alpha-seo.com/blog/guide",
          pageHash: sha256Hex("https://alpha-seo.com/blog/guide"),
          clicks: 20,
          impressions: 200,
          ctr: 0.1,
          position: 5.0,
        },
      ],
    });

    await prisma.gscDailyQueryMetric.createMany({
      data: [
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dCurr1,
          query: "alpha pricing",
          queryHash: sha256Hex("alpha pricing"),
          clicks: 60,
          impressions: 400,
          ctr: 0.15,
          position: 1.5,
        },
        {
          projectId: userA.projectId,
          gscPropertyId: gscProp.id,
          date: dCurr2,
          query: "=formula-attack-query",
          queryHash: sha256Hex("=formula-attack-query"),
          clicks: 10,
          impressions: 200,
          ctr: 0.05,
          position: 8.0,
        },
      ],
    });

    await prisma.gscPageQueryMetric.create({
      data: {
        projectId: userA.projectId,
        gscPropertyId: gscProp.id,
        date: dCurr1,
        pageUrl: "https://alpha-seo.com/Pricing/",
        pageHash: sha256Hex("https://alpha-seo.com/Pricing/"),
        query: "alpha pricing",
        queryHash: sha256Hex("alpha pricing"),
        clicks: 60,
        impressions: 400,
        ctr: 0.15,
        position: 1.5,
      },
    });

    await prisma.gscCountryDeviceMetric.create({
      data: {
        projectId: userA.projectId,
        gscPropertyId: gscProp.id,
        date: dCurr1,
        country: "usa",
        device: "DESKTOP",
        clicks: 90,
        impressions: 900,
        ctr: 0.1,
        position: 1.0,
      },
    });

    await prisma.ga4LandingPageMetric.createMany({
      data: [
        {
          projectId: userA.projectId,
          ga4PropertyId: ga4Prop.id,
          date: dCurr1,
          landingPage: "/pricing?utm_source=google",
          landingPageHash: sha256Hex("/pricing?utm_source=google"),
          sessions: 70,
          engagedSessions: 56,
          engagementRate: 0.8,
          keyEvents: 5,
        },
      ],
    });

    await prisma.ga4CountryDeviceMetric.create({
      data: {
        projectId: userA.projectId,
        ga4PropertyId: ga4Prop.id,
        date: dCurr1,
        country: "United States",
        deviceCategory: "desktop",
        sessions: 70,
        engagedSessions: 56,
        engagementRate: 0.8,
        keyEvents: 5,
      },
    });

    const qs = "preset=custom&from=2026-10-08&to=2026-10-14&compare=previous_period";

    // Cross-tenant 403 checks on all 6 endpoints
    for (const [fn, url] of [
      [overviewGet, `http://localhost:3000/api/projects/${userA.projectId}/analytics/overview?${qs}`],
      [queriesGet, `http://localhost:3000/api/projects/${userA.projectId}/analytics/queries?${qs}`],
      [pagesGet, `http://localhost:3000/api/projects/${userA.projectId}/analytics/pages?${qs}`],
      [countriesGet, `http://localhost:3000/api/projects/${userA.projectId}/analytics/countries?${qs}`],
      [devicesGet, `http://localhost:3000/api/projects/${userA.projectId}/analytics/devices?${qs}`],
      [exportGet, `http://localhost:3000/api/projects/${userA.projectId}/analytics/export?type=queries&${qs}`],
    ] as const) {
      const forbiddenRes = await fn(jsonReq(url, "GET", undefined, userB.cookie), {
        params: Promise.resolve({ projectId: userA.projectId }),
      });
      expect(forbiddenRes.status).toBe(403);
    }

    // Overview verification
    const ovRes = await overviewGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analytics/overview?${qs}`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(ovRes.status).toBe(200);
    const ov = await ovRes.json();
    expect(ov.gsc.clicks.current).toBe(100);
    expect(ov.gsc.clicks.previous).toBe(50);
    expect(ov.gsc.clicks.percentChange).toBeCloseTo(100, 2);
    expect(ov.gsc.impressions.current).toBe(1000);
    expect(ov.gsc.position.current).toBeCloseTo(1.9, 5);
    expect(ov.ga4.sessions.current).toBe(70);
    expect(ov.ga4.engagementRate.current).toBeCloseTo(0.8, 5);
    expect(ov.ga4.keyEvents.current).toBe(5);
    expect(ov.timeSeries).toHaveLength(2);

    // Queries search + top associated pages
    const qRes = await queriesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analytics/queries?${qs}&search=alpha&page=1&pageSize=10`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    const qData = await qRes.json();
    expect(qData.total).toBe(1);
    expect(qData.rows[0].query).toBe("alpha pricing");
    expect(qData.rows[0].topPages[0].normalizedPath).toBe("/pricing");

    // Pages GSC + GA4 joining on normalized path (/pricing)
    const pRes = await pagesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analytics/pages?${qs}&sort=clicks&dir=desc&page=1&pageSize=1`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    const pData = await pRes.json();
    expect(pData.total).toBe(2);
    expect(pData.rows).toHaveLength(1);
    expect(pData.rows[0].normalizedPath).toBe("/pricing");
    expect(pData.rows[0].gsc.clicks.current).toBe(80);
    expect(pData.rows[0].ga4.sessions.current).toBe(70);

    // Countries & Devices
    const cRes = await countriesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analytics/countries?${qs}`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    const cData = await cRes.json();
    expect(cData.gscCountries[0].country).toBe("usa");
    expect(cData.ga4Countries[0].country).toBe("United States");

    const dRes = await devicesGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analytics/devices?${qs}`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    const dData = await dRes.json();
    expect(dData.rows[0].device).toBe("DESKTOP");
    expect(dData.rows[0].gsc.clicks.current).toBe(90);
    expect(dData.rows[0].ga4.sessions.current).toBe(70);

    // CSV export formula-injection protection
    const csvRes = await exportGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userA.projectId}/analytics/export?type=queries&${qs}`,
        "GET",
        undefined,
        userA.cookie
      ),
      { params: Promise.resolve({ projectId: userA.projectId }) }
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain("'=formula-attack-query");
    expect(csvText).not.toMatch(/\r\n=formula-attack-query/);

    // Graceful partial response when project has neither GSC nor GA4
    const userBOverview = await overviewGet(
      jsonReq(
        `http://localhost:3000/api/projects/${userB.projectId}/analytics/overview?${qs}`,
        "GET",
        undefined,
        userB.cookie
      ),
      { params: Promise.resolve({ projectId: userB.projectId }) }
    );
    expect(userBOverview.status).toBe(200);
    const bOv = await userBOverview.json();
    expect(bOv.gsc).toBeNull();
    expect(bOv.ga4).toBeNull();
    expect(bOv.dataQuality.gscConnected).toBe(false);
    expect(bOv.dataQuality.ga4Connected).toBe(false);
  });
});
