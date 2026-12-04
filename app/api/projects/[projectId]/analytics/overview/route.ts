import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { parseAnalyticsSearchParams } from "@/lib/analytics/request-params";
import { getAnalyticsOverview } from "@/lib/services/analytics-service";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const params = parseAnalyticsSearchParams(request.url);
    const data = await getAnalyticsOverview(ctx.user.id, projectId, params);
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/analytics/overview");
  }
}
