"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { isPlanLimitApiError, PlanErrorNotice } from "@/components/PlanErrorNotice";

type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | "INFO";
type Confidence = "HIGH" | "MEDIUM" | "LOW";

interface RelatedEntity {
  type: "url" | "query";
  value: string;
  metrics?: Record<string, number | string>;
}

interface AiPriorityTheme {
  theme: string;
  rationale: string;
  affectedCount: number;
}

interface AiRunSummaryItem {
  id: string;
  model: string;
  promptVersion: string;
  executiveSummary: string;
  priorityThemes: AiPriorityTheme[];
  dataCaveats: string;
  status: "COMPLETED" | "FAILED";
  errorMessage: string | null;
  createdAt: string;
}

interface AiFindingInterpretationItem {
  id: string;
  model: string;
  plainEnglishExplanation: string;
  whyItMatters: string;
  whatDataIndicates: string;
  whatItDoesNotProve: string;
  recommendedAction: string;
  implementationPriority: "P1" | "P2" | "P3";
  expectedDirection: string;
  verificationMethod: string;
  confidenceAndLimitations: string;
  createdAt: string;
}

interface AiQuotaInfo {
  planCode: string;
  planName: string;
  usedThisMonth: number;
  maxAiRunsPerMonth: number;
  remaining: number;
  aiProvider: "gemini" | "openai";
  aiConfigured: boolean;
  defaultModel: string;
}

interface FindingItem {
  id: string;
  ruleId: string;
  category: string;
  severity: Severity;
  confidence: Confidence;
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
  aiInterpretation: AiFindingInterpretationItem | null;
  createdAt: string;
}

interface RunSummary {
  id: string;
  status: string;
  preset: string;
  dateFrom: string;
  dateTo: string;
  compareMode: string;
  compareFrom: string;
  compareTo: string;
  thresholdsVersion: string;
  findingsCount: number;
  dataQualitySnapshot: {
    coverage?: {
      gscSiteDaysPresent?: number;
      gscCompareDaysPresent?: number;
      ga4DaysPresent?: number;
      ga4CompareDaysPresent?: number;
      expectedDays?: number;
      expectedCompareDays?: number;
      hasGscProperty?: boolean;
      hasGa4Property?: boolean;
      notes?: string[];
    };
    siteTotals?: {
      gscCurrent?: { clicks: number; impressions: number; ctr: number; avgPosition: number };
      ga4Current?: { sessions: number; engagementRate: number; keyEvents: number } | null;
    };
  };
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
  triggeredBy: { id: string; name: string | null; email: string };
  severityCounts: Record<Severity, number>;
  categoryCounts?: Record<string, number>;
}

interface RunDetailResponse {
  run: RunSummary;
  aiQuota?: AiQuotaInfo;
  aiSummary?: AiRunSummaryItem | null;
  findings: FindingItem[];
  interpretationMeta?: {
    cacheHit: boolean;
    skippedAiCall: boolean;
    model: string;
    promptVersion: string;
    usage?: {
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
    };
  };
}

const PRIORITY_BADGE: Record<"P1" | "P2" | "P3", string> = {
  P1: "bg-rose-100 text-rose-800 border-rose-200",
  P2: "bg-amber-100 text-amber-800 border-amber-200",
  P3: "bg-sky-100 text-sky-800 border-sky-200",
};

const SEVERITY_BADGE: Record<Severity, string> = {
  CRITICAL: "bg-rose-100 text-rose-800 border-rose-200",
  HIGH: "bg-orange-100 text-orange-800 border-orange-200",
  MEDIUM: "bg-amber-100 text-amber-800 border-amber-200",
  LOW: "bg-sky-100 text-sky-800 border-sky-200",
  INFO: "bg-emerald-50 text-emerald-700 border-emerald-200",
};

const CONFIDENCE_BADGE: Record<Confidence, string> = {
  HIGH: "bg-slate-900 text-white",
  MEDIUM: "bg-slate-200 text-slate-800",
  LOW: "bg-slate-100 text-slate-600",
};

