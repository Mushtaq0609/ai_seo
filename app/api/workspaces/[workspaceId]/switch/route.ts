import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { applyActiveWorkspaceCookie, requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { requireWorkspaceMember } from "@/lib/rbac";

type RouteContext = { params: Promise<{ workspaceId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const { workspace } = await requireWorkspaceMember(ctx.user.id, workspaceId, "MEMBER");

    const response = jsonOk({
      activeWorkspace: {
        id: workspace.id,
        name: workspace.name,
        slug: workspace.slug,
      },
    });
    applyActiveWorkspaceCookie(response, workspace.id);
    return response;
  } catch (err) {
    return handleApiError(err, "POST /api/workspaces/[workspaceId]/switch");
  }
}
