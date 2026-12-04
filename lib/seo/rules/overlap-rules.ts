import type { SeoThresholds } from "@/lib/seo/thresholds";
import type {
  AnalysisDataset,
  GeneratedFinding,
  RelatedEntity,
} from "@/lib/seo/types";
import {
  capConfidence,
  evaluatePeriodComparisonLimitations,
  formatInt,
  formatPct,
  formatPos,
} from "@/lib/seo/rules/shared";

export function evaluateOverlapRules(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds
): GeneratedFinding[] {
  const findings: GeneratedFinding[] = [];
  const windowLabel = `${dataset.currentRange.from} to ${dataset.currentRange.to}`;

  for (const candidate of dataset.overlapCandidates) {
    if (
      candidate.totalCurrentImpressions < thresholds.minImpressionsForOverlap ||
      candidate.currentPages.length < 2
    ) {
      continue;
    }

    const sortedCurrent = [...candidate.currentPages].sort((a, b) => {
      if (b.impressions !== a.impressions) return b.impressions - a.impressions;
      if (b.clicks !== a.clicks) return b.clicks - a.clicks;
      return a.pageUrl.localeCompare(b.pageUrl);
    });

    const topPage = sortedCurrent[0];
    const secondPage = sortedCurrent[1];
    if (!topPage || !secondPage) {
      continue;
    }

    const topShare =
      candidate.totalCurrentImpressions > 0
        ? topPage.impressions / candidate.totalCurrentImpressions
        : 0;
    const secondShare =
      candidate.totalCurrentImpressions > 0
        ? secondPage.impressions / candidate.totalCurrentImpressions
        : 0;
    const secondClickShare =
      candidate.totalCurrentClicks > 0
        ? secondPage.clicks / candidate.totalCurrentClicks
        : 0;

    // Compare whether top ranking URL flipped since comparison window
    let previousTopUrl: string | null = null;
    let leaderShifted = false;
    if (candidate.comparePages.length > 0) {
      const sortedCompare = [...candidate.comparePages].sort((a, b) => {
        if (b.impressions !== a.impressions) return b.impressions - a.impressions;
        return a.pageUrl.localeCompare(b.pageUrl);
      });
      const prevTop = sortedCompare[0];
      if (prevTop) {
        previousTopUrl = prevTop.pageUrl;
        leaderShifted = previousTopUrl !== topPage.pageUrl;
      }
    }

    const hasMeaningfulSecondary =
      secondPage.impressions >= thresholds.minSecondaryPageImpressionsForOverlap &&
      secondShare >= thresholds.minSecondaryPageShareForOverlap;

    const isSplitOrShifting =
      topShare <= thresholds.maxDominantPageShareForOverlap ||
      leaderShifted ||
      (candidate.totalCurrentClicks >= 10 && secondClickShare >= 0.2);

    if (!hasMeaningfulSecondary || !isSplitOrShifting) {
      continue;
    }

    const { confidenceFloor, limitations } =
      evaluatePeriodComparisonLimitations(dataset, thresholds, {
        weakSample: candidate.totalCurrentImpressions < 300,
      });

    const confidence =
      dataset.coverage.gscCoverageRatio >= thresholds.minComparisonCoverageRatio
        ? capConfidence(
            candidate.totalCurrentImpressions >= 400 && sortedCurrent.length >= 2
              ? "MEDIUM"
              : "LOW",
            confidenceFloor
          )
        : "LOW";

    const severity =
      (leaderShifted && candidate.totalCurrentImpressions >= 300) ||
      (topShare <= 0.65 && candidate.totalCurrentClicks >= 20)
        ? "HIGH"
        : "MEDIUM";

    const topCompellingPages = sortedCurrent.slice(0, 5);
    const relatedEntities: RelatedEntity[] = topCompellingPages.map((p) => ({
      type: "url",
      value: p.pageUrl,
      metrics: {
        impressions: p.impressions,
        clicks: p.clicks,
        ctr: Number(p.ctr.toFixed(4)),
        avgPosition: Number(p.avgPosition.toFixed(1)),
        impressionShare: Number(
          (p.impressions / candidate.totalCurrentImpressions).toFixed(4)
        ),
      },
    }));

    const shiftNote = leaderShifted
      ? ` Primary impression share shifted from ${previousTopUrl} in the comparison window to ${topPage.pageUrl} in the current window.`
      : "";

    findings.push({
      ruleId: "QUERY_MULTI_PAGE_OVERLAP",
      category: "PAGE_OVERLAP",
      severity,
      confidence,
      title: `Potential Page Overlap (Requires Review): "${candidate.query}"`,
      measuredFact: `From ${windowLabel}, ${sortedCurrent.length} URLs received impressions for "${candidate.query}" (${formatInt(candidate.totalCurrentImpressions)} total impressions, ${formatInt(candidate.totalCurrentClicks)} clicks). Top URL ${topPage.normalizedPath} held ${formatInt(topPage.impressions)} impressions (${formatPct(topShare, 1)}) at pos ${formatPos(topPage.avgPosition)}; secondary URL ${secondPage.normalizedPath} held ${formatInt(secondPage.impressions)} impressions (${formatPct(secondShare, 1)}) at pos ${formatPos(secondPage.avgPosition)}.`,
      calculatedObservation: `No single URL holds >= ${formatPct(thresholds.maxDominantPageShareForOverlap, 0)} clear consolidation or the lead URL shifted across periods (${formatPct(secondShare, 1)} impression split / ${formatPct(secondClickShare, 1)} click split on the secondary URL).${shiftNote}`,
      diagnosticHypothesis:
        "Multiple URLs appearing for the same query does not automatically mean harmful cannibalization—it can also indicate Google showing sitelinks, separate sub-intents (e.g., guide vs category/product page), or URL/trailing-slash/parameter variants. Manual SERP review is required to confirm whether the pages compete.",
      recommendedNextStep:
        "Inspect the live SERP for this query and compare the intent of the overlapping URLs: consolidate or canonicalize duplicate pages, or differentiate headings and internal anchor text if each page serves a distinct intent.",
      affectedUrl: topPage.pageUrl,
      affectedQuery: candidate.query,
      relatedEntities,
      evidence: {
        window: windowLabel,
        query: candidate.query,
        totalImpressions: candidate.totalCurrentImpressions,
        totalClicks: candidate.totalCurrentClicks,
        pageCount: sortedCurrent.length,
        topUrl: topPage.pageUrl,
        topShare: Number(topShare.toFixed(4)),
        secondUrl: secondPage.pageUrl,
        secondShare: Number(secondShare.toFixed(4)),
        secondClickShare: Number(secondClickShare.toFixed(4)),
        leaderShifted,
        previousTopUrl,
      },
      dataLimitations: [
        ...limitations.filter(
          (msg) => leaderShifted || !msg.includes("Comparison period")
        ),
        "GSC page+query rows reflect aggregated daily URL impressions; sub-daily SERP ranking rotations, sitelinks, and intent differences cannot be separated from GSC data alone.",
      ],
    });
  }

  return findings;
}
