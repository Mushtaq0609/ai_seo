"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { isPlanLimitApiError, PlanErrorNotice } from "@/components/PlanErrorNotice";
import {
  DEFAULT_REPORT_SECTIONS,
  type ReportSectionsConfig,
} from "@/lib/reports/types";

interface ReportListItem {
  id: string;
  title: string;
  preset: string;
  dateFrom: string;
  dateTo: string;
  compareMode: string;
  compareFrom: string;
  compareTo: string;
  status: string;
  analysisRunId: string | null;
  createdAt: string;
  createdBy: { id: string; name: string | null; email: string };
  analysisRun: {
    id: string;
    preset: string;
    dateFrom: string;
    dateTo: string;
    findingsCount: number;
  } | null;
}

interface AnalysisRunOption {
  id: string;
  status: string;
  preset: string;
  dateFrom: string;
  dateTo: string;
  findingsCount: number;
  startedAt: string;
}

const SECTION_LABELS: Array<{ key: keyof ReportSectionsConfig; label: string }> = [
  { key: "executiveSummary", label: "Executive Summary" },
  { key: "gscPerformance", label: "GSC Organic Performance" },
  { key: "ga4Performance", label: "GA4 Organic Performance" },
  { key: "topPages", label: "Top Landing Pages" },
  { key: "topQueries", label: "Top Search Queries" },
  { key: "countriesAndDevices", label: "Country & Device Breakdown" },
  { key: "findingsAndRecommendations", label: "SEO Findings & AI Action Plan" },
  { key: "dataLimitations", label: "Data Limitations & Disclaimers" },
];

