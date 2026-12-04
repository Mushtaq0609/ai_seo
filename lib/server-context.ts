import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ACTIVE_WORKSPACE_COOKIE_NAME, getSessionContext } from "@/lib/auth";
import { listWorkspacesForUser } from "@/lib/services/workspace-service";

export async function requireAppContext() {
  const session = await getSessionContext();
  if (!session) {
    redirect("/login");
  }

  const workspaces = await listWorkspacesForUser(session.user.id);
  const cookieStore = await cookies();
  const preferredId = cookieStore.get(ACTIVE_WORKSPACE_COOKIE_NAME)?.value;

  const activeWorkspace =
    workspaces.find((w) => w.id === preferredId) ?? workspaces[0] ?? null;

  return {
    user: session.user,
    workspaces,
    activeWorkspace,
  };
}
