import { ProjectManager, type ProjectItem } from "@/components/ProjectManager";
import { requireAppContext } from "@/lib/server-context";
import { listProjectsForWorkspace } from "@/lib/services/project-service";

export default async function ProjectsPage() {
  const { user, activeWorkspace } = await requireAppContext();

  if (!activeWorkspace) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        Create a workspace first using the top navigation bar.
      </div>
    );
  }

  const rows = await listProjectsForWorkspace(user.id, activeWorkspace.id);
  const initialProjects: ProjectItem[] = rows.map((p) => ({
    id: p.id,
    name: p.name,
    websiteDomain: p.websiteDomain,
    websiteUrl: p.websiteUrl,
    timezone: p.timezone,
    country: p.country,
    preferredReportingSettings: (p.preferredReportingSettings ?? null) as ProjectItem["preferredReportingSettings"],
    createdAt: p.createdAt.toISOString(),
  }));

  return (
    <ProjectManager
      workspaceId={activeWorkspace.id}
      workspaceRole={activeWorkspace.role}
      initialProjects={initialProjects}
    />
  );
}
