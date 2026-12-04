import { Prisma, type PrismaClient } from "@prisma/client";
import { AuthError } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import {
  computeCtr,
  computeEngagementRate,
  computeWeightedPosition,
  normalizeUrlPath,
} from "@/lib/analytics/calculations";
import {
  parseIsoDateStrict,
  resolveDateRanges,
  type CompareMode,
  type DatePreset,
} from "@/lib/analytics/date-ranges";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { getWorkspaceAiQuotaStatus } from "@/lib/ai/quota";
import { requireProjectAccess } from "@/lib/rbac";
import { enforceAndConsumeAnalysisUsage } from "@/lib/services/usage-service";
import { evaluateSeoRules } from "@/lib/seo/engine";
import { CONFIDENCE_ORDER, SEVERITY_ORDER } from "@/lib/seo/rules/shared";
import {
  DEFAULT_SEO_THRESHOLDS,
  THRESHOLDS_VERSION,
  type SeoThresholds,
} from "@/lib/seo/thresholds";
import type {
  AnalysisDataset,
  DataCoverageSummary,
  FindingCategory,
  FindingSeverityLiteral,
  Ga4MetricTotals,
  GscMetricTotals,
  PageAggregate,
  PageQueryBreakdownItem,
  QueryAggregate,
  QueryOverlapCandidate,
} from "@/lib/seo/types";

const MAX_PAGES_PER_WINDOW = 1000;
const MAX_QUERIES_PER_WINDOW = 1000;
const MAX_OVERLAP_CANDIDATES = 200;

interface RawSiteAggRow {
  clicks: unknown;
  impressions: unknown;
  weightedPosSum: unknown;
  daysPresent: unknown;
}

interface RawPageAggRow {
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  weightedPosSum: unknown;
}

interface RawQueryAggRow {
  query: string;
  clicks: unknown;
  impressions: unknown;
  weightedPosSum: unknown;
}

interface RawGa4SiteRow {
  sessions: unknown;
  engagedSessions: unknown;
  keyEvents: unknown;
  daysPresent: unknown;
}

interface RawGa4PageRow {
  landingPage: string;
  sessions: unknown;
  engagedSessions: unknown;
  keyEvents: unknown;
}

interface RawOverlapCandidateQueryRow {
  query: string;
  totalImpressions: unknown;
  totalClicks: unknown;
}

interface RawPageQueryAggRow {
  query: string;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  weightedPosSum: unknown;
}

