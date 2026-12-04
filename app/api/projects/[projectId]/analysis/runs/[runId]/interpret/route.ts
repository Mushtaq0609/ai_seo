import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { interpretAnalysisRun } from "@/lib/services/ai-interpretation-service";

type RouteContext = { params: Promise<{ projectId: string; runId: string }> };

const interpretBodySchema = z.object({
  forceRefresh: z.boolean().optional().default(false),
});

export async function POST(request: Request, context: RouteContext) {
  try {
    const csrfError = enforceCsrfOrigin(request);
    if (csrfError) return csrfError;

    const ctx = await requireAuth(request);
    const { projectId, runId } = await context.params;

    let rawBody: unknown = {};
    const rawText = await request.text();
    if (rawText.trim().length > 0) {
      rawBody = JSON.parse(rawText);
    }

    const parsed = interpretBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid interpretation request",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await interpretAnalysisRun(ctx.user.id, projectId, runId, {
      forceRefresh: parsed.data.forceRefresh,
      ipAddress: getClientIp(request),
    });

    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(
      err,
      "POST /api/projects/[projectId]/analysis/runs/[runId]/interpret"
    );
  }
}
