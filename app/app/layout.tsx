import { AppShell, type ShellWorkspace } from "@/components/AppShell";
import { requireAppContext } from "@/lib/server-context";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspaces, activeWorkspace } = await requireAppContext();

  const shellWorkspaces: ShellWorkspace[] = workspaces.map((w) => ({
    id: w.id,
    name: w.name,
    slug: w.slug,
    role: w.role,
    planName: w.plan?.name ?? "Free",
    projectCount: w.counts.projects,
    memberCount: w.counts.members,
  }));

  const shellActive =
    shellWorkspaces.find((w) => w.id === activeWorkspace?.id) ?? shellWorkspaces[0] ?? null;

  return (
    <AppShell
      user={{
        id: user.id,
        name: user.name,
        email: user.email,
        emailVerifiedAt: user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null,
      }}
      workspaces={shellWorkspaces}
      activeWorkspace={shellActive}
    >
      {children}
    </AppShell>
  );
}
