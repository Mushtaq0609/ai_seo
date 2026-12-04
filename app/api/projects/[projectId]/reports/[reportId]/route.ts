import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonOk } from "@/lib/http";
import {
  deleteProjectReport,
  getProjectReportDetail,
} from "@/lib/services/report-service";

type RouteContext = { params: Promise<{ projectId: string; reportId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId, reportId } = await context.params;
    const detail = await getProjectReportDetail(ctx.user.id, projectId, reportId);
    return jsonOk(detail);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/reports/[reportId]");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  try {
    const csrfError = enforceCsrfOrigin(request);
    if (csrfError) return csrfError;

    const ctx = await requireAuth(request);
    const { projectId, reportId } = await context.params;
    const result = await deleteProjectReport(
      ctx.user.id,
      projectId,
      reportId,
      getClientIp(request)
    );
    return jsonOk(result);
  } catch (err) {
    return handleApiError(
      err,
      "DELETE /api/projects/[projectId]/reports/[reportId]"
    );
  }
}
