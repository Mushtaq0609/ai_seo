"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { isPlanLimitApiError, PlanErrorNotice } from "@/components/PlanErrorNotice";

export interface Ga4ConnectionItem {
  id: string;
  googleEmail: string;
  status: "ACTIVE" | "REVOKED" | "ERROR";
  hasGa4Scope: boolean;
  lastError: string | null;
}

export interface Ga4PropertyItem {
  id: string;
  propertyId: string;
  displayName: string;
  accountName: string | null;
  isSelected: boolean;
  lastVerifiedAt: string | null;
}

export interface Ga4SyncJobItem {
  id: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";
  attempts?: number;
  maxAttempts?: number;
  isStale?: boolean;
  lastError: string | null;
  createdAt: string;
}

export interface Ga4SyncLogItem {
  id: string;
  status: string;
  dateFrom: string;
  dateTo: string;
  rowsImported: number;
  isPartial: boolean;
  message: string | null;
  finishedAt: string | null;
}

export interface Ga4OrganicSummary {
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  keyEvents: number;
}

interface ProjectGa4PanelProps {
  workspaceId: string;
  projectId: string;
  role: string;
  isDevMode: boolean;
  initialData: {
    hasGa4Scope: boolean;
    connections: Ga4ConnectionItem[];
    properties: Ga4PropertyItem[];
    recentJobs: Ga4SyncJobItem[];
    recentLogs: Ga4SyncLogItem[];
    metricCounts: {
      landingPageRows: number;
      countryDeviceRows: number;
    };
    organicSummary: Ga4OrganicSummary | null;
  };
}

