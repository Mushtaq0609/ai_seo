import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonOk } from "@/lib/http";
import { clearProjectSyncedData } from "@/lib/services/project-service";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const result = await clearProjectSyncedData(ctx.user.id, projectId, getClientIp(request));
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/clear-data");
  }
}
