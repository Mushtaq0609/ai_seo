import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { deleteProject, getProjectById, updateProject } from "@/lib/services/project-service";
import { projectUpdateSchema } from "@/lib/validators";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const result = await getProjectById(ctx.user.id, projectId);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]");
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = projectUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid project update details",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const project = await updateProject(ctx.user.id, projectId, parsed.data, ip);
    return jsonOk({ project });
  } catch (err) {
    return handleApiError(err, "PATCH /api/projects/[projectId]");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const ip = getClientIp(request);
    const result = await deleteProject(ctx.user.id, projectId, ip);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "DELETE /api/projects/[projectId]");
  }
}
