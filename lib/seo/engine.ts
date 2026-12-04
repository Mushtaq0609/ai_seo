import { evaluateDivergenceRules } from "@/lib/seo/rules/divergence-rules";
import { evaluateOverlapRules } from "@/lib/seo/rules/overlap-rules";
import { evaluatePageRules } from "@/lib/seo/rules/page-rules";
import { evaluateQueryRules } from "@/lib/seo/rules/query-rules";
import { CONFIDENCE_ORDER, SEVERITY_ORDER } from "@/lib/seo/rules/shared";
import {
  DEFAULT_SEO_THRESHOLDS,
  type SeoThresholds,
} from "@/lib/seo/thresholds";
import type { AnalysisDataset, GeneratedFinding } from "@/lib/seo/types";

/**
 * Pure deterministic SEO rules engine.
 * Given an immutable AnalysisDataset snapshot and threshold configuration,
 * always produces the exact same sorted list of structured findings.
 */
export function evaluateSeoRules(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds = DEFAULT_SEO_THRESHOLDS
): GeneratedFinding[] {
  const combined: GeneratedFinding[] = [
    ...evaluatePageRules(dataset, thresholds),
    ...evaluateQueryRules(dataset, thresholds),
    ...evaluateOverlapRules(dataset, thresholds),
    ...evaluateDivergenceRules(dataset, thresholds),
  ];

  const normalized = combined.map((finding) => ({
    ...finding,
    dataLimitations: Array.from(new Set(finding.dataLimitations)),
  }));

  normalized.sort((a, b) => {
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

  return normalized;
}
