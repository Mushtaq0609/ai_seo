import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireProjectAccess } from "@/lib/rbac";
import {
  computeCtr,
  computeDelta,
  computeWeightedPosition,
  normalizeUrlPath,
  type MetricDelta,
} from "@/lib/analytics/calculations";
import {
  parseIsoDateStrict,
  resolveDateRanges,
  type ResolvedDateRanges,
} from "@/lib/analytics/date-ranges";
import type { AnalyticsQueryParams } from "@/lib/services/analytics-service";
import { getPositionBandBenchmark } from "@/lib/seo/thresholds";

export type QueryMovementBucket = "lost" | "gained" | "needs_work";

export const MIN_MOVEMENT_IMPRESSIONS = 50;

export interface QueryMovementRow {
  query: string;
  queryHash: string;
  bucket: QueryMovementBucket;
  reason: string;
  impactScore: number;
  clicks: MetricDelta;
  impressions: MetricDelta;
  ctr: MetricDelta;
  position: MetricDelta;
  topPages: Array<{
    pageUrl: string;
    normalizedPath: string;
    clicks: number;
    impressions: number;
  }>;
}

export interface QueryMovementsResult {
  connected: boolean;
  ranges: ResolvedDateRanges;
  minImpressionsThreshold: number;
  counts: {
    all: number;
    lost: number;
    gained: number;
    needsWork: number;
  };
  page: number;
  pageSize: number;
  total: number;
  rows: QueryMovementRow[];
}

export interface RawQueryAggregateInput {
  query: string;
  queryHash?: string;
  currClicks: number;
  currImpressions: number;
  currWeightedPosSum: number;
  prevClicks: number;
  prevImpressions: number;
  prevWeightedPosSum: number;
}

