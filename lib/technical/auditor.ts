import { Prisma, type PrismaClient } from "@prisma/client";
import { AuthError } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { normalizeUrlPath } from "@/lib/analytics/calculations";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { requireProjectAccess } from "@/lib/rbac";
import {
  parseHtmlPage,
  parseRobotsTxt,
  parseSitemapXml,
} from "@/lib/technical/parser";
import {
  AUDIT_FETCH_TIMEOUT_MS,
  matchesProjectDomain,
  safeFetchWithTimeout,
  type DnsLookupFn,
} from "@/lib/technical/ssrf";

export const MAX_AUDIT_URLS = 25;
export const MAX_SITEMAP_INDEX_CHILDREN = 5;
export const MAX_SITEMAP_URLS_COLLECTED = 500;
export const TITLE_MIN_LEN = 30;
export const TITLE_MAX_LEN = 60;
export const META_DESC_MIN_LEN = 70;
export const META_DESC_MAX_LEN = 160;

export interface TechnicalPageIssue {
  code: string;
  severity: "critical" | "warning";
  label: string;
  detail: string;
}

export interface AuditedPageDraft {
  url: string;
  finalUrl: string | null;
  normalizedPath: string;
  httpStatus: number | null;
  redirectCount: number;
  fetchError: string | null;
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  canonicalUrl: string | null;
  metaRobots: string | null;
  isNoindex: boolean;
  h1Count: number;
  h1Text: string | null;
  h2Count: number;
  wordCount: number;
  totalImages: number;
  missingAltImages: number;
  internalLinksCount: number;
  schemaTypes: string[];
  issues: TechnicalPageIssue[];
  criticalCount: number;
  warningCount: number;
}

function toNum(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "bigint") return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function normalizeCandidateUrl(raw: string, origin: string, projectDomain: string): string | null {
  try {
    const resolved = /^https?:\/\//i.test(raw) ? new URL(raw) : new URL(raw, origin);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    if (!matchesProjectDomain(resolved.hostname, projectDomain)) return null;
    resolved.hash = "";
    return resolved.toString();
  } catch {
    return null;
  }
}

