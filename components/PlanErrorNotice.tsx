"use client";

import Link from "next/link";

export function isPlanLimitApiError(errorPayload: unknown): boolean {
  const err = (errorPayload as { error?: { code?: string } } | null)?.error;
  return (
    err?.code === "PLAN_LIMIT_REACHED" || err?.code === "AI_PLAN_LIMIT_REACHED"
  );
}

export function PlanErrorNotice({
  message,
  isPlanLimit,
  className = "",
}: {
  message: string | null;
  isPlanLimit: boolean;
  className?: string;
}) {
  if (!message) return null;

  return (
    <div
      className={`rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800 ${className}`}
    >
      <p>{message}</p>
      {isPlanLimit && (
        <div className="mt-1.5">
          <Link
            href="/app/settings/billing"
            className="inline-flex items-center font-semibold text-indigo-700 hover:underline text-xs"
          >
            View plan limits & upgrade options →
          </Link>
        </div>
      )}
    </div>
  );
}
