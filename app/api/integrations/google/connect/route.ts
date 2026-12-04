import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { requireProjectAccess, requireWorkspaceMember } from "@/lib/rbac";
import {
  buildGoogleAuthUrl,
  createSignedOAuthState,
  GOOGLE_ANALYTICS_SCOPE,
  GOOGLE_EMAIL_SCOPE,
  GOOGLE_GSC_SCOPES,
  GOOGLE_STATE_COOKIE_NAME,
} from "@/lib/google/oauth";

export async function GET(request: Request) {
  try {
    const ctx = await requireAuth(request);
    const url = new URL(request.url);
    const workspaceId = url.searchParams.get("workspaceId")?.trim() ?? "";
    const projectId = url.searchParams.get("projectId")?.trim() ?? "";
    const scopeMode = url.searchParams.get("scope")?.trim();
    const format = url.searchParams.get("format");

    if (!workspaceId || !projectId) {
      return jsonError(
        "VALIDATION_ERROR",
        "workspaceId and projectId query parameters are required",
        400
      );
    }

    await requireWorkspaceMember(ctx.user.id, workspaceId, "ADMIN");
    const { project } = await requireProjectAccess(ctx.user.id, projectId, "ADMIN");
    if (project.workspaceId !== workspaceId) {
      return jsonError("FORBIDDEN", "Project does not belong to the specified workspace", 403);
    }

    const { state, nonceHash } = createSignedOAuthState({
      userId: ctx.user.id,
      workspaceId,
      projectId,
    });
    const requestedScopes =
      scopeMode === "ga4"
        ? [GOOGLE_ANALYTICS_SCOPE, GOOGLE_EMAIL_SCOPE]
        : [...GOOGLE_GSC_SCOPES];
    const authUrl = buildGoogleAuthUrl(state, requestedScopes);

    const response =
      format === "json"
        ? NextResponse.json({ authUrl, state })
        : NextResponse.redirect(authUrl);

    response.cookies.set(GOOGLE_STATE_COOKIE_NAME, nonceHash, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 600,
    });

    return response;
  } catch (err) {
    return handleApiError(err, "GET /api/integrations/google/connect");
  }
}
