import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { applyActiveWorkspaceCookie, applySessionCookie } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { loginUser } from "@/lib/services/auth-service";
import { listWorkspacesForUser } from "@/lib/services/workspace-service";
import { loginSchema } from "@/lib/validators";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const rateIp = await checkRateLimit(`auth:login:ip:${ip}`, 20, 15 * 60 * 1000);
    if (!rateIp.allowed) {
      return jsonError("RATE_LIMITED", "Too many login attempts. Please wait and try again.", 429);
    }

    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid login request",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const rateEmail = await checkRateLimit(
      `auth:login:email:${parsed.data.email}`,
      10,
      15 * 60 * 1000
    );
    if (!rateEmail.allowed) {
      return jsonError("RATE_LIMITED", "Too many login attempts for this account.", 429);
    }

    const result = await loginUser(parsed.data, ip);
    const workspaces = await listWorkspacesForUser(result.user.id);

    const response = jsonOk({
      user: result.user,
      workspaces,
    });

    applySessionCookie(response, result.session.rawToken, result.session.expiresAt);
    if (workspaces[0]) {
      applyActiveWorkspaceCookie(response, workspaces[0].id);
    }
    return response;
  } catch (err) {
    return handleApiError(err, "POST /api/auth/login");
  }
}