function toNum(v: unknown): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v === "bigint") return Number(v);
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function classifyQueryMovement(
  input: RawQueryAggregateInput
): Omit<QueryMovementRow, "topPages"> | null {
  const {
    query,
    queryHash = "",
    currClicks,
    currImpressions,
    currWeightedPosSum,
    prevClicks,
    prevImpressions,
    prevWeightedPosSum,
  } = input;

  if (Math.max(currImpressions, prevImpressions) < MIN_MOVEMENT_IMPRESSIONS) {
    return null;
  }

  const currCtr = computeCtr(currClicks, currImpressions);
  const prevCtr = computeCtr(prevClicks, prevImpressions);
  const currPos = computeWeightedPosition(currWeightedPosSum, currImpressions);
  const prevPos = computeWeightedPosition(prevWeightedPosSum, prevImpressions);

  const clicks = computeDelta(currClicks, prevClicks);
  const impressions = computeDelta(currImpressions, prevImpressions);
  const ctr = computeDelta(currCtr, prevCtr);
  const position = computeDelta(currPos, prevPos);

  let bucket: QueryMovementBucket | null = null;
  let reason = "";
  let impactScore = 0;

  // 1. Lost: meaningful baseline that disappeared or dropped >= 70%
  if (prevImpressions >= MIN_MOVEMENT_IMPRESSIONS) {
    const imprDropPct =
      currImpressions === 0
        ? 100
        : ((prevImpressions - currImpressions) / prevImpressions) * 100;
    const clickDropPct =
      prevClicks >= 5
        ? currClicks === 0
          ? 100
          : ((prevClicks - currClicks) / prevClicks) * 100
        : 0;

    if (currImpressions === 0) {
      bucket = "lost";
      reason = `Dropped to 0 impressions (down from ${prevImpressions.toLocaleString()})`;
      impactScore = prevImpressions + prevClicks * 10;
    } else if (imprDropPct >= 70 || (prevClicks >= 5 && clickDropPct >= 70)) {
      bucket = "lost";
      const pctLabel =
        prevClicks >= 5 && clickDropPct >= 70
          ? `${clickDropPct.toFixed(0)}% drop in clicks (${prevClicks} -> ${currClicks})`
          : `${imprDropPct.toFixed(0)}% drop in impressions (${prevImpressions} -> ${currImpressions})`;
      reason = pctLabel;
      impactScore = Math.max(prevImpressions - currImpressions, (prevClicks - currClicks) * 10);
    }
  }

  // 2. Gained: new queries (0 in comparison) or >= 100% click/impression growth
  if (!bucket && currImpressions >= MIN_MOVEMENT_IMPRESSIONS) {
    const imprGrowthPct =
      prevImpressions > 0 ? ((currImpressions - prevImpressions) / prevImpressions) * 100 : null;
    const clickGrowthPct =
      prevClicks >= 3 ? ((currClicks - prevClicks) / prevClicks) * 100 : null;

    if (prevImpressions === 0) {
      bucket = "gained";
      reason = `New query this period (${currImpressions.toLocaleString()} impressions, ${currClicks.toLocaleString()} clicks)`;
      impactScore = currImpressions + currClicks * 10;
    } else if (
      (imprGrowthPct !== null && imprGrowthPct >= 100) ||
      (clickGrowthPct !== null && clickGrowthPct >= 100)
    ) {
      bucket = "gained";
      reason =
        clickGrowthPct !== null && clickGrowthPct >= 100
          ? `Clicks grew +${clickGrowthPct.toFixed(0)}% (${prevClicks} -> ${currClicks})`
          : `Impressions grew +${(imprGrowthPct ?? 0).toFixed(0)}% (${prevImpressions} -> ${currImpressions})`;
      impactScore = Math.max(currImpressions - prevImpressions, (currClicks - prevClicks) * 10);
    }
  }

  // 3. Needs Work: striking-distance (pos 4.0-20.0) with low CTR, or >= 2.0 position loss
  if (!bucket && currImpressions >= MIN_MOVEMENT_IMPRESSIONS) {
    const posLoss = prevImpressions >= MIN_MOVEMENT_IMPRESSIONS && prevPos > 0 ? currPos - prevPos : 0;
    const band = currPos >= 4.0 && currPos <= 20.0 ? getPositionBandBenchmark(currPos) : null;
    const isLowCtrStriking = band !== null && currCtr < band.lowCtrThreshold;

    if (posLoss >= 2.0) {
      bucket = "needs_work";
      reason = `Lost ${posLoss.toFixed(1)} positions (#${prevPos.toFixed(1)} -> #${currPos.toFixed(1)})`;
      impactScore = Math.round(currImpressions * (1 + posLoss / 5));
    } else if (isLowCtrStriking && band) {
      bucket = "needs_work";
      reason = `Ranking #${currPos.toFixed(1)} with ${(currCtr * 100).toFixed(2)}% CTR (below ${(band.lowCtrThreshold * 100).toFixed(1)}% benchmark)`;
      impactScore = Math.round(currImpressions * Math.max(0.01, band.expectedCtr - currCtr) * 10);
    }
  }

  if (!bucket) return null;

  return {
    query,
    queryHash,
    bucket,
    reason,
    impactScore,
    clicks,
    impressions,
    ctr,
    position,
  };
}

