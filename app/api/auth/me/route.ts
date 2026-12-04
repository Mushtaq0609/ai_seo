import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { listWorkspacesForUser } from "@/lib/services/workspace-service";

export async function GET(request: Request) {
  try {
    const ctx = await requireAuth(request);
    const workspaces = await listWorkspacesForUser(ctx.user.id);
    return jsonOk({
      user: ctx.user,
      workspaces,
    });
  } catch (err) {
    return handleApiError(err, "GET /api/auth/me");
  }
}
