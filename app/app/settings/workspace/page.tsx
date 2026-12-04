import { WorkspaceSettingsClient } from "@/components/WorkspaceSettingsClient";
import { requireAppContext } from "@/lib/server-context";
import { getWorkspaceDetail } from "@/lib/services/workspace-service";

export default async function WorkspaceSettingsPage() {
  const { user, activeWorkspace } = await requireAppContext();

  if (!activeWorkspace) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        No active workspace selected.
      </div>
    );
  }

  const detail = await getWorkspaceDetail(user.id, activeWorkspace.id);

  return (
    <WorkspaceSettingsClient
      workspaceId={detail.id}
      initialName={detail.name}
      slug={detail.slug}
      currentUserRole={detail.currentUserRole}
      planName={detail.plan?.name ?? "Free"}
      projectCount={detail._count.projects}
      members={detail.members.map((m) => ({
        id: m.id,
        role: m.role,
        user: {
          id: m.user.id,
          name: m.user.name,
          email: m.user.email,
          emailVerifiedAt: m.user.emailVerifiedAt ? m.user.emailVerifiedAt.toISOString() : null,
        },
      }))}
    />
  );
}