export async function getQueryMovements(
  userId: string,
  projectId: string,
  params: AnalyticsQueryParams & {
    bucket?: string | null;
    search?: string | null;
    sort?: string | null;
    dir?: string | null;
    page?: number;
    pageSize?: number;
  },
  client: PrismaClient = prisma
): Promise<QueryMovementsResult> {
  await requireProjectAccess(userId, projectId, "MEMBER", client);
  const ranges = resolveDateRanges(params);

  const gscProp = await client.gscProperty.findFirst({
    where: { projectId, isSelected: true },
    select: { id: true },
  });

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));

  if (!gscProp) {
    return {
      connected: false,
      ranges,
      minImpressionsThreshold: MIN_MOVEMENT_IMPRESSIONS,
      counts: { all: 0, lost: 0, gained: 0, needsWork: 0 },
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

  type RawQueryRow = {
    queryHash: string;
    query: string;
    currClicks: unknown;
    currImpressions: unknown;
    currPosWeighted: unknown;
    prevClicks: unknown;
    prevImpressions: unknown;
    prevPosWeighted: unknown;
  };

  const rawRows = await client.$queryRaw<RawQueryRow[]>(Prisma.sql`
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
    HAVING GREATEST(
      SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN impressions ELSE 0 END),
      SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN impressions ELSE 0 END)
    ) >= ${MIN_MOVEMENT_IMPRESSIONS}
    ORDER BY GREATEST(
      SUM(CASE WHEN date BETWEEN ${currFrom} AND ${currTo} THEN impressions ELSE 0 END),
      SUM(CASE WHEN date BETWEEN ${prevFrom} AND ${prevTo} THEN impressions ELSE 0 END)
    ) DESC
    LIMIT 2000
  `);

  const classified: Array<Omit<QueryMovementRow, "topPages">> = [];
  for (const r of rawRows) {
    const item = classifyQueryMovement({
      query: r.query,
      queryHash: r.queryHash,
      currClicks: toNum(r.currClicks),
      currImpressions: toNum(r.currImpressions),
      currWeightedPosSum: toNum(r.currPosWeighted),
      prevClicks: toNum(r.prevClicks),
      prevImpressions: toNum(r.prevImpressions),
      prevWeightedPosSum: toNum(r.prevPosWeighted),
    });
    if (item) classified.push(item);
  }

  let lostCount = 0;
  let gainedCount = 0;
  let needsWorkCount = 0;
  for (const item of classified) {
    if (item.bucket === "lost") lostCount += 1;
    else if (item.bucket === "gained") gainedCount += 1;
    else needsWorkCount += 1;
  }

  const bucketFilter = params.bucket?.trim().toLowerCase();
  const filtered =
    bucketFilter === "lost" || bucketFilter === "gained" || bucketFilter === "needs_work"
      ? classified.filter((item) => item.bucket === bucketFilter)
      : classified;

  const sortCol = params.sort ?? "impact";
  const sortDir = params.dir === "asc" ? 1 : -1;

  filtered.sort((a, b) => {
    if (sortCol === "query") return sortDir * a.query.localeCompare(b.query);
    if (sortCol === "clicks") return sortDir * (a.clicks.current - b.clicks.current);
    if (sortCol === "impressions") return sortDir * (a.impressions.current - b.impressions.current);
    if (sortCol === "ctr") return sortDir * (a.ctr.current - b.ctr.current);
    if (sortCol === "position") return sortDir * (a.position.current - b.position.current);
    return sortDir * (a.impactScore - b.impactScore);
  });

  const total = filtered.length;
  const offset = (page - 1) * pageSize;
  const paged = filtered.slice(offset, offset + pageSize);

  const assocPagesMap = new Map<
    string,
    Array<{ pageUrl: string; normalizedPath: string; clicks: number; impressions: number }>
  >();

  const hashes = paged.map((r) => r.queryHash).filter(Boolean);
  if (hashes.length > 0) {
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
        AND ((date BETWEEN ${currFrom} AND ${currTo}) OR (date BETWEEN ${prevFrom} AND ${prevTo}))
        AND query_hash IN (${Prisma.join(hashes)})
      GROUP BY query_hash, page_hash
      ORDER BY impressions DESC, clicks DESC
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

  return {
    connected: true,
    ranges,
    minImpressionsThreshold: MIN_MOVEMENT_IMPRESSIONS,
    counts: {
      all: classified.length,
      lost: lostCount,
      gained: gainedCount,
      needsWork: needsWorkCount,
    },
    page,
    pageSize,
    total,
    rows: paged.map((item) => ({
      ...item,
      topPages: assocPagesMap.get(item.queryHash) ?? [],
    })),
  };
}
