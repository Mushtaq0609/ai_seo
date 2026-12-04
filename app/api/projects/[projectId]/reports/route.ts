import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import {
  createReportBodySchema,
  listReportsQuerySchema,
} from "@/lib/reports/validators";
import {
  createProjectReport,
  listProjectReports,
} from "@/lib/services/report-service";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const url = new URL(request.url);
    const parsed = listReportsQuerySchema.safeParse({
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

    const result = await listProjectReports(
      ctx.user.id,
      projectId,
      parsed.data.limit
    );
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/reports");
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

    const parsed = createReportBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid report configuration",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const created = await createProjectReport(ctx.user.id, projectId, {
      title: parsed.data.title,
      preset: parsed.data.preset,
      from: parsed.data.from,
      to: parsed.data.to,
      compare: parsed.data.compare,
      analysisRunId: parsed.data.analysisRunId ?? null,
      includedSections: parsed.data.includedSections,
      ipAddress: getClientIp(request),
    });

    return jsonOk(created, 201);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/reports");
  }
}