export function ReportsHubClient({
  projectId,
  projectName,
  websiteDomain,
}: {
  projectId: string;
  projectName: string;
  websiteDomain: string;
}) {
  const [titleInput, setTitleInput] = useState(`${projectName} SEO Report`);
  const [preset, setPreset] = useState<"7d" | "28d" | "90d" | "prev_month" | "custom">("28d");
  const [compare, setCompare] = useState<"previous_period" | "previous_year">("previous_period");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [analysisRunId, setAnalysisRunId] = useState<string>("");
  const [sections, setSections] = useState<ReportSectionsConfig>({
    ...DEFAULT_REPORT_SECTIONS,
  });

  const [reports, setReports] = useState<ReportListItem[]>([]);
  const [runs, setRuns] = useState<AnalysisRunOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPlanLimit, setIsPlanLimit] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [repRes, runsRes] = await Promise.all([
        fetch(`/api/projects/${projectId}/reports?limit=30`),
        fetch(`/api/projects/${projectId}/analysis/runs?limit=20`),
      ]);
      const repJson = await repRes.json();
      if (!repRes.ok) {
        throw new Error(repJson?.error?.message ?? "Failed to load reports");
      }
      setReports(repJson.reports ?? []);

      if (runsRes.ok) {
        const runsJson = await runsRes.json();
        const completedRuns = ((runsJson.runs ?? []) as AnalysisRunOption[]).filter(
          (r) => r.status === "COMPLETED"
        );
        setRuns(completedRuns);
        setAnalysisRunId((prev) => prev || completedRuns[0]?.id || "");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reports");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function toggleSection(key: keyof ReportSectionsConfig) {
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  async function handleGenerateReport(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setIsPlanLimit(false);
    setSuccessMsg(null);

    if (preset === "custom" && (!customFrom || !customTo)) {
      setError("Please select both custom From and To dates.");
      return;
    }

    setCreating(true);
    try {
      const payload: Record<string, unknown> = {
        preset,
        compare,
        includedSections: sections,
      };
      if (titleInput.trim()) payload.title = titleInput.trim();
      if (preset === "custom") {
        payload.from = customFrom;
        payload.to = customTo;
      }
      if (analysisRunId) {
        payload.analysisRunId = analysisRunId;
      }

      const res = await fetch(`/api/projects/${projectId}/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setIsPlanLimit(isPlanLimitApiError(json));
        throw new Error(json?.error?.message ?? "Failed to generate report");
      }

      setSuccessMsg(
        `Report snapshot "${json.report.title}" saved. Preview it online or download the PDF.`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate report");
    } finally {
      setCreating(false);
    }
  }

  async function handleDeleteReport(reportId: string) {
    setError(null);
    setDeletingId(reportId);
    try {
      const res = await fetch(`/api/projects/${projectId}/reports/${reportId}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message ?? "Failed to delete report");
      }
      setConfirmDeleteId(null);
      setReports((prev) => prev.filter((r) => r.id !== reportId));
      setSuccessMsg("Report deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete report");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            <Link href={`/app/projects/${projectId}`} className="hover:underline">
              {projectName}
            </Link>{" "}
            / Reports & PDF Export
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            SEO Reports & PDF Export
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            Immutable point-in-time performance snapshots for {websiteDomain}. Future syncs never
            overwrite saved historical reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/app/projects/${projectId}/analytics`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Analytics
          </Link>
          <Link
            href={`/app/projects/${projectId}/analysis`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            SEO Analysis
          </Link>
          <Link
            href={`/app/projects/${projectId}`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Project Settings
          </Link>
        </div>
      </div>

      {/* Generate Report Form */}
      <form
        onSubmit={handleGenerateReport}
        className="rounded-xl border border-slate-200 bg-white p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Generate Point-in-Time Report Snapshot
          </h2>
          <span className="text-xs text-slate-500">
            Server-side PDF generated with PDFKit (A4)
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Report Title
            </label>
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder={`${projectName} SEO Report`}
              maxLength={255}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Link Phase 5 / Phase 6 Analysis Run (Optional)
            </label>
            <select
              value={analysisRunId}
              onChange={(e) => setAnalysisRunId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
            >
              <option value="">None (Performance metrics snapshot only)</option>
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.preset.toUpperCase()} ({r.dateFrom} to {r.dateTo}) • {r.findingsCount}{" "}
                  findings • {new Date(r.startedAt).toLocaleDateString()}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">
              Date Window
            </label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {(
                [
                  { id: "7d", label: "7D" },
                  { id: "28d", label: "28D" },
                  { id: "90d", label: "90D" },
                  { id: "prev_month", label: "Prev Month" },
                  { id: "custom", label: "Custom" },
                ] as const
              ).map((item) => (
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
                <label className="block text-xs font-medium text-slate-700">From</label>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">To</label>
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
            <label className="block text-xs font-medium text-slate-700">
              Comparison Mode
            </label>
            <select
              value={compare}
              onChange={(e) =>
                setCompare(e.target.value as "previous_period" | "previous_year")
              }
              className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="previous_period">Previous equal period</option>
              <option value="previous_year">Same period last year</option>
            </select>
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-slate-700 mb-2">
            Included Sections
          </span>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {SECTION_LABELS.map(({ key, label }) => (
              <label
                key={key}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={sections[key]}
                  onChange={() => toggleSection(key)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {creating ? "Assembling Snapshot..." : "Generate Report"}
          </button>
        </div>
      </form>

      <PlanErrorNotice message={error} isPlanLimit={isPlanLimit} />

      {successMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {successMsg}
        </div>
      )}

      {/* Report History */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Report History</h2>

        {loading ? (
          <p className="mt-4 text-xs text-slate-500">Loading historical reports...</p>
        ) : reports.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center">
            <p className="text-sm font-medium text-slate-800">No reports generated yet</p>
            <p className="mt-1 text-xs text-slate-600">
              Use the form above to freeze an immutable SEO performance & findings snapshot.
            </p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-4">Report Title</th>
                  <th className="py-2 pr-4">Date Window</th>
                  <th className="py-2 pr-4">Linked Analysis</th>
                  <th className="py-2 pr-4">Created</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((rep) => (
                  <tr key={rep.id} className="border-b border-slate-100 last:border-0">
                    <td className="py-3 pr-4 font-medium text-slate-900">
                      <Link
                        href={`/app/projects/${projectId}/reports/${rep.id}`}
                        className="hover:text-indigo-600 hover:underline"
                      >
                        {rep.title}
                      </Link>
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      {rep.dateFrom} to {rep.dateTo} ({rep.preset.toUpperCase()})
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      {rep.analysisRun
                        ? `${rep.analysisRun.findingsCount} finding(s)`
                        : "None"}
                    </td>
                    <td className="py-3 pr-4 text-slate-500">
                      {new Date(rep.createdAt).toLocaleString()}
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-2">
                        <Link
                          href={`/app/projects/${projectId}/reports/${rep.id}`}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Preview
                        </Link>
                        <a
                          href={`/api/projects/${projectId}/reports/${rep.id}/pdf`}
                          className="rounded bg-indigo-600 px-2.5 py-1 font-medium text-white hover:bg-indigo-700"
                        >
                          Download PDF
                        </a>
                        {confirmDeleteId === rep.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingId === rep.id}
                              onClick={() => void handleDeleteReport(rep.id)}
                              className="rounded bg-rose-600 px-2 py-1 font-medium text-white hover:bg-rose-700 disabled:opacity-60"
                            >
                              {deletingId === rep.id ? "Deleting..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded border border-slate-300 px-2 py-1 text-slate-600 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rep.id)}
                            className="rounded border border-rose-200 px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-50"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
