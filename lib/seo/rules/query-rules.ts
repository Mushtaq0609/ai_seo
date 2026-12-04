import { computeDelta } from "@/lib/analytics/calculations";
import { getPositionBandBenchmark, type SeoThresholds } from "@/lib/seo/thresholds";
import type { AnalysisDataset, GeneratedFinding } from "@/lib/seo/types";
import {
  capConfidence,
  deltaRatio,
  evaluatePeriodComparisonLimitations,
  formatInt,
  formatPct,
  formatPos,
  formatSignedPct,
  hasAdequateCompareCoverage,
} from "@/lib/seo/rules/shared";

export function evaluateQueryRules(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds
): GeneratedFinding[] {
  const findings: GeneratedFinding[] = [];
  const windowLabel = `${dataset.currentRange.from} to ${dataset.currentRange.to}`;
  const compareWindowLabel = dataset.compareRange
    ? `${dataset.compareRange.from} to ${dataset.compareRange.to}`
    : null;
  const compareReady = hasAdequateCompareCoverage(dataset, thresholds);

  for (const item of dataset.queries) {
    const { current, compare } = item;

    // 1. Query with high impressions and low CTR vs position band
    const band = getPositionBandBenchmark(current.avgPosition, thresholds);
    if (
      current.impressions >= thresholds.minImpressionsForQueryLowCtr &&
      band !== null &&
      current.ctr < band.lowCtrThreshold
    ) {
      const { confidenceFloor, limitations } =
        evaluatePeriodComparisonLimitations(dataset, thresholds, {
          weakSample:
            current.impressions < thresholds.minImpressionsForQueryLowCtr * 2,
        });
      const confidence =
        dataset.coverage.gscCoverageRatio >= thresholds.minComparisonCoverageRatio
          ? current.impressions >= 1000
            ? "HIGH"
            : "MEDIUM"
          : capConfidence("MEDIUM", confidenceFloor);
      const estimatedBenchmarkClicks = Math.round(
        current.impressions * band.expectedCtr
      );
      const clickGap = Math.max(0, estimatedBenchmarkClicks - current.clicks);

      findings.push({
        ruleId: "QUERY_HIGH_IMPRESSIONS_LOW_CTR",
        category: "CTR_OPPORTUNITY",
        severity:
          current.impressions >= 1500 && current.avgPosition <= 5
            ? "HIGH"
            : "MEDIUM",
        confidence,
        title: `Low CTR (${formatPct(current.ctr, 2)}) for high-impression query "${item.query}"`,
        measuredFact: `From ${windowLabel}, query "${item.query}" recorded ${formatInt(current.impressions)} impressions, ${formatInt(current.clicks)} clicks, ${formatPct(current.ctr, 2)} weighted CTR, and weighted average position ${formatPos(current.avgPosition)}.`,
        calculatedObservation: `Query CTR (${formatPct(current.ctr, 2)}) falls below the ${band.label} threshold (${formatPct(band.lowCtrThreshold, 1)}). Matching the ${formatPct(band.expectedCtr, 1)} benchmark corresponds to ~${formatInt(clickGap)} potential additional clicks (estimate only).`,
        diagnosticHypothesis:
          "Ranking snippets may not clearly match what searchers expect for this query, or SERP features (map packs, shopping units, featured snippets, ads) may draw clicks above organic links.",
        recommendedNextStep:
          "Identify which landing page ranks for this query, inspect live SERP features, and tailor the page title/meta description to reflect the exact user intent.",
        affectedUrl: null,
        affectedQuery: item.query,
        relatedEntities: null,
        evidence: {
          window: windowLabel,
          impressions: current.impressions,
          clicks: current.clicks,
          ctr: Number(current.ctr.toFixed(6)),
          avgPosition: Number(current.avgPosition.toFixed(2)),
          positionBand: band.label,
          bandLowCtrThreshold: band.lowCtrThreshold,
          bandExpectedCtr: band.expectedCtr,
          estimatedClickGap: clickGap,
        },
        dataLimitations: [
          ...limitations.filter((msg) => !msg.includes("Comparison period")),
          "Google Search Console aggregates anonymized/long-tail queries separately; SERP layout factors are not included in GSC metrics.",
        ],
      });
    }

    if (!compareReady || !compare || !compareWindowLabel) {
      continue;
    }

    const clickDelta = computeDelta(current.clicks, compare.clicks);
    const impDelta = computeDelta(current.impressions, compare.impressions);
    const clickRatio = deltaRatio(clickDelta);
    const impRatio = deltaRatio(impDelta);
    const { confidenceFloor, limitations } =
      evaluatePeriodComparisonLimitations(dataset, thresholds);

    // 2. Query click decline
    if (
      compare.clicks >= thresholds.minClicksForDrop &&
      clickRatio !== null &&
      clickRatio <= -thresholds.minDropPct
    ) {
      const severity =
        compare.clicks >= 150 && clickRatio <= -0.4
          ? "HIGH"
          : "MEDIUM";
      findings.push({
        ruleId: "QUERY_CLICK_DECLINE",
        category: "TRAFFIC_DECLINE",
        severity,
        confidence: capConfidence(
          compare.clicks >= 100 ? "HIGH" : "MEDIUM",
          confidenceFloor
        ),
        title: `Clicks declined ${formatSignedPct(clickRatio)} for query "${item.query}"`,
        measuredFact: `For "${item.query}", clicks moved from ${formatInt(compare.clicks)} (${compareWindowLabel}) to ${formatInt(current.clicks)} (${windowLabel}); impressions shifted from ${formatInt(compare.impressions)} to ${formatInt(current.impressions)}, and position moved from ${formatPos(compare.avgPosition)} to ${formatPos(current.avgPosition)}.`,
        calculatedObservation: `Clicks declined by ${formatInt(Math.abs(clickDelta.absoluteChange))} (${formatSignedPct(clickRatio)}), crossing the ${formatPct(thresholds.minDropPct, 0)} decline rule on a baseline >= ${thresholds.minClicksForDrop} clicks.`,
        diagnosticHypothesis:
          "Lower clicks on this query may stem from ranking loss, seasonal interest decline, new SERP competitors, or URL switching between pages.",
        recommendedNextStep:
          "Check which URL(s) currently receive impressions for this query and compare position/snippet changes against top-ranking SERP results.",
        affectedUrl: null,
        affectedQuery: item.query,
        relatedEntities: null,
        evidence: {
          window: windowLabel,
          compareWindow: compareWindowLabel,
          currentClicks: current.clicks,
          compareClicks: compare.clicks,
          clickDeltaAbsolute: clickDelta.absoluteChange,
          clickDeltaPct: clickRatio,
          currentAvgPosition: Number(current.avgPosition.toFixed(2)),
          compareAvgPosition: Number(compare.avgPosition.toFixed(2)),
        },
        dataLimitations: limitations,
      });
    }

    // 3. Query impression growth (opportunity)
    const isStrongRelativeGrowth =
      compare.impressions >= 50 &&
      impRatio !== null &&
      impRatio >= thresholds.minGrowthPct;
    const isNewlyEmergingDemand =
      compare.impressions === 0 &&
      dataset.coverage.gscCompareCoverageRatio >=
        thresholds.minComparisonCoverageRatio &&
      current.impressions >= thresholds.minImpressionsForGrowth * 2;

    if (
      current.impressions >= thresholds.minImpressionsForGrowth &&
      (isStrongRelativeGrowth || isNewlyEmergingDemand)
    ) {
      findings.push({
        ruleId: "QUERY_IMPRESSION_GROWTH",
        category: "VISIBILITY_SHIFT",
        severity: "INFO",
        confidence: capConfidence(
          isNewlyEmergingDemand ? "MEDIUM" : "HIGH",
          confidenceFloor
        ),
        title: isNewlyEmergingDemand
          ? `Newly surfacing demand (${formatInt(current.impressions)} impressions) for "${item.query}"`
          : `Search demand grew ${formatSignedPct(impRatio)} for "${item.query}"`,
        measuredFact: `Query "${item.query}" moved from ${formatInt(compare.impressions)} impressions (${compareWindowLabel}) to ${formatInt(current.impressions)} impressions (${windowLabel}), generating ${formatInt(current.clicks)} clicks at average position ${formatPos(current.avgPosition)}.`,
        calculatedObservation: isNewlyEmergingDemand
          ? `The query gained ${formatInt(current.impressions)} impressions with 0 recorded impressions in a well-covered comparison window.`
          : `Impressions increased by +${formatInt(impDelta.absoluteChange)} (${formatSignedPct(impRatio)}), meeting the ${formatPct(thresholds.minGrowthPct, 0)} growth threshold.`,
        diagnosticHypothesis:
          "Rising impressions indicate either growing search demand/seasonality for this topic or improved search coverage on the site.",
        recommendedNextStep:
          current.avgPosition > 5
            ? "Evaluate whether the ranking page directly satisfies this query and reinforce on-page targeting, headings, and internal links to capture more clicks."
            : "Verify title/meta snippet appeal so growing impression volume converts efficiently into clicks.",
        affectedUrl: null,
        affectedQuery: item.query,
        relatedEntities: null,
        evidence: {
          window: windowLabel,
          compareWindow: compareWindowLabel,
          currentImpressions: current.impressions,
          compareImpressions: compare.impressions,
          impressionDeltaAbsolute: impDelta.absoluteChange,
          impressionDeltaPct: impRatio,
          currentClicks: current.clicks,
          currentAvgPosition: Number(current.avgPosition.toFixed(2)),
        },
        dataLimitations: limitations,
      });
    }

    // 4. Query position improving (positive momentum / page-2 to page-1 opportunity)
    const positionGain = compare.avgPosition - current.avgPosition;
    if (
      current.impressions >= thresholds.minImpressionsForPositionRule &&
      compare.impressions >= thresholds.minImpressionsForPositionRule &&
      positionGain >= thresholds.minPositionDelta
    ) {
      findings.push({
        ruleId: "QUERY_POSITION_IMPROVING",
        category: "RANKING_MOVEMENT",
        severity: current.avgPosition > 3 && current.avgPosition <= 15 ? "LOW" : "INFO",
        confidence: capConfidence("MEDIUM", confidenceFloor),
        title: `Ranking improved by ${positionGain.toFixed(1)} positions for "${item.query}"`,
        measuredFact: `Weighted average position for "${item.query}" improved from ${formatPos(compare.avgPosition)} (${compareWindowLabel}) to ${formatPos(current.avgPosition)} (${windowLabel}) across ${formatInt(current.impressions)} impressions.`,
        calculatedObservation: `Position strengthened by ${positionGain.toFixed(1)} spots (exceeding the ${thresholds.minPositionDelta.toFixed(1)}-position threshold), bringing the query to position ${formatPos(current.avgPosition)}.`,
        diagnosticHypothesis:
          "Recent content relevance, authority signals, or reduced competition may be lifting visibility for this query.",
        recommendedNextStep:
          current.avgPosition > 5
            ? "Support the ranking page with relevant internal anchor links and verify depth against top-3 competitors to push into higher-CTR spots."
            : "Monitor CTR closely as the query consolidates in upper SERP positions.",
        affectedUrl: null,
        affectedQuery: item.query,
        relatedEntities: null,
        evidence: {
          window: windowLabel,
          compareWindow: compareWindowLabel,
          currentAvgPosition: Number(current.avgPosition.toFixed(2)),
          compareAvgPosition: Number(compare.avgPosition.toFixed(2)),
          positionGain: Number(positionGain.toFixed(2)),
          currentImpressions: current.impressions,
          currentClicks: current.clicks,
        },
        dataLimitations: limitations,
      });
    }
  }

  return findings;
}
