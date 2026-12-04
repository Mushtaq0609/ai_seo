"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface ClearProjectDataButtonProps {
  projectId: string;
  projectName: string;
  canManage: boolean;
}

export function ClearProjectDataButton({
  projectId,
  projectName,
  canManage,
}: ClearProjectDataButtonProps) {
  const router = useRouter();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!canManage) {
    return null;
  }

  async function handleConfirmClear() {
    setClearing(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/clear-data`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to clear synced project data.");
        return;
      }
      setConfirmOpen(false);
      setSuccess(
        "Synced GSC/GA4 metrics, jobs, analysis runs, AI interpretations, and reports were cleared. Your Google connection and selected properties remain active."
      );
      router.refresh();
    } catch {
      setError("Network error while clearing synced project data.");
    } finally {
      setClearing(false);
    }
  }

  return (
    <div className="space-y-2">
      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
          {success}
        </div>
      )}

      {error && !confirmOpen && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div>
          <div className="text-xs font-semibold text-slate-800">Reset Imported Data</div>
          <p className="text-xs text-slate-500">
            Clear imported metrics, sync logs, analysis runs, AI summaries, and reports while keeping
            this project and Google properties connected.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setError(null);
            setConfirmOpen(true);
          }}
          className="rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50"
        >
          Clear Synced Data
        </button>
      </div>

      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="clear-data-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3
              id="clear-data-dialog-title"
              className="text-base font-bold text-slate-900"
            >
              Clear synced data for {projectName}?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              This will permanently remove imported Search Console and GA4 metrics, sync jobs/logs,
              SEO analysis runs and findings, AI interpretations, and saved reports for this
              project.
            </p>
            <p className="mt-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
              Your project settings, Google account connection, and selected GSC/GA4 properties will
              stay intact so you can run a fresh sync immediately.
            </p>

            {error && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={clearing}
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={handleConfirmClear}
                className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {clearing ? "Clearing..." : "Confirm Clear Data"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