export function ProjectGa4Panel({
  workspaceId,
  projectId,
  role,
  isDevMode,
  initialData,
}: ProjectGa4PanelProps) {
  const router = useRouter();
  const canAdmin = role === "OWNER" || role === "ADMIN";

  const [hasGa4Scope, setHasGa4Scope] = useState(initialData.hasGa4Scope);
  const [connections, setConnections] = useState(initialData.connections);
  const [properties, setProperties] = useState(initialData.properties);
  const [recentJobs, setRecentJobs] = useState(initialData.recentJobs);
  const [recentLogs, setRecentLogs] = useState(initialData.recentLogs);
  const [metricCounts, setMetricCounts] = useState(initialData.metricCounts);
  const [organicSummary, setOrganicSummary] = useState(initialData.organicSummary);

  const selectedProp = properties.find((p) => p.isSelected);
  const [selectedPropertyId, setSelectedPropertyId] = useState(selectedProp?.id ?? "");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPlanLimit, setIsPlanLimit] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const activeConnection = connections[0] ?? null;
  const hasRunningJob = recentJobs.some(
    (j) => j.status === "PENDING" || j.status === "RUNNING"
  );

  async function refreshStatus() {
    const res = await fetch(`/api/projects/${projectId}/ga4`);
    if (!res.ok) return;
    const data = await res.json();
    setHasGa4Scope(Boolean(data.hasGa4Scope));
    setConnections(data.connections ?? []);
    setProperties(data.properties ?? []);
    setRecentJobs(data.recentJobs ?? []);
    setRecentLogs(data.recentLogs ?? []);
    setMetricCounts(data.metricCounts);
    setOrganicSummary(data.organicSummary ?? null);
    const currentSelected = (data.properties ?? []).find((p: Ga4PropertyItem) => p.isSelected);
    setSelectedPropertyId(currentSelected?.id ?? "");
  }

  useEffect(() => {
    if (!hasRunningJob) return;
    const timer = setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasRunningJob, projectId]);

  async function handleRefreshProperties() {
    setError(null);
    setSuccess(null);
    setBusyAction("refresh_props");
    try {
      const res = await fetch(`/api/projects/${projectId}/ga4/properties`);
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to fetch GA4 properties");
        await refreshStatus();
        return;
      }
      setProperties(data.properties ?? []);
      setSuccess(`Found ${data.properties?.length ?? 0} GA4 properties.`);
      router.refresh();
    } catch {
      setError("Network error while checking GA4 properties");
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
      const res = await fetch(`/api/projects/${projectId}/ga4/properties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ga4PropertyId: selectedPropertyId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to select GA4 property");
        return;
      }
      await refreshStatus();
      setSuccess(`Selected GA4 property: ${data.property.displayName}`);
      router.refresh();
    } catch {
      setError("Network error while saving GA4 property");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUnlinkProperty() {
    setError(null);
    setSuccess(null);
    setBusyAction("unlink_prop");
    try {
      const res = await fetch(`/api/projects/${projectId}/ga4/properties`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data?.error?.message || "Failed to unlink GA4 property");
        return;
      }
      await refreshStatus();
      setSuccess("Unlinked GA4 property from this project.");
      router.refresh();
    } catch {
      setError("Network error while unlinking GA4 property");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleEnqueueSync(days: 28 | 90) {
    setError(null);
    setSuccess(null);
    setBusyAction(`sync_${days}`);
    try {
      const res = await fetch(`/api/projects/${projectId}/ga4/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ days }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIsPlanLimit(isPlanLimitApiError(data));
        setError(data?.error?.message || "Could not enqueue GA4 sync job");
        return;
      }
      setIsPlanLimit(false);
      await refreshStatus();
      setSuccess(
        isDevMode
          ? `Queued ${days}-day GA4 Organic Search sync job (${data.job.id}). Click "Run Pending GA4 Sync (Dev)" to execute now.`
          : `Queued ${days}-day GA4 Organic Search sync job (${data.job.id}).`
      );
    } catch {
      setError("Network error while enqueueing GA4 sync");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCancelActiveJob() {
    setError(null);
    setSuccess(null);
    setBusyAction("cancel_job");
    try {
      const res = await fetch(`/api/projects/${projectId}/ga4/sync`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to cancel GA4 sync job");
        return;
      }
      await refreshStatus();
      setSuccess(`Cleared ${data.cancelledCount ?? 0} pending/running GA4 sync job(s).`);
      router.refresh();
    } catch {
      setError("Network error while cancelling GA4 sync job");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRunDevSync() {
    setError(null);
    setSuccess(null);
    setBusyAction("run_dev");
    try {
      const res = await fetch(`/api/projects/${projectId}/ga4/sync/run-dev`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to run pending GA4 sync");
        return;
      }
      await refreshStatus();
      setSuccess(`Processed ${data.jobsProcessed} GA4 job(s).`);
      router.refresh();
    } catch {
      setError("Network error while running GA4 dev sync");
    } finally {
      setBusyAction(null);
    }
  }

  const latestLog = recentLogs[0] ?? null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold text-slate-900">
              Google Analytics 4 (Organic Search)
            </h2>
            {!activeConnection ? (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                Not connected
              </span>
            ) : !hasGa4Scope ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                Missing GA4 permission
              </span>
            ) : selectedProp ? (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                Property linked
              </span>
            ) : (
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                Scope granted
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {!activeConnection
              ? "Connect your Google account above to authorize read-only GA4 organic search reporting."
              : !hasGa4Scope
              ? `Connected as ${activeConnection.googleEmail}, but analytics.readonly scope has not been granted yet.`
              : `Using Google account ${activeConnection.googleEmail} with analytics.readonly permission.`}
          </p>
        </div>

        {canAdmin && activeConnection?.status === "ACTIVE" && !hasGa4Scope && (
          <a
            href={`/api/integrations/google/connect?workspaceId=${encodeURIComponent(
              workspaceId
            )}&projectId=${encodeURIComponent(projectId)}&scope=ga4`}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Grant GA4 Access
          </a>
        )}
      </div>

      <PlanErrorNotice message={error} isPlanLimit={isPlanLimit} />
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {success}
        </div>
      )}

      {activeConnection?.status === "ACTIVE" && hasGa4Scope && (
        <div className="border-t border-slate-100 pt-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[260px] flex-1">
              <label htmlFor="ga4-prop-select" className="block text-sm font-medium text-slate-700">
                GA4 property
              </label>
              <select
                id="ga4-prop-select"
                value={selectedPropertyId}
                onChange={(e) => setSelectedPropertyId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="">-- Select a GA4 property --</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} ({p.propertyId}
                    {p.accountName ? ` • ${p.accountName}` : ""})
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
                  onClick={handleRefreshProperties}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60"
                >
                  {busyAction === "refresh_props" ? "Loading..." : "Recheck GA4 Properties"}
                </button>
                {selectedProp && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={handleUnlinkProperty}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    Unlink
                  </button>
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="text-xs text-slate-500">
              Syncs filter strictly to <code>sessionDefaultChannelGroup == Organic Search</code>.
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyAction !== null || !selectedProp}
                onClick={() => handleEnqueueSync(28)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {busyAction === "sync_28" ? "Queueing..." : "Sync Last 28 Days"}
              </button>
              <button
                type="button"
                disabled={busyAction !== null || !selectedProp}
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
                        (j.status === "FAILED" && (j.attempts ?? 0) < (j.maxAttempts ?? 3))
                    )
                  }
                  onClick={handleRunDevSync}
                  className="rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {busyAction === "run_dev" ? "Running..." : "Run Pending GA4 Sync (Dev)"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {organicSummary ? (
        <div className="space-y-3 border-t border-slate-100 pt-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Organic Sessions</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {organicSummary.sessions.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Engaged Sessions</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {organicSummary.engagedSessions.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Engagement Rate</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {(organicSummary.engagementRate * 100).toFixed(1)}%
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs text-slate-500">Key Events</div>
              <div className="mt-1 text-lg font-semibold text-slate-900 tabular-nums">
                {organicSummary.keyEvents.toLocaleString()}
              </div>
            </div>
          </div>

          {organicSummary.keyEvents === 0 && (
            <p className="text-xs text-slate-500">
              0 key events recorded in imported organic rows — this GA4 property may not have key
              events configured, or none occurred from organic search in the synced period.
            </p>
          )}
          <p className="text-xs text-slate-500">
            Stored rows: {metricCounts.landingPageRows.toLocaleString()} landing-page rows •{" "}
            {metricCounts.countryDeviceRows.toLocaleString()} country/device rows.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
          {!activeConnection
            ? "No GA4 data available: Google account is not connected."
            : !hasGa4Scope
            ? "No GA4 data available: grant analytics.readonly permission to inspect and sync GA4 properties."
            : !selectedProp
            ? "No GA4 data available: select a GA4 property and run a sync."
            : "Property selected, no GA4 rows synced yet. Run a 28-day or 90-day sync above."}
        </div>
      )}

      {recentJobs.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
            <span>Latest GA4 Sync Job ({recentJobs[0]!.id})</span>
            <div className="flex items-center gap-2">
              {recentJobs[0]!.isStale && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">
                  Stale (&gt;15m)
                </span>
              )}
              <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5">
                {recentJobs[0]!.status}
              </span>
              {(recentJobs[0]!.status === "PENDING" ||
                recentJobs[0]!.status === "RUNNING") && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={handleCancelActiveJob}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  {busyAction === "cancel_job" ? "Cancelling..." : "Cancel Job"}
                </button>
              )}
            </div>
          </div>
          {recentJobs[0]!.isStale && (
            <p className="mt-1 text-amber-800">
              This job&apos;s worker lock expired without completing. Click &ldquo;Cancel Job&rdquo; or start a new sync to supersede it.
            </p>
          )}
          {recentJobs[0]!.lastError && (
            <p className="mt-1 text-rose-600">{recentJobs[0]!.lastError}</p>
          )}
        </div>
      )}

      {latestLog && (
        <div className="rounded-lg border border-slate-200 p-3 text-xs text-slate-600">
          <div className="font-medium text-slate-800">
            Last GA4 Sync Log: {latestLog.status} ({latestLog.dateFrom.slice(0, 10)} to{" "}
            {latestLog.dateTo.slice(0, 10)}) — {latestLog.rowsImported.toLocaleString()} rows
            imported{latestLog.isPartial ? " (Partial / Sampled)" : ""}
          </div>
          {latestLog.message && <p className="mt-1">{latestLog.message}</p>}
        </div>
      )}
    </div>
  );
}
