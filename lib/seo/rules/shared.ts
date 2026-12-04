import type { MetricDelta } from "@/lib/analytics/calculations";
import type { SeoThresholds } from "@/lib/seo/thresholds";
import type {
  AnalysisDataset,
  FindingConfidenceLiteral,
  FindingSeverityLiteral,
} from "@/lib/seo/types";

export function deltaRatio(delta: MetricDelta): number | null {
  return delta.percentChange === null ? null : delta.percentChange / 100;
}

export const SEVERITY_ORDER: Record<FindingSeverityLiteral, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  INFO: 4,
};

export const CONFIDENCE_ORDER: Record<FindingConfidenceLiteral, number> = {
  HIGH: 0,
  MEDIUM: 1,
  LOW: 2,
};

export function formatInt(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

export function formatPct(ratio: number, decimals = 1): string {
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function formatSignedPct(ratio: number | null, decimals = 1): string {
  if (ratio === null || !Number.isFinite(ratio)) {
    return "N/A";
  }
  const pct = (ratio * 100).toFixed(decimals);
  return ratio > 0 ? `+${pct}%` : `${pct}%`;
}

export function formatPos(pos: number): string {
  return pos.toFixed(1);
}

export function formatSignedPosDelta(delta: number): string {
  const abs = Math.abs(delta).toFixed(1);
  if (delta > 0) return `-${abs} positions (improved toward #1)`;
  if (delta < 0) return `+${abs} positions (dropped further from #1)`;
  return "0.0 positions";
}

export function downgradeConfidence(
  level: FindingConfidenceLiteral
): FindingConfidenceLiteral {
  if (level === "HIGH") return "MEDIUM";
  return "LOW";
}

export function evaluatePeriodComparisonLimitations(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds,
  options: { includeGa4?: boolean; includeGa4Compare?: boolean; weakSample?: boolean } = {}
): {
  confidenceFloor: FindingConfidenceLiteral;
  limitations: string[];
} {
  const limitations: string[] = [];
  let confidence: FindingConfidenceLiteral = "HIGH";

  if (dataset.coverage.gscCoverageRatio < thresholds.minComparisonCoverageRatio) {
    limitations.push(
      `Current period GSC data covers ${dataset.coverage.gscSiteDaysPresent} of ${dataset.coverage.expectedDays} expected days (${formatPct(dataset.coverage.gscCoverageRatio, 0)}).`
    );
    confidence = downgradeConfidence(confidence);
  }

  if (dataset.compareRange) {
    if (
      dataset.coverage.gscCompareCoverageRatio <
      thresholds.minComparisonCoverageRatio
    ) {
      limitations.push(
        `Comparison period (${dataset.compareRange.from} to ${dataset.compareRange.to}) GSC data covers ${dataset.coverage.gscCompareDaysPresent} of ${dataset.coverage.expectedCompareDays} expected days (${formatPct(dataset.coverage.gscCompareCoverageRatio, 0)}).`
      );
      confidence = downgradeConfidence(confidence);
    }
  } else {
    limitations.push("No comparison period window was available.");
    confidence = downgradeConfidence(confidence);
  }

  if (options.includeGa4) {
    if (!dataset.coverage.hasGa4Property) {
      limitations.push("No GA4 property is linked to this project.");
      confidence = "LOW";
    } else if (
      dataset.coverage.ga4CoverageRatio < thresholds.minComparisonCoverageRatio
    ) {
      limitations.push(
        `Current period GA4 organic data covers ${dataset.coverage.ga4DaysPresent} of ${dataset.coverage.expectedDays} expected days (${formatPct(dataset.coverage.ga4CoverageRatio, 0)}).`
      );
      confidence = downgradeConfidence(confidence);
    }

    if (
      options.includeGa4Compare &&
      dataset.compareRange &&
      dataset.coverage.hasGa4Property &&
      dataset.coverage.ga4CompareCoverageRatio <
        thresholds.minComparisonCoverageRatio
    ) {
      limitations.push(
        `Comparison period GA4 organic data covers ${dataset.coverage.ga4CompareDaysPresent} of ${dataset.coverage.expectedCompareDays} expected days (${formatPct(dataset.coverage.ga4CompareCoverageRatio, 0)}).`
      );
      confidence = downgradeConfidence(confidence);
    }
  }

  if (options.weakSample) {
    confidence = downgradeConfidence(confidence);
  }

  return { confidenceFloor: confidence, limitations };
}

export function capConfidence(
  desired: FindingConfidenceLiteral,
  ceiling: FindingConfidenceLiteral
): FindingConfidenceLiteral {
  return CONFIDENCE_ORDER[desired] >= CONFIDENCE_ORDER[ceiling]
    ? desired
    : ceiling;
}

export function hasAdequateCompareCoverage(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds
): boolean {
  if (!dataset.compareRange) return false;
  return (
    dataset.coverage.gscCompareDaysPresent > 0 &&
    dataset.coverage.gscCompareCoverageRatio >=
      Math.min(0.25, thresholds.minComparisonCoverageRatio)
  );
}
