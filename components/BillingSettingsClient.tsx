"use client";

import Link from "next/link";
import type { PlanLimits } from "@/lib/services/usage-service";

interface BillingPlanItem {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyPriceCents: number;
  currency: string;
  limits: PlanLimits;
}

interface UsageSummaryPayload {
  workspace: { id: string; name: string; slug: string };
  subscription: {
    status: string;
    provider: string;
    currentPeriodStart: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
    subscribedPlanCode: string;
    subscribedPlanName: string;
    isFallbackToFree: boolean;
  };
  effectivePlan: {
    code: string;
    name: string;
    description: string | null;
    monthlyPriceCents: number;
    currency: string;
    limits: PlanLimits;
  };
  periodKey: string;
  resetsAt: string;
  usage: {
    projects: number;
    members: number;
    syncJobsThisMonth: number;
    analysisRunsThisMonth: number;
    aiRunsThisMonth: number;
    reportsThisMonth: number;
  };
}

function formatPrice(cents: number, currency: string): string {
  const dollars = cents / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
      minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(dollars);
  } catch {
    return `$${dollars}`;
  }
}

export function BillingSettingsClient({
  summary,
  plans,
}: {
  summary: UsageSummaryPayload;
  plans: BillingPlanItem[];
}) {
  const { limits } = summary.effectivePlan;
  const meters = [
    {
      label: "Website Projects",
      used: summary.usage.projects,
      limit: limits.maxProjects,
      href: "/app/projects",
    },
    {
      label: "Team Members",
      used: summary.usage.members,
      limit: limits.maxMembers,
      href: "/app/settings/workspace",
    },
    {
      label: "Google Sync Jobs (Monthly)",
      used: summary.usage.syncJobsThisMonth,
      limit: limits.maxSyncJobsPerMonth,
      href: "/app/projects",
    },
    {
      label: "SEO Analysis Runs (Monthly)",
      used: summary.usage.analysisRunsThisMonth,
      limit: limits.maxAnalysisRunsPerMonth,
      href: "/app/projects",
    },
    {
      label: "AI Action Plans (Monthly)",
      used: summary.usage.aiRunsThisMonth,
      limit: limits.maxAiRunsPerMonth,
      href: "/app/projects",
    },
    {
      label: "PDF Report Snapshots (Monthly)",
      used: summary.usage.reportsThisMonth,
      limit: limits.maxReportsPerMonth,
      href: "/app/projects",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Plan, Usage & Billing</h1>
          <p className="mt-1 text-sm text-slate-600">
            Active workspace: <strong>{summary.workspace.name}</strong> • Billing period{" "}
            <strong>{summary.periodKey}</strong> (monthly counters reset{" "}
            {new Date(summary.resetsAt).toLocaleDateString()}).
          </p>
        </div>

        <Link
          href="/app/settings/workspace"
          className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Workspace Settings
        </Link>
      </div>

      {/* Current Plan & Subscription Status */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Current Effective Plan: {summary.effectivePlan.name}
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  summary.subscription.status === "ACTIVE" ||
                  summary.subscription.status === "TRIALING"
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-amber-50 text-amber-800"
                }`}
              >
                {summary.subscription.status}
              </span>
            </div>
            {summary.effectivePlan.description && (
              <p className="mt-1 text-sm text-slate-600">
                {summary.effectivePlan.description}
              </p>
            )}
          </div>

          <div className="text-right">
            <div className="text-2xl font-bold text-slate-900">
              {formatPrice(
                summary.effectivePlan.monthlyPriceCents,
                summary.effectivePlan.currency
              )}
              <span className="text-xs font-normal text-slate-500"> / month</span>
            </div>
            <div className="text-xs text-slate-500">
              Max sync window: {limits.maxHistoryDays}d • YoY comparison:{" "}
              {limits.allowPreviousYearComparison ? "Enabled" : "Locked"}
            </div>
          </div>
        </div>

        {summary.subscription.isFallbackToFree && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Your workspace&apos;s <strong>{summary.subscription.subscribedPlanName}</strong>{" "}
            subscription is currently <strong>{summary.subscription.status}</strong>, so limits
            have automatically reverted to the <strong>Free</strong> tier until reactivated.
          </div>
        )}

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          Automated card checkout is not active yet (provider:{" "}
          <strong>{summary.subscription.provider}</strong>). Plan upgrades are provisioned manually
          after verified billing so workspaces never bypass server-side entitlements.
        </div>
      </div>

      {/* Monthly Usage Meters */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            Workspace Usage Meters ({summary.periodKey})
          </h2>
          <span className="text-xs text-slate-500">
            Enforced strictly on server APIs
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {meters.map((m) => {
            const pct = m.limit > 0 ? Math.min(100, Math.round((m.used / m.limit) * 100)) : 100;
            const atLimit = m.used >= m.limit;
            return (
              <div
                key={m.label}
                className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800">{m.label}</span>
                  <span
                    className={`font-semibold tabular-nums ${
                      atLimit ? "text-rose-700" : "text-slate-900"
                    }`}
                  >
                    {m.used} / {m.limit}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full transition-all ${
                      atLimit
                        ? "bg-rose-600"
                        : pct >= 80
                          ? "bg-amber-500"
                          : "bg-indigo-600"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {atLimit && (
                  <p className="text-[11px] font-medium text-rose-700">
                    Limit reached on {summary.effectivePlan.name} plan.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Plan Comparison Grid (Rendered from DB Plan Records) */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Available Plans & Limits
        </h2>
        <div className="grid gap-4 lg:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = plan.code === summary.effectivePlan.code;
            return (
              <div
                key={plan.id}
                className={`rounded-xl border p-5 flex flex-col justify-between space-y-4 ${
                  isCurrent
                    ? "border-indigo-600 bg-indigo-50/30"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      {plan.name}
                    </h3>
                    {isCurrent && (
                      <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        Current Plan
                      </span>
                    )}
                  </div>
                  <div className="text-2xl font-bold text-slate-900">
                    {formatPrice(plan.monthlyPriceCents, plan.currency)}
                    <span className="text-xs font-normal text-slate-500"> / mo</span>
                  </div>
                  {plan.description && (
                    <p className="text-xs text-slate-600">{plan.description}</p>
                  )}
                  <ul className="space-y-1.5 text-xs text-slate-700">
                    <li>• {plan.limits.maxProjects} website project(s)</li>
                    <li>• {plan.limits.maxMembers} workspace member(s)</li>
                    <li>• {plan.limits.maxHistoryDays} days sync depth</li>
                    <li>• {plan.limits.maxSyncJobsPerMonth} Google sync jobs / month</li>
                    <li>• {plan.limits.maxAnalysisRunsPerMonth} SEO analyses / month</li>
                    <li>• {plan.limits.maxAiRunsPerMonth} AI action plans / month</li>
                    <li>• {plan.limits.maxReportsPerMonth} PDF reports / month</li>
                    <li>
                      • YoY comparison:{" "}
                      {plan.limits.allowPreviousYearComparison ? "Included" : "Not included"}
                    </li>
                  </ul>
                </div>

                <div className="pt-2">
                  {isCurrent ? (
                    <div className="rounded-lg border border-indigo-200 bg-white px-3 py-2 text-center text-xs font-medium text-indigo-700">
                      Active on this workspace
                    </div>
                  ) : (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs text-slate-600">
                      Contact administrator for verified upgrade
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
