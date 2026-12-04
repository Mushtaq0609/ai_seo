import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { createProject, listProjectsForWorkspace } from "@/lib/services/project-service";
import { projectSchema } from "@/lib/validators";

type RouteContext = { params: Promise<{ workspaceId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const projects = await listProjectsForWorkspace(ctx.user.id, workspaceId);
    return jsonOk({ projects });
  } catch (err) {
    return handleApiError(err, "GET /api/workspaces/[workspaceId]/projects");
  }
}

export async function POST(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = projectSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid project details",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const project = await createProject(ctx.user.id, workspaceId, parsed.data, ip);
    return jsonOk({ project }, 201);
  } catch (err) {
    return handleApiError(err, "POST /api/workspaces/[workspaceId]/projects");
  }
}
