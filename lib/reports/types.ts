import type { MetricDelta } from "@/lib/analytics/calculations";
import type { FindingConfidenceLiteral, FindingSeverityLiteral } from "@/lib/seo/types";

export interface ReportSectionsConfig {
  executiveSummary: boolean;
  gscPerformance: boolean;
  ga4Performance: boolean;
  topPages: boolean;
  topQueries: boolean;
  countriesAndDevices: boolean;
  findingsAndRecommendations: boolean;
  dataLimitations: boolean;
}

export const DEFAULT_REPORT_SECTIONS: ReportSectionsConfig = {
  executiveSummary: true,
  gscPerformance: true,
  ga4Performance: true,
  topPages: true,
  topQueries: true,
  countriesAndDevices: true,
  findingsAndRecommendations: true,
  dataLimitations: true,
};

export interface ReportFindingAiSummary {
  plainEnglishExplanation: string;
  whyItMatters: string;
  whatDataIndicates: string;
  whatItDoesNotProve: string;
  recommendedAction: string;
  implementationPriority: "P1" | "P2" | "P3";
  expectedDirection: string;
  verificationMethod: string;
  confidenceAndLimitations: string;
}

export interface ReportFindingSnapshot {
  id: string;
  ruleId: string;
  category: string;
  severity: FindingSeverityLiteral;
  confidence: FindingConfidenceLiteral;
  title: string;
  measuredFact: string;
  calculatedObservation: string;
  diagnosticHypothesis: string;
  recommendedNextStep: string;
  affectedUrl: string | null;
  affectedQuery: string | null;
  dataLimitations: string[];
  aiInterpretation: ReportFindingAiSummary | null;
}

export interface ReportPageRow {
  normalizedPath: string;
  gscUrl: string | null;
  ga4LandingPage: string | null;
  gsc: {
    clicks: MetricDelta;
    impressions: MetricDelta;
    ctr: MetricDelta;
    position: MetricDelta;
  } | null;
  ga4: {
    sessions: MetricDelta;
    engagedSessions: MetricDelta;
    engagementRate: MetricDelta;
    keyEvents: MetricDelta;
  } | null;
}

export interface ReportQueryRow {
  query: string;
  clicks: MetricDelta;
  impressions: MetricDelta;
  ctr: MetricDelta;
  position: MetricDelta;
}

export interface ReportSnapshotData {
  metadata: {
    reportVersion: "1.0";
    projectId: string;
    projectName: string;
    websiteDomain: string;
    websiteUrl: string;
    country: string;
    timezone: string;
    preset: string;
    dateFrom: string;
    dateTo: string;
    compareMode: string;
    compareFrom: string;
    compareTo: string;
    totalDays: number;
    generatedAt: string;
    linkedAnalysisRunId: string | null;
    linkedAnalysisStartedAt: string | null;
    thresholdsVersion: string | null;
  };
  executiveSummary: {
    source: "ai_summary" | "deterministic_fallback";
    model: string | null;
    headline: string;
    summaryText: string;
    priorityThemes: Array<{
      theme: string;
      rationale: string;
      affectedCount: number;
    }>;
    dataCaveats: string | null;
    severityCounts: Record<FindingSeverityLiteral, number>;
  };
  gscPerformance: {
    connected: boolean;
    siteUrl: string | null;
    kpis: {
      clicks: MetricDelta;
      impressions: MetricDelta;
      ctr: MetricDelta;
      position: MetricDelta;
    } | null;
    dailySeries: Array<{
      date: string;
      clicks: number | null;
      impressions: number | null;
      organicSessions: number | null;
    }>;
  };
  ga4Performance: {
    connected: boolean;
    displayName: string | null;
    hasData: boolean;
    hasKeyEventsConfigured: boolean;
    kpis: {
      sessions: MetricDelta;
      engagedSessions: MetricDelta;
      engagementRate: MetricDelta;
      keyEvents: MetricDelta;
    } | null;
    statusNote: string | null;
  };
  topPages: ReportPageRow[];
  topQueries: ReportQueryRow[];
  countriesAndDevices: {
    gscCountries: Array<{
      country: string;
      clicks: MetricDelta;
      impressions: MetricDelta;
      ctr: MetricDelta;
      position: MetricDelta;
    }>;
    ga4Countries: Array<{
      country: string;
      sessions: MetricDelta;
      engagedSessions: MetricDelta;
      engagementRate: MetricDelta;
      keyEvents: MetricDelta;
    }>;
    devices: Array<{
      device: string;
      gsc: {
        clicks: MetricDelta;
        impressions: MetricDelta;
        ctr: MetricDelta;
        position: MetricDelta;
      } | null;
      ga4: {
        sessions: MetricDelta;
        engagedSessions: MetricDelta;
        engagementRate: MetricDelta;
        keyEvents: MetricDelta;
      } | null;
    }>;
  };
  findingsAndRecommendations: ReportFindingSnapshot[];
  dataLimitations: string[];
}
