"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { isPlanLimitApiError, PlanErrorNotice } from "@/components/PlanErrorNotice";

export interface GscConnectionItem {
  id: string;
  googleEmail: string;
  status: "ACTIVE" | "REVOKED" | "ERROR";
  lastError: string | null;
  updatedAt: string;
}

export interface GscPropertyItem {
  id: string;
  siteUrl: string;
  propertyType: "DOMAIN" | "URL_PREFIX";
  permissionLevel: string;
  isSelected: boolean;
  lastVerifiedAt: string | null;
}

export interface SyncJobItem {
  id: string;
  type: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  attempts: number;
  maxAttempts: number;
  isStale?: boolean;
  lastError: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface SyncLogItem {
  id: string;
  status: string;
  dateFrom: string;
  dateTo: string;
  rowsImported: number;
  isPartial: boolean;
  message: string | null;
  finishedAt: string | null;
}

export interface MetricCounts {
  siteDaily: number;
  pageDaily: number;
  queryDaily: number;
  pageQuery: number;
  countryDevice: number;
}

interface ProjectGscPanelProps {
  workspaceId: string;
  projectId: string;
  role: string;
  isDevMode: boolean;
  initialData: {
    connections: GscConnectionItem[];
    properties: GscPropertyItem[];
    recentJobs: SyncJobItem[];
    recentLogs: SyncLogItem[];
    metricCounts: MetricCounts;
  };
  callbackNotice?: { type: "success" | "error"; text: string } | null;
}

export function ProjectGscPanel({
  workspaceId,
  projectId,
  role,
  isDevMode,
  initialData,
  callbackNotice,
}: ProjectGscPanelProps) {
  const router = useRouter();
  const canAdmin = role === "OWNER" || role === "ADMIN";

  const [connections, setConnections] = useState(initialData.connections);
  const [properties, setProperties] = useState(initialData.properties);
  const [recentJobs, setRecentJobs] = useState(initialData.recentJobs);
  const [recentLogs, setRecentLogs] = useState(initialData.recentLogs);
  const [metricCounts, setMetricCounts] = useState(initialData.metricCounts);

  const selectedProp = properties.find((p) => p.isSelected);
  const [selectedPropertyId, setSelectedPropertyId] = useState(selectedProp?.id ?? "");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    callbackNotice?.type === "error" ? callbackNotice.text : null
  );
  const [isPlanLimit, setIsPlanLimit] = useState(false);
  const [success, setSuccess] = useState<string | null>(
    callbackNotice?.type === "success" ? callbackNotice.text : null
  );
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  const activeConnection = connections[0] ?? null;
  const hasRunningJob = recentJobs.some(
    (j) => j.status === "PENDING" || j.status === "RUNNING"
  );

  async function refreshStatus() {
    const res = await fetch(`/api/projects/${projectId}/gsc`);
    if (!res.ok) return;
    const data = await res.json();
    setConnections(data.connections ?? []);
    setProperties(data.properties ?? []);
    setRecentJobs(data.recentJobs ?? []);
    setRecentLogs(data.recentLogs ?? []);
    setMetricCounts(data.metricCounts);
    const currentSelected = (data.properties ?? []).find((p: GscPropertyItem) => p.isSelected);
    if (currentSelected) {
      setSelectedPropertyId(currentSelected.id);
    }
  }

  useEffect(() => {
    if (!hasRunningJob) return;
    const timer = setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRunningJob, projectId]);

