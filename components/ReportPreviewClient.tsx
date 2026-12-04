"use client";

import Link from "next/link";
import type { MetricDelta } from "@/lib/analytics/calculations";
import type {
  ReportSectionsConfig,
  ReportSnapshotData,
} from "@/lib/reports/types";

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtPct(ratio: number, decimals = 2): string {
  return `${(ratio * 100).toFixed(decimals)}%`;
}

function fmtDeltaText(delta: MetricDelta, invertGood = false): string {
  if (delta.percentChange === null) return "New vs prior";
  if (delta.absoluteChange === 0) return "0.0%";
  const sign = delta.percentChange > 0 ? "+" : "";
  const label =
    delta.percentChange === 0
      ? ""
      : invertGood
        ? delta.absoluteChange < 0
          ? " (improved)"
          : " (worse)"
        : "";
  return `${sign}${delta.percentChange.toFixed(1)}%${label}`;
}

export function ReportPreviewClient({
  projectId,
  reportId,
  title,
  createdAt,
  includedSections,
  snapshotData,
}: {
  projectId: string;
  reportId: string;
  title: string;
  createdAt: string;
  includedSections: ReportSectionsConfig;
  snapshotData: ReportSnapshotData;
}) {
  const data = snapshotData;

  return (
    <div className="space-y-6">
      {/* Screen-only Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="text-xs font-medium text-slate-500">
          <Link href={`/app/projects/${projectId}/reports`} className="hover:underline">
            ← Back to Reports
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Print / Save Browser PDF
          </button>
          <a
            href={`/api/projects/${projectId}/reports/${reportId}/pdf`}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Download PDF
          </a>
        </div>
      </div>

      {/* Printable Report Sheet */}
      <div className="mx-auto max-w-5xl rounded-2xl border border-slate-200 bg-white p-8 space-y-8 shadow-sm print:border-0 print:p-0 print:shadow-none">
        <header className="border-b border-slate-200 pb-5 space-y-1.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-indigo-700">
            SEO Performance & Diagnostic Report
          </div>
          <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-600">
            {data.metadata.projectName} ({data.metadata.websiteDomain}) • Window:{" "}
            <strong>{data.metadata.dateFrom}</strong> to{" "}
            <strong>{data.metadata.dateTo}</strong> ({data.metadata.totalDays}d) vs.{" "}
            <strong>{data.metadata.compareFrom}</strong> to{" "}
            <strong>{data.metadata.compareTo}</strong>
          </p>
          <p className="text-xs text-slate-500">
            Snapshot frozen at {new Date(createdAt).toLocaleString()}
            {data.metadata.linkedAnalysisRunId
              ? ` • Linked Analysis Run: ${data.metadata.linkedAnalysisRunId} (Thresholds v${data.metadata.thresholdsVersion ?? "1.0.0"})`
              : " • Metrics snapshot only"}
          </p>
        </header>

        {/* 1. Executive Summary */}
        {includedSections.executiveSummary && (
          <section className="space-y-3 break-inside-avoid">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-slate-900">
                1. Executive Summary
              </h2>
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                {data.executiveSummary.source === "ai_summary"
                  ? `AI Synthesis (${data.executiveSummary.model ?? "AI"})`
                  : "Deterministic Summary"}
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800">
              {data.executiveSummary.summaryText}
            </div>

            {data.executiveSummary.priorityThemes.length > 0 && (
              <div className="grid gap-3 md:grid-cols-3">
                {data.executiveSummary.priorityThemes.map((t, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {t.theme}
                      </span>
                      <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-indigo-800">
                        {t.affectedCount}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{t.rationale}</p>
                  </div>
                ))}
              </div>
            )}

            {data.executiveSummary.dataCaveats && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <strong>Summary Caveats:</strong> {data.executiveSummary.dataCaveats}
              </div>
            )}
          </section>
        )}

        {/* 2. GSC Performance */}
        {includedSections.gscPerformance && (
          <section className="space-y-3 break-inside-avoid">
            <h2 className="text-lg font-semibold text-slate-900">
              2. Google Search Console Organic Performance
            </h2>
            {!data.gscPerformance.connected || !data.gscPerformance.kpis ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                No active Google Search Console property metrics were synced in this period.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: "Organic Clicks",
                    value: fmtInt(data.gscPerformance.kpis.clicks.current),
                    delta: fmtDeltaText(data.gscPerformance.kpis.clicks),
                    prior: fmtInt(data.gscPerformance.kpis.clicks.previous),
                  },
                  {
                    label: "Impressions",
                    value: fmtInt(data.gscPerformance.kpis.impressions.current),
                    delta: fmtDeltaText(data.gscPerformance.kpis.impressions),
                    prior: fmtInt(data.gscPerformance.kpis.impressions.previous),
                  },
                  {
                    label: "Weighted Avg CTR",
                    value: fmtPct(data.gscPerformance.kpis.ctr.current, 2),
                    delta: fmtDeltaText(data.gscPerformance.kpis.ctr),
                    prior: fmtPct(data.gscPerformance.kpis.ctr.previous, 2),
                  },
                  {
                    label: "Weighted Avg Position",
                    value: data.gscPerformance.kpis.position.current.toFixed(1),
                    delta: fmtDeltaText(data.gscPerformance.kpis.position, true),
                    prior: data.gscPerformance.kpis.position.previous.toFixed(1),
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                  >
                    <div className="text-xs text-slate-500">{kpi.label}</div>
                    <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                      {kpi.value}
                    </div>
                    <div className="mt-1 text-xs text-slate-600">
                      {kpi.delta} • prior {kpi.prior}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 3. GA4 Performance */}
        {includedSections.ga4Performance && (
          <section className="space-y-3 break-inside-avoid">
            <h2 className="text-lg font-semibold text-slate-900">
              3. Google Analytics 4 Organic Search Performance
            </h2>
            {!data.ga4Performance.connected || !data.ga4Performance.kpis ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                {data.ga4Performance.statusNote ??
                  "Google Analytics 4 is not connected for this project."}
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    {
                      label: "Organic Sessions",
                      value: fmtInt(data.ga4Performance.kpis.sessions.current),
                      delta: fmtDeltaText(data.ga4Performance.kpis.sessions),
                      prior: fmtInt(data.ga4Performance.kpis.sessions.previous),
                    },
                    {
                      label: "Engaged Sessions",
                      value: fmtInt(data.ga4Performance.kpis.engagedSessions.current),
                      delta: fmtDeltaText(data.ga4Performance.kpis.engagedSessions),
                      prior: fmtInt(data.ga4Performance.kpis.engagedSessions.previous),
                    },
                    {
                      label: "Engagement Rate",
                      value: fmtPct(data.ga4Performance.kpis.engagementRate.current, 1),
                      delta: fmtDeltaText(data.ga4Performance.kpis.engagementRate),
                      prior: fmtPct(data.ga4Performance.kpis.engagementRate.previous, 1),
                    },
                    {
                      label: "Organic Key Events",
                      value: fmtInt(data.ga4Performance.kpis.keyEvents.current),
                      delta: fmtDeltaText(data.ga4Performance.kpis.keyEvents),
                      prior: fmtInt(data.ga4Performance.kpis.keyEvents.previous),
                    },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                    >
                      <div className="text-xs text-slate-500">{kpi.label}</div>
                      <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
                        {kpi.value}
                      </div>
                      <div className="mt-1 text-xs text-slate-600">
                        {kpi.delta} • prior {kpi.prior}
                      </div>
                    </div>
                  ))}
                </div>
                {data.ga4Performance.statusNote && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    {data.ga4Performance.statusNote}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {/* 4. Top Landing Pages */}
        {includedSections.topPages && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-slate-900">
              4. Top Organic Landing Pages (Joined GSC + GA4)
            </h2>
            {data.topPages.length === 0 ? (
              <p className="text-xs text-slate-500">
                No landing-page metrics available in this window.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-slate-600">
                      <th className="py-2 pr-3">Normalized Path</th>
                      <th className="py-2 pr-3 text-right">Clicks</th>
                      <th className="py-2 pr-3 text-right">Impressions</th>
                      <th className="py-2 pr-3 text-right">CTR</th>
                      <th className="py-2 pr-3 text-right">Pos</th>
                      <th className="py-2 pr-3 text-right">Sessions</th>
                      <th className="py-2 pr-3 text-right">Eng Rate</th>
                      <th className="py-2 text-right">Key Events</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topPages.map((p, idx) => (
                      <tr key={idx} className="border-b border-slate-100">
                        <td className="py-2 pr-3 font-mono text-slate-800 break-all">
                          {p.normalizedPath}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {p.gsc ? fmtInt(p.gsc.clicks.current) : "-"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {p.gsc ? fmtInt(p.gsc.impressions.current) : "-"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {p.gsc ? fmtPct(p.gsc.ctr.current, 1) : "-"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {p.gsc ? p.gsc.position.current.toFixed(1) : "-"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {p.ga4 ? fmtInt(p.ga4.sessions.current) : "-"}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {p.ga4 ? fmtPct(p.ga4.engagementRate.current, 1) : "-"}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {p.ga4 ? fmtInt(p.ga4.keyEvents.current) : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* 5. Top Queries */}
        {includedSections.topQueries && (
          <section className="space-y-3">
            <h2 className="text-lg font-semibold text-slate-900">
              5. Top Search Queries
            </h2>
            {data.topQueries.length === 0 ? (
              <p className="text-xs text-slate-500">
                No search query metrics available in this window.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-slate-600">
                      <th className="py-2 pr-3">Query</th>
                      <th className="py-2 pr-3 text-right">Clicks</th>
                      <th className="py-2 pr-3 text-right">Delta</th>
                      <th className="py-2 pr-3 text-right">Impressions</th>
                      <th className="py-2 pr-3 text-right">CTR</th>
                      <th className="py-2 text-right">Pos</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topQueries.map((q, idx) => (
                      <tr key={idx} className="border-b border-slate-100">
                        <td className="py-2 pr-3 text-slate-900">{q.query}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {fmtInt(q.clicks.current)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {fmtDeltaText(q.clicks)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {fmtInt(q.impressions.current)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {fmtPct(q.ctr.current, 1)}
                        </td>
                        <td className="py-2 text-right tabular-nums">
                          {q.position.current.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* 6. Countries & Devices */}
        {includedSections.countriesAndDevices && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">
              6. Country & Device Breakdown
            </h2>
            <div className="grid gap-6 md:grid-cols-2">
              <div className="overflow-x-auto">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
                  Devices (GSC + GA4)
                </h3>
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-slate-600">
                      <th className="py-1.5 pr-3">Device</th>
                      <th className="py-1.5 pr-3 text-right">GSC Clicks</th>
                      <th className="py-1.5 pr-3 text-right">GA4 Sessions</th>
                      <th className="py-1.5 text-right">Eng %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.countriesAndDevices.devices.map((d, i) => (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="py-1.5 pr-3 font-medium">{d.device}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {d.gsc ? fmtInt(d.gsc.clicks.current) : "-"}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {d.ga4 ? fmtInt(d.ga4.sessions.current) : "-"}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {d.ga4 ? fmtPct(d.ga4.engagementRate.current, 1) : "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
                  Top Countries (GSC)
                </h3>
                <table className="min-w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-slate-600">
                      <th className="py-1.5 pr-3">Country</th>
                      <th className="py-1.5 pr-3 text-right">Clicks</th>
                      <th className="py-1.5 pr-3 text-right">Impressions</th>
                      <th className="py-1.5 text-right">CTR</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.countriesAndDevices.gscCountries.map((c, i) => (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="py-1.5 pr-3 font-medium">{c.country}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {fmtInt(c.clicks.current)}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {fmtInt(c.impressions.current)}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {fmtPct(c.ctr.current, 1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* 7. Findings & AI Recommendations */}
        {includedSections.findingsAndRecommendations && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">
              7. Verified SEO Findings & Prioritised Recommendations
            </h2>
            {data.findingsAndRecommendations.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
                {data.metadata.linkedAnalysisRunId
                  ? "The linked deterministic analysis run recorded 0 findings."
                  : "No analysis run was linked to this report snapshot."}
              </div>
            ) : (
              <div className="space-y-4">
                {data.findingsAndRecommendations.map((f, idx) => (
                  <div
                    key={f.id}
                    className="rounded-xl border border-slate-200 p-4 space-y-3 break-inside-avoid"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-semibold text-white">
                        #{idx + 1} {f.severity}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {f.confidence} confidence
                      </span>
                      <span className="font-mono text-xs text-slate-500">
                        {f.ruleId}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900">{f.title}</h3>

                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1">
                      <div>
                        <strong>Measured Fact:</strong> {f.measuredFact}
                      </div>
                      <div>
                        <strong>Calculated Observation:</strong> {f.calculatedObservation}
                      </div>
                      <div>
                        <strong>Deterministic Next Step:</strong> {f.recommendedNextStep}
                      </div>
                    </div>

                    {f.aiInterpretation && (
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3 text-xs text-slate-800 space-y-1">
                        <div className="font-semibold text-indigo-900">
                          AI Action Plan (Priority {f.aiInterpretation.implementationPriority})
                        </div>
                        <p>{f.aiInterpretation.plainEnglishExplanation}</p>
                        <div>
                          <strong>Recommended Action:</strong>{" "}
                          {f.aiInterpretation.recommendedAction}
                        </div>
                        <div>
                          <strong>What Data Does Not Prove:</strong>{" "}
                          {f.aiInterpretation.whatItDoesNotProve}
                        </div>
                        <div>
                          <strong>Verify:</strong> {f.aiInterpretation.verificationMethod}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 8. Data Limitations */}
        {includedSections.dataLimitations && (
          <section className="space-y-2 break-inside-avoid">
            <h2 className="text-lg font-semibold text-slate-900">
              8. Data Limitations & Disclaimers
            </h2>
            <ul className="list-disc pl-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 space-y-1">
              {data.dataLimitations.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
