import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { parseAnalyticsSearchParams } from "@/lib/analytics/request-params";
import { getQueryMovements } from "@/lib/analytics/query-movements";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const params = parseAnalyticsSearchParams(request.url);
    const url = new URL(request.url);
    const bucket = url.searchParams.get("bucket");

    const data = await getQueryMovements(ctx.user.id, projectId, {
      ...params,
      bucket,
      sort: url.searchParams.get("sort") ?? "impact",
    });
    return jsonOk(data);
  } catch (err) {
    return handleApiError(
      err,
      "GET /api/projects/[projectId]/analytics/query-movements"
    );
  }
}