  async function handleFetchProperties() {
    setError(null);
    setSuccess(null);
    setBusyAction("refresh_props");
    try {
      const res = await fetch(`/api/projects/${projectId}/gsc/properties`);
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to fetch Search Console properties");
        await refreshStatus();
        return;
      }
      setProperties(data.properties ?? []);
      setSuccess(`Found ${data.properties?.length ?? 0} Search Console properties.`);
      router.refresh();
    } catch {
      setError("Network error while checking Search Console properties");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSelectProperty() {
    if (!selectedPropertyId) return;
    setError(null);
    setSuccess(null);
    setBusyAction("select_prop");
    try {
      const res = await fetch(`/api/projects/${projectId}/gsc/properties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gscPropertyId: selectedPropertyId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to select property");
        return;
      }
      await refreshStatus();
      setSuccess(`Selected property: ${data.property.siteUrl}`);
      router.refresh();
    } catch {
      setError("Network error while saving property selection");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleEnqueueSync(days: 28 | 90) {
    setError(null);
    setSuccess(null);
    setBusyAction(`sync_${days}`);
    try {
      const res = await fetch(`/api/projects/${projectId}/gsc/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIsPlanLimit(isPlanLimitApiError(data));
        setError(data?.error?.message || "Could not enqueue sync job");
        return;
      }
      setIsPlanLimit(false);
      await refreshStatus();
      setSuccess(
        isDevMode
          ? `Queued ${days}-day Search Console sync job (${data.job.id}). Click "Run Pending Sync (Dev)" to execute now.`
          : `Queued ${days}-day Search Console sync job (${data.job.id}).`
      );
    } catch {
      setError("Network error while enqueueing sync");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCancelActiveJob() {
    setError(null);
    setSuccess(null);
    setBusyAction("cancel_job");
    try {
      const res = await fetch(`/api/projects/${projectId}/gsc/sync`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to cancel sync job");
        return;
      }
      await refreshStatus();
      setSuccess(`Cleared ${data.cancelledCount ?? 0} pending/running GSC sync job(s).`);
      router.refresh();
    } catch {
      setError("Network error while cancelling sync job");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunDevSync() {
    setError(null);
    setSuccess(null);
    setBusyAction("run_dev");
    try {
      const res = await fetch(`/api/projects/${projectId}/gsc/sync/run-dev`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to run pending sync");
        return;
      }
      await refreshStatus();
      setSuccess(
        `Processed ${data.jobsProcessed} job(s). Check sync summary below for imported row counts.`
      );
      router.refresh();
    } catch {
      setError("Network error while running dev sync");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDisconnect() {
    if (!activeConnection) return;
    setError(null);
    setSuccess(null);
    setBusyAction("disconnect");
    try {
      const res = await fetch("/api/integrations/google/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          connectionId: activeConnection.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to disconnect Google");
        return;
      }
      setConfirmDisconnect(false);
      setSelectedPropertyId("");
      await refreshStatus();
      setSuccess("Disconnected Google account and cleared stored tokens.");
      router.refresh();
    } catch {
      setError("Network error while disconnecting Google");
    } finally {
      setBusyAction(null);
    }
  }

  const totalRows =
    metricCounts.siteDaily +
    metricCounts.pageDaily +
    metricCounts.queryDaily +
    metricCounts.pageQuery +
    metricCounts.countryDevice;

  const latestLog = recentLogs[0] ?? null;

  return (
    <div className="space-y-6">
      <PlanErrorNotice message={error} isPlanLimit={isPlanLimit} />
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {success}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900">
                Google Search Console Connection
              </h2>
              {activeConnection ? (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    activeConnection.status === "ACTIVE"
                      ? "bg-emerald-50 text-emerald-700"
                      : activeConnection.status === "REVOKED"
                      ? "bg-amber-50 text-amber-800"
                      : "bg-rose-50 text-rose-700"
                  }`}
                >
                  {activeConnection.status}
                </span>
              ) : (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  Not connected
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {activeConnection
                ? `Connected account: ${activeConnection.googleEmail}`
                : "Authorize read-only Search Console access to list verified properties and sync organic metrics."}
            </p>
            {activeConnection?.lastError && (
              <p className="mt-1.5 text-xs text-rose-600">{activeConnection.lastError}</p>
            )}
          </div>

          {canAdmin && (
            <div className="flex flex-wrap gap-2">
              {(!activeConnection || activeConnection.status !== "ACTIVE") && (
                <a
                  href={`/api/integrations/google/connect?workspaceId=${encodeURIComponent(
                    workspaceId
                  )}&projectId=${encodeURIComponent(projectId)}`}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
                >
                  {activeConnection ? "Reconnect Google" : "Connect Google Search Console"}
                </a>
              )}
              {activeConnection && (
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(true)}
                  className="rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50"
                >
                  Disconnect Google
                </button>
              )}
            </div>
          )}
        </div>

        {activeConnection?.status === "ACTIVE" && (
          <div className="mt-6 border-t border-slate-100 pt-5 space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[260px] flex-1">
                <label htmlFor="gsc-prop-select" className="block text-sm font-medium text-slate-700">
                  Search Console property
                </label>
                <select
                  id="gsc-prop-select"
                  value={selectedPropertyId}
                  onChange={(e) => setSelectedPropertyId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                >
                  <option value="">-- Select a property --</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.siteUrl} ({p.propertyType} • {p.permissionLevel})
                    </option>
                  ))}
                </select>
              </div>

              {canAdmin && (
                <>
                  <button
                    type="button"
                    disabled={busyAction !== null || !selectedPropertyId}
                    onClick={handleSelectProperty}
                    className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {busyAction === "select_prop" ? "Saving..." : "Save property"}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleFetchProperties}
                    className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                  >
                    {busyAction === "refresh_props" ? "Checking..." : "Recheck Permissions"}
                  </button>
                </>
              )}
            </div>

            {properties.length === 0 && (
              <p className="text-xs text-slate-500">
                Click &ldquo;Recheck Permissions&rdquo; to load properties from Google Search Console.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Search Analytics Sync</h2>
            <p className="mt-1 text-sm text-slate-600">
              Imports run asynchronously in bounded 7-day batches via the MySQL job queue.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyAction !== null || !selectedProp || activeConnection?.status !== "ACTIVE"}
              onClick={() => handleEnqueueSync(28)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {busyAction === "sync_28" ? "Queueing..." : "Sync Last 28 Days"}
            </button>
            <button
              type="button"
              disabled={busyAction !== null || !selectedProp || activeConnection?.status !== "ACTIVE"}
              onClick={() => handleEnqueueSync(90)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {busyAction === "sync_90" ? "Queueing..." : "Sync Last 90 Days"}
            </button>
            {isDevMode && (
              <button
                type="button"
                disabled={
                  busyAction !== null ||
                  !recentJobs.some(
                    (j) =>
                      j.status === "PENDING" ||
                      j.status === "RUNNING" ||
                      (j.status === "FAILED" && j.attempts < j.maxAttempts)
                  )
                }
                onClick={handleRunDevSync}
                className="rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busyAction === "run_dev" ? "Running..." : "Run Pending Sync (Dev)"}
              </button>
            )}
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-5">
          {[
            { label: "Site Daily", count: metricCounts.siteDaily },
            { label: "Page Daily", count: metricCounts.pageDaily },
            { label: "Query Daily", count: metricCounts.queryDaily },
            { label: "Page + Query", count: metricCounts.pageQuery },
            { label: "Country / Device", count: metricCounts.countryDevice },
          ].map((stat) => (
            <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">{stat.label}</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {stat.count.toLocaleString()}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 space-y-3 text-sm">
          {recentJobs.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-slate-800">
                  Latest Sync Job ({recentJobs[0]!.id})
                </span>
                <div className="flex items-center gap-2">
                  {recentJobs[0]!.isStale && (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      Stale (&gt;15m)
                    </span>
                  )}
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700 border border-slate-200">
                    {recentJobs[0]!.status}
                  </span>
                  {(recentJobs[0]!.status === "PENDING" ||
                    recentJobs[0]!.status === "RUNNING") && (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={handleCancelActiveJob}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {busyAction === "cancel_job" ? "Cancelling..." : "Cancel Job"}
                    </button>
                  )}
                </div>
              </div>
              {recentJobs[0]!.isStale && (
                <p className="mt-1 text-xs text-amber-800">
                  This job&apos;s worker lock expired without completing. Click &ldquo;Cancel Job&rdquo; or start a new sync to supersede it.
                </p>
              )}
              {recentJobs[0]!.status === "PENDING" && isDevMode && (
                <p className="mt-1 text-xs text-slate-600">
                  Job is queued in MySQL. Click &ldquo;Run Pending Sync (Dev)&rdquo; above to process it now.
                </p>
              )}
              {recentJobs[0]!.lastError && (
                <p className="mt-1 text-xs text-rose-600">{recentJobs[0]!.lastError}</p>
              )}
            </div>
          )}

          {latestLog ? (
            <div className="rounded-lg border border-slate-200 p-3.5 text-xs text-slate-600">
              <div className="font-medium text-slate-800">
                Last Sync Log: {latestLog.status} ({latestLog.dateFrom.slice(0, 10)} to{" "}
                {latestLog.dateTo.slice(0, 10)}) — {latestLog.rowsImported.toLocaleString()} rows
                imported
                {latestLog.isPartial ? " (Partial / Truncated)" : ""}
              </div>
              {latestLog.message && <p className="mt-1">{latestLog.message}</p>}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {totalRows === 0
                ? "No Search Console data imported yet. Select a property and queue a sync to import metrics."
                : `${totalRows.toLocaleString()} total rows stored.`}
            </p>
          )}
        </div>
      </div>

      {confirmDisconnect && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-lg font-semibold text-slate-900">Disconnect Google account?</h3>
            <p className="mt-2 text-sm text-slate-600">
              This will revoke the stored OAuth tokens for{" "}
              <strong>{activeConnection?.googleEmail}</strong> and remove linked Search Console
              properties from this workspace.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDisconnect(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction === "disconnect"}
                onClick={handleDisconnect}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {busyAction === "disconnect" ? "Disconnecting..." : "Disconnect"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
