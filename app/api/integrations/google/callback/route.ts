import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";
import { getClientIp, jsonError } from "@/lib/http";
import { requireProjectAccess, requireWorkspaceMember } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import {
  exchangeCodeForGoogleTokens,
  fetchGoogleAccountEmail,
  GOOGLE_GSC_SCOPES,
  GOOGLE_STATE_COOKIE_NAME,
  GoogleOAuthError,
  mergeGrantedScopes,
  verifySignedOAuthState,
} from "@/lib/google/oauth";
import { handleApiError } from "@/lib/api-handler";

function extractCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function clearOAuthStateCookie(response: NextResponse) {
  response.cookies.set(GOOGLE_STATE_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function GET(request: Request) {
  try {
    const ctx = await requireAuth(request);
    const url = new URL(request.url);
    const appUrl = process.env.APP_URL || "http://localhost:3000";
    const ip = getClientIp(request);

    const stateParam = url.searchParams.get("state") ?? "";
    const oauthError = url.searchParams.get("error");
    const code = url.searchParams.get("code") ?? "";

    const nonceHash = extractCookie(request, GOOGLE_STATE_COOKIE_NAME);
    const statePayload = verifySignedOAuthState(stateParam, nonceHash);

    if (statePayload.userId !== ctx.user.id) {
      return jsonError("FORBIDDEN", "OAuth state does not belong to current user", 403);
    }

    await requireWorkspaceMember(ctx.user.id, statePayload.workspaceId, "ADMIN");
    const { project } = await requireProjectAccess(ctx.user.id, statePayload.projectId, "ADMIN");
    if (project.workspaceId !== statePayload.workspaceId) {
      return jsonError("FORBIDDEN", "Project mismatch in OAuth callback", 403);
    }

    if (oauthError) {
      const redirectUrl = `${appUrl}/app/projects/${project.id}?gsc_error=${encodeURIComponent(
        oauthError
      )}`;
      const res = NextResponse.redirect(redirectUrl);
      clearOAuthStateCookie(res);
      return res;
    }

    if (!code) {
      throw new GoogleOAuthError("MISSING_CODE", "Google authorization code is missing", 400);
    }

    const tokens = await exchangeCodeForGoogleTokens(code);
    const googleEmail = await fetchGoogleAccountEmail(tokens.access_token);
    const tokenExpiresAt = tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000)
      : new Date(Date.now() + 3500 * 1000);

    const encryptedAccessToken = encryptSecret(tokens.access_token);
    const encryptedRefreshToken = tokens.refresh_token
      ? encryptSecret(tokens.refresh_token)
      : undefined;

    const existing = await prisma.googleConnection.findUnique({
      where: {
        workspaceId_googleEmail: {
          workspaceId: statePayload.workspaceId,
          googleEmail,
        },
      },
    });

    const mergedScopes = mergeGrantedScopes(
      existing?.scopes,
      tokens.scope || GOOGLE_GSC_SCOPES.join(" ")
    );

    const connection = existing
      ? await prisma.googleConnection.update({
          where: { id: existing.id },
          data: {
            userId: ctx.user.id,
            encryptedAccessToken,
            ...(encryptedRefreshToken ? { encryptedRefreshToken } : {}),
            tokenExpiresAt,
            scopes: mergedScopes,
            status: "ACTIVE",
            lastError: null,
          },
        })
      : await prisma.googleConnection.create({
          data: {
            workspaceId: statePayload.workspaceId,
            userId: ctx.user.id,
            googleEmail,
            encryptedAccessToken,
            encryptedRefreshToken: encryptedRefreshToken ?? null,
            tokenExpiresAt,
            scopes: mergedScopes,
            status: "ACTIVE",
          },
        });

    await writeAuditLog({
      workspaceId: statePayload.workspaceId,
      userId: ctx.user.id,
      action: "google.connected",
      entityType: "google_connection",
      entityId: connection.id,
      metadata: {
        projectId: project.id,
        googleEmail,
        hasRefreshToken: Boolean(connection.encryptedRefreshToken),
      },
      ipAddress: ip,
    });

    const res = NextResponse.redirect(`${appUrl}/app/projects/${project.id}?gsc_connected=1`);
    clearOAuthStateCookie(res);
    return res;
  } catch (err) {
    return handleApiError(err, "GET /api/integrations/google/callback");
  }
}
