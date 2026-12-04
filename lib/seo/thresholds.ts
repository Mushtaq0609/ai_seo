export const THRESHOLDS_VERSION = "1.0.0" as const;

export interface PositionCtrBand {
  label: string;
  minPos: number;
  maxPos: number;
  expectedCtr: number;
  lowCtrThreshold: number;
}

export interface SeoThresholds {
  /** Minimum current-period impressions required before flagging a page for low CTR. */
  minImpressionsForLowCtr: number;
  /** Minimum current-period impressions required before flagging a query for low CTR. */
  minImpressionsForQueryLowCtr: number;
  /** Minimum baseline (comparison) clicks required before flagging a click decline. */
  minClicksForDrop: number;
  /** Minimum baseline (comparison) impressions required before flagging an impression decline. */
  minImpressionsForDrop: number;
  /** Minimum current-period impressions required before flagging impression growth. */
  minImpressionsForGrowth: number;
  /** Minimum absolute position movement (in SERP ranks) to treat ranking movement as meaningful. */
  minPositionDelta: number;
  /** Minimum impressions in current and comparison windows before flagging position changes. */
  minImpressionsForPositionRule: number;
  /** Minimum combined impressions for a query before evaluating multi-page overlap. */
  minImpressionsForOverlap: number;
  /** Minimum impressions on the secondary URL to avoid single-impression noise. */
  minSecondaryPageImpressionsForOverlap: number;
  /** Minimum share of query impressions held by a secondary URL to count as split/overlap. */
  minSecondaryPageShareForOverlap: number;
  /** Maximum share held by the top URL above which a query is considered clearly consolidated rather than split. */
  maxDominantPageShareForOverlap: number;
  /** Minimum GA4 organic sessions on a page before evaluating engagement rate issues. */
  minSessionsForEngagementIssue: number;
  /** Organic engagement rate (0..1) below which high-visibility pages are flagged for weak engagement. */
  lowEngagementRateThreshold: number;
  /** Minimum GSC impressions on a page to pair with weak GA4 engagement. */
  minImpressionsForVisibilityEngagementRule: number;
  /** Minimum site-wide GA4 key events required before running conversion gap rules. */
  minSiteKeyEventsForConversionRule: number;
  /** Minimum fractional decline (0.20 = -20%) for decline rules. */
  minDropPct: number;
  /** Minimum fractional growth (0.25 = +25%) for growth rules. */
  minGrowthPct: number;
  /** Minimum percentage-point gap between GSC click % change and GA4 organic session % change. */
  minDivergencePctGap: number;
  /** Minimum site-level clicks before running GSC vs GA4 divergence rule. */
  minSiteClicksForDivergence: number;
  /** Minimum site-level GA4 organic sessions before running GSC vs GA4 divergence rule. */
  minSiteSessionsForDivergence: number;
  /** Minimum comparison day coverage ratio (0..1) expected for high-confidence period comparisons. */
  minComparisonCoverageRatio: number;
  /** Position-band expected CTR benchmarks (positions > 20 are excluded from low-CTR alerts). */
  ctrBands: PositionCtrBand[];
}

export const DEFAULT_SEO_THRESHOLDS: SeoThresholds = {
  minImpressionsForLowCtr: 200,
  minImpressionsForQueryLowCtr: 200,
  minClicksForDrop: 20,
  minImpressionsForDrop: 300,
  minImpressionsForGrowth: 200,
  minPositionDelta: 2.0,
  minImpressionsForPositionRule: 150,
  minImpressionsForOverlap: 100,
  minSecondaryPageImpressionsForOverlap: 30,
  minSecondaryPageShareForOverlap: 0.15,
  maxDominantPageShareForOverlap: 0.8,
  minSessionsForEngagementIssue: 50,
  lowEngagementRateThreshold: 0.35,
  minImpressionsForVisibilityEngagementRule: 300,
  minSiteKeyEventsForConversionRule: 1,
  minDropPct: 0.2,
  minGrowthPct: 0.25,
  minDivergencePctGap: 0.25,
  minSiteClicksForDivergence: 50,
  minSiteSessionsForDivergence: 50,
  minComparisonCoverageRatio: 0.7,
  ctrBands: [
    {
      label: "Positions 1.0–3.0",
      minPos: 1,
      maxPos: 3,
      expectedCtr: 0.08,
      lowCtrThreshold: 0.04,
    },
    {
      label: "Positions 3.1–5.0",
      minPos: 3.0001,
      maxPos: 5,
      expectedCtr: 0.045,
      lowCtrThreshold: 0.022,
    },
    {
      label: "Positions 5.1–10.0",
      minPos: 5.0001,
      maxPos: 10,
      expectedCtr: 0.025,
      lowCtrThreshold: 0.012,
    },
    {
      label: "Positions 10.1–20.0",
      minPos: 10.0001,
      maxPos: 20,
      expectedCtr: 0.01,
      lowCtrThreshold: 0.004,
    },
  ],
};

export function getPositionBandBenchmark(
  avgPosition: number,
  thresholds: SeoThresholds = DEFAULT_SEO_THRESHOLDS
): PositionCtrBand | null {
  if (!Number.isFinite(avgPosition) || avgPosition <= 0 || avgPosition > 20) {
    return null;
  }

  for (const band of thresholds.ctrBands) {
    if (avgPosition >= band.minPos && avgPosition <= band.maxPos) {
      return band;
    }
  }

  return null;
}
