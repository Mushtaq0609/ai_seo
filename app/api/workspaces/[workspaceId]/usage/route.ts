import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { getWorkspaceUsageSummary } from "@/lib/services/usage-service";

type RouteContext = { params: Promise<{ workspaceId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const summary = await getWorkspaceUsageSummary(ctx.user.id, workspaceId);
    return jsonOk(summary);
  } catch (err) {
    return handleApiError(err, "GET /api/workspaces/[workspaceId]/usage");
  }
}
