import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireProjectAccess } from "@/lib/rbac";
import {
  computeCtr,
  computeDelta,
  computeEngagementRate,
  computeWeightedPosition,
  normalizeUrlPath,
  type MetricDelta,
} from "@/lib/analytics/calculations";
import {
  parseIsoDateStrict,
  resolveDateRanges,
  type ResolvedDateRanges,
} from "@/lib/analytics/date-ranges";

function toNum(v: unknown): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "bigint") return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export interface AnalyticsQueryParams {
  preset?: string | null;
  from?: string | null;
  to?: string | null;
  compare?: string | null;
}

export interface DataQualityMetadata {
  gscConnected: boolean;
  gscSiteUrl: string | null;
  lastGscSyncAt: string | null;
  ga4Connected: boolean;
  ga4DisplayName: string | null;
  lastGa4SyncAt: string | null;
  hasPartialGscSync: boolean;
  hasPartialGa4Sync: boolean;
  previousYearInsufficient: boolean;
  includesRecentGscLag: boolean;
  limitations: string[];
}

async function loadProjectIntegrationState(
  projectId: string,
  ranges: ResolvedDateRanges,
  client: PrismaClient
) {
  const [gscProp, ga4Prop, lastGscLog, lastGa4Log, partialGscCount, partialGa4Count] =
    await Promise.all([
      client.gscProperty.findFirst({
        where: { projectId, isSelected: true },
        select: { id: true, siteUrl: true },
      }),
      client.ga4Property.findFirst({
        where: { projectId, isSelected: true },
        select: { id: true, propertyId: true, displayName: true },
      }),
      client.syncLog.findFirst({
        where: { projectId, source: "GSC", status: "COMPLETED" },
        orderBy: { finishedAt: "desc" },
        select: { finishedAt: true },
      }),
      client.syncLog.findFirst({
        where: { projectId, source: "GA4", status: "COMPLETED" },
        orderBy: { finishedAt: "desc" },
        select: { finishedAt: true },
      }),
      client.syncLog.count({
        where: { projectId, source: "GSC", isPartial: true },
      }),
      client.syncLog.count({
        where: { projectId, source: "GA4", isPartial: true },
      }),
    ]);

  return {
    gscProp,
    ga4Prop,
    lastGscSyncAt: lastGscLog?.finishedAt?.toISOString() ?? null,
    lastGa4SyncAt: lastGa4Log?.finishedAt?.toISOString() ?? null,
    hasPartialGscSync: partialGscCount > 0,
    hasPartialGa4Sync: partialGa4Count > 0,
    ranges,
  };
}

function buildLimitations(params: {
  gscConnected: boolean;
  ga4Connected: boolean;
  hasPartialGscSync: boolean;
  hasPartialGa4Sync: boolean;
  previousYearInsufficient: boolean;
  includesRecentGscLag: boolean;
}): string[] {
  const notes: string[] = [];
  if (!params.gscConnected) {
    notes.push("Google Search Console is not connected for this project.");
  }
  if (!params.ga4Connected) {
    notes.push("Google Analytics 4 is not connected for this project.");
  }
  if (params.gscConnected && params.includesRecentGscLag) {
    notes.push(
      "Search Console data for the most recent 2–3 days can be preliminary while Google finalizes logs."
    );
  }
  if (params.gscConnected) {
    notes.push(
      "Google Search Console omits anonymized low-volume queries from query-level rows, so summed query clicks can be lower than site totals."
    );
  }
  if (params.gscConnected && params.ga4Connected) {
    notes.push(
      "GSC Clicks and GA4 Organic Sessions measure different events (search clicks vs. tracked analytics sessions across organic search engines and consent states)."
    );
  }
  if (params.hasPartialGscSync) {
    notes.push("One or more GSC sync logs reported partial pagination truncation.");
  }
  if (params.hasPartialGa4Sync) {
    notes.push("One or more GA4 sync logs reported sampling or cardinality grouping (dataLossFromOtherRow).");
  }
  if (params.previousYearInsufficient) {
    notes.push(
      "No synced metrics were found for the previous-year comparison window (historical data may not be synced yet)."
    );
  }
  return notes;
}