function evaluateSinglePageIssues(
  page: Omit<AuditedPageDraft, "issues" | "criticalCount" | "warningCount">
): TechnicalPageIssue[] {
  const issues: TechnicalPageIssue[] = [];

  if (page.fetchError) {
    issues.push({
      code: "FETCH_FAILED",
      severity: "critical",
      label: "Could not load page",
      detail: page.fetchError,
    });
    return issues;
  }

  if (page.httpStatus !== null && page.httpStatus >= 400) {
    issues.push({
      code: "HTTP_ERROR",
      severity: "critical",
      label: `HTTP ${page.httpStatus} error`,
      detail: `Page returned HTTP status ${page.httpStatus}.`,
    });
    return issues;
  }

  if (page.isNoindex) {
    issues.push({
      code: "NOINDEX",
      severity: "critical",
      label: "Blocked from indexing (noindex)",
      detail: `Meta robots directive (${page.metaRobots ?? "noindex"}) tells search engines not to index this page.`,
    });
  }

  if (!page.canonicalUrl) {
    issues.push({
      code: "CANONICAL_MISSING",
      severity: "critical",
      label: "Missing canonical tag",
      detail: "No <link rel=\"canonical\"> tag was found on this page.",
    });
  } else {
    const targetForCompare = page.finalUrl ?? page.url;
    const expectedPath = normalizeUrlPath(targetForCompare);
    const canonicalPath = normalizeUrlPath(page.canonicalUrl);
    if (expectedPath !== canonicalPath) {
      issues.push({
        code: "CANONICAL_MISMATCH",
        severity: "critical",
        label: "Canonical points elsewhere",
        detail: `Canonical URL points to ${page.canonicalUrl} instead of ${targetForCompare}.`,
      });
    }
  }

  if (page.redirectCount > 1) {
    issues.push({
      code: "REDIRECT_CHAIN",
      severity: "warning",
      label: `${page.redirectCount} redirects before loading`,
      detail: "Update internal links to point directly to the final URL.",
    });
  }

  if (!page.title) {
    issues.push({
      code: "TITLE_MISSING",
      severity: "warning",
      label: "Missing page title",
      detail: "Add a unique, descriptive <title> tag between 30 and 60 characters.",
    });
  } else if (page.titleLength < TITLE_MIN_LEN) {
    issues.push({
      code: "TITLE_TOO_SHORT",
      severity: "warning",
      label: "Title too short",
      detail: `Title is ${page.titleLength} characters (recommended ${TITLE_MIN_LEN}–${TITLE_MAX_LEN}).`,
    });
  } else if (page.titleLength > TITLE_MAX_LEN) {
    issues.push({
      code: "TITLE_TOO_LONG",
      severity: "warning",
      label: "Title may truncate in Google",
      detail: `Title is ${page.titleLength} characters (recommended ${TITLE_MIN_LEN}–${TITLE_MAX_LEN}).`,
    });
  }

  if (!page.metaDescription) {
    issues.push({
      code: "META_DESC_MISSING",
      severity: "warning",
      label: "Missing meta description",
      detail: "Add a clear meta description between 70 and 160 characters.",
    });
  } else if (page.metaDescriptionLength < META_DESC_MIN_LEN) {
    issues.push({
      code: "META_DESC_TOO_SHORT",
      severity: "warning",
      label: "Meta description too short",
      detail: `Meta description is ${page.metaDescriptionLength} characters (recommended ${META_DESC_MIN_LEN}–${META_DESC_MAX_LEN}).`,
    });
  } else if (page.metaDescriptionLength > META_DESC_MAX_LEN) {
    issues.push({
      code: "META_DESC_TOO_LONG",
      severity: "warning",
      label: "Meta description too long",
      detail: `Meta description is ${page.metaDescriptionLength} characters (recommended ${META_DESC_MIN_LEN}–${META_DESC_MAX_LEN}).`,
    });
  }

  if (page.h1Count === 0) {
    issues.push({
      code: "H1_MISSING",
      severity: "warning",
      label: "Missing H1 heading",
      detail: "Add one clear H1 heading describing the page topic.",
    });
  } else if (page.h1Count > 1) {
    issues.push({
      code: "H1_MULTIPLE",
      severity: "warning",
      label: `Multiple H1 headings (${page.h1Count})`,
      detail: "Use a single primary H1 heading and H2–H3 subheadings.",
    });
  }

  if (page.missingAltImages > 0) {
    issues.push({
      code: "IMAGES_MISSING_ALT",
      severity: "warning",
      label: `${page.missingAltImages} image(s) missing alt text`,
      detail: `${page.missingAltImages} of ${page.totalImages} images have missing or empty alt attributes.`,
    });
  }

  return issues;
}

export function applyDuplicateTagDetection(pages: AuditedPageDraft[]): AuditedPageDraft[] {
  const titleCounts = new Map<string, number>();
  const descCounts = new Map<string, number>();

  for (const p of pages) {
    if (p.fetchError || (p.httpStatus !== null && p.httpStatus >= 400)) continue;
    if (p.title) {
      const key = p.title.trim().toLowerCase();
      titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
    }
    if (p.metaDescription) {
      const key = p.metaDescription.trim().toLowerCase();
      descCounts.set(key, (descCounts.get(key) ?? 0) + 1);
    }
  }

  return pages.map((p) => {
    const nextIssues = [...p.issues];
    if (!p.fetchError && (p.httpStatus === null || p.httpStatus < 400)) {
      if (p.title) {
        const dupTitleCount = titleCounts.get(p.title.trim().toLowerCase()) ?? 0;
        if (dupTitleCount > 1) {
          nextIssues.push({
            code: "TITLE_DUPLICATE",
            severity: "warning",
            label: "Duplicate page title",
            detail: `Exact title matches ${dupTitleCount - 1} other audited page(s).`,
          });
        }
      }
      if (p.metaDescription) {
        const dupDescCount = descCounts.get(p.metaDescription.trim().toLowerCase()) ?? 0;
        if (dupDescCount > 1) {
          nextIssues.push({
            code: "META_DESC_DUPLICATE",
            severity: "warning",
            label: "Duplicate meta description",
            detail: `Exact meta description matches ${dupDescCount - 1} other audited page(s).`,
          });
        }
      }
    }

    const criticalCount = nextIssues.filter((i) => i.severity === "critical").length;
    const warningCount = nextIssues.filter((i) => i.severity === "warning").length;

    return {
      ...p,
      issues: nextIssues,
      criticalCount,
      warningCount,
    };
  });
}