const CATEGORY_LABELS: Record<string, string> = {
  CTR_OPPORTUNITY: "CTR Opportunity",
  TRAFFIC_DECLINE: "Traffic Decline",
  VISIBILITY_SHIFT: "Visibility Shift",
  RANKING_MOVEMENT: "Ranking Movement",
  ENGAGEMENT_GAP: "Engagement Gap",
  CONVERSION_GAP: "Conversion Gap",
  PAGE_OVERLAP: "Page Overlap",
  CROSS_SOURCE_DIVERGENCE: "GSC vs GA4 Divergence",
};

export function AnalysisDashboardClient({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const [preset, setPreset] = useState("28d");
  const [compare, setCompare] = useState("previous_period");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RunDetailResponse | null>(null);

  const [severityFilter, setSeverityFilter] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");

  const [loadingRuns, setLoadingRuns] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [runningAnalysis, setRunningAnalysis] = useState(false);
  const [interpretingRun, setInterpretingRun] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlanLimit, setIsPlanLimit] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    setLoadingRuns(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/analysis/runs?limit=20`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Failed to load analysis history");
      }
      const fetchedRuns: RunSummary[] = json?.runs ?? [];
      setRuns(fetchedRuns);
      setSelectedRunId((prev) => {
        if (prev && fetchedRuns.some((r) => r.id === prev)) return prev;
        return fetchedRuns[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analysis history");
    } finally {
      setLoadingRuns(false);
    }
  }, [projectId]);

  const loadRunDetail = useCallback(
    async (runId: string, severity: string, category: string) => {
      setLoadingDetail(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (severity) qs.set("severity", severity);
        if (category) qs.set("category", category);
        const querySuffix = qs.toString() ? `?${qs.toString()}` : "";
        const res = await fetch(
          `/api/projects/${projectId}/analysis/runs/${runId}${querySuffix}`
        );
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.error?.message ?? "Failed to load analysis run detail");
        }
        setDetail(json as RunDetailResponse);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load analysis detail");
      } finally {
        setLoadingDetail(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!selectedRunId) {
      setDetail(null);
      return;
    }
    void loadRunDetail(selectedRunId, severityFilter, categoryFilter);
  }, [selectedRunId, severityFilter, categoryFilter, loadRunDetail]);

  async function handleRunAnalysis(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsPlanLimit(false);
    setSuccessMsg(null);

    if (preset === "custom" && (!customFrom || !customTo)) {
      setError("Please choose both custom From and To dates.");
      return;
    }

    setRunningAnalysis(true);
    try {
      const payload: Record<string, string> = { preset, compare };
      if (preset === "custom") {
        payload.from = customFrom;
        payload.to = customTo;
      }
      const res = await fetch(`/api/projects/${projectId}/analysis/runs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setIsPlanLimit(isPlanLimitApiError(json));
        throw new Error(json?.error?.message ?? "Failed to run SEO analysis");
      }
      const created = json as RunDetailResponse;
      setSeverityFilter("");
      setCategoryFilter("");
      setDetail(created);
      setSelectedRunId(created.run.id);
      setSuccessMsg(
        `Analysis completed for ${created.run.dateFrom} to ${created.run.dateTo}: ${created.run.findingsCount} deterministic finding(s) recorded.`
      );
      await loadRuns();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run SEO analysis");
    } finally {
      setRunningAnalysis(false);
    }
  }

  async function handleGenerateAiPlan(forceRefresh = false) {
    if (!activeRun) return;
    setError(null);
    setIsPlanLimit(false);
    setSuccessMsg(null);
    setInterpretingRun(true);
    try {
      const res = await fetch(
        `/api/projects/${projectId}/analysis/runs/${activeRun.id}/interpret`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ forceRefresh }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setIsPlanLimit(isPlanLimitApiError(json));
        throw new Error(json?.error?.message ?? "Failed to generate AI action plan");
      }
      const updated = json as RunDetailResponse;
      setSeverityFilter("");
      setCategoryFilter("");
      setDetail(updated);
      if (updated.interpretationMeta?.skippedAiCall) {
        setSuccessMsg(
          "Zero CRITICAL/HIGH/MEDIUM/LOW findings in this run — recorded a zero-cost deterministic summary without calling the AI provider."
        );
      } else if (updated.interpretationMeta?.cacheHit) {
        setSuccessMsg(
          `Loaded cached AI Action Plan (${updated.interpretationMeta.model}) with 0 additional token cost.`
        );
      } else {
        const totalTokens = updated.interpretationMeta?.usage?.totalTokens ?? 0;
        setSuccessMsg(
          `AI Action Plan generated via ${updated.interpretationMeta?.model ?? "AI provider"} (${totalTokens.toLocaleString()} tokens).`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to generate AI action plan"
      );
    } finally {
      setInterpretingRun(false);
    }
  }

  const activeRun = detail?.run ?? null;
  const aiQuota = detail?.aiQuota;
  const aiSummary = detail?.aiSummary ?? null;
  const coverage = activeRun?.dataQualitySnapshot?.coverage;
  const siteTotals = activeRun?.dataQualitySnapshot?.siteTotals;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            <Link href={`/app/projects/${projectId}`} className="hover:underline">
              {projectName}
            </Link>{" "}
            / SEO Analysis
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            SEO Analysis & AI Action Plan
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Deterministic Phase 5 rules generate all verified evidence; optional Phase 6 AI
            synthesis translates top findings into a prioritized action plan without inventing
            metrics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/app/projects/${projectId}/analytics`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Analytics Dashboard
          </Link>
          <Link
            href={`/app/projects/${projectId}/reports`}
            className="rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            Reports & PDF
          </Link>
          <Link
            href={`/app/projects/${projectId}`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Sync & Connections
          </Link>
        </div>
      </div>

      {/* Run Trigger Form */}
      <form
        onSubmit={handleRunAnalysis}
        className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4"
      >
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600">
              Date Window
            </label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {[
                { id: "7d", label: "7D" },
                { id: "28d", label: "28D" },
                { id: "90d", label: "90D" },
                { id: "prev_month", label: "Prev Month" },
                { id: "custom", label: "Custom" },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPreset(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    preset === item.id
                      ? "bg-indigo-600 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {preset === "custom" && (
            <div className="flex items-end gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-600">From</label>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">To</label>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600">
              Comparison Period
            </label>
            <select
              value={compare}
              onChange={(e) => setCompare(e.target.value)}
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="previous_period">Previous equal period</option>
              <option value="previous_year">Same period last year</option>
            </select>
          </div>
        </div>

        <button
          type="submit"
          disabled={runningAnalysis}
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {runningAnalysis ? "Running Deterministic Rules..." : "Run SEO Analysis"}
        </button>
      </form>

      <PlanErrorNotice message={error} isPlanLimit={isPlanLimit} />

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* Historical Runs Selector */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Analysis Run History</h2>
            <p className="text-xs text-slate-500">
              Previous runs are preserved as immutable snapshots for historical comparison.
            </p>
          </div>

          {runs.length > 0 && (
            <select
              aria-label="Select analysis run"
              value={selectedRunId ?? ""}
              onChange={(e) => {
                setSeverityFilter("");
                setCategoryFilter("");
                setSelectedRunId(e.target.value || null);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {new Date(r.startedAt).toLocaleString()} • {r.preset.toUpperCase()} ({r.dateFrom}{" "}
                  to {r.dateTo}) • {r.findingsCount} findings [{r.status}]
                </option>
              ))}
            </select>
          )}
        </div>

        {loadingRuns && runs.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">Loading analysis runs...</p>
        ) : runs.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
            <p className="text-sm font-medium text-slate-800">No SEO analysis runs yet</p>
            <p className="mt-1 text-xs text-slate-600">
              Select a date window above and click <strong>Run SEO Analysis</strong> to evaluate
              your synced Search Console and GA4 metrics.
            </p>
          </div>
        ) : null}
      </div>

      {/* Active Run Detail */}
      {activeRun && (
        <>
          {/* Data Coverage & Snapshot */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Run Snapshot ({activeRun.dateFrom} to {activeRun.dateTo})
                </h2>
                <p className="text-xs text-slate-500">
                  Compared against {activeRun.compareFrom} to {activeRun.compareTo} (
                  {activeRun.compareMode === "previous_year"
                    ? "Previous Year"
                    : "Previous Period"}
                  ) • Thresholds v{activeRun.thresholdsVersion}
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                {activeRun.findingsCount} total finding(s)
              </span>
            </div>

            {siteTotals && (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">GSC Site Clicks</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {(siteTotals.gscCurrent?.clicks ?? 0).toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-500">
                    {coverage?.gscSiteDaysPresent ?? 0}/{coverage?.expectedDays ?? 0} days current •{" "}
                    {coverage?.gscCompareDaysPresent ?? 0}/{coverage?.expectedCompareDays ?? 0} compare
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">GSC Site Impressions</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {(siteTotals.gscCurrent?.impressions ?? 0).toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-500">
                    CTR {((siteTotals.gscCurrent?.ctr ?? 0) * 100).toFixed(2)}% • Avg Pos{" "}
                    {(siteTotals.gscCurrent?.avgPosition ?? 0).toFixed(1)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">GA4 Organic Sessions</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {siteTotals.ga4Current
                      ? siteTotals.ga4Current.sessions.toLocaleString()
                      : "N/A"}
                  </div>
                  <div className="text-xs text-slate-500">
                    {coverage?.hasGa4Property
                      ? `${coverage?.ga4DaysPresent ?? 0}/${coverage?.expectedDays ?? 0} days synced`
                      : "No GA4 property linked"}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">GA4 Organic Key Events</div>
                  <div className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                    {siteTotals.ga4Current
                      ? siteTotals.ga4Current.keyEvents.toLocaleString()
                      : "N/A"}
                  </div>
                  <div className="text-xs text-slate-500">
                    {siteTotals.ga4Current
                      ? `Engagement ${(siteTotals.ga4Current.engagementRate * 100).toFixed(1)}%`
                      : "GA4 metrics unavailable"}
                  </div>
                </div>
              </div>
            )}

            {coverage?.notes && coverage.notes.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
                <div className="font-semibold">Data Coverage & Disclosure Notes</div>
                <ul className="list-disc pl-4 space-y-0.5">
                  {coverage.notes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* AI Action Plan Trigger & Allowance */}
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    AI Executive Summary & Action Plan
                  </span>
                  {aiQuota && (
                    <span className="rounded-full bg-white border border-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                      {aiQuota.usedThisMonth} / {aiQuota.maxAiRunsPerMonth} monthly AI calls ({aiQuota.planName})
                    </span>
                  )}
                  {aiSummary?.status === "COMPLETED" && (
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
                      Generated ({aiSummary.model})
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600">
                  {!aiQuota?.aiConfigured
                    ? `${aiQuota?.aiProvider === "openai" ? "OPENAI_API_KEY" : "GEMINI_API_KEY"} is not configured on the server. Deterministic Phase 5 findings remain 100% available.`
                    : aiSummary?.status === "COMPLETED"
                      ? "Cached per input hash so unchanged findings do not incur extra AI billing."
                      : aiQuota.remaining === 0
                        ? `Monthly AI allowance reached for ${aiQuota.planName}. Deterministic rules remain fully usable.`
                        : `Interprets up to top 15 actionable findings (${aiQuota.aiProvider === "openai" ? "OpenAI" : "Gemini"} • ${aiQuota.defaultModel}) grounded strictly in verified evidence.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {aiSummary?.status === "COMPLETED" ? (
                  <button
                    type="button"
                    disabled={interpretingRun || (aiQuota ? !aiQuota.aiConfigured : false)}
                    onClick={() => void handleGenerateAiPlan(true)}
                    className="rounded-lg border border-indigo-300 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                  >
                    {interpretingRun ? "Refreshing AI Plan..." : "Regenerate AI Plan"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      interpretingRun ||
                      activeRun.status !== "COMPLETED" ||
                      (aiQuota ? !aiQuota.aiConfigured || aiQuota.remaining === 0 : false)
                    }
                    onClick={() => void handleGenerateAiPlan(false)}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {interpretingRun ? "Generating AI Action Plan..." : "Generate AI Action Plan"}
                  </button>
                )}
              </div>
            </div>

            {aiSummary && (
              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  aiSummary.status === "FAILED"
                    ? "border-rose-200 bg-rose-50"
                    : "border-indigo-200 bg-white"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    AI Executive Summary
                  </h3>
                  <span className="text-xs text-slate-500">
                    Model: {aiSummary.model} • Prompt {aiSummary.promptVersion}
                  </span>
                </div>

                {aiSummary.status === "FAILED" ? (
                  <p className="text-xs text-rose-800">
                    AI interpretation did not complete ({aiSummary.errorMessage ?? "unknown error"}).
                    Deterministic Phase 5 findings below remain complete and unaffected.
                  </p>
                ) : (
                  <>
                    <p className="text-sm leading-relaxed text-slate-800">
                      {aiSummary.executiveSummary}
                    </p>

                    {aiSummary.priorityThemes && aiSummary.priorityThemes.length > 0 && (
                      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                        {aiSummary.priorityThemes.map((theme, idx) => (
                          <div
                            key={idx}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-900">
                                {theme.theme}
                              </span>
                              <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[11px] font-medium text-indigo-800">
                                {theme.affectedCount} finding(s)
                              </span>
                            </div>
                            <p className="text-xs text-slate-600">{theme.rationale}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <strong>AI Caveats & Scope:</strong> {aiSummary.dataCaveats}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Severity Summary + Filters */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSeverityFilter("")}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    severityFilter === ""
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  All ({activeRun.findingsCount})
                </button>
                {(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as Severity[]).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(severityFilter === sev ? "" : sev)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                      severityFilter === sev
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : SEVERITY_BADGE[sev]
                    }`}
                  >
                    {sev} ({activeRun.severityCounts?.[sev] ?? 0})
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="">All Categories</option>
                {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label} ({activeRun.categoryCounts?.[key] ?? 0})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Findings List */}
          {loadingDetail ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading findings...
            </div>
          ) : detail && detail.findings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-800">
                No findings matched the current rules or filters.
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {severityFilter || categoryFilter
                  ? "Try clearing the severity or category filters above."
                  : "Either synced metrics stayed within healthy thresholds or sample sizes were below minimum noise thresholds."}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {detail?.findings.map((finding) => (
                <article
                  key={finding.id}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${SEVERITY_BADGE[finding.severity]}`}
                        >
                          {finding.severity}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${CONFIDENCE_BADGE[finding.confidence]}`}
                        >
                          {finding.confidence} confidence
                        </span>
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                          {CATEGORY_LABELS[finding.category] ?? finding.category}
                        </span>
                        <span className="font-mono text-xs text-slate-500">{finding.ruleId}</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900">{finding.title}</h3>
                    </div>
                  </div>

                  {(finding.affectedUrl || finding.affectedQuery) && (
                    <div className="flex flex-wrap gap-2 text-xs">
                      {finding.affectedUrl && (
                        <span className="rounded-md bg-slate-100 px-2.5 py-1 text-slate-800 break-all">
                          <strong>URL:</strong> {finding.affectedUrl}
                        </span>
                      )}
                      {finding.affectedQuery && (
                        <span className="rounded-md bg-slate-100 px-2.5 py-1 text-slate-800">
                          <strong>Query:</strong> {finding.affectedQuery}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        1. Measured Fact
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800">
                        {finding.measuredFact}
                      </p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        2. Calculated Observation
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800">
                        {finding.calculatedObservation}
                      </p>
                    </div>
                    <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-indigo-800">
                        3. Diagnostic Hypothesis
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800">
                        {finding.diagnosticHypothesis}
                      </p>
                    </div>
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                        4. Recommended Next Step
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800">
                        {finding.recommendedNextStep}
                      </p>
                    </div>
                  </div>

                  {finding.relatedEntities && finding.relatedEntities.length > 0 && (
                    <div className="rounded-lg border border-slate-200 p-3">
                      <div className="text-xs font-semibold text-slate-700 mb-2">
                        Competing / Related Entities
                      </div>
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-left text-slate-500">
                              <th className="py-1 pr-4">Entity</th>
                              <th className="py-1 pr-4 text-right">Impressions</th>
                              <th className="py-1 pr-4 text-right">Clicks</th>
                              <th className="py-1 pr-4 text-right">Share</th>
                              <th className="py-1 text-right">Avg Pos</th>
                            </tr>
                          </thead>
                          <tbody>
                            {finding.relatedEntities.map((ent, idx) => (
                              <tr key={idx} className="border-b border-slate-100 last:border-0">
                                <td className="py-1.5 pr-4 font-mono text-slate-800 break-all">
                                  {ent.value}
                                </td>
                                <td className="py-1.5 pr-4 text-right tabular-nums">
                                  {Number(ent.metrics?.impressions ?? 0).toLocaleString()}
                                </td>
                                <td className="py-1.5 pr-4 text-right tabular-nums">
                                  {Number(ent.metrics?.clicks ?? 0).toLocaleString()}
                                </td>
                                <td className="py-1.5 pr-4 text-right tabular-nums">
                                  {typeof ent.metrics?.impressionShare === "number"
                                    ? `${(ent.metrics.impressionShare * 100).toFixed(1)}%`
                                    : "-"}
                                </td>
                                <td className="py-1.5 text-right tabular-nums">
                                  {ent.metrics?.avgPosition ?? "-"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {finding.aiInterpretation && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold uppercase tracking-wide text-indigo-900">
                            AI Interpretation & Action Plan
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${PRIORITY_BADGE[finding.aiInterpretation.implementationPriority]}`}
                          >
                            Priority {finding.aiInterpretation.implementationPriority}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {finding.aiInterpretation.model}
                        </span>
                      </div>

                      <p className="text-xs leading-relaxed text-slate-800">
                        <strong className="text-slate-900">Plain-English Summary: </strong>
                        {finding.aiInterpretation.plainEnglishExplanation}
                      </p>

                      <div className="grid gap-2.5 md:grid-cols-2 text-xs">
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <div className="font-semibold text-slate-700">Why It Matters</div>
                          <p className="mt-1 text-slate-700">{finding.aiInterpretation.whyItMatters}</p>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <div className="font-semibold text-slate-700">What Data Indicates</div>
                          <p className="mt-1 text-slate-700">{finding.aiInterpretation.whatDataIndicates}</p>
                        </div>
                        <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
                          <div className="font-semibold text-amber-900">What It Does Not Prove</div>
                          <p className="mt-1 text-amber-900">{finding.aiInterpretation.whatItDoesNotProve}</p>
                        </div>
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                          <div className="font-semibold text-emerald-900">Recommended Action</div>
                          <p className="mt-1 text-emerald-950">{finding.aiInterpretation.recommendedAction}</p>
                        </div>
                      </div>

                      <div className="grid gap-2.5 md:grid-cols-3 text-xs">
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <div className="font-semibold text-slate-700">Expected Direction</div>
                          <p className="mt-1 text-slate-700">{finding.aiInterpretation.expectedDirection}</p>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <div className="font-semibold text-slate-700">How to Verify</div>
                          <p className="mt-1 text-slate-700">{finding.aiInterpretation.verificationMethod}</p>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
                          <div className="font-semibold text-slate-700">Confidence & Caveats</div>
                          <p className="mt-1 text-slate-700">{finding.aiInterpretation.confidenceAndLimitations}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {finding.dataLimitations.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                      <span className="font-semibold text-slate-700">Data Limitations: </span>
                      {finding.dataLimitations.join(" ")}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
