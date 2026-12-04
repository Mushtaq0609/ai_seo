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

export function evaluatePageRules(
  dataset: AnalysisDataset,
  thresholds: SeoThresholds
): GeneratedFinding[] {
  const findings: GeneratedFinding[] = [];
  const windowLabel = `${dataset.currentRange.from} to ${dataset.currentRange.to}`;
  const compareWindowLabel = dataset.compareRange
    ? `${dataset.compareRange.from} to ${dataset.compareRange.to}`
    : null;
  const compareReady = hasAdequateCompareCoverage(dataset, thresholds);
  const siteKeyEvents = dataset.siteTotals.ga4Current?.keyEvents ?? 0;
  const conversionRuleAllowed =
    dataset.coverage.hasGa4Property &&
    dataset.siteTotals.ga4Current !== null &&
    siteKeyEvents >= thresholds.minSiteKeyEventsForConversionRule;

  for (const page of dataset.pages) {
    const { current, compare, ga4Current } = page;

    // 1. High impressions, low CTR relative to position band
    const band = getPositionBandBenchmark(current.avgPosition, thresholds);
    if (
      current.impressions >= thresholds.minImpressionsForLowCtr &&
      band !== null &&
      current.ctr < band.lowCtrThreshold
    ) {
      const { confidenceFloor, limitations } =
        evaluatePeriodComparisonLimitations(dataset, thresholds, {
          weakSample: current.impressions < thresholds.minImpressionsForLowCtr * 2,
        });
      // Single-period rule doesn't fail just because comparison coverage is missing
      const singlePeriodConfidence =
        dataset.coverage.gscCoverageRatio >= thresholds.minComparisonCoverageRatio
          ? current.impressions >= 1000
            ? "HIGH"
            : "MEDIUM"
          : capConfidence("MEDIUM", confidenceFloor);

      const estimatedBenchmarkClicks = Math.round(
        current.impressions * band.expectedCtr
      );
      const clickGap = Math.max(0, estimatedBenchmarkClicks - current.clicks);

      const severity =
        current.impressions >= 2000 && current.avgPosition <= 5
          ? "HIGH"
          : current.impressions >= 500 && current.avgPosition <= 10
            ? "MEDIUM"
            : "LOW";

      findings.push({
        ruleId: "PAGE_HIGH_IMPRESSIONS_LOW_CTR",
        category: "CTR_OPPORTUNITY",
        severity,
        confidence: singlePeriodConfidence,
        title: `Low CTR vs position benchmark on ${page.normalizedPath}`,
        measuredFact: `From ${windowLabel}, ${page.pageUrl} recorded ${formatInt(current.impressions)} impressions, ${formatInt(current.clicks)} clicks, weighted CTR of ${formatPct(current.ctr, 2)}, and weighted average position ${formatPos(current.avgPosition)}.`,
        calculatedObservation: `CTR (${formatPct(current.ctr, 2)}) is below the ${band.label} low-CTR threshold (${formatPct(band.lowCtrThreshold, 1)}). Reaching the position-band reference CTR (${formatPct(band.expectedCtr, 1)}) implies roughly ${formatInt(clickGap)} additional clicks at the same impression volume (estimate only).`,
        diagnosticHypothesis:
          "Weak snippet alignment (title tag or meta description), heavy SERP features/ads/AI results above organic listings, or queries with quick zero-click answers may be reducing click share despite strong visibility.",
        recommendedNextStep:
          "Inspect the top queries driving impressions to this URL, review the live SERP layout, and test a clearer value-focused title tag and meta description aligned with user intent.",
        affectedUrl: page.pageUrl,
        affectedQuery: null,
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
          "Position-band CTR benchmarks are heuristic baselines; branded vs non-branded query mix and SERP ads vary by query.",
        ],
      });
    }

    // Period-comparison page rules
    if (compareReady && compare && compareWindowLabel) {
      const clickDelta = computeDelta(current.clicks, compare.clicks);
      const impDelta = computeDelta(current.impressions, compare.impressions);
      const clickRatio = deltaRatio(clickDelta);
      const impRatio = deltaRatio(impDelta);
      const { confidenceFloor, limitations } =
        evaluatePeriodComparisonLimitations(dataset, thresholds);

      // 2. Click decline
      if (
        compare.clicks >= thresholds.minClicksForDrop &&
        clickRatio !== null &&
        clickRatio <= -thresholds.minDropPct
      ) {
        const severity =
          compare.clicks >= 500 && clickRatio <= -0.5
            ? "CRITICAL"
            : compare.clicks >= 100 && clickRatio <= -0.35
              ? "HIGH"
              : "MEDIUM";
        const desiredConfidence = compare.clicks >= 100 ? "HIGH" : "MEDIUM";

        findings.push({
          ruleId: "PAGE_CLICK_DECLINE",
          category: "TRAFFIC_DECLINE",
          severity,
          confidence: capConfidence(desiredConfidence, confidenceFloor),
          title: `Organic clicks dropped ${formatSignedPct(clickRatio)} on ${page.normalizedPath}`,
          measuredFact: `Clicks on ${page.pageUrl} moved from ${formatInt(compare.clicks)} (${compareWindowLabel}) to ${formatInt(current.clicks)} (${windowLabel}); impressions moved from ${formatInt(compare.impressions)} to ${formatInt(current.impressions)}, and average position shifted from ${formatPos(compare.avgPosition)} to ${formatPos(current.avgPosition)}.`,
          calculatedObservation: `Clicks fell by ${formatInt(Math.abs(clickDelta.absoluteChange))} (${formatSignedPct(clickRatio)}), exceeding the ${formatPct(thresholds.minDropPct, 0)} decline threshold on a baseline of at least ${thresholds.minClicksForDrop} clicks.`,
          diagnosticHypothesis:
            "Lower organic clicks may reflect ranking losses on top queries, seasonal demand shifts, lower SERP CTR, or canonical/indexing changes.",
          recommendedNextStep:
            "Compare top queries and position changes for this URL between the two windows, and verify HTTP status, canonical tag, and Search Console indexing.",
          affectedUrl: page.pageUrl,
          affectedQuery: null,
          relatedEntities: null,
          evidence: {
            window: windowLabel,
            compareWindow: compareWindowLabel,
            currentClicks: current.clicks,
            compareClicks: compare.clicks,
            clickDeltaAbsolute: clickDelta.absoluteChange,
            clickDeltaPct: clickRatio,
            currentImpressions: current.impressions,
            compareImpressions: compare.impressions,
            currentAvgPosition: Number(current.avgPosition.toFixed(2)),
            compareAvgPosition: Number(compare.avgPosition.toFixed(2)),
          },
          dataLimitations: limitations,
        });
      }

      // 3. Impression decline
      if (
        compare.impressions >= thresholds.minImpressionsForDrop &&
        impRatio !== null &&
        impRatio <= -thresholds.minDropPct
      ) {
        const severity =
          compare.impressions >= 2000 && impRatio <= -0.45
            ? "HIGH"
            : "MEDIUM";
        const desiredConfidence =
          compare.impressions >= 1000 ? "HIGH" : "MEDIUM";

        findings.push({
          ruleId: "PAGE_IMPRESSION_DECLINE",
          category: "VISIBILITY_SHIFT",
          severity,
          confidence: capConfidence(desiredConfidence, confidenceFloor),
          title: `Search impressions dropped ${formatSignedPct(impRatio)} on ${page.normalizedPath}`,
          measuredFact: `Impressions on ${page.pageUrl} moved from ${formatInt(compare.impressions)} (${compareWindowLabel}) to ${formatInt(current.impressions)} (${windowLabel}), while average position changed from ${formatPos(compare.avgPosition)} to ${formatPos(current.avgPosition)}.`,
          calculatedObservation: `Visibility dropped by ${formatInt(Math.abs(impDelta.absoluteChange))} impressions (${formatSignedPct(impRatio)}), exceeding the ${formatPct(thresholds.minDropPct, 0)} visibility-drop rule.`,
          diagnosticHypothesis:
            "Reduced search visibility can result from seasonal demand contraction, loss of page-1 keyword rankings, indexation/canonicalization issues, or a competing page taking over impressions.",
          recommendedNextStep:
            "Check whether specific high-volume queries lost visibility on this URL and confirm the page remains indexed and linked internally.",
          affectedUrl: page.pageUrl,
          affectedQuery: null,
          relatedEntities: null,
          evidence: {
            window: windowLabel,
            compareWindow: compareWindowLabel,
            currentImpressions: current.impressions,
            compareImpressions: compare.impressions,
            impressionDeltaAbsolute: impDelta.absoluteChange,
            impressionDeltaPct: impRatio,
            currentAvgPosition: Number(current.avgPosition.toFixed(2)),
            compareAvgPosition: Number(compare.avgPosition.toFixed(2)),
          },
          dataLimitations: limitations,
        });
      }

      // 4. Impressions up while clicks down (CTR compression / query mix expansion)
      if (
        compare.impressions >= thresholds.minImpressionsForDrop &&
        compare.clicks >= thresholds.minClicksForDrop &&
        impRatio !== null &&
        clickRatio !== null &&
        impRatio >= 0.15 &&
        clickRatio <= -0.15
      ) {
        const ctrDelta = computeDelta(current.ctr, compare.ctr);
        const ctrRatio = deltaRatio(ctrDelta);
        findings.push({
          ruleId: "PAGE_IMPRESSIONS_UP_CLICKS_DOWN",
          category: "CTR_OPPORTUNITY",
          severity: compare.clicks >= 100 ? "HIGH" : "MEDIUM",
          confidence: capConfidence("HIGH", confidenceFloor),
          title: `Impressions rose ${formatSignedPct(impRatio)} while clicks fell ${formatSignedPct(clickRatio)} on ${page.normalizedPath}`,
          measuredFact: `On ${page.pageUrl}, impressions grew from ${formatInt(compare.impressions)} to ${formatInt(current.impressions)}, yet clicks fell from ${formatInt(compare.clicks)} to ${formatInt(current.clicks)} and weighted CTR moved from ${formatPct(compare.ctr, 2)} to ${formatPct(current.ctr, 2)}.`,
          calculatedObservation: `Impressions expanded by ${formatSignedPct(impRatio)} alongside a ${formatSignedPct(clickRatio)} click decline (${formatSignedPct(ctrRatio)} relative CTR shift).`,
          diagnosticHypothesis:
            "The URL may be gaining impressions on lower-ranked or lower-intent broad queries (diluting average CTR) while losing clicks on core high-CTR terms or facing stronger SERP competition.",
          recommendedNextStep:
            "Segment query changes for this page to separate lost head-term clicks from newly gained long-tail impressions before revising snippets or headings.",
          affectedUrl: page.pageUrl,
          affectedQuery: null,
          relatedEntities: null,
          evidence: {
            window: windowLabel,
            compareWindow: compareWindowLabel,
            currentImpressions: current.impressions,
            compareImpressions: compare.impressions,
            currentClicks: current.clicks,
            compareClicks: compare.clicks,
            currentCtr: Number(current.ctr.toFixed(6)),
            compareCtr: Number(compare.ctr.toFixed(6)),
          },
          dataLimitations: limitations,
        });
      }

      // 5. Significant position decline
      const posWorsening = current.avgPosition - compare.avgPosition;
      if (
        current.impressions >= thresholds.minImpressionsForPositionRule &&
        compare.impressions >= thresholds.minImpressionsForPositionRule &&
        posWorsening >= thresholds.minPositionDelta
      ) {
        const severity =
          posWorsening >= 5 && compare.avgPosition <= 10 ? "HIGH" : "MEDIUM";
        findings.push({
          ruleId: "PAGE_POSITION_DECLINE",
          category: "RANKING_MOVEMENT",
          severity,
          confidence: capConfidence("MEDIUM", confidenceFloor),
          title: `Average position slipped by ${posWorsening.toFixed(1)} spots on ${page.normalizedPath}`,
          measuredFact: `Weighted average position for ${page.pageUrl} moved from ${formatPos(compare.avgPosition)} (${compareWindowLabel}) to ${formatPos(current.avgPosition)} (${windowLabel}) across ${formatInt(current.impressions)} current impressions.`,
          calculatedObservation: `Ranking worsened by +${posWorsening.toFixed(1)} positions, exceeding the ${thresholds.minPositionDelta.toFixed(1)}-position significance threshold.`,
          diagnosticHypothesis:
            "A drop in weighted average position can reflect competitor content gains, query-mix shifts toward lower-ranked terms, content freshness decay, or technical/internal-linking changes.",
          recommendedNextStep:
            "Check whether core target queries dropped individually or if new lower-ranking queries expanded the average, then audit content relevance and internal links.",
          affectedUrl: page.pageUrl,
          affectedQuery: null,
          relatedEntities: null,
          evidence: {
            window: windowLabel,
            compareWindow: compareWindowLabel,
            currentAvgPosition: Number(current.avgPosition.toFixed(2)),
            compareAvgPosition: Number(compare.avgPosition.toFixed(2)),
            positionDeltaWorse: Number(posWorsening.toFixed(2)),
            currentImpressions: current.impressions,
            compareImpressions: compare.impressions,
          },
          dataLimitations: [
            ...limitations,
            "Weighted average position mixes all queries ranking for this URL; verify query-level ranks before concluding a drop on core keywords.",
          ],
        });
      }
    }

    // 6. Strong GSC visibility paired with weak GA4 organic engagement
    if (
      dataset.coverage.hasGa4Property &&
      ga4Current !== null &&
      current.impressions >= thresholds.minImpressionsForVisibilityEngagementRule &&
      ga4Current.sessions >= thresholds.minSessionsForEngagementIssue &&
      ga4Current.engagementRate < thresholds.lowEngagementRateThreshold
    ) {
      const { confidenceFloor, limitations } =
        evaluatePeriodComparisonLimitations(dataset, thresholds, {
          includeGa4: true,
        });
      const severity =
        ga4Current.sessions >= 250 && ga4Current.engagementRate < 0.25
          ? "HIGH"
          : "MEDIUM";

      findings.push({
        ruleId: "PAGE_STRONG_VISIBILITY_WEAK_ENGAGEMENT",
        category: "ENGAGEMENT_GAP",
        severity,
        confidence: capConfidence("MEDIUM", confidenceFloor),
        title: `Strong search visibility but ${formatPct(ga4Current.engagementRate, 1)} GA4 organic engagement on ${page.normalizedPath}`,
        measuredFact: `During ${windowLabel}, ${page.pageUrl} earned ${formatInt(current.impressions)} GSC impressions (${formatInt(current.clicks)} clicks) and ${formatInt(ga4Current.sessions)} GA4 Organic Search sessions with ${formatInt(ga4Current.engagedSessions)} engaged sessions (${formatPct(ga4Current.engagementRate, 1)} engagement rate).`,
        calculatedObservation: `GA4 organic engagement rate (${formatPct(ga4Current.engagementRate, 1)}) is below the ${formatPct(thresholds.lowEngagementRateThreshold, 0)} engagement threshold despite having at least ${thresholds.minImpressionsForVisibilityEngagementRule} impressions and ${thresholds.minSessionsForEngagementIssue} organic sessions.`,
        diagnosticHypothesis:
          "Visitors arriving from organic search may experience slow page load, unclear above-the-fold relevance, intrusive popups, or an intent mismatch between the search snippet and landing content.",
        recommendedNextStep:
          "Review the top search queries leading to this landing page and inspect mobile speed, above-the-fold clarity, and next-step navigation.",
        affectedUrl: page.pageUrl,
        affectedQuery: null,
        relatedEntities: null,
        evidence: {
          window: windowLabel,
          gscImpressions: current.impressions,
          gscClicks: current.clicks,
          ga4Sessions: ga4Current.sessions,
          ga4EngagedSessions: ga4Current.engagedSessions,
          ga4EngagementRate: Number(ga4Current.engagementRate.toFixed(4)),
          thresholdEngagementRate: thresholds.lowEngagementRateThreshold,
        },
        dataLimitations: [
          ...limitations.filter((msg) => !msg.includes("Comparison period")),
          `GSC URL matched to GA4 landing path via normalized path "${page.normalizedPath}"; GA4 includes all Organic Search engines and applies consent/sampling rules.`,
        ],
      });
    }

    // 7. Organic traffic with zero GA4 key events (strictly gated by site-wide keyEvents >= 1)
    if (
      conversionRuleAllowed &&
      ga4Current !== null &&
      ga4Current.sessions >= thresholds.minSessionsForEngagementIssue &&
      ga4Current.keyEvents === 0
    ) {
      const { confidenceFloor, limitations } =
        evaluatePeriodComparisonLimitations(dataset, thresholds, {
          includeGa4: true,
        });

      findings.push({
        ruleId: "PAGE_ORGANIC_TRAFFIC_LOW_KEY_EVENTS",
        category: "CONVERSION_GAP",
        severity: ga4Current.sessions >= 300 ? "MEDIUM" : "LOW",
        confidence: capConfidence("LOW", confidenceFloor),
        title: `No attributed GA4 key events across ${formatInt(ga4Current.sessions)} organic sessions on ${page.normalizedPath}`,
        measuredFact: `From ${windowLabel}, ${page.normalizedPath} received ${formatInt(ga4Current.sessions)} GA4 Organic Search sessions and 0 attributed landing-page key events, while the property recorded ${formatInt(siteKeyEvents)} total Organic Search key events overall.`,
        calculatedObservation: `This landing page meets the minimum organic traffic floor (${thresholds.minSessionsForEngagementIssue} sessions) and has 0 direct landing-page key events in a property where GA4 key events are active (${formatInt(siteKeyEvents)} site-wide).`,
        diagnosticHypothesis:
          "The page may serve top-of-funnel informational intent that assists conversions elsewhere, lack clear calls to action/internal pathways to converting pages, or have missing conversion event triggers on its funnel.",
        recommendedNextStep:
          "Determine whether this page is meant to convert directly or assist conversions; if commercial or lead-focused, add clearer CTAs and internal links to conversion paths.",
        affectedUrl: page.pageUrl,
        affectedQuery: null,
        relatedEntities: null,
        evidence: {
          window: windowLabel,
          ga4Sessions: ga4Current.sessions,
          ga4EngagedSessions: ga4Current.engagedSessions,
          pageKeyEvents: ga4Current.keyEvents,
          siteTotalKeyEvents: siteKeyEvents,
        },
        dataLimitations: [
          ...limitations.filter((msg) => !msg.includes("Comparison period")),
          "GA4 landing-page key events reflect events attributed to the entry session and depend on configured GA4 key events; zero key events on informational pages is often normal.",
        ],
      });
    }
  }

  return findings;
}
