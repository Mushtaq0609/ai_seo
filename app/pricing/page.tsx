import Link from "next/link";
import { PublicNavbar } from "@/components/PublicNavbar";
import { PublicFooter } from "@/components/PublicFooter";
import { listPublicPlans } from "@/lib/services/usage-service";

export const dynamic = "force-dynamic";

function formatMonthlyPrice(cents: number, currency: string): string {
  const amount = cents / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency || "USD",
      minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    return `$${amount}`;
  }
}

export default async function PricingPage() {
  const plans = await listPublicPlans();

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicNavbar />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-14 sm:px-6">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Simple, transparent plans
          </h1>
          <p className="mt-3 text-base text-slate-600">
            Start on the Free plan while setting up your workspaces and website projects. Limits are
            configured dynamically in plan entitlements and enforced on the server.
          </p>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-3">
          {plans.map((plan) => {
            const highlight = plan.code === "pro";
            return (
              <div
                key={plan.id}
                className={`flex flex-col justify-between rounded-2xl border p-6 ${
                  highlight
                    ? "border-indigo-600 bg-white shadow-sm"
                    : "border-slate-200 bg-white"
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between">
                    <h2 className="text-lg font-semibold text-slate-900">{plan.name}</h2>
                    <span className="text-xs font-medium text-slate-500">
                      {plan.monthlyPriceCents === 0 ? "forever" : "per month"}
                    </span>
                  </div>
                  <p className="mt-3 text-3xl font-bold text-slate-900">
                    {formatMonthlyPrice(plan.monthlyPriceCents, plan.currency)}
                  </p>
                  {plan.description && (
                    <p className="mt-2 text-sm text-slate-600">{plan.description}</p>
                  )}
                  <ul className="mt-6 space-y-2.5 text-sm text-slate-700">
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>Up to {plan.limits.maxProjects} website project(s)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>Up to {plan.limits.maxMembers} workspace member(s)</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>Up to {plan.limits.maxHistoryDays} days sync depth</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>{plan.limits.maxSyncJobsPerMonth} Google sync jobs / month</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>{plan.limits.maxAnalysisRunsPerMonth} SEO analyses / month</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>{plan.limits.maxAiRunsPerMonth} AI action plans / month</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>{plan.limits.maxReportsPerMonth} PDF report snapshots / month</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-0.5 text-indigo-600">•</span>
                      <span>
                        Year-over-year comparison:{" "}
                        {plan.limits.allowPreviousYearComparison ? "Included" : "Not included"}
                      </span>
                    </li>
                  </ul>
                </div>

                <Link
                  href="/register"
                  className={`mt-8 block rounded-lg px-4 py-2.5 text-center text-sm font-semibold transition-colors ${
                    highlight
                      ? "bg-indigo-600 text-white hover:bg-indigo-700"
                      : "border border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
                  }`}
                >
                  {plan.monthlyPriceCents === 0 ? "Start free" : "Get started"}
                </Link>
              </div>
            );
          })}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