function toNum(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "bigint") return Number(val);
  if (typeof val === "string") {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (val !== null && typeof val === "object" && "toString" in val) {
    const parsed = Number(String(val));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function buildGscTotals(
  clicksRaw: unknown,
  impressionsRaw: unknown,
  weightedPosSumRaw: unknown
): GscMetricTotals {
  const clicks = Math.round(toNum(clicksRaw));
  const impressions = Math.round(toNum(impressionsRaw));
  const weightedPosSum = toNum(weightedPosSumRaw);
  return {
    clicks,
    impressions,
    ctr: computeCtr(clicks, impressions),
    avgPosition: computeWeightedPosition(weightedPosSum, impressions),
  };
}

function buildGa4Totals(
  sessionsRaw: unknown,
  engagedRaw: unknown,
  keyEventsRaw: unknown
): Ga4MetricTotals {
  const sessions = Math.round(toNum(sessionsRaw));
  const engagedSessions = Math.round(toNum(engagedRaw));
  const keyEvents = Math.round(toNum(keyEventsRaw));
  return {
    sessions,
    engagedSessions,
    engagementRate: computeEngagementRate(engagedSessions, sessions),
    keyEvents,
  };
}

export async function buildAnalysisDataset(
  params: {
    workspaceId: string;
    projectId: string;
    preset: DatePreset;
    from?: string;
    to?: string;
    compare: CompareMode;
    now?: Date;
    thresholds?: SeoThresholds;
  },
  client: PrismaClient = prisma
): Promise<AnalysisDataset> {
  const thresholds = params.thresholds ?? DEFAULT_SEO_THRESHOLDS;

  let resolvedRanges;
  try {
    resolvedRanges = resolveDateRanges({
      preset: params.preset,
      from: params.from,
      to: params.to,
      compare: params.compare,
      now: params.now,
    });
  } catch (err) {
    throw new AuthError(
      "INVALID_DATE_RANGE",
      err instanceof Error ? err.message : "Invalid analysis date range",
      400
    );
  }

  const currentWindow = resolvedRanges.current;
  const compareWindow = resolvedRanges.previous;

  const [selectedGsc, fallbackGsc, selectedGa4, fallbackGa4] = await Promise.all([
    client.gscProperty.findFirst({
      where: { projectId: params.projectId, isSelected: true },
      select: { id: true, siteUrl: true },
    }),
    client.gscProperty.findFirst({
      where: { projectId: params.projectId },
      orderBy: { createdAt: "desc" },
      select: { id: true, siteUrl: true },
    }),
    client.ga4Property.findFirst({
      where: { projectId: params.projectId, isSelected: true },
      select: { id: true, propertyId: true },
    }),
    client.ga4Property.findFirst({
      where: { projectId: params.projectId },
      orderBy: { createdAt: "desc" },
      select: { id: true, propertyId: true },
    }),
  ]);

  const gscProperty = selectedGsc ?? fallbackGsc;
  const ga4Property = selectedGa4 ?? fallbackGa4;

  // Empty GSC metrics baseline if no GSC property is linked
  let gscCurrentSite: GscMetricTotals = {
    clicks: 0,
    impressions: 0,
    ctr: 0,
    avgPosition: 0,
  };
  let gscCompareSite: GscMetricTotals | null = null;
  let gscSiteDaysPresent = 0;
  let gscCompareDaysPresent = 0;

  let currentPageRows: RawPageAggRow[] = [];
  let comparePageRows: RawPageAggRow[] = [];
  let currentQueryRows: RawQueryAggRow[] = [];
  let compareQueryRows: RawQueryAggRow[] = [];
  let overlapCandidates: QueryOverlapCandidate[] = [];

  if (gscProperty) {
    const [
      gscSiteCurArr,
      gscSiteCmpArr,
      gscPageCur,
      gscPageCmp,
      gscQueryCur,
      gscQueryCmp,
      overlapQueryCandidates,
    ] = await Promise.all([
      client.$queryRaw<RawSiteAggRow[]>`
        SELECT
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS weightedPosSum,
          COUNT(DISTINCT date) AS daysPresent
        FROM gsc_daily_site_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${currentWindow.from}
          AND date <= ${currentWindow.to}
      `,
      client.$queryRaw<RawSiteAggRow[]>`
        SELECT
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS weightedPosSum,
          COUNT(DISTINCT date) AS daysPresent
        FROM gsc_daily_site_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${compareWindow.from}
          AND date <= ${compareWindow.to}
      `,
      client.$queryRaw<RawPageAggRow[]>`
        SELECT
          page_url AS pageUrl,
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS weightedPosSum
        FROM gsc_daily_page_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${currentWindow.from}
          AND date <= ${currentWindow.to}
        GROUP BY page_url
        ORDER BY SUM(impressions) DESC, SUM(clicks) DESC
        LIMIT ${MAX_PAGES_PER_WINDOW}
      `,
      client.$queryRaw<RawPageAggRow[]>`
        SELECT
          page_url AS pageUrl,
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS weightedPosSum
        FROM gsc_daily_page_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${compareWindow.from}
          AND date <= ${compareWindow.to}
        GROUP BY page_url
        ORDER BY SUM(impressions) DESC, SUM(clicks) DESC
        LIMIT ${MAX_PAGES_PER_WINDOW}
      `,
      client.$queryRaw<RawQueryAggRow[]>`
        SELECT
          query,
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS weightedPosSum
        FROM gsc_daily_query_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${currentWindow.from}
          AND date <= ${currentWindow.to}
        GROUP BY query
        ORDER BY SUM(impressions) DESC, SUM(clicks) DESC
        LIMIT ${MAX_QUERIES_PER_WINDOW}
      `,
      client.$queryRaw<RawQueryAggRow[]>`
        SELECT
          query,
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS weightedPosSum
        FROM gsc_daily_query_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${compareWindow.from}
          AND date <= ${compareWindow.to}
        GROUP BY query
        ORDER BY SUM(impressions) DESC, SUM(clicks) DESC
        LIMIT ${MAX_QUERIES_PER_WINDOW}
      `,
      client.$queryRaw<RawOverlapCandidateQueryRow[]>`
        SELECT
          query,
          COALESCE(SUM(impressions), 0) AS totalImpressions,
          COALESCE(SUM(clicks), 0) AS totalClicks
        FROM gsc_page_query_metrics
        WHERE project_id = ${params.projectId}
          AND gsc_property_id = ${gscProperty.id}
          AND date >= ${currentWindow.from}
          AND date <= ${currentWindow.to}
        GROUP BY query
        HAVING COUNT(DISTINCT page_url) >= 2
          AND SUM(impressions) >= ${thresholds.minImpressionsForOverlap}
        ORDER BY SUM(impressions) DESC
        LIMIT ${MAX_OVERLAP_CANDIDATES}
      `,
    ]);

    const curSiteRow = gscSiteCurArr[0];
    const cmpSiteRow = gscSiteCmpArr[0];
    gscSiteDaysPresent = Math.round(toNum(curSiteRow?.daysPresent));
    gscCompareDaysPresent = Math.round(toNum(cmpSiteRow?.daysPresent));
    gscCurrentSite = buildGscTotals(
      curSiteRow?.clicks,
      curSiteRow?.impressions,
      curSiteRow?.weightedPosSum
    );
    gscCompareSite =
      gscCompareDaysPresent > 0
        ? buildGscTotals(
            cmpSiteRow?.clicks,
            cmpSiteRow?.impressions,
            cmpSiteRow?.weightedPosSum
          )
        : null;

    currentPageRows = gscPageCur;
    comparePageRows = gscPageCmp;
    currentQueryRows = gscQueryCur;
    compareQueryRows = gscQueryCmp;

    if (overlapQueryCandidates.length > 0) {
      const candidateQueryStrings = overlapQueryCandidates.map((r) => r.query);
      const [pqCurRows, pqCmpRows] = await Promise.all([
        client.$queryRaw<RawPageQueryAggRow[]>`
          SELECT
            query,
            page_url AS pageUrl,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(impressions), 0) AS impressions,
            COALESCE(SUM(position * impressions), 0) AS weightedPosSum
          FROM gsc_page_query_metrics
          WHERE project_id = ${params.projectId}
            AND gsc_property_id = ${gscProperty.id}
            AND date >= ${currentWindow.from}
            AND date <= ${currentWindow.to}
            AND query IN (${Prisma.join(candidateQueryStrings)})
          GROUP BY query, page_url
          ORDER BY query ASC, SUM(impressions) DESC
        `,
        client.$queryRaw<RawPageQueryAggRow[]>`
          SELECT
            query,
            page_url AS pageUrl,
            COALESCE(SUM(clicks), 0) AS clicks,
            COALESCE(SUM(impressions), 0) AS impressions,
            COALESCE(SUM(position * impressions), 0) AS weightedPosSum
          FROM gsc_page_query_metrics
          WHERE project_id = ${params.projectId}
            AND gsc_property_id = ${gscProperty.id}
            AND date >= ${compareWindow.from}
            AND date <= ${compareWindow.to}
            AND query IN (${Prisma.join(candidateQueryStrings)})
          GROUP BY query, page_url
          ORDER BY query ASC, SUM(impressions) DESC
        `,
      ]);

      const curByQuery = new Map<string, PageQueryBreakdownItem[]>();
      for (const row of pqCurRows) {
        const totals = buildGscTotals(
          row.clicks,
          row.impressions,
          row.weightedPosSum
        );
        const list = curByQuery.get(row.query) ?? [];
        list.push({
          pageUrl: row.pageUrl,
          normalizedPath: normalizeUrlPath(row.pageUrl),
          ...totals,
        });
        curByQuery.set(row.query, list);
      }

      const cmpByQuery = new Map<string, PageQueryBreakdownItem[]>();
      for (const row of pqCmpRows) {
        const totals = buildGscTotals(
          row.clicks,
          row.impressions,
          row.weightedPosSum
        );
        const list = cmpByQuery.get(row.query) ?? [];
        list.push({
          pageUrl: row.pageUrl,
          normalizedPath: normalizeUrlPath(row.pageUrl),
          ...totals,
        });
        cmpByQuery.set(row.query, list);
      }

      overlapCandidates = overlapQueryCandidates.map((cand) => ({
        query: cand.query,
        totalCurrentImpressions: Math.round(toNum(cand.totalImpressions)),
        totalCurrentClicks: Math.round(toNum(cand.totalClicks)),
        currentPages: curByQuery.get(cand.query) ?? [],
        comparePages: cmpByQuery.get(cand.query) ?? [],
      }));
    }
  }

  // GA4 metrics
  let ga4CurrentSite: Ga4MetricTotals | null = null;
  let ga4CompareSite: Ga4MetricTotals | null = null;
  let ga4DaysPresent = 0;
  let ga4CompareDaysPresent = 0;
  const ga4ByNormalizedPath = new Map<
    string,
    {
      sampleUrl: string;
      curSessions: number;
      curEngaged: number;
      curKeyEvents: number;
      cmpSessions: number;
      cmpEngaged: number;
      cmpKeyEvents: number;
      hasCur: boolean;
      hasCmp: boolean;
    }
  >();

  if (ga4Property) {
    const [ga4SiteCurArr, ga4SiteCmpArr, ga4PageCur, ga4PageCmp] =
      await Promise.all([
        client.$queryRaw<RawGa4SiteRow[]>`
          SELECT
            COALESCE(SUM(sessions), 0) AS sessions,
            COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
            COALESCE(SUM(key_events), 0) AS keyEvents,
            COUNT(DISTINCT date) AS daysPresent
          FROM ga4_landing_page_metrics
          WHERE project_id = ${params.projectId}
            AND ga4_property_id = ${ga4Property.id}
            AND date >= ${currentWindow.from}
            AND date <= ${currentWindow.to}
        `,
        client.$queryRaw<RawGa4SiteRow[]>`
          SELECT
            COALESCE(SUM(sessions), 0) AS sessions,
            COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
            COALESCE(SUM(key_events), 0) AS keyEvents,
            COUNT(DISTINCT date) AS daysPresent
          FROM ga4_landing_page_metrics
          WHERE project_id = ${params.projectId}
            AND ga4_property_id = ${ga4Property.id}
            AND date >= ${compareWindow.from}
            AND date <= ${compareWindow.to}
        `,
        client.$queryRaw<RawGa4PageRow[]>`
          SELECT
            landing_page AS landingPage,
            COALESCE(SUM(sessions), 0) AS sessions,
            COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
            COALESCE(SUM(key_events), 0) AS keyEvents
          FROM ga4_landing_page_metrics
          WHERE project_id = ${params.projectId}
            AND ga4_property_id = ${ga4Property.id}
            AND date >= ${currentWindow.from}
            AND date <= ${currentWindow.to}
          GROUP BY landing_page
          ORDER BY SUM(sessions) DESC
          LIMIT ${MAX_PAGES_PER_WINDOW}
        `,
        client.$queryRaw<RawGa4PageRow[]>`
          SELECT
            landing_page AS landingPage,
            COALESCE(SUM(sessions), 0) AS sessions,
            COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
            COALESCE(SUM(key_events), 0) AS keyEvents
          FROM ga4_landing_page_metrics
          WHERE project_id = ${params.projectId}
            AND ga4_property_id = ${ga4Property.id}
            AND date >= ${compareWindow.from}
            AND date <= ${compareWindow.to}
          GROUP BY landing_page
          ORDER BY SUM(sessions) DESC
          LIMIT ${MAX_PAGES_PER_WINDOW}
        `,
      ]);

    const curGa4Row = ga4SiteCurArr[0];
    const cmpGa4Row = ga4SiteCmpArr[0];
    ga4DaysPresent = Math.round(toNum(curGa4Row?.daysPresent));
    ga4CompareDaysPresent = Math.round(toNum(cmpGa4Row?.daysPresent));

    if (ga4DaysPresent > 0) {
      ga4CurrentSite = buildGa4Totals(
        curGa4Row?.sessions,
        curGa4Row?.engagedSessions,
        curGa4Row?.keyEvents
      );
    }
    if (ga4CompareDaysPresent > 0) {
      ga4CompareSite = buildGa4Totals(
        cmpGa4Row?.sessions,
        cmpGa4Row?.engagedSessions,
        cmpGa4Row?.keyEvents
      );
    }

    for (const row of ga4PageCur) {
      const path = normalizeUrlPath(row.landingPage);
      const entry = ga4ByNormalizedPath.get(path) ?? {
        sampleUrl: row.landingPage,
        curSessions: 0,
        curEngaged: 0,
        curKeyEvents: 0,
        cmpSessions: 0,
        cmpEngaged: 0,
        cmpKeyEvents: 0,
        hasCur: false,
        hasCmp: false,
      };
      entry.curSessions += Math.round(toNum(row.sessions));
      entry.curEngaged += Math.round(toNum(row.engagedSessions));
      entry.curKeyEvents += Math.round(toNum(row.keyEvents));
      entry.hasCur = true;
      ga4ByNormalizedPath.set(path, entry);
    }

    for (const row of ga4PageCmp) {
      const path = normalizeUrlPath(row.landingPage);
      const entry = ga4ByNormalizedPath.get(path) ?? {
        sampleUrl: row.landingPage,
        curSessions: 0,
        curEngaged: 0,
        curKeyEvents: 0,
        cmpSessions: 0,
        cmpEngaged: 0,
        cmpKeyEvents: 0,
        hasCur: false,
        hasCmp: false,
      };
      entry.cmpSessions += Math.round(toNum(row.sessions));
      entry.cmpEngaged += Math.round(toNum(row.engagedSessions));
      entry.cmpKeyEvents += Math.round(toNum(row.keyEvents));
      entry.hasCmp = true;
      ga4ByNormalizedPath.set(path, entry);
    }
  }

  // Merge GSC current + compare pages, then join GA4 by normalizedPath
  const pageMap = new Map<
    string,
    {
      pageUrl: string;
      normalizedPath: string;
      current: GscMetricTotals;
      compare: GscMetricTotals | null;
    }
  >();

  for (const row of currentPageRows) {
    pageMap.set(row.pageUrl, {
      pageUrl: row.pageUrl,
      normalizedPath: normalizeUrlPath(row.pageUrl),
      current: buildGscTotals(row.clicks, row.impressions, row.weightedPosSum),
      compare: null,
    });
  }

  for (const row of comparePageRows) {
    const compareTotals = buildGscTotals(
      row.clicks,
      row.impressions,
      row.weightedPosSum
    );
    const existing = pageMap.get(row.pageUrl);
    if (existing) {
      existing.compare = compareTotals;
    } else {
      pageMap.set(row.pageUrl, {
        pageUrl: row.pageUrl,
        normalizedPath: normalizeUrlPath(row.pageUrl),
        current: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
        compare: compareTotals,
      });
    }
  }

  const matchedGa4Paths = new Set<string>();
  const pages: PageAggregate[] = [];
  for (const entry of pageMap.values()) {
    const ga4 = ga4ByNormalizedPath.get(entry.normalizedPath);
    if (ga4) {
      matchedGa4Paths.add(entry.normalizedPath);
    }
    pages.push({
      pageUrl: entry.pageUrl,
      normalizedPath: entry.normalizedPath,
      current: entry.current,
      compare: entry.compare,
      ga4Current:
        ga4 && ga4.hasCur
          ? buildGa4Totals(ga4.curSessions, ga4.curEngaged, ga4.curKeyEvents)
          : null,
      ga4Compare:
        ga4 && ga4.hasCmp
          ? buildGa4Totals(ga4.cmpSessions, ga4.cmpEngaged, ga4.cmpKeyEvents)
          : null,
    });
  }

  // Include GA4-only landing pages (e.g. for conversion gap checks when GSC had 0 impressions)
  for (const [path, ga4] of ga4ByNormalizedPath.entries()) {
    if (matchedGa4Paths.has(path) || !ga4.hasCur) continue;
    pages.push({
      pageUrl: ga4.sampleUrl,
      normalizedPath: path,
      current: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
      compare: null,
      ga4Current: buildGa4Totals(
        ga4.curSessions,
        ga4.curEngaged,
        ga4.curKeyEvents
      ),
      ga4Compare: ga4.hasCmp
        ? buildGa4Totals(ga4.cmpSessions, ga4.cmpEngaged, ga4.cmpKeyEvents)
        : null,
    });
  }

  // Merge GSC current + compare queries
  const queryMap = new Map<string, QueryAggregate>();
  for (const row of currentQueryRows) {
    queryMap.set(row.query, {
      query: row.query,
      current: buildGscTotals(row.clicks, row.impressions, row.weightedPosSum),
      compare: null,
    });
  }
  for (const row of compareQueryRows) {
    const compareTotals = buildGscTotals(
      row.clicks,
      row.impressions,
      row.weightedPosSum
    );
    const existing = queryMap.get(row.query);
    if (existing) {
      existing.compare = compareTotals;
    } else {
      queryMap.set(row.query, {
        query: row.query,
        current: { clicks: 0, impressions: 0, ctr: 0, avgPosition: 0 },
        compare: compareTotals,
      });
    }
  }

  const expectedDays = currentWindow.days;
  const expectedCompareDays = compareWindow.days;
  const gscCoverageRatio = expectedDays > 0 ? gscSiteDaysPresent / expectedDays : 0;
  const gscCompareCoverageRatio =
    expectedCompareDays > 0 ? gscCompareDaysPresent / expectedCompareDays : 0;
  const ga4CoverageRatio = expectedDays > 0 ? ga4DaysPresent / expectedDays : 0;
  const ga4CompareCoverageRatio =
    expectedCompareDays > 0 ? ga4CompareDaysPresent / expectedCompareDays : 0;

  const notes: string[] = [];
  if (!gscProperty) {
    notes.push("No Google Search Console property is selected for this project.");
  } else if (gscSiteDaysPresent === 0) {
    notes.push("No Search Console site metrics synced in the selected window.");
  }
  if (!ga4Property) {
    notes.push("No Google Analytics 4 property is selected; GA4 engagement and key-event rules were skipped.");
  } else if (ga4DaysPresent === 0) {
    notes.push("No GA4 Organic Search metrics synced in the selected window.");
  }
  if (gscProperty && gscCompareDaysPresent === 0) {
    notes.push(
      `No Search Console comparison data synced for ${compareWindow.from} to ${compareWindow.to}; period-over-period decline and movement rules were skipped.`
    );
  }
  if (
    ga4Property &&
    ga4CurrentSite &&
    ga4CurrentSite.keyEvents < thresholds.minSiteKeyEventsForConversionRule
  ) {
    notes.push(
      "Site-wide GA4 Organic Search key events equal 0 in this window; conversion-gap rules were withheld to prevent false positives."
    );
  }

  const coverage: DataCoverageSummary = {
    gscSiteDaysPresent,
    gscCompareDaysPresent,
    ga4DaysPresent,
    ga4CompareDaysPresent,
    expectedDays,
    expectedCompareDays,
    gscCoverageRatio,
    gscCompareCoverageRatio,
    ga4CoverageRatio,
    ga4CompareCoverageRatio,
    hasGscProperty: Boolean(gscProperty),
    hasGa4Property: Boolean(ga4Property),
    notes,
  };

  return {
    projectId: params.projectId,
    workspaceId: params.workspaceId,
    currentRange: {
      from: currentWindow.from,
      to: currentWindow.to,
      totalDays: currentWindow.days,
    },
    compareRange: {
      from: compareWindow.from,
      to: compareWindow.to,
      totalDays: compareWindow.days,
    },
    compareMode: params.compare,
    coverage,
    siteTotals: {
      gscCurrent: gscCurrentSite,
      gscCompare: gscCompareSite,
      ga4Current: ga4CurrentSite,
      ga4Compare: ga4CompareSite,
    },
    pages,
    queries: Array.from(queryMap.values()),
    overlapCandidates,
  };
}

export interface RunProjectAnalysisOptions {
  preset: DatePreset;
  from?: string;
  to?: string;
  compare: CompareMode;
  thresholds?: SeoThresholds;
  now?: Date;
  ipAddress?: string | null;
}

export async function runProjectAnalysis(
  userId: string,
  projectId: string,
  options: RunProjectAnalysisOptions,
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const thresholds = options.thresholds ?? DEFAULT_SEO_THRESHOLDS;

  const dataset = await buildAnalysisDataset(
    {
      workspaceId: access.workspace.id,
      projectId,
      preset: options.preset,
      from: options.from,
      to: options.to,
      compare: options.compare,
      now: options.now,
      thresholds,
    },
    client
  );

  await enforceAndConsumeAnalysisUsage(
    access.workspace.id,
    options.compare,
    client,
    options.now
  );

  const initialRun = await client.analysisRun.create({
    data: {
      workspaceId: access.workspace.id,
      projectId,
      triggeredByUserId: userId,
      status: "RUNNING",
      preset: options.preset,
      dateFrom: parseIsoDateStrict(dataset.currentRange.from),
      dateTo: parseIsoDateStrict(dataset.currentRange.to),
      compareMode: options.compare,
      compareFrom: parseIsoDateStrict(
        dataset.compareRange?.from ?? dataset.currentRange.from
      ),
      compareTo: parseIsoDateStrict(
        dataset.compareRange?.to ?? dataset.currentRange.to
      ),
      thresholdsVersion: THRESHOLDS_VERSION,
      dataQualitySnapshot: {
        coverage: dataset.coverage,
        siteTotals: dataset.siteTotals,
      } as unknown as Prisma.InputJsonValue,
      findingsCount: 0,
    },
  });

  try {
    const generatedFindings = evaluateSeoRules(dataset, thresholds);

    const completedRun = await client.$transaction(
      async (tx) => {
        if (generatedFindings.length > 0) {
          await tx.seoFinding.createMany({
            data: generatedFindings.map((f) => ({
              analysisRunId: initialRun.id,
              workspaceId: access.workspace.id,
              projectId,
              ruleId: f.ruleId,
              category: f.category,
              severity: f.severity,
              confidence: f.confidence,
              title: f.title.slice(0, 255),
              measuredFact: f.measuredFact,
              calculatedObservation: f.calculatedObservation,
              diagnosticHypothesis: f.diagnosticHypothesis,
              recommendedNextStep: f.recommendedNextStep,
              affectedUrl: f.affectedUrl ? f.affectedUrl.slice(0, 1000) : null,
              affectedQuery: f.affectedQuery
                ? f.affectedQuery.slice(0, 500)
                : null,
              relatedEntities: f.relatedEntities
                ? (f.relatedEntities as unknown as Prisma.InputJsonValue)
                : Prisma.DbNull,
              evidence: f.evidence as unknown as Prisma.InputJsonValue,
              dataLimitations:
                f.dataLimitations as unknown as Prisma.InputJsonValue,
            })),
          });
        }

        const updated = await tx.analysisRun.update({
          where: { id: initialRun.id },
          data: {
            status: "COMPLETED",
            findingsCount: generatedFindings.length,
            completedAt: new Date(),
          },
        });

        await writeAuditLog(
          {
            workspaceId: access.workspace.id,
            userId,
            action: "analysis.run_completed",
            entityType: "analysis_run",
            entityId: updated.id,
            ipAddress: options.ipAddress ?? null,
            metadata: {
              projectId,
              preset: options.preset,
              compareMode: options.compare,
              dateFrom: dataset.currentRange.from,
              dateTo: dataset.currentRange.to,
              findingsCount: generatedFindings.length,
              thresholdsVersion: THRESHOLDS_VERSION,
            },
          },
          tx as unknown as PrismaClient
        );

        return updated;
      },
      { timeout: 30000, maxWait: 10000 }
    );

    logger.info("analysis_run_completed", {
      analysisRunId: completedRun.id,
      projectId,
      workspaceId: access.workspace.id,
      findingsCount: completedRun.findingsCount,
    });

    return getAnalysisRunDetail(userId, projectId, completedRun.id, {}, client);
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message.slice(0, 500) : "Analysis failed";
    await client.analysisRun
      .update({
        where: { id: initialRun.id },
        data: {
          status: "FAILED",
          completedAt: new Date(),
          errorMessage,
        },
      })
      .catch(() => undefined);
    throw err;
  }
}

export async function listAnalysisRuns(
  userId: string,
  projectId: string,
  limit = 20,
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 50);

  const runs = await client.analysisRun.findMany({
    where: {
      workspaceId: access.workspace.id,
      projectId,
    },
    orderBy: { startedAt: "desc" },
    take: safeLimit,
    include: {
      triggeredBy: {
        select: { id: true, name: true, email: true },
      },
    },
  });

  const runIds = runs.map((r) => r.id);
  const severityRows =
    runIds.length > 0
      ? await client.seoFinding.groupBy({
          by: ["analysisRunId", "severity"],
          where: { analysisRunId: { in: runIds } },
          _count: { _all: true },
        })
      : [];

  const countsByRun = new Map<string, Record<FindingSeverityLiteral, number>>();
  for (const row of severityRows) {
    const entry = countsByRun.get(row.analysisRunId) ?? {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
      INFO: 0,
    };
    entry[row.severity] = row._count._all;
    countsByRun.set(row.analysisRunId, entry);
  }

  return {
    project: {
      id: access.project.id,
      name: access.project.name,
      domain: access.project.websiteDomain,
    },
    runs: runs.map((r) => ({
      id: r.id,
      status: r.status,
      preset: r.preset,
      dateFrom: r.dateFrom.toISOString().slice(0, 10),
      dateTo: r.dateTo.toISOString().slice(0, 10),
      compareMode: r.compareMode,
      compareFrom: r.compareFrom.toISOString().slice(0, 10),
      compareTo: r.compareTo.toISOString().slice(0, 10),
      thresholdsVersion: r.thresholdsVersion,
      findingsCount: r.findingsCount,
      dataQualitySnapshot: r.dataQualitySnapshot,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      errorMessage: r.errorMessage,
      triggeredBy: r.triggeredBy,
      severityCounts: countsByRun.get(r.id) ?? {
        CRITICAL: 0,
        HIGH: 0,
        MEDIUM: 0,
        LOW: 0,
        INFO: 0,
      },
    })),
  };
}

export async function getAnalysisRunDetail(
  userId: string,
  projectId: string,
  runId: string,
  filters: {
    severity?: FindingSeverityLiteral;
    category?: FindingCategory;
    ruleId?: string;
  } = {},
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);

  const run = await client.analysisRun.findFirst({
    where: {
      id: runId,
      projectId,
      workspaceId: access.workspace.id,
    },
    include: {
      triggeredBy: {
        select: { id: true, name: true, email: true },
      },
      aiSummary: true,
    },
  });

  if (!run) {
    throw new AuthError("ANALYSIS_RUN_NOT_FOUND", "Analysis run not found", 404);
  }

  const [allFindings, aiQuota] = await Promise.all([
    client.seoFinding.findMany({
      where: {
        analysisRunId: run.id,
        projectId,
        workspaceId: access.workspace.id,
      },
      include: {
        aiInterpretation: true,
      },
    }),
    getWorkspaceAiQuotaStatus(access.workspace.id, client),
  ]);

  allFindings.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    const confDiff =
      CONFIDENCE_ORDER[a.confidence] - CONFIDENCE_ORDER[b.confidence];
    if (confDiff !== 0) return confDiff;
    const ruleDiff = a.ruleId.localeCompare(b.ruleId);
    if (ruleDiff !== 0) return ruleDiff;
    const urlDiff = (a.affectedUrl ?? "").localeCompare(b.affectedUrl ?? "");
    if (urlDiff !== 0) return urlDiff;
    return (a.affectedQuery ?? "").localeCompare(b.affectedQuery ?? "");
  });

  const severityCounts: Record<FindingSeverityLiteral, number> = {
    CRITICAL: 0,
    HIGH: 0,
    MEDIUM: 0,
    LOW: 0,
    INFO: 0,
  };
  const categoryCounts: Record<string, number> = {};

  for (const f of allFindings) {
    severityCounts[f.severity] = (severityCounts[f.severity] ?? 0) + 1;
    categoryCounts[f.category] = (categoryCounts[f.category] ?? 0) + 1;
  }

  const filtered = allFindings.filter((f) => {
    if (filters.severity && f.severity !== filters.severity) return false;
    if (filters.category && f.category !== filters.category) return false;
    if (filters.ruleId && f.ruleId !== filters.ruleId) return false;
    return true;
  });

  return {
    run: {
      id: run.id,
      status: run.status,
      preset: run.preset,
      dateFrom: run.dateFrom.toISOString().slice(0, 10),
      dateTo: run.dateTo.toISOString().slice(0, 10),
      compareMode: run.compareMode,
      compareFrom: run.compareFrom.toISOString().slice(0, 10),
      compareTo: run.compareTo.toISOString().slice(0, 10),
      thresholdsVersion: run.thresholdsVersion,
      findingsCount: run.findingsCount,
      dataQualitySnapshot: run.dataQualitySnapshot,
      startedAt: run.startedAt.toISOString(),
      completedAt: run.completedAt ? run.completedAt.toISOString() : null,
      errorMessage: run.errorMessage,
      triggeredBy: run.triggeredBy,
      severityCounts,
      categoryCounts,
    },
    aiQuota,
    aiSummary: run.aiSummary
      ? {
          id: run.aiSummary.id,
          model: run.aiSummary.model,
          promptVersion: run.aiSummary.promptVersion,
          executiveSummary: run.aiSummary.executiveSummary,
          priorityThemes: Array.isArray(run.aiSummary.priorityThemes)
            ? run.aiSummary.priorityThemes
            : [],
          dataCaveats: run.aiSummary.dataCaveats,
          status: run.aiSummary.status,
          errorMessage: run.aiSummary.errorMessage,
          createdAt: run.aiSummary.createdAt.toISOString(),
        }
      : null,
    findings: filtered.map((f) => ({
      id: f.id,
      ruleId: f.ruleId,
      category: f.category,
      severity: f.severity,
      confidence: f.confidence,
      title: f.title,
      measuredFact: f.measuredFact,
      calculatedObservation: f.calculatedObservation,
      diagnosticHypothesis: f.diagnosticHypothesis,
      recommendedNextStep: f.recommendedNextStep,
      affectedUrl: f.affectedUrl,
      affectedQuery: f.affectedQuery,
      relatedEntities: f.relatedEntities,
      evidence: f.evidence,
      dataLimitations: Array.isArray(f.dataLimitations)
        ? (f.dataLimitations as string[])
        : [],
      aiInterpretation: f.aiInterpretation
        ? {
            id: f.aiInterpretation.id,
            model: f.aiInterpretation.model,
            plainEnglishExplanation: f.aiInterpretation.plainEnglishExplanation,
            whyItMatters: f.aiInterpretation.whyItMatters,
            whatDataIndicates: f.aiInterpretation.whatDataIndicates,
            whatItDoesNotProve: f.aiInterpretation.whatItDoesNotProve,
            recommendedAction: f.aiInterpretation.recommendedAction,
            implementationPriority: f.aiInterpretation.implementationPriority,
            expectedDirection: f.aiInterpretation.expectedDirection,
            verificationMethod: f.aiInterpretation.verificationMethod,
            confidenceAndLimitations: f.aiInterpretation.confidenceAndLimitations,
            createdAt: f.aiInterpretation.createdAt.toISOString(),
          }
        : null,
      createdAt: f.createdAt.toISOString(),
    })),
  };
}
