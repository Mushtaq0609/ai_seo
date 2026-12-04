import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonError, jsonOk, zodDetails } from "@/lib/http";
import { getAnalysisRunQuerySchema } from "@/lib/seo/validators";
import { getAnalysisRunDetail } from "@/lib/services/analysis-service";

type RouteContext = { params: Promise<{ projectId: string; runId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId, runId } = await context.params;

    const url = new URL(request.url);
    const parsed = getAnalysisRunQuerySchema.safeParse({
      severity: url.searchParams.get("severity") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      ruleId: url.searchParams.get("ruleId") ?? undefined,
    });

    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid filter parameters",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const detail = await getAnalysisRunDetail(
      ctx.user.id,
      projectId,
      runId,
      parsed.data
    );
    return jsonOk(detail);
  } catch (err) {
    return handleApiError(
      err,
      "GET /api/projects/[projectId]/analysis/runs/[runId]"
    );
  }
}
