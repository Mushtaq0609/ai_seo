import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { getProjectGa4Status } from "@/lib/services/ga4-service";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const status = await getProjectGa4Status(ctx.user.id, projectId);
    return jsonOk(status);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/ga4");
  }
}
