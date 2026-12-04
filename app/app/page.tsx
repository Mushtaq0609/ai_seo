import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireAppContext } from "@/lib/server-context";
import { listProjectsForWorkspace } from "@/lib/services/project-service";
import {
  getEffectiveWorkspacePlan,
  getOrCreateMonthlyUsage,
  getPeriodKey,
} from "@/lib/services/usage-service";

export default async function DashboardOverviewPage() {
  const { user, activeWorkspace } = await requireAppContext();

  if (!activeWorkspace) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
        <h1 className="text-xl font-semibold text-slate-900">No workspace found</h1>
        <p className="mt-2 text-sm text-slate-600">
          Use the + Workspace button in the top bar to create your first workspace.
        </p>
      </div>
    );
  }

  const now = new Date();
  const periodKey = getPeriodKey(now);
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
  );

  const [
    projects,
    connections,
    selectedGscCount,
    selectedGa4Count,
    totalSiteRows,
    totalGa4Rows,
    totalAnalysisRuns,
    recentRuns,
    aiRunsThisMonth,
    totalReports,
    effectivePlan,
    monthlyUsage,
  ] = await Promise.all([
    listProjectsForWorkspace(user.id, activeWorkspace.id),
    prisma.googleConnection.findMany({
      where: { workspaceId: activeWorkspace.id },
      select: { id: true, googleEmail: true, status: true },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.gscProperty.count({
      where: {
        isSelected: true,
        project: { workspaceId: activeWorkspace.id },
      },
    }),
    prisma.ga4Property.count({
      where: {
        isSelected: true,
        project: { workspaceId: activeWorkspace.id },
      },
    }),
    prisma.gscDailySiteMetric.count({
      where: { project: { workspaceId: activeWorkspace.id } },
    }),
    prisma.ga4LandingPageMetric.count({
      where: { project: { workspaceId: activeWorkspace.id } },
    }),
    prisma.analysisRun.count({
      where: { workspaceId: activeWorkspace.id },
    }),
    prisma.analysisRun.findMany({
      where: { workspaceId: activeWorkspace.id },
      orderBy: { startedAt: "desc" },
      take: 3,
      select: {
        id: true,
        projectId: true,
        status: true,
        findingsCount: true,
        preset: true,
        project: { select: { name: true } },
      },
    }),
    prisma.aiUsageLog.count({
      where: {
        workspaceId: activeWorkspace.id,
        cacheHit: false,
        status: "SUCCESS",
        createdAt: { gte: monthStart },
      },
    }),
    prisma.report.count({
      where: { workspaceId: activeWorkspace.id },
    }),
    getEffectiveWorkspacePlan(activeWorkspace.id, prisma, now),
    getOrCreateMonthlyUsage(activeWorkspace.id, periodKey, prisma),
  ]);

  const limits = effectivePlan.limits;
  const maxProjects = limits.maxProjects;
  const maxAiRuns = limits.maxAiRunsPerMonth;
  const primaryConn = connections[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{activeWorkspace.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            Workspace overview • Role: <span className="font-medium">{activeWorkspace.role}</span> •
            Plan: <span className="font-medium">{activeWorkspace.plan?.name ?? "Free"}</span>
          </p>
        </div>
        <Link
          href="/app/projects"
          className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
        >
          Manage projects
        </Link>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Google Connection Status</h2>
            {primaryConn ? (
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  primaryConn.status === "ACTIVE"
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-amber-50 text-amber-800"
                }`}
              >
                {primaryConn.status}
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                Not connected
              </span>
            )}
          </div>
          <p className="mt-3 text-sm text-slate-600">
            {primaryConn
              ? `Connected as ${primaryConn.googleEmail}. ${selectedGscCount} GSC (${totalSiteRows.toLocaleString()} site rows) and ${selectedGa4Count} GA4 (${totalGa4Rows.toLocaleString()} landing-page rows).`
              : "Open a project to connect Google Search Console and Google Analytics 4."}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Recent Analyses</h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
              {totalAnalysisRuns} {totalAnalysisRuns === 1 ? "run" : "runs"}
            </span>
          </div>
          {recentRuns.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">
              No SEO analyses have been generated yet. Open a project to run the deterministic SEO
              rules engine on your synced metrics.
            </p>
          ) : (
            <ul className="mt-3 space-y-2 text-xs text-slate-600">
              {recentRuns.map((run) => (
                <li key={run.id} className="flex items-center justify-between gap-2">
                  <Link
                    href={`/app/projects/${run.projectId}/analysis`}
                    className="font-medium text-indigo-600 hover:underline truncate"
                  >
                    {run.project.name} ({run.preset.toUpperCase()})
                  </Link>
                  <span className="shrink-0 text-slate-500">
                    {run.findingsCount} findings • {run.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Usage Summary</h2>
            <Link
              href="/app/settings/billing"
              className="text-xs font-medium text-indigo-600 hover:underline"
            >
              {effectivePlan.effectivePlanName} Plan →
            </Link>
          </div>
          <dl className="mt-3 space-y-1.5 text-sm text-slate-600">
            <div className="flex justify-between">
              <dt>Projects</dt>
              <dd className="font-medium text-slate-900">
                {projects.length} / {maxProjects}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Members</dt>
              <dd className="font-medium text-slate-900">
                {activeWorkspace.counts.members} / {limits.maxMembers}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Monthly syncs</dt>
              <dd className="font-medium text-slate-900">
                {monthlyUsage.syncJobsCount} / {limits.maxSyncJobsPerMonth}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Monthly AI runs</dt>
              <dd className="font-medium text-slate-900">
                {Math.max(aiRunsThisMonth, monthlyUsage.aiRunsCount)} / {maxAiRuns}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt>Monthly reports</dt>
              <dd className="font-medium text-slate-900">
                {monthlyUsage.reportsCount} / {limits.maxReportsPerMonth} ({totalReports} total)
              </dd>
            </div>
          </dl>
        </div>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Website Projects</h2>
          <Link href="/app/projects" className="text-sm font-medium text-indigo-600 hover:text-indigo-700">
            View all →
          </Link>
        </div>

        {projects.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-8 text-center">
            <p className="text-sm font-medium text-slate-800">No website projects yet</p>
            <p className="mt-1 text-sm text-slate-600">
              Add your website domain, URL, time zone, and reporting preferences to connect Search
              Console and GA4.
            </p>
            <Link
              href="/app/projects"
              className="mt-4 inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Add first project
            </Link>
          </div>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {projects.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-slate-200 p-4 hover:border-indigo-300 transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Link
                      href={`/app/projects/${p.id}`}
                      className="font-semibold text-slate-900 hover:text-indigo-600"
                    >
                      {p.name}
                    </Link>
                    <p className="mt-0.5 text-sm text-slate-600">{p.websiteDomain}</p>
                  </div>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                    {p.country}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    {p.websiteUrl} • {p.timezone}
                  </span>
                  <Link
                    href={`/app/projects/${p.id}/analytics`}
                    className="font-semibold text-indigo-600 hover:underline"
                  >
                    Analytics →
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
