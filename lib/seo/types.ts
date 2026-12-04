export type FindingSeverityLiteral = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
export type FindingConfidenceLiteral = "HIGH" | "MEDIUM" | "LOW";

export type FindingCategory =
  | "CTR_OPPORTUNITY"
  | "TRAFFIC_DECLINE"
  | "VISIBILITY_SHIFT"
  | "RANKING_MOVEMENT"
  | "ENGAGEMENT_GAP"
  | "CONVERSION_GAP"
  | "PAGE_OVERLAP"
  | "CROSS_SOURCE_DIVERGENCE";

export interface DateWindowSummary {
  from: string;
  to: string;
  totalDays: number;
}

export interface DataCoverageSummary {
  gscSiteDaysPresent: number;
  gscCompareDaysPresent: number;
  ga4DaysPresent: number;
  ga4CompareDaysPresent: number;
  expectedDays: number;
  expectedCompareDays: number;
  gscCoverageRatio: number;
  gscCompareCoverageRatio: number;
  ga4CoverageRatio: number;
  ga4CompareCoverageRatio: number;
  hasGscProperty: boolean;
  hasGa4Property: boolean;
  notes: string[];
}

export interface GscMetricTotals {
  clicks: number;
  impressions: number;
  ctr: number;
  avgPosition: number;
}

export interface Ga4MetricTotals {
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  keyEvents: number;
}

export interface PageAggregate {
  pageUrl: string;
  normalizedPath: string;
  current: GscMetricTotals;
  compare: GscMetricTotals | null;
  ga4Current: Ga4MetricTotals | null;
  ga4Compare: Ga4MetricTotals | null;
}

export interface QueryAggregate {
  query: string;
  current: GscMetricTotals;
  compare: GscMetricTotals | null;
}

export interface PageQueryBreakdownItem {
  pageUrl: string;
  normalizedPath: string;
  clicks: number;
  impressions: number;
  ctr: number;
  avgPosition: number;
}

export interface QueryOverlapCandidate {
  query: string;
  totalCurrentImpressions: number;
  totalCurrentClicks: number;
  currentPages: PageQueryBreakdownItem[];
  comparePages: PageQueryBreakdownItem[];
}

export interface SiteTotals {
  gscCurrent: GscMetricTotals;
  gscCompare: GscMetricTotals | null;
  ga4Current: Ga4MetricTotals | null;
  ga4Compare: Ga4MetricTotals | null;
}

export interface AnalysisDataset {
  projectId: string;
  workspaceId: string;
  currentRange: DateWindowSummary;
  compareRange: DateWindowSummary | null;
  compareMode: "previous_period" | "previous_year";
  coverage: DataCoverageSummary;
  siteTotals: SiteTotals;
  pages: PageAggregate[];
  queries: QueryAggregate[];
  overlapCandidates: QueryOverlapCandidate[];
}

export interface RelatedEntity {
  type: "url" | "query";
  value: string;
  metrics?: Record<string, number | string>;
}

export interface GeneratedFinding {
  ruleId: string;
  category: FindingCategory;
  severity: FindingSeverityLiteral;
  confidence: FindingConfidenceLiteral;
  title: string;
  measuredFact: string;
  calculatedObservation: string;
  diagnosticHypothesis: string;
  recommendedNextStep: string;
  affectedUrl: string | null;
  affectedQuery: string | null;
  relatedEntities: RelatedEntity[] | null;
  evidence: Record<string, unknown>;
  dataLimitations: string[];
}
