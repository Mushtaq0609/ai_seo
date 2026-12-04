import { computeDelta } from "@/lib/analytics/calculations";
import type { SeoThresholds } from "@/lib/seo/thresholds";
import type { AnalysisDataset, GeneratedFinding } from "@/lib/seo/types";
import {
  capConfidence,
  deltaRatio,
  evaluatePeriodComparisonLimitations,
  formatInt,
  formatPct,
  formatSignedPct,
  hasAdequateCompareCoverage,
} from "@/lib/seo/rules/shared";

export function evaluateDivergenceRules(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds
): GeneratedFinding[] {
  const { coverage, siteTotals, compareRange } = dataset;
  if (
    !coverage.hasGscProperty ||
    !coverage.hasGa4Property ||
    !hasAdequateCompareCoverage(dataset, thresholds) ||
    !compareRange ||
    !siteTotals.gscCompare ||
    !siteTotals.ga4Current ||
    !siteTotals.ga4Compare ||
    coverage.ga4DaysPresent === 0 ||
    coverage.ga4CompareDaysPresent === 0
  ) {
    return [];
  }

  const gscBaselineOk =
    Math.max(siteTotals.gscCurrent.clicks, siteTotals.gscCompare.clicks) >=
    thresholds.minSiteClicksForDivergence;
  const ga4BaselineOk =
    Math.max(siteTotals.ga4Current.sessions, siteTotals.ga4Compare.sessions) >=
    thresholds.minSiteSessionsForDivergence;

  if (!gscBaselineOk || !ga4BaselineOk) {
    return [];
  }

  const gscDelta = computeDelta(
    siteTotals.gscCurrent.clicks,
    siteTotals.gscCompare.clicks
  );
  const ga4Delta = computeDelta(
    siteTotals.ga4Current.sessions,
    siteTotals.ga4Compare.sessions
  );
  const gscClickRatio = deltaRatio(gscDelta);
  const ga4SessionRatio = deltaRatio(ga4Delta);

  if (gscClickRatio === null || ga4SessionRatio === null) {
    return [];
  }

  const gap = Math.abs(gscClickRatio - ga4SessionRatio);
  if (gap < thresholds.minDivergencePctGap) {
    return [];
  }

  const opposingDirections =
    (gscClickRatio > 0.05 && ga4SessionRatio < -0.05) ||
    (gscClickRatio < -0.05 && ga4SessionRatio > 0.05);

  const { confidenceFloor, limitations } = evaluatePeriodComparisonLimitations(
    dataset,
    thresholds,
    { includeGa4: true, includeGa4Compare: true }
  );

  const windowLabel = `${dataset.currentRange.from} to ${dataset.currentRange.to}`;
  const compareWindowLabel = `${compareRange.from} to ${compareRange.to}`;

  const severity =
    opposingDirections && gap >= 0.4
      ? "HIGH"
      : opposingDirections || gap >= 0.35
        ? "MEDIUM"
        : "LOW";

  return [
    {
      ruleId: "GSC_GA4_DIVERGENCE",
      category: "CROSS_SOURCE_DIVERGENCE",
      severity,
      confidence: capConfidence(
        opposingDirections ? "MEDIUM" : "LOW",
        confidenceFloor
      ),
      title: `GSC clicks (${formatSignedPct(gscClickRatio)}) and GA4 organic sessions (${formatSignedPct(ga4SessionRatio)}) diverged`,
      measuredFact: `Comparing ${windowLabel} against ${compareWindowLabel}, GSC site clicks moved from ${formatInt(siteTotals.gscCompare.clicks)} to ${formatInt(siteTotals.gscCurrent.clicks)} (${formatSignedPct(gscClickRatio)}), while GA4 Organic Search sessions moved from ${formatInt(siteTotals.ga4Compare.sessions)} to ${formatInt(siteTotals.ga4Current.sessions)} (${formatSignedPct(ga4SessionRatio)}).`,
      calculatedObservation: `The two organic traffic metrics diverged by ${(gap * 100).toFixed(1)} percentage points${opposingDirections ? " in opposite directions" : ""}, exceeding the ${formatPct(thresholds.minDivergencePctGap, 0)} cross-source divergence threshold.`,
      diagnosticHypothesis:
        "Measurement methodology differences frequently explain GSC vs GA4 divergence without implying a ranking error: consent banner acceptance changes, missing/broken GA4 tags, redirect chains stripping referrers, shifts in non-Google search engines (included in GA4 Organic Search), or multi-click single-session behavior.",
      recommendedNextStep:
        "Audit GA4 tag firing and cookie-consent rejection rates on top organic landing pages, check if redirects altered landing referrers, and compare non-Google search traffic in GA4.",
      affectedUrl: null,
      affectedQuery: null,
      relatedEntities: null,
      evidence: {
        window: windowLabel,
        compareWindow: compareWindowLabel,
        gscCurrentClicks: siteTotals.gscCurrent.clicks,
        gscCompareClicks: siteTotals.gscCompare.clicks,
        gscClickPctChange: gscClickRatio,
        ga4CurrentSessions: siteTotals.ga4Current.sessions,
        ga4CompareSessions: siteTotals.ga4Compare.sessions,
        ga4SessionPctChange: ga4SessionRatio,
        divergencePctPoints: Number((gap * 100).toFixed(1)),
        opposingDirections,
      },
      dataLimitations: [
        ...limitations,
        "GSC measures Google Search clicks; GA4 measures sessions attributed to Organic Search across all search engines after tracking scripts and consent settings apply.",
      ],
    },
  ];
}
