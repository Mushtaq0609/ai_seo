import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonOk } from "@/lib/http";
import { getTechnicalAuditDetail } from "@/lib/technical/auditor";

type RouteContext = { params: Promise<{ projectId: string; auditId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId, auditId } = await context.params;
    const data = await getTechnicalAuditDetail(ctx.user.id, projectId, auditId);
    return jsonOk(data);
  } catch (err) {
    return handleApiError(
      err,
      "GET /api/projects/[projectId]/technical/audits/[auditId]"
    );
  }
}
