import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { applyActiveWorkspaceCookie, requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { createWorkspace, listWorkspacesForUser } from "@/lib/services/workspace-service";
import { workspaceCreateSchema } from "@/lib/validators";

export async function GET(request: Request) {
  try {
    const ctx = await requireAuth(request);
    const workspaces = await listWorkspacesForUser(ctx.user.id);
    return jsonOk({ workspaces });
  } catch (err) {
    return handleApiError(err, "GET /api/workspaces");
  }
}

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = workspaceCreateSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid workspace data",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const workspace = await createWorkspace(ctx.user.id, parsed.data.name, ip);
    const response = jsonOk({ workspace }, 201);
    applyActiveWorkspaceCookie(response, workspace.id);
    return response;
  } catch (err) {
    return handleApiError(err, "POST /api/workspaces");
  }
}
