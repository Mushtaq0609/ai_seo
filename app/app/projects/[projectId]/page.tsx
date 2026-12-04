import Link from "next/link";
import { notFound } from "next/navigation";
import { AuthError } from "@/lib/auth";
import { requireAppContext } from "@/lib/server-context";
import { getProjectById } from "@/lib/services/project-service";
import { getProjectGscStatus } from "@/lib/services/gsc-service";
import { getProjectGa4Status } from "@/lib/services/ga4-service";
import { ProjectGscPanel } from "@/components/ProjectGscPanel";
import { ProjectGa4Panel } from "@/components/ProjectGa4Panel";
import { ClearProjectDataButton } from "@/components/ClearProjectDataButton";

type PageProps = {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ gsc_connected?: string; gsc_error?: string }>;
};

export default async function ProjectDetailPage({ params, searchParams }: PageProps) {
  const { user } = await requireAppContext();
  const { projectId } = await params;
  const query = await searchParams;

  let detail;
  try {
    detail = await getProjectById(user.id, projectId);
  } catch (err) {
    if (err instanceof AuthError && (err.status === 403 || err.status === 404)) {
      notFound();
    }
    throw err;
  }

  const [gscStatus, ga4Status] = await Promise.all([
    getProjectGscStatus(user.id, detail.project.id),
    getProjectGa4Status(user.id, detail.project.id),
  ]);

  const { project, workspace } = detail;
  const settings = (project.preferredReportingSettings ?? {}) as Record<string, unknown>;

  const callbackNotice = query.gsc_connected
    ? {
        type: "success" as const,
        text: "Google account connected. Click 'Recheck Permissions' to load your Search Console and GA4 properties.",
      }
    : query.gsc_error
    ? {
        type: "error" as const,
        text: `Google authorization did not complete (${query.gsc_error}).`,
      }
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            <Link href="/app/projects" className="hover:underline">
              Projects
            </Link>{" "}
            / {workspace.name}
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">{project.name}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {project.websiteDomain} •{" "}
            <a
              href={project.websiteUrl}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-600 hover:underline"
            >
              {project.websiteUrl}
            </a>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href={`/app/projects/${project.id}/analytics`}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Open Analytics Dashboard
          </Link>
          <Link
            href={`/app/projects/${project.id}/analysis`}
            className="rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            SEO Analysis
          </Link>
          <Link
            href={`/app/projects/${project.id}/technical`}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            Technical SEO
          </Link>
          <Link
            href={`/app/projects/${project.id}/reports`}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            Reports & PDF
          </Link>
          <Link
            href="/app/projects"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Back to projects
          </Link>
        </div>
      </div>

      <ProjectGscPanel
        workspaceId={project.workspaceId}
        projectId={project.id}
        role={gscStatus.role}
        isDevMode={process.env.NODE_ENV !== "production"}
        callbackNotice={callbackNotice}
        initialData={{
          connections: gscStatus.connections.map((c) => ({
            id: c.id,
            googleEmail: c.googleEmail,
            status: c.status,
            lastError: c.lastError,
            updatedAt: c.updatedAt.toISOString(),
          })),
          properties: gscStatus.properties.map((p) => ({
            id: p.id,
            siteUrl: p.siteUrl,
            propertyType: p.propertyType,
            permissionLevel: p.permissionLevel,
            isSelected: p.isSelected,
            lastVerifiedAt: p.lastVerifiedAt ? p.lastVerifiedAt.toISOString() : null,
          })),
          recentJobs: gscStatus.recentJobs.map((j) => ({
            id: j.id,
            type: j.type,
            status: j.status,
            attempts: j.attempts,
            maxAttempts: j.maxAttempts,
            isStale: j.isStale,
            lastError: j.lastError,
            completedAt: j.completedAt ? j.completedAt.toISOString() : null,
            createdAt: j.createdAt.toISOString(),
          })),
          recentLogs: gscStatus.recentLogs.map((l) => ({
            id: l.id,
            status: l.status,
            dateFrom: l.dateFrom.toISOString(),
            dateTo: l.dateTo.toISOString(),
            rowsImported: l.rowsImported,
            isPartial: l.isPartial,
            message: l.message,
            finishedAt: l.finishedAt ? l.finishedAt.toISOString() : null,
          })),
          metricCounts: gscStatus.metricCounts,
        }}
      />

      <ProjectGa4Panel
        workspaceId={project.workspaceId}
        projectId={project.id}
        role={ga4Status.role}
        isDevMode={process.env.NODE_ENV !== "production"}
        initialData={{
          hasGa4Scope: ga4Status.hasGa4Scope,
          connections: ga4Status.connections.map((c) => ({
            id: c.id,
            googleEmail: c.googleEmail,
            status: c.status,
            hasGa4Scope: c.hasGa4Scope,
            lastError: c.lastError,
          })),
          properties: ga4Status.properties.map((p) => ({
            id: p.id,
            propertyId: p.propertyId,
            displayName: p.displayName,
            accountName: p.accountName,
            isSelected: p.isSelected,
            lastVerifiedAt: p.lastVerifiedAt ? p.lastVerifiedAt.toISOString() : null,
          })),
          recentJobs: ga4Status.recentJobs.map((j) => ({
            id: j.id,
            status: j.status,
            attempts: j.attempts,
            maxAttempts: j.maxAttempts,
            isStale: j.isStale,
            lastError: j.lastError,
            createdAt: j.createdAt.toISOString(),
          })),
          recentLogs: ga4Status.recentLogs.map((l) => ({
            id: l.id,
            status: l.status,
            dateFrom: l.dateFrom.toISOString(),
            dateTo: l.dateTo.toISOString(),
            rowsImported: l.rowsImported,
            isPartial: l.isPartial,
            message: l.message,
            finishedAt: l.finishedAt ? l.finishedAt.toISOString() : null,
          })),
          metricCounts: ga4Status.metricCounts,
          organicSummary: ga4Status.organicSummary,
        }}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Project Configuration</h2>
          <dl className="mt-4 space-y-2.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Domain</dt>
              <dd className="font-medium text-slate-900">{project.websiteDomain}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Canonical URL</dt>
              <dd className="font-medium text-slate-900">{project.websiteUrl}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Time zone</dt>
              <dd className="font-medium text-slate-900">{project.timezone}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Country</dt>
              <dd className="font-medium text-slate-900">{project.country}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Default window</dt>
              <dd className="font-medium text-slate-900">
                Last{" "}
                {typeof settings.defaultDateRangeDays === "number"
                  ? settings.defaultDateRangeDays
                  : 28}{" "}
                days
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Comparison mode</dt>
              <dd className="font-medium text-slate-900">
                {settings.compareMode === "year_over_year" ? "Year over year" : "Previous period"}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">SEO Diagnostics & Reports</h2>
          <p className="mt-2 text-xs text-slate-600">
            Run deterministic SEO rules, generate Gemini/OpenAI action plans, or export
            immutable point-in-time performance & findings PDF reports.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link
              href={`/app/projects/${project.id}/analysis`}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Open SEO Analysis
            </Link>
            <Link
              href={`/app/projects/${project.id}/reports`}
              className="rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              Reports & PDF Export
            </Link>
            <Link
              href={`/app/projects/${project.id}/analytics`}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              View Performance Charts
            </Link>
          </div>
          <div className="mt-5 border-t border-slate-200 pt-4">
            <ClearProjectDataButton
              projectId={project.id}
              projectName={project.name}
              canManage={detail.role === "OWNER" || detail.role === "ADMIN"}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
