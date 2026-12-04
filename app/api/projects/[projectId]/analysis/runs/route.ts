import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import {
  listAnalysisRunsQuerySchema,
  runAnalysisBodySchema,
} from "@/lib/seo/validators";
import {
  listAnalysisRuns,
  runProjectAnalysis,
} from "@/lib/services/analysis-service";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;

    const url = new URL(request.url);
    const parsed = listAnalysisRunsQuerySchema.safeParse({
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid query parameters",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await listAnalysisRuns(
      ctx.user.id,
      projectId,
      parsed.data.limit
    );
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/analysis/runs");
  }
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const csrfError = enforceCsrfOrigin(request);
    if (csrfError) return csrfError;

    const ctx = await requireAuth(request);
    const { projectId } = await context.params;

    let rawBody: unknown = {};
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      rawBody = JSON.parse(rawText);
    }

    const parsed = runAnalysisBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid analysis request",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const detail = await runProjectAnalysis(ctx.user.id, projectId, {
      preset: parsed.data.preset,
      from: parsed.data.from,
      to: parsed.data.to,
      compare: parsed.data.compare,
      ipAddress: getClientIp(request),
    });

    return jsonOk(detail, 201);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/analysis/runs");
  }
}
