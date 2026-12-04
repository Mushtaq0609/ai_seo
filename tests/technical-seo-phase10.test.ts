import dns from "node:dns/promises";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { encryptSecret, sha256Hex } from "@/lib/crypto";
import { classifyQueryMovement } from "@/lib/analytics/query-movements";
import {
  assertSafeTargetUrl,
  isBlockedIpAddress,
  safeFetchWithTimeout,
  SsrfBlockedError,
} from "@/lib/technical/ssrf";
import { parseHtmlPage, parseRobotsTxt, parseSitemapXml } from "@/lib/technical/parser";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as workspaceProjectsPost } from "@/app/api/workspaces/[workspaceId]/projects/route";
import { GET as queryMovementsGet } from "@/app/api/projects/[projectId]/analytics/query-movements/route";
import {
  GET as technicalAuditsGet,
  POST as technicalAuditsPost,
} from "@/app/api/projects/[projectId]/technical/audits/route";
import { GET as technicalAuditDetailGet } from "@/app/api/projects/[projectId]/technical/audits/[auditId]/route";

function buildReq(
  url: string,
  method: string,
  options?: { body?: unknown; cookie?: string; origin?: string; ip?: string }
) {
  const headers = new Headers({
    "x-forwarded-for": options?.ip ?? "10.0.10.1",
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

async function createUserProject(
  email: string,
  name: string,
  domain: string,
  ip: string
) {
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

describe("Phase 10 — Query Movements & Standalone Technical SEO Audit", () => {
  beforeEach(async () => {
    await resetTestDatabase();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("classifies Query Movements into Lost, Gained, and Needs Work, ignores noise < 50 impressions, and enforces 403 isolation", async () => {
    // Unit-level classification verification
    expect(
      classifyQueryMovement({
        query: "tiny noise query",
        currClicks: 1,
        currImpressions: 25,
        currWeightedPosSum: 125,
        prevClicks: 1,
        prevImpressions: 20,
        prevWeightedPosSum: 100,
      })
    ).toBeNull();

    expect(
      classifyQueryMovement({
        query: "vanished keyword",
        currClicks: 0,
        currImpressions: 0,
        currWeightedPosSum: 0,
        prevClicks: 18,
        prevImpressions: 220,
        prevWeightedPosSum: 1100,
      })?.bucket
    ).toBe("lost");

    expect(
      classifyQueryMovement({
        query: "brand new breakout keyword",
        currClicks: 24,
        currImpressions: 300,
        currWeightedPosSum: 900,
        prevClicks: 0,
        prevImpressions: 0,
        prevWeightedPosSum: 0,
      })?.bucket
    ).toBe("gained");

    expect(
      classifyQueryMovement({
        query: "striking low ctr keyword",
        currClicks: 1,
        currImpressions: 400,
        currWeightedPosSum: 2800, // pos 7.0 (lowCtrThreshold = 1.2%) -> CTR 0.25%
        prevClicks: 1,
        prevImpressions: 380,
        prevWeightedPosSum: 2660,
      })?.bucket
    ).toBe("needs_work");

    // End-to-end DB query + API test
    const tenantA = await createUserProject(
      "qm-a@example.com",
      "Tenant A",
      "qm-site.com",
      "10.0.10.2"
    );
    const tenantB = await createUserProject(
      "qm-b@example.com",
      "Tenant B",
      "other-site.com",
      "10.0.10.3"
    );

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: tenantA.workspaceId,
        userId: tenantA.userId,
        googleEmail: "qm@gmail.com",
        encryptedAccessToken: encryptSecret("acc"),
        encryptedRefreshToken: encryptSecret("ref"),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: tenantA.projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://qm-site.com/",
        siteUrlHash: sha256Hex("https://qm-site.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const today = new Date();
    const currDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 5));
    const prevDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - 35));

    await prisma.gscDailyQueryMetric.createMany({
      data: [
        // Lost query (had 240 impr prev, 10 impr curr)
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: prevDate,
          query: "lost seo checklist",
          queryHash: sha256Hex("lost seo checklist"),
          clicks: 25,
          impressions: 240,
          ctr: 25 / 240,
          position: 4.0,
        },
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: currDate,
          query: "lost seo checklist",
          queryHash: sha256Hex("lost seo checklist"),
          clicks: 1,
          impressions: 10,
          ctr: 0.1,
          position: 18.0,
        },
        // Gained query (0 prev, 320 impr curr)
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: currDate,
          query: "gained ai seo guide",
          queryHash: sha256Hex("gained ai seo guide"),
          clicks: 42,
          impressions: 320,
          ctr: 42 / 320,
          position: 2.5,
        },
        // Needs work (pos 7.0, 400 impr, 0.25% CTR)
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: prevDate,
          query: "technical audit tool",
          queryHash: sha256Hex("technical audit tool"),
          clicks: 1,
          impressions: 350,
          ctr: 1 / 350,
          position: 6.8,
        },
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: currDate,
          query: "technical audit tool",
          queryHash: sha256Hex("technical audit tool"),
          clicks: 1,
          impressions: 400,
          ctr: 1 / 400,
          position: 7.0,
        },
        // Low-impression noise (< 50) -> ignored
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: currDate,
          query: "tiny ignored phrase",
          queryHash: sha256Hex("tiny ignored phrase"),
          clicks: 0,
          impressions: 15,
          ctr: 0,
          position: 9.0,
        },
      ],
    });

    await prisma.gscPageQueryMetric.create({
      data: {
        projectId: tenantA.projectId,
        gscPropertyId: gscProp.id,
        date: currDate,
        pageUrl: "https://qm-site.com/guides/ai-seo",
        pageHash: sha256Hex("https://qm-site.com/guides/ai-seo"),
        query: "gained ai seo guide",
        queryHash: sha256Hex("gained ai seo guide"),
        clicks: 42,
        impressions: 320,
        ctr: 42 / 320,
        position: 2.5,
      },
    });

    const allRes = await queryMovementsGet(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analytics/query-movements?preset=28d&compare=previous_period`,
        "GET",
        { cookie: tenantA.cookie }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId }) }
    );
    expect(allRes.status).toBe(200);
    const allBody = await allRes.json();
    expect(allBody.counts).toEqual({
      all: 3,
      lost: 1,
      gained: 1,
      needsWork: 1,
    });
    expect(
      allBody.rows.find((r: { query: string }) => r.query === "tiny ignored phrase")
    ).toBeUndefined();

    const gainedRes = await queryMovementsGet(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analytics/query-movements?preset=28d&bucket=gained`,
        "GET",
        { cookie: tenantA.cookie }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId }) }
    );
    const gainedBody = await gainedRes.json();
    expect(gainedBody.rows).toHaveLength(1);
    expect(gainedBody.rows[0].query).toBe("gained ai seo guide");
    expect(gainedBody.rows[0].topPages[0].normalizedPath).toBe("/guides/ai-seo");

    // Cross-tenant 403
    const forbiddenRes = await queryMovementsGet(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/analytics/query-movements?preset=28d`,
        "GET",
        { cookie: tenantB.cookie }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId }) }
    );
    expect(forbiddenRes.status).toBe(403);
  });

  it("blocks private/loopback/link-local IPs, domain mismatches, and SSRF redirect hops", async () => {
    for (const blockedIp of [
      "127.0.0.1",
      "127.10.20.30",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "::1",
      "::ffff:127.0.0.1",
      "fc00::1",
      "fe80::1",
    ]) {
      expect(isBlockedIpAddress(blockedIp), `Expected IP ${blockedIp} to be blocked`).toBe(true);
    }
    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);

    const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];
    const privateDns = async () => [{ address: "169.254.169.254", family: 4 }];

    await expect(
      assertSafeTargetUrl("http://127.0.0.1/admin", "example.com", { dnsLookup: publicDns })
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeTargetUrl("https://evil.com/page", "example.com", { dnsLookup: publicDns })
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeTargetUrl("file:///etc/passwd", "example.com", { dnsLookup: publicDns })
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeTargetUrl("https://example.com:8080/internal", "example.com", {
        dnsLookup: publicDns,
      })
    ).rejects.toThrow(SsrfBlockedError);
    await expect(
      assertSafeTargetUrl("https://example.com/", "example.com", { dnsLookup: privateDns })
    ).rejects.toThrow(SsrfBlockedError);

    const safe = await assertSafeTargetUrl("https://www.example.com/pricing", "example.com", {
      dnsLookup: publicDns,
    });
    expect(safe.hostname).toBe("www.example.com");

    // Redirect to metadata IP must be blocked before following redirect
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        })
      )
    );

    await expect(
      safeFetchWithTimeout("https://example.com/", "example.com", { dnsLookup: publicDns })
    ).rejects.toThrow(SsrfBlockedError);
  });

  it("parses robots.txt, sitemapindex, HTML on-page elements, duplicate titles/meta, GSC reconciliation, and enforces 403 isolation", async () => {
    // Unit-check parser functions
    const robots = parseRobotsTxt(
      "User-agent: *\nDisallow: /private\nSitemap: https://audit-site.com/sitemap-index.xml\n"
    );
    expect(robots.blocksAll).toBe(false);
    expect(robots.sitemaps).toEqual(["https://audit-site.com/sitemap-index.xml"]);

    const smIndex = parseSitemapXml(
      `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://audit-site.com/sitemap-pages.xml</loc></sitemap></sitemapindex>`
    );
    expect(smIndex.kind).toBe("index");
    expect(smIndex.childSitemaps).toEqual(["https://audit-site.com/sitemap-pages.xml"]);

    const parsedHtml = parseHtmlPage(
      `<html><head><title>Healthy Home Page Title For Search</title><meta name="description" content="This is a clean and descriptive meta description exceeding seventy characters cleanly for SEO."/><link rel="canonical" href="https://audit-site.com/"/><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization"}</script></head><body><h1>Welcome Home</h1><h2>Features</h2><img src="/a.png" alt="Hero"/> <img src="/b.png"/><a href="/pricing">Pricing</a></body></html>`,
      "https://audit-site.com/",
      "audit-site.com"
    );
    expect(parsedHtml.h1Count).toBe(1);
    expect(parsedHtml.h2Count).toBe(1);
    expect(parsedHtml.totalImages).toBe(2);
    expect(parsedHtml.missingAltImages).toBe(1);
    expect(parsedHtml.internalLinksCount).toBe(1);
    expect(parsedHtml.schemaTypes).toEqual(["Organization"]);

    // End-to-end Technical Audit test with mocked DNS + fetch
    vi.spyOn(dns, "lookup").mockResolvedValue([
      { address: "93.184.216.34", family: 4 },
    ] as never);

    const sharedDuplicateTitle = "Duplicate SEO Page Title Between Two Pages Here";
    const sharedDuplicateMeta =
      "Shared duplicate meta description that exceeds seventy characters in length so it passes length checks cleanly.";

    const mockResponses: Record<string, { status: number; body: string }> = {
      "https://audit-site.com/robots.txt": {
        status: 200,
        body: "User-agent: *\nAllow: /\nSitemap: https://audit-site.com/sitemap-index.xml\n",
      },
      "https://audit-site.com/sitemap-index.xml": {
        status: 200,
        body: `<?xml version="1.0" encoding="UTF-8"?><sitemapindex><sitemap><loc>https://audit-site.com/sitemap-pages.xml</loc></sitemap></sitemapindex>`,
      },
      "https://audit-site.com/sitemap-pages.xml": {
        status: 200,
        body: `<?xml version="1.0" encoding="UTF-8"?><urlset><url><loc>https://audit-site.com/</loc></url><url><loc>https://audit-site.com/pricing</loc></url><url><loc>https://audit-site.com/unindexed-page</loc></url></urlset>`,
      },
      "https://audit-site.com": {
        status: 200,
        body: `<html><head><title>Healthy Homepage Title For Audit Site</title><meta name="description" content="Unique homepage meta description well above seventy characters for full technical validation."/><link rel="canonical" href="https://audit-site.com/"/><script type="application/ld+json">{"@type":["WebSite","Organization"]}</script></head><body><h1>Audit Site Home</h1><h2>Section</h2><img src="/logo.png" alt="Logo"/><a href="/pricing">Pricing</a></body></html>`,
      },
      "https://audit-site.com/": {
        status: 200,
        body: `<html><head><title>Healthy Homepage Title For Audit Site</title><meta name="description" content="Unique homepage meta description well above seventy characters for full technical validation."/><link rel="canonical" href="https://audit-site.com/"/><script type="application/ld+json">{"@type":["WebSite","Organization"]}</script></head><body><h1>Audit Site Home</h1><h2>Section</h2><img src="/logo.png" alt="Logo"/><a href="/pricing">Pricing</a></body></html>`,
      },
      "https://audit-site.com/pricing": {
        status: 200,
        body: `<html><head><title>${sharedDuplicateTitle}</title><meta name="description" content="${sharedDuplicateMeta}"/><link rel="canonical" href="https://audit-site.com/different-canonical"/></head><body><h1>Pricing</h1><img src="/plan.png"/></body></html>`,
      },
      "https://audit-site.com/unindexed-page": {
        status: 200,
        body: `<html><head><title>${sharedDuplicateTitle}</title><meta name="description" content="${sharedDuplicateMeta}"/><meta name="robots" content="noindex, follow"/><link rel="canonical" href="https://audit-site.com/unindexed-page"/></head><body><h1>Unindexed Page</h1></body></html>`,
      },
      "https://audit-site.com/broken": {
        status: 404,
        body: "Not Found",
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const key = String(input);
        const match = mockResponses[key];
        if (!match) return new Response("Not Found", { status: 404 });
        return new Response(match.body, {
          status: match.status,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      })
    );

    const tenantA = await createUserProject(
      "tech-a@example.com",
      "Tech A",
      "audit-site.com",
      "10.0.10.20"
    );
    const tenantB = await createUserProject(
      "tech-b@example.com",
      "Tech B",
      "other.com",
      "10.0.10.21"
    );

    const conn = await prisma.googleConnection.create({
      data: {
        workspaceId: tenantA.workspaceId,
        userId: tenantA.userId,
        googleEmail: "tech@gmail.com",
        encryptedAccessToken: encryptSecret("acc"),
        encryptedRefreshToken: encryptSecret("ref"),
        scopes: "https://www.googleapis.com/auth/webmasters.readonly",
        status: "ACTIVE",
      },
    });

    const gscProp = await prisma.gscProperty.create({
      data: {
        projectId: tenantA.projectId,
        googleConnectionId: conn.id,
        siteUrl: "https://audit-site.com/",
        siteUrlHash: sha256Hex("https://audit-site.com/"),
        propertyType: "URL_PREFIX",
        permissionLevel: "siteOwner",
        isSelected: true,
      },
    });

    const day = new Date("2026-10-15T00:00:00.000Z");
    await prisma.gscDailyPageMetric.createMany({
      data: [
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: day,
          pageUrl: "https://audit-site.com/",
          pageHash: sha256Hex("https://audit-site.com/"),
          clicks: 100,
          impressions: 1200,
          ctr: 100 / 1200,
          position: 3.1,
        },
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: day,
          pageUrl: "https://audit-site.com/pricing",
          pageHash: sha256Hex("https://audit-site.com/pricing"),
          clicks: 40,
          impressions: 500,
          ctr: 0.08,
          position: 4.5,
        },
        {
          projectId: tenantA.projectId,
          gscPropertyId: gscProp.id,
          date: day,
          pageUrl: "https://audit-site.com/broken",
          pageHash: sha256Hex("https://audit-site.com/broken"),
          clicks: 5,
          impressions: 120,
          ctr: 5 / 120,
          position: 9.0,
        },
      ],
    });

    // Cross-origin CSRF rejected
    const csrfBlocked = await technicalAuditsPost(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits`,
        "POST",
        { cookie: tenantA.cookie, origin: "https://evil.example" }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId }) }
    );
    expect(csrfBlocked.status).toBe(403);

    // Run Technical Audit
    const postRes = await technicalAuditsPost(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits`,
        "POST",
        { cookie: tenantA.cookie }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId }) }
    );
    expect(postRes.status).toBe(201);
    const { audit } = await postRes.json();

    expect(audit.pagesChecked).toBe(4);
    expect(audit.robotsTxtFound).toBe(true);
    expect(audit.sitemapFound).toBe(true);
    expect(audit.sitemapUrlCount).toBe(3);
    // /unindexed-page is in sitemap but has 0 GSC impressions
    expect(audit.sitemapGscZeroCount).toBe(1);
    expect(audit.sitemapOrphanSample).toEqual(["https://audit-site.com/unindexed-page"]);

    // Critical issues: /broken (404), /pricing (canonical mismatch), /unindexed-page (noindex)
    expect(audit.criticalIssuesCount).toBe(3);

    const homePage = audit.pages.find((p: { normalizedPath: string }) => p.normalizedPath === "/");
    const pricingPage = audit.pages.find((p: { normalizedPath: string }) => p.normalizedPath === "/pricing");
    const unindexedPage = audit.pages.find((p: { normalizedPath: string }) => p.normalizedPath === "/unindexed-page");
    const brokenPage = audit.pages.find((p: { normalizedPath: string }) => p.normalizedPath === "/broken");

    expect(homePage.schemaTypes).toEqual(["WebSite", "Organization"]);
    expect(homePage.criticalCount).toBe(0);

    expect(brokenPage.httpStatus).toBe(404);
    expect(brokenPage.issues.some((i: { code: string }) => i.code === "HTTP_ERROR")).toBe(true);

    expect(pricingPage.missingAltImages).toBe(1);
    expect(pricingPage.issues.some((i: { code: string }) => i.code === "CANONICAL_MISMATCH")).toBe(true);
    expect(pricingPage.issues.some((i: { code: string }) => i.code === "IMAGES_MISSING_ALT")).toBe(true);
    expect(pricingPage.issues.some((i: { code: string }) => i.code === "TITLE_DUPLICATE")).toBe(true);
    expect(pricingPage.issues.some((i: { code: string }) => i.code === "META_DESC_DUPLICATE")).toBe(true);

    expect(unindexedPage.isNoindex).toBe(true);
    expect(unindexedPage.issues.some((i: { code: string }) => i.code === "NOINDEX")).toBe(true);
    expect(unindexedPage.issues.some((i: { code: string }) => i.code === "TITLE_DUPLICATE")).toBe(true);

    // List & Detail GET endpoints work and enforce 403 isolation
    const listRes = await technicalAuditsGet(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits`,
        "GET",
        { cookie: tenantA.cookie }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId }) }
    );
    expect(listRes.status).toBe(200);

    const detailRes = await technicalAuditDetailGet(
      buildReq(
        `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits/${audit.id}`,
        "GET",
        { cookie: tenantA.cookie }
      ),
      { params: Promise.resolve({ projectId: tenantA.projectId, auditId: audit.id }) }
    );
    expect(detailRes.status).toBe(200);

    expect(
      (
        await technicalAuditsPost(
          buildReq(
            `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits`,
            "POST",
            { cookie: tenantB.cookie }
          ),
          { params: Promise.resolve({ projectId: tenantA.projectId }) }
        )
      ).status
    ).toBe(403);

    expect(
      (
        await technicalAuditsGet(
          buildReq(
            `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits`,
            "GET",
            { cookie: tenantB.cookie }
          ),
          { params: Promise.resolve({ projectId: tenantA.projectId }) }
        )
      ).status
    ).toBe(403);

    expect(
      (
        await technicalAuditDetailGet(
          buildReq(
            `http://localhost:3000/api/projects/${tenantA.projectId}/technical/audits/${audit.id}`,
            "GET",
            { cookie: tenantB.cookie }
          ),
          { params: Promise.resolve({ projectId: tenantA.projectId, auditId: audit.id }) }
        )
      ).status
    ).toBe(403);
  });
});