async function auditSingleUrl(
  url: string,
  projectDomain: string,
  dnsLookup?: DnsLookupFn
): Promise<AuditedPageDraft> {
  const normalizedPath = normalizeUrlPath(url);
  try {
    const res = await safeFetchWithTimeout(url, projectDomain, {
      timeoutMs: AUDIT_FETCH_TIMEOUT_MS,
      dnsLookup,
    });

    if (res.status >= 400) {
      const base = {
        url,
        finalUrl: res.finalUrl,
        normalizedPath,
        httpStatus: res.status,
        redirectCount: res.redirectCount,
        fetchError: null,
        title: null,
        titleLength: 0,
        metaDescription: null,
        metaDescriptionLength: 0,
        canonicalUrl: null,
        metaRobots: null,
        isNoindex: false,
        h1Count: 0,
        h1Text: null,
        h2Count: 0,
        wordCount: 0,
        totalImages: 0,
        missingAltImages: 0,
        internalLinksCount: 0,
        schemaTypes: [],
      };
      const issues = evaluateSinglePageIssues(base);
      return {
        ...base,
        issues,
        criticalCount: issues.filter((i) => i.severity === "critical").length,
        warningCount: issues.filter((i) => i.severity === "warning").length,
      };
    }

    const parsed = parseHtmlPage(res.bodyText, res.finalUrl, projectDomain);
    const base = {
      url,
      finalUrl: res.finalUrl,
      normalizedPath,
      httpStatus: res.status,
      redirectCount: res.redirectCount,
      fetchError: null,
      ...parsed,
    };
    const issues = evaluateSinglePageIssues(base);
    return {
      ...base,
      issues,
      criticalCount: issues.filter((i) => i.severity === "critical").length,
      warningCount: issues.filter((i) => i.severity === "warning").length,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message.slice(0, 480) : "Request failed or timed out";
    const base = {
      url,
      finalUrl: null,
      normalizedPath,
      httpStatus: null,
      redirectCount: 0,
      fetchError: message,
      title: null,
      titleLength: 0,
      metaDescription: null,
      metaDescriptionLength: 0,
      canonicalUrl: null,
      metaRobots: null,
      isNoindex: false,
      h1Count: 0,
      h1Text: null,
      h2Count: 0,
      wordCount: 0,
      totalImages: 0,
      missingAltImages: 0,
      internalLinksCount: 0,
      schemaTypes: [],
    };
    const issues = evaluateSinglePageIssues(base);
    return {
      ...base,
      issues,
      criticalCount: issues.filter((i) => i.severity === "critical").length,
      warningCount: issues.filter((i) => i.severity === "warning").length,
    };
  }
}

export async function runTechnicalAudit(
  userId: string,
  projectId: string,
  options?: {
    maxUrls?: number;
    dnsLookup?: DnsLookupFn;
    ipAddress?: string;
  },
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const maxUrls = Math.min(MAX_AUDIT_URLS, Math.max(1, options?.maxUrls ?? MAX_AUDIT_URLS));
  const dnsLookup = options?.dnsLookup;

  const baseParsed = new URL(project.websiteUrl);
  const origin = baseParsed.origin;

  // 1. Inspect robots.txt
  let robotsTxtFound = false;
  let robotsStatus: number | null = null;
  let robotsBlocksAll = false;
  let robotsSitemaps: string[] = [];

  try {
    const robotsRes = await safeFetchWithTimeout(`${origin}/robots.txt`, project.websiteDomain, {
      timeoutMs: AUDIT_FETCH_TIMEOUT_MS,
      dnsLookup,
    });
    robotsStatus = robotsRes.status;
    if (robotsRes.status === 200) {
      robotsTxtFound = true;
      const parsedRobots = parseRobotsTxt(robotsRes.bodyText);
      robotsBlocksAll = parsedRobots.blocksAll;
      robotsSitemaps = parsedRobots.sitemaps.filter((s) => {
        try {
          return matchesProjectDomain(new URL(s).hostname, project.websiteDomain);
        } catch {
          return false;
        }
      });
    }
  } catch {
    // Non-fatal: record missing/unreachable robots.txt
  }

  // 2. Inspect sitemap.xml (or sitemap advertised in robots.txt) + <sitemapindex>
  const primarySitemapCandidates = Array.from(
    new Set([...robotsSitemaps, `${origin}/sitemap.xml`])
  );
  let sitemapFound = false;
  let sitemapUrlUsed: string | null = null;
  const collectedSitemapUrls: string[] = [];

  for (const candidate of primarySitemapCandidates) {
    try {
      const smRes = await safeFetchWithTimeout(candidate, project.websiteDomain, {
        timeoutMs: AUDIT_FETCH_TIMEOUT_MS,
        dnsLookup,
      });
      if (smRes.status !== 200) continue;

      const parsedSm = parseSitemapXml(smRes.bodyText);
      if (parsedSm.kind === "urlset") {
        sitemapFound = true;
        sitemapUrlUsed = smRes.finalUrl;
        for (const u of parsedSm.urls) {
          if (collectedSitemapUrls.length >= MAX_SITEMAP_URLS_COLLECTED) break;
          const clean = normalizeCandidateUrl(u, origin, project.websiteDomain);
          if (clean && !collectedSitemapUrls.includes(clean)) {
            collectedSitemapUrls.push(clean);
          }
        }
        break;
      }

      if (parsedSm.kind === "index") {
        sitemapFound = true;
        sitemapUrlUsed = smRes.finalUrl;
        for (const childUrl of parsedSm.childSitemaps.slice(0, MAX_SITEMAP_INDEX_CHILDREN)) {
          if (collectedSitemapUrls.length >= MAX_SITEMAP_URLS_COLLECTED) break;
          try {
            const childRes = await safeFetchWithTimeout(childUrl, project.websiteDomain, {
              timeoutMs: AUDIT_FETCH_TIMEOUT_MS,
              dnsLookup,
            });
            if (childRes.status !== 200) continue;
            const childParsed = parseSitemapXml(childRes.bodyText);
            for (const u of childParsed.urls) {
              if (collectedSitemapUrls.length >= MAX_SITEMAP_URLS_COLLECTED) break;
              const clean = normalizeCandidateUrl(u, origin, project.websiteDomain);
              if (clean && !collectedSitemapUrls.includes(clean)) {
                collectedSitemapUrls.push(clean);
              }
            }
          } catch {
            // Skip unreadable child sitemap
          }
        }
        break;
      }
    } catch {
      // Try next sitemap candidate
    }
  }

  // 3. Reconcile sitemap URLs with stored GSC page metrics + gather priority URLs
  type GscPageSum = { pageUrl: string; totalImpr: unknown };
  type Ga4PageSum = { landingPage: string; totalSessions: unknown };

  const [gscPages, ga4Pages] = await Promise.all([
    client.$queryRaw<GscPageSum[]>(Prisma.sql`
      SELECT MAX(page_url) AS pageUrl, SUM(impressions) AS totalImpr
      FROM gsc_daily_page_metrics
      WHERE project_id = ${projectId}
      GROUP BY page_hash
      ORDER BY totalImpr DESC
      LIMIT 500
    `),
    client.$queryRaw<Ga4PageSum[]>(Prisma.sql`
      SELECT MAX(landing_page) AS landingPage, SUM(sessions) AS totalSessions
      FROM ga4_landing_page_metrics
      WHERE project_id = ${projectId}
      GROUP BY landing_page_hash
      ORDER BY totalSessions DESC
      LIMIT 100
    `),
  ]);

  const gscImpressionsByPath = new Map<string, number>();
  for (const row of gscPages) {
    const norm = normalizeUrlPath(row.pageUrl);
    const impr = toNum(row.totalImpr);
    gscImpressionsByPath.set(norm, (gscImpressionsByPath.get(norm) ?? 0) + impr);
  }

  const sitemapOrphans: string[] = [];
  for (const smUrl of collectedSitemapUrls) {
    const norm = normalizeUrlPath(smUrl);
    if ((gscImpressionsByPath.get(norm) ?? 0) === 0) {
      sitemapOrphans.push(smUrl);
    }
  }

  // Build deduplicated target URL list capped at MAX_AUDIT_URLS (25)
  const targetUrls: string[] = [];
  const seenTargetPaths = new Set<string>();

  const addCandidate = (raw: string) => {
    if (targetUrls.length >= maxUrls) return;
    const normalizedUrl = normalizeCandidateUrl(raw, origin, project.websiteDomain);
    if (!normalizedUrl) return;
    const normPath = normalizeUrlPath(normalizedUrl);
    if (seenTargetPaths.has(normPath)) return;
    seenTargetPaths.add(normPath);
    targetUrls.push(normalizedUrl);
  };

  addCandidate(project.websiteUrl);
  for (const gsc of gscPages) addCandidate(gsc.pageUrl);
  for (const ga4 of ga4Pages) addCandidate(ga4.landingPage);
  for (const sm of collectedSitemapUrls) addCandidate(sm);

  // 4. Audit URLs in bounded concurrency batches of 3
  const drafts: AuditedPageDraft[] = [];
  for (let i = 0; i < targetUrls.length; i += 3) {
    const batch = targetUrls.slice(i, i + 3);
    const batchResults = await Promise.all(
      batch.map((u) => auditSingleUrl(u, project.websiteDomain, dnsLookup))
    );
    drafts.push(...batchResults);
  }

  // 5. Cross-page duplicate title & meta description detection
  const finalizedPages = applyDuplicateTagDetection(drafts);

  const criticalIssuesCount = finalizedPages.reduce((acc, p) => acc + p.criticalCount, 0);
  const warningsCount = finalizedPages.reduce((acc, p) => acc + p.warningCount, 0);
  const completedAt = new Date();

  const summarySnapshot = {
    brokenPages: finalizedPages.filter(
      (p) => p.fetchError !== null || (p.httpStatus !== null && p.httpStatus >= 400)
    ).length,
    noindexPages: finalizedPages.filter((p) => p.isNoindex).length,
    canonicalIssues: finalizedPages.filter((p) =>
      p.issues.some((i) => i.code === "CANONICAL_MISSING" || i.code === "CANONICAL_MISMATCH")
    ).length,
    missingTitles: finalizedPages.filter((p) =>
      p.issues.some((i) => i.code === "TITLE_MISSING")
    ).length,
    duplicateTitles: finalizedPages.filter((p) =>
      p.issues.some((i) => i.code === "TITLE_DUPLICATE")
    ).length,
    missingMetaDescriptions: finalizedPages.filter((p) =>
      p.issues.some((i) => i.code === "META_DESC_MISSING")
    ).length,
    duplicateMetaDescriptions: finalizedPages.filter((p) =>
      p.issues.some((i) => i.code === "META_DESC_DUPLICATE")
    ).length,
    imagesMissingAltTotal: finalizedPages.reduce((acc, p) => acc + p.missingAltImages, 0),
  };

  // 6. Persist TechnicalAuditRun + TechnicalPageAudit[]
  const savedRun = await client.$transaction(async (tx) => {
    const run = await tx.technicalAuditRun.create({
      data: {
        workspaceId: project.workspaceId,
        projectId: project.id,
        triggeredByUserId: userId,
        status: "COMPLETED",
        pagesChecked: finalizedPages.length,
        criticalIssuesCount,
        warningsCount,
        robotsTxtFound,
        robotsStatus,
        robotsBlocksAll,
        robotsSitemaps: robotsSitemaps as unknown as Prisma.InputJsonValue,
        sitemapFound,
        sitemapUrl: sitemapUrlUsed,
        sitemapUrlCount: collectedSitemapUrls.length,
        sitemapGscZeroCount: sitemapOrphans.length,
        sitemapOrphanSample: sitemapOrphans.slice(0, 20) as unknown as Prisma.InputJsonValue,
        summarySnapshot: summarySnapshot as unknown as Prisma.InputJsonValue,
        completedAt,
      },
    });

    if (finalizedPages.length > 0) {
      await tx.technicalPageAudit.createMany({
        data: finalizedPages.map((p) => ({
          auditRunId: run.id,
          workspaceId: project.workspaceId,
          projectId: project.id,
          url: p.url.slice(0, 1000),
          finalUrl: p.finalUrl ? p.finalUrl.slice(0, 1000) : null,
          normalizedPath: p.normalizedPath.slice(0, 500),
          httpStatus: p.httpStatus,
          redirectCount: p.redirectCount,
          fetchError: p.fetchError ? p.fetchError.slice(0, 500) : null,
          title: p.title,
          titleLength: p.titleLength,
          metaDescription: p.metaDescription,
          metaDescriptionLength: p.metaDescriptionLength,
          canonicalUrl: p.canonicalUrl,
          metaRobots: p.metaRobots,
          isNoindex: p.isNoindex,
          h1Count: p.h1Count,
          h1Text: p.h1Text,
          h2Count: p.h2Count,
          wordCount: p.wordCount,
          totalImages: p.totalImages,
          missingAltImages: p.missingAltImages,
          internalLinksCount: p.internalLinksCount,
          schemaTypes: p.schemaTypes as unknown as Prisma.InputJsonValue,
          issues: p.issues as unknown as Prisma.InputJsonValue,
          criticalCount: p.criticalCount,
          warningCount: p.warningCount,
        })),
      });
    }

    return tx.technicalAuditRun.findUniqueOrThrow({
      where: { id: run.id },
      include: {
        pages: {
          orderBy: [{ criticalCount: "desc" }, { warningCount: "desc" }, { url: "asc" }],
        },
      },
    });
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "technical.audit_completed",
      entityType: "technical_audit_run",
      entityId: savedRun.id,
      metadata: {
        projectId: project.id,
        pagesChecked: savedRun.pagesChecked,
        criticalIssuesCount: savedRun.criticalIssuesCount,
        warningsCount: savedRun.warningsCount,
      },
      ipAddress: options?.ipAddress,
    },
    client
  );

  logger.info("technical_audit_completed", {
    auditRunId: savedRun.id,
    projectId: project.id,
    workspaceId: project.workspaceId,
    pagesChecked: savedRun.pagesChecked,
  });

  return savedRun;
}

export async function listTechnicalAudits(
  userId: string,
  projectId: string,
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);

  const runs = await client.technicalAuditRun.findMany({
    where: { projectId },
    orderBy: { startedAt: "desc" },
    take: 10,
  });

  const latest = runs[0]
    ? await client.technicalAuditRun.findUnique({
        where: { id: runs[0].id },
        include: {
          pages: {
            orderBy: [{ criticalCount: "desc" }, { warningCount: "desc" }, { url: "asc" }],
          },
        },
      })
    : null;

  return {
    runs,
    latest,
  };
}

export async function getTechnicalAuditDetail(
  userId: string,
  projectId: string,
  auditId: string,
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);

  const audit = await client.technicalAuditRun.findUnique({
    where: { id: auditId },
    include: {
      pages: {
        orderBy: [{ criticalCount: "desc" }, { warningCount: "desc" }, { url: "asc" }],
      },
    },
  });

  if (!audit || audit.projectId !== projectId) {
    throw new AuthError("NOT_FOUND", "Technical audit run not found", 404);
  }

  return { audit };
}