export async function getAnalyticsOverview(
  userId: string,
  projectId: string,
  params: AnalyticsQueryParams,
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);
  const ranges = resolveDateRanges(params);
  const state = await loadProjectIntegrationState(projectId, ranges, client);

  const currFrom = parseIsoDateStrict(ranges.current.from);
  const currTo = parseIsoDateStrict(ranges.current.to);
  const prevFrom = parseIsoDateStrict(ranges.previous.from);
  const prevTo = parseIsoDateStrict(ranges.previous.to);

  type GscAggRow = {
    clicks: unknown;
    impressions: unknown;
    posWeighted: unknown;
  };
  type Ga4AggRow = {
    sessions: unknown;
    engagedSessions: unknown;
    keyEvents: unknown;
  };

  let gscKpis: {
    clicks: MetricDelta;
    impressions: MetricDelta;
    ctr: MetricDelta;
    position: MetricDelta;
  } | null = null;

  let ga4Kpis: {
    sessions: MetricDelta;
    engagedSessions: MetricDelta;
    engagementRate: MetricDelta;
    keyEvents: MetricDelta;
  } | null = null;

  let hasPreviousData = false;

  const gscDailyMap = new Map<
    string,
    { clicks: number; impressions: number; ctr: number; position: number }
  >();
  const ga4DailyMap = new Map<
    string,
    { sessions: number; engagedSessions: number; keyEvents: number }
  >();

  if (state.gscProp) {
    const [currRows, prevRows, seriesRows] = await Promise.all([
      client.$queryRaw<GscAggRow[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS posWeighted
        FROM gsc_daily_site_metrics
        WHERE project_id = ${projectId}
          AND gsc_property_id = ${state.gscProp.id}
          AND date BETWEEN ${currFrom} AND ${currTo}
      `),
      client.$queryRaw<GscAggRow[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(clicks), 0) AS clicks,
          COALESCE(SUM(impressions), 0) AS impressions,
          COALESCE(SUM(position * impressions), 0) AS posWeighted
        FROM gsc_daily_site_metrics
        WHERE project_id = ${projectId}
          AND gsc_property_id = ${state.gscProp.id}
          AND date BETWEEN ${prevFrom} AND ${prevTo}
      `),
      client.gscDailySiteMetric.findMany({
        where: {
          projectId,
          gscPropertyId: state.gscProp.id,
          date: { gte: currFrom, lte: currTo },
        },
        orderBy: { date: "asc" },
      }),
    ]);

    const cClicks = toNum(currRows[0]?.clicks);
    const cImpr = toNum(currRows[0]?.impressions);
    const cPos = computeWeightedPosition(toNum(currRows[0]?.posWeighted), cImpr);
    const cCtr = computeCtr(cClicks, cImpr);

    const pClicks = toNum(prevRows[0]?.clicks);
    const pImpr = toNum(prevRows[0]?.impressions);
    const pPos = computeWeightedPosition(toNum(prevRows[0]?.posWeighted), pImpr);
    const pCtr = computeCtr(pClicks, pImpr);

    if (pClicks > 0 || pImpr > 0) hasPreviousData = true;

    gscKpis = {
      clicks: computeDelta(cClicks, pClicks),
      impressions: computeDelta(cImpr, pImpr),
      ctr: computeDelta(cCtr, pCtr),
      position: computeDelta(cPos, pPos),
    };

    for (const r of seriesRows) {
      gscDailyMap.set(toIsoDate(r.date), {
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
      });
    }
  }

  if (state.ga4Prop) {
    type Ga4SeriesRow = {
      date: Date;
      sessions: unknown;
      engagedSessions: unknown;
      keyEvents: unknown;
    };

    const [currRows, prevRows, seriesRows] = await Promise.all([
      client.$queryRaw<Ga4AggRow[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(sessions), 0) AS sessions,
          COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
          COALESCE(SUM(key_events), 0) AS keyEvents
        FROM ga4_landing_page_metrics
        WHERE project_id = ${projectId}
          AND ga4_property_id = ${state.ga4Prop.id}
          AND date BETWEEN ${currFrom} AND ${currTo}
      `),
      client.$queryRaw<Ga4AggRow[]>(Prisma.sql`
        SELECT
          COALESCE(SUM(sessions), 0) AS sessions,
          COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
          COALESCE(SUM(key_events), 0) AS keyEvents
        FROM ga4_landing_page_metrics
        WHERE project_id = ${projectId}
          AND ga4_property_id = ${state.ga4Prop.id}
          AND date BETWEEN ${prevFrom} AND ${prevTo}
      `),
      client.$queryRaw<Ga4SeriesRow[]>(Prisma.sql`
        SELECT
          date,
          COALESCE(SUM(sessions), 0) AS sessions,
          COALESCE(SUM(engaged_sessions), 0) AS engagedSessions,
          COALESCE(SUM(key_events), 0) AS keyEvents
        FROM ga4_landing_page_metrics
        WHERE project_id = ${projectId}
          AND ga4_property_id = ${state.ga4Prop.id}
          AND date BETWEEN ${currFrom} AND ${currTo}
        GROUP BY date
        ORDER BY date ASC
      `),
    ]);

    const cSess = toNum(currRows[0]?.sessions);
    const cEng = toNum(currRows[0]?.engagedSessions);
    const cKeys = toNum(currRows[0]?.keyEvents);
    const cRate = computeEngagementRate(cEng, cSess);

    const pSess = toNum(prevRows[0]?.sessions);
    const pEng = toNum(prevRows[0]?.engagedSessions);
    const pKeys = toNum(prevRows[0]?.keyEvents);
    const pRate = computeEngagementRate(pEng, pSess);

    if (pSess > 0) hasPreviousData = true;

    ga4Kpis = {
      sessions: computeDelta(cSess, pSess),
      engagedSessions: computeDelta(cEng, pEng),
      engagementRate: computeDelta(cRate, pRate),
      keyEvents: computeDelta(cKeys, pKeys),
    };

    for (const r of seriesRows) {
      ga4DailyMap.set(toIsoDate(r.date), {
        sessions: toNum(r.sessions),
        engagedSessions: toNum(r.engagedSessions),
        keyEvents: toNum(r.keyEvents),
      });
    }
  }

  const allDates = Array.from(new Set([...gscDailyMap.keys(), ...ga4DailyMap.keys()])).sort();
  const timeSeries = allDates.map((date) => {
    const gsc = gscDailyMap.get(date);
    const ga4 = ga4DailyMap.get(date);
    return {
      date,
      clicks: gsc?.clicks ?? null,
      impressions: gsc?.impressions ?? null,
      ctr: gsc?.ctr ?? null,
      position: gsc?.position ?? null,
      organicSessions: ga4?.sessions ?? null,
      engagedSessions: ga4?.engagedSessions ?? null,
      keyEvents: ga4?.keyEvents ?? null,
    };
  });

  const previousYearInsufficient =
    ranges.compareMode === "previous_year" &&
    (Boolean(state.gscProp) || Boolean(state.ga4Prop)) &&
    !hasPreviousData;

  const dataQuality: DataQualityMetadata = {
    gscConnected: Boolean(state.gscProp),
    gscSiteUrl: state.gscProp?.siteUrl ?? null,
    lastGscSyncAt: state.lastGscSyncAt,
    ga4Connected: Boolean(state.ga4Prop),
    ga4DisplayName: state.ga4Prop?.displayName ?? null,
    lastGa4SyncAt: state.lastGa4SyncAt,
    hasPartialGscSync: state.hasPartialGscSync,
    hasPartialGa4Sync: state.hasPartialGa4Sync,
    previousYearInsufficient,
    includesRecentGscLag: ranges.includesRecentGscLag,
    limitations: buildLimitations({
      gscConnected: Boolean(state.gscProp),
      ga4Connected: Boolean(state.ga4Prop),
      hasPartialGscSync: state.hasPartialGscSync,
      hasPartialGa4Sync: state.hasPartialGa4Sync,
      previousYearInsufficient,
      includesRecentGscLag: ranges.includesRecentGscLag,
    }),
  };

  return {
    ranges,
    gsc: gscKpis,
    ga4: ga4Kpis,
    timeSeries,
    dataQuality,
  };
}

export async function getAnalyticsQueries(
  userId: string,
  projectId: string,
  params: AnalyticsQueryParams & {
    search?: string | null;
    sort?: string | null;
    dir?: string | null;
    page?: number;
    pageSize?: number;
  },
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);
  const ranges = resolveDateRanges(params);
  const gscProp = await client.gscProperty.findFirst({
    where: { projectId, isSelected: true },
    select: { id: true, siteUrl: true },
  });

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));

  if (!gscProp) {
    return {
      connected: false,
      ranges,
      page,
      pageSize,
      total: 0,
      rows: [],
    };
  }

  const currFrom = parseIsoDateStrict(ranges.current.from);
  const currTo = parseIsoDateStrict(ranges.current.to);
  const prevFrom = parseIsoDateStrict(ranges.previous.from);
  const prevTo = parseIsoDateStrict(ranges.previous.to);
  const searchTerm = params.search?.trim() ?? "";
  const searchClause = searchTerm
    ? Prisma.sql`AND query LIKE ${`%${searchTerm}%`}`
    : Prisma.empty;

  const sortCol = params.sort ?? "clicks";
  const sortDir = params.dir === "asc" ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  const orderExpr =
    sortCol === "impressions"
      ? Prisma.sql`currImpressions ${sortDir}, currClicks DESC`
      : sortCol === "ctr"
      ? Prisma.sql`(CASE WHEN currImpressions > 0 THEN currClicks / currImpressions ELSE 0 END) ${sortDir}`
      : sortCol === "position"
      ? Prisma.sql`(CASE WHEN currImpressions > 0 THEN currPosWeighted / currImpressions ELSE 999 END) ${sortDir}`
      : sortCol === "query"
      ? Prisma.sql`query ${sortDir}`
      : Prisma.sql`currClicks ${sortDir}, currImpressions DESC`;

  type CountRow = { total: unknown };
  type QueryAggRow = {
    queryHash: string;
    query: string;
    currClicks: unknown;
    currImpressions: unknown;
    currPosWeighted: unknown;
    prevClicks: unknown;
    prevImpressions: unknown;
    prevPosWeighted: unknown;
  };

  const offset = (page - 1) * pageSize;

  const [countRows, rawRows] = await Promise.all([
    client.$queryRaw<CountRow[]>(Prisma.sql`
      SELECT COUNT(DISTINCT query_hash) AS total
      FROM gsc_daily_query_metrics
      WHERE project_id = ${projectId}
        AND gsc_property_id = ${gscProp.id}
        AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
        ${searchClause}
    `),
    client.$queryRaw<QueryAggRow[]>(Prisma.sql`
      SELECT
        query_hash AS queryHash,
        MAX(query) AS query,
        SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN clicks ELSE 0 END) AS currClicks,
        SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN impressions ELSE 0 END) AS currImpressions,
        SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN position * impressions ELSE 0 END) AS currPosWeighted,
        SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN clicks ELSE 0 END) AS prevClicks,
        SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN impressions ELSE 0 END) AS prevImpressions,
        SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN position * impressions ELSE 0 END) AS prevPosWeighted
      FROM gsc_daily_query_metrics
      WHERE project_id = ${projectId}
        AND gsc_property_id = ${gscProp.id}
        AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
        ${searchClause}
      GROUP BY query_hash
      ORDER BY ${orderExpr}
      LIMIT ${pageSize} OFFSET ${offset}
    `),
  ]);

  const total = toNum(countRows[0]?.total);
  const queryHashes = rawRows.map((r) => r.queryHash);

  const assocPagesMap = new Map<
    string,
    Array<{ pageUrl: string; normalizedPath: string; clicks: number; impressions: number }>
  >();

  if (queryHashes.length > 0) {
    type AssocRow = {
      queryHash: string;
      pageUrl: string;
      clicks: unknown;
      impressions: unknown;
    };
    const assocRows = await client.$queryRaw<AssocRow[]>(Prisma.sql`
      SELECT
        query_hash AS queryHash,
        MAX(page_url) AS pageUrl,
        SUM(clicks) AS clicks,
        SUM(impressions) AS impressions
      FROM gsc_page_query_metrics
      WHERE project_id = ${projectId}
        AND gsc_property_id = ${gscProp.id}
        AND date BETWEEN ${currFrom} AND ${currTo}
        AND query_hash IN (${Prisma.join(queryHashes)})
      GROUP BY query_hash, page_hash
      ORDER BY clicks DESC, impressions DESC
    `);

    for (const ar of assocRows) {
      const list = assocPagesMap.get(ar.queryHash) ?? [];
      if (list.length < 3) {
        list.push({
          pageUrl: ar.pageUrl,
          normalizedPath: normalizeUrlPath(ar.pageUrl),
          clicks: toNum(ar.clicks),
          impressions: toNum(ar.impressions),
        });
        assocPagesMap.set(ar.queryHash, list);
      }
    }
  }

  const rows = rawRows.map((r) => {
    const cClicks = toNum(r.currClicks);
    const cImpr = toNum(r.currImpressions);
    const cCtr = computeCtr(cClicks, cImpr);
    const cPos = computeWeightedPosition(toNum(r.currPosWeighted), cImpr);

    const pClicks = toNum(r.prevClicks);
    const pImpr = toNum(r.prevImpressions);
    const pCtr = computeCtr(pClicks, pImpr);
    const pPos = computeWeightedPosition(toNum(r.prevPosWeighted), pImpr);

    return {
      query: r.query,
      clicks: computeDelta(cClicks, pClicks),
      impressions: computeDelta(cImpr, pImpr),
      ctr: computeDelta(cCtr, pCtr),
      position: computeDelta(cPos, pPos),
      topPages: assocPagesMap.get(r.queryHash) ?? [],
    };
  });

  return {
    connected: true,
    ranges,
    page,
    pageSize,
    total,
    rows,
  };
}

export async function getAnalyticsPages(
  userId: string,
  projectId: string,
  params: AnalyticsQueryParams & {
    search?: string | null;
    sort?: string | null;
    dir?: string | null;
    page?: number;
    pageSize?: number;
  },
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);
  const ranges = resolveDateRanges(params);

  const [gscProp, ga4Prop] = await Promise.all([
    client.gscProperty.findFirst({
      where: { projectId, isSelected: true },
      select: { id: true },
    }),
    client.ga4Property.findFirst({
      where: { projectId, isSelected: true },
      select: { id: true },
    }),
  ]);

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));

  if (!gscProp && !ga4Prop) {
    return {
      gscConnected: false,
      ga4Connected: false,
      ranges,
      page,
      pageSize,
      total: 0,
      rows: [],
    };
  }

  const currFrom = parseIsoDateStrict(ranges.current.from);
  const currTo = parseIsoDateStrict(ranges.current.to);
  const prevFrom = parseIsoDateStrict(ranges.previous.from);
  const prevTo = parseIsoDateStrict(ranges.previous.to);
  const searchTerm = params.search?.trim().toLowerCase() ?? "";

  type GscPageAgg = {
    pageUrl: string;
    currClicks: unknown;
    currImpressions: unknown;
    currPosWeighted: unknown;
    prevClicks: unknown;
    prevImpressions: unknown;
    prevPosWeighted: unknown;
  };
  type Ga4PageAgg = {
    landingPage: string;
    currSessions: unknown;
    currEngaged: unknown;
    currKeyEvents: unknown;
    prevSessions: unknown;
    prevEngaged: unknown;
    prevKeyEvents: unknown;
  };

  const gscSearchClause = searchTerm
    ? Prisma.sql`AND page_url LIKE ${`%${searchTerm}%`}`
    : Prisma.empty;
  const ga4SearchClause = searchTerm
    ? Prisma.sql`AND landing_page LIKE ${`%${searchTerm}%`}`
    : Prisma.empty;

  const [gscRows, ga4Rows] = await Promise.all([
    gscProp
      ? client.$queryRaw<GscPageAgg[]>(Prisma.sql`
          SELECT
            MAX(page_url) AS pageUrl,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN clicks ELSE 0 END) AS currClicks,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN impressions ELSE 0 END) AS currImpressions,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN position * impressions ELSE 0 END) AS currPosWeighted,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN clicks ELSE 0 END) AS prevClicks,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN impressions ELSE 0 END) AS prevImpressions,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN position * impressions ELSE 0 END) AS prevPosWeighted
          FROM gsc_daily_page_metrics
          WHERE project_id = ${projectId}
            AND gsc_property_id = ${gscProp.id}
            AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
            ${gscSearchClause}
          GROUP BY page_hash
          ORDER BY currClicks DESC, currImpressions DESC
          LIMIT 5000
        `)
      : Promise.resolve([]),
    ga4Prop
      ? client.$queryRaw<Ga4PageAgg[]>(Prisma.sql`
          SELECT
            MAX(landing_page) AS landingPage,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN sessions ELSE 0 END) AS currSessions,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN engaged_sessions ELSE 0 END) AS currEngaged,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN key_events ELSE 0 END) AS currKeyEvents,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN sessions ELSE 0 END) AS prevSessions,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN engaged_sessions ELSE 0 END) AS prevEngaged,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN key_events ELSE 0 END) AS prevKeyEvents
          FROM ga4_landing_page_metrics
          WHERE project_id = ${projectId}
            AND ga4_property_id = ${ga4Prop.id}
            AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
            ${ga4SearchClause}
          GROUP BY landing_page_hash
          ORDER BY currSessions DESC
          LIMIT 5000
        `)
      : Promise.resolve([]),
  ]);

  interface Accumulator {
    normalizedPath: string;
    gscUrl: string | null;
    ga4LandingPage: string | null;
    gscCurrClicks: number;
    gscCurrImpr: number;
    gscCurrPosW: number;
    gscPrevClicks: number;
    gscPrevImpr: number;
    gscPrevPosW: number;
    hasGsc: boolean;
    ga4CurrSessions: number;
    ga4CurrEngaged: number;
    ga4CurrKeyEvents: number;
    ga4PrevSessions: number;
    ga4PrevEngaged: number;
    ga4PrevKeyEvents: number;
    hasGa4: boolean;
  }

  const joined = new Map<string, Accumulator>();

  const getOrInit = (normPath: string): Accumulator => {
    let acc = joined.get(normPath);
    if (!acc) {
      acc = {
        normalizedPath: normPath,
        gscUrl: null,
        ga4LandingPage: null,
        gscCurrClicks: 0,
        gscCurrImpr: 0,
        gscCurrPosW: 0,
        gscPrevClicks: 0,
        gscPrevImpr: 0,
        gscPrevPosW: 0,
        hasGsc: false,
        ga4CurrSessions: 0,
        ga4CurrEngaged: 0,
        ga4CurrKeyEvents: 0,
        ga4PrevSessions: 0,
        ga4PrevEngaged: 0,
        ga4PrevKeyEvents: 0,
        hasGa4: false,
      };
      joined.set(normPath, acc);
    }
    return acc;
  };

  for (const r of gscRows) {
    const norm = normalizeUrlPath(r.pageUrl);
    const acc = getOrInit(norm);
    acc.hasGsc = true;
    acc.gscUrl = acc.gscUrl ?? r.pageUrl;
    acc.gscCurrClicks += toNum(r.currClicks);
    acc.gscCurrImpr += toNum(r.currImpressions);
    acc.gscCurrPosW += toNum(r.currPosWeighted);
    acc.gscPrevClicks += toNum(r.prevClicks);
    acc.gscPrevImpr += toNum(r.prevImpressions);
    acc.gscPrevPosW += toNum(r.prevPosWeighted);
  }

  for (const r of ga4Rows) {
    const norm = normalizeUrlPath(r.landingPage);
    const acc = getOrInit(norm);
    acc.hasGa4 = true;
    acc.ga4LandingPage = acc.ga4LandingPage ?? r.landingPage;
    acc.ga4CurrSessions += toNum(r.currSessions);
    acc.ga4CurrEngaged += toNum(r.currEngaged);
    acc.ga4CurrKeyEvents += toNum(r.currKeyEvents);
    acc.ga4PrevSessions += toNum(r.prevSessions);
    acc.ga4PrevEngaged += toNum(r.prevEngaged);
    acc.ga4PrevKeyEvents += toNum(r.prevKeyEvents);
  }

  let mapped = Array.from(joined.values()).map((acc) => {
    const gsc = acc.hasGsc
      ? {
          clicks: computeDelta(acc.gscCurrClicks, acc.gscPrevClicks),
          impressions: computeDelta(acc.gscCurrImpr, acc.gscPrevImpr),
          ctr: computeDelta(
            computeCtr(acc.gscCurrClicks, acc.gscCurrImpr),
            computeCtr(acc.gscPrevClicks, acc.gscPrevImpr)
          ),
          position: computeDelta(
            computeWeightedPosition(acc.gscCurrPosW, acc.gscCurrImpr),
            computeWeightedPosition(acc.gscPrevPosW, acc.gscPrevImpr)
          ),
        }
      : null;

    const ga4 = acc.hasGa4
      ? {
          sessions: computeDelta(acc.ga4CurrSessions, acc.ga4PrevSessions),
          engagedSessions: computeDelta(acc.ga4CurrEngaged, acc.ga4PrevEngaged),
          engagementRate: computeDelta(
            computeEngagementRate(acc.ga4CurrEngaged, acc.ga4CurrSessions),
            computeEngagementRate(acc.ga4PrevEngaged, acc.ga4PrevSessions)
          ),
          keyEvents: computeDelta(acc.ga4CurrKeyEvents, acc.ga4PrevKeyEvents),
        }
      : null;

    return {
      normalizedPath: acc.normalizedPath,
      gscUrl: acc.gscUrl,
      ga4LandingPage: acc.ga4LandingPage,
      gsc,
      ga4,
    };
  });

  if (searchTerm) {
    mapped = mapped.filter(
      (r) =>
        r.normalizedPath.toLowerCase().includes(searchTerm) ||
        (r.gscUrl?.toLowerCase().includes(searchTerm) ?? false) ||
        (r.ga4LandingPage?.toLowerCase().includes(searchTerm) ?? false)
    );
  }

  const sortCol = params.sort ?? (gscProp ? "clicks" : "sessions");
  const mult = params.dir === "asc" ? 1 : -1;
  mapped.sort((a, b) => {
    let va = 0;
    let vb = 0;
    switch (sortCol) {
      case "impressions":
        va = a.gsc?.impressions.current ?? 0;
        vb = b.gsc?.impressions.current ?? 0;
        break;
      case "ctr":
        va = a.gsc?.ctr.current ?? 0;
        vb = b.gsc?.ctr.current ?? 0;
        break;
      case "position":
        va = a.gsc?.position.current ?? 999;
        vb = b.gsc?.position.current ?? 999;
        break;
      case "sessions":
        va = a.ga4?.sessions.current ?? 0;
        vb = b.ga4?.sessions.current ?? 0;
        break;
      case "engagementRate":
        va = a.ga4?.engagementRate.current ?? 0;
        vb = b.ga4?.engagementRate.current ?? 0;
        break;
      case "keyEvents":
        va = a.ga4?.keyEvents.current ?? 0;
        vb = b.ga4?.keyEvents.current ?? 0;
        break;
      case "path":
        return a.normalizedPath.localeCompare(b.normalizedPath) * mult;
      default:
        va = a.gsc?.clicks.current ?? a.ga4?.sessions.current ?? 0;
        vb = b.gsc?.clicks.current ?? b.ga4?.sessions.current ?? 0;
    }
    return (va - vb) * mult;
  });

  const total = mapped.length;
  const start = (page - 1) * pageSize;
  const rows = mapped.slice(start, start + pageSize);

  return {
    gscConnected: Boolean(gscProp),
    ga4Connected: Boolean(ga4Prop),
    ranges,
    page,
    pageSize,
    total,
    rows,
  };
}

export async function getAnalyticsCountries(
  userId: string,
  projectId: string,
  params: AnalyticsQueryParams,
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);
  const ranges = resolveDateRanges(params);

  const [gscProp, ga4Prop] = await Promise.all([
    client.gscProperty.findFirst({ where: { projectId, isSelected: true }, select: { id: true } }),
    client.ga4Property.findFirst({ where: { projectId, isSelected: true }, select: { id: true } }),
  ]);

  const currFrom = parseIsoDateStrict(ranges.current.from);
  const currTo = parseIsoDateStrict(ranges.current.to);
  const prevFrom = parseIsoDateStrict(ranges.previous.from);
  const prevTo = parseIsoDateStrict(ranges.previous.to);

  type GscCountryRow = {
    country: string;
    currClicks: unknown;
    currImpressions: unknown;
    currPosWeighted: unknown;
    prevClicks: unknown;
    prevImpressions: unknown;
    prevPosWeighted: unknown;
  };
  type Ga4CountryRow = {
    country: string;
    currSessions: unknown;
    currEngaged: unknown;
    currKeyEvents: unknown;
    prevSessions: unknown;
    prevEngaged: unknown;
    prevKeyEvents: unknown;
  };

  const [gscRaw, ga4Raw] = await Promise.all([
    gscProp
      ? client.$queryRaw<GscCountryRow[]>(Prisma.sql`
          SELECT
            country,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN clicks ELSE 0 END) AS currClicks,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN impressions ELSE 0 END) AS currImpressions,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN position * impressions ELSE 0 END) AS currPosWeighted,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN clicks ELSE 0 END) AS prevClicks,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN impressions ELSE 0 END) AS prevImpressions,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN position * impressions ELSE 0 END) AS prevPosWeighted
          FROM gsc_country_device_metrics
          WHERE project_id = ${projectId}
            AND gsc_property_id = ${gscProp.id}
            AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
          GROUP BY country
          ORDER BY currClicks DESC, currImpressions DESC
          LIMIT 250
        `)
      : Promise.resolve([]),
    ga4Prop
      ? client.$queryRaw<Ga4CountryRow[]>(Prisma.sql`
          SELECT
            country,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN sessions ELSE 0 END) AS currSessions,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN engaged_sessions ELSE 0 END) AS currEngaged,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN key_events ELSE 0 END) AS currKeyEvents,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN sessions ELSE 0 END) AS prevSessions,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN engaged_sessions ELSE 0 END) AS prevEngaged,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN key_events ELSE 0 END) AS prevKeyEvents
          FROM ga4_country_device_metrics
          WHERE project_id = ${projectId}
            AND ga4_property_id = ${ga4Prop.id}
            AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
          GROUP BY country
          ORDER BY currSessions DESC
          LIMIT 250
        `)
      : Promise.resolve([]),
  ]);

  return {
    gscConnected: Boolean(gscProp),
    ga4Connected: Boolean(ga4Prop),
    ranges,
    gscCountries: gscRaw.map((r) => {
      const cClicks = toNum(r.currClicks);
      const cImpr = toNum(r.currImpressions);
      const pClicks = toNum(r.prevClicks);
      const pImpr = toNum(r.prevImpressions);
      return {
        country: r.country,
        clicks: computeDelta(cClicks, pClicks),
        impressions: computeDelta(cImpr, pImpr),
        ctr: computeDelta(computeCtr(cClicks, cImpr), computeCtr(pClicks, pImpr)),
        position: computeDelta(
          computeWeightedPosition(toNum(r.currPosWeighted), cImpr),
          computeWeightedPosition(toNum(r.prevPosWeighted), pImpr)
        ),
      };
    }),
    ga4Countries: ga4Raw.map((r) => {
      const cSess = toNum(r.currSessions);
      const cEng = toNum(r.currEngaged);
      const pSess = toNum(r.prevSessions);
      const pEng = toNum(r.prevEngaged);
      return {
        country: r.country,
        sessions: computeDelta(cSess, pSess),
        engagedSessions: computeDelta(cEng, pEng),
        engagementRate: computeDelta(
          computeEngagementRate(cEng, cSess),
          computeEngagementRate(pEng, pSess)
        ),
        keyEvents: computeDelta(toNum(r.currKeyEvents), toNum(r.prevKeyEvents)),
      };
    }),
  };
}

export async function getAnalyticsDevices(
  userId: string,
  projectId: string,
  params: AnalyticsQueryParams,
  client: PrismaClient = prisma
) {
  await requireProjectAccess(userId, projectId, "MEMBER", client);
  const ranges = resolveDateRanges(params);

  const [gscProp, ga4Prop] = await Promise.all([
    client.gscProperty.findFirst({ where: { projectId, isSelected: true }, select: { id: true } }),
    client.ga4Property.findFirst({ where: { projectId, isSelected: true }, select: { id: true } }),
  ]);

  const currFrom = parseIsoDateStrict(ranges.current.from);
  const currTo = parseIsoDateStrict(ranges.current.to);
  const prevFrom = parseIsoDateStrict(ranges.previous.from);
  const prevTo = parseIsoDateStrict(ranges.previous.to);

  type GscDevRow = {
    device: string;
    currClicks: unknown;
    currImpressions: unknown;
    currPosWeighted: unknown;
    prevClicks: unknown;
    prevImpressions: unknown;
    prevPosWeighted: unknown;
  };
  type Ga4DevRow = {
    deviceCategory: string;
    currSessions: unknown;
    currEngaged: unknown;
    currKeyEvents: unknown;
    prevSessions: unknown;
    prevEngaged: unknown;
    prevKeyEvents: unknown;
  };

  const [gscRaw, ga4Raw] = await Promise.all([
    gscProp
      ? client.$queryRaw<GscDevRow[]>(Prisma.sql`
          SELECT
            device,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN clicks ELSE 0 END) AS currClicks,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN impressions ELSE 0 END) AS currImpressions,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN position * impressions ELSE 0 END) AS currPosWeighted,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN clicks ELSE 0 END) AS prevClicks,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN impressions ELSE 0 END) AS prevImpressions,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN position * impressions ELSE 0 END) AS prevPosWeighted
          FROM gsc_country_device_metrics
          WHERE project_id = ${projectId}
            AND gsc_property_id = ${gscProp.id}
            AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
          GROUP BY device
        `)
      : Promise.resolve([]),
    ga4Prop
      ? client.$queryRaw<Ga4DevRow[]>(Prisma.sql`
          SELECT
            device_category AS deviceCategory,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN sessions ELSE 0 END) AS currSessions,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN engaged_sessions ELSE 0 END) AS currEngaged,
            SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN key_events ELSE 0 END) AS currKeyEvents,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN sessions ELSE 0 END) AS prevSessions,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN engaged_sessions ELSE 0 END) AS prevEngaged,
            SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN key_events ELSE 0 END) AS prevKeyEvents
          FROM ga4_country_device_metrics
          WHERE project_id = ${projectId}
            AND ga4_property_id = ${ga4Prop.id}
            AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
          GROUP BY device_category
        `)
      : Promise.resolve([]),
  ]);

  const deviceKeys = new Set<string>();
  const gscMap = new Map<string, GscDevRow>();
  const ga4Map = new Map<string, Ga4DevRow>();

  for (const r of gscRaw) {
    const key = r.device.toUpperCase();
    deviceKeys.add(key);
    gscMap.set(key, r);
  }
  for (const r of ga4Raw) {
    const key = r.deviceCategory.toUpperCase();
    deviceKeys.add(key);
    ga4Map.set(key, r);
  }

  const rows = Array.from(deviceKeys).map((device) => {
    const g = gscMap.get(device);
    const a = ga4Map.get(device);

    const gsc = g
      ? (() => {
          const cClicks = toNum(g.currClicks);
          const cImpr = toNum(g.currImpressions);
          const pClicks = toNum(g.prevClicks);
          const pImpr = toNum(g.prevImpressions);
          return {
            clicks: computeDelta(cClicks, pClicks),
            impressions: computeDelta(cImpr, pImpr),
            ctr: computeDelta(computeCtr(cClicks, cImpr), computeCtr(pClicks, pImpr)),
            position: computeDelta(
              computeWeightedPosition(toNum(g.currPosWeighted), cImpr),
              computeWeightedPosition(toNum(g.prevPosWeighted), pImpr)
            ),
          };
        })()
      : null;

    const ga4 = a
      ? (() => {
          const cSess = toNum(a.currSessions);
          const cEng = toNum(a.currEngaged);
          const pSess = toNum(a.prevSessions);
          const pEng = toNum(a.prevEngaged);
          return {
            sessions: computeDelta(cSess, pSess),
            engagedSessions: computeDelta(cEng, pEng),
            engagementRate: computeDelta(
              computeEngagementRate(cEng, cSess),
              computeEngagementRate(pEng, pSess)
            ),
            keyEvents: computeDelta(toNum(a.currKeyEvents), toNum(a.prevKeyEvents)),
          };
        })()
      : null;

    return { device, gsc, ga4 };
  });

  rows.sort(
    (a, b) =>
      (b.gsc?.clicks.current ?? b.ga4?.sessions.current ?? 0) -
      (a.gsc?.clicks.current ?? a.ga4?.sessions.current ?? 0)
  );

  return {
    gscConnected: Boolean(gscProp),
    ga4Connected: Boolean(ga4Prop),
    ranges,
    rows,
  };
}
