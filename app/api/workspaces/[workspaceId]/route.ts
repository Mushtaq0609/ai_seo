import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { clearActiveWorkspaceCookie, requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import {
  deleteWorkspace,
  getWorkspaceDetail,
  updateWorkspace,
} from "@/lib/services/workspace-service";
import { workspaceUpdateSchema } from "@/lib/validators";

type RouteContext = { params: Promise<{ workspaceId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const workspace = await getWorkspaceDetail(ctx.user.id, workspaceId);
    return jsonOk({ workspace });
  } catch (err) {
    return handleApiError(err, "GET /api/workspaces/[workspaceId]");
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = workspaceUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid workspace update",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const workspace = await updateWorkspace(ctx.user.id, workspaceId, parsed.data.name, ip);
    return jsonOk({ workspace });
  } catch (err) {
    return handleApiError(err, "PATCH /api/workspaces/[workspaceId]");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { workspaceId } = await context.params;
    const result = await deleteWorkspace(ctx.user.id, workspaceId, getClientIp(request));
    const response = jsonOk(result);
    clearActiveWorkspaceCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err, "DELETE /api/workspaces/[workspaceId]");
  }
}
