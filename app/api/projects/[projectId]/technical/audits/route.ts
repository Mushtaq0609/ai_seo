import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonOk } from "@/lib/http";
import { listTechnicalAudits, runTechnicalAudit } from "@/lib/technical/auditor";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const data = await listTechnicalAudits(ctx.user.id, projectId);
    return jsonOk(data);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/technical/audits");
  }
}

export async function POST(request: Request, context: RouteContext) {
  const csrfError = enforceCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const audit = await runTechnicalAudit(ctx.user.id, projectId, {
      ipAddress: getClientIp(request),
    });
    return jsonOk({ audit }, 201);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/technical/audits");
  }
}
