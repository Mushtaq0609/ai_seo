import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { applyActiveWorkspaceCookie, applySessionCookie } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { registerUser } from "@/lib/services/auth-service";
import { registerSchema } from "@/lib/validators";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const rate = await checkRateLimit(`auth:register:ip:${ip}`, 10, 15 * 60 * 1000);
    if (!rate.allowed) {
      return jsonError(
        "RATE_LIMITED",
        "Too many registration attempts. Please try again later.",
        429
      );
    }

    const body = await request.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid registration details",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await registerUser(parsed.data, ip);
    const response = jsonOk(
      {
        user: result.user,
        workspace: {
          id: result.workspace.id,
          name: result.workspace.name,
          slug: result.workspace.slug,
        },
      },
      201
    );

    applySessionCookie(response, result.session.rawToken, result.session.expiresAt);
    applyActiveWorkspaceCookie(response, result.workspace.id);
    return response;
  } catch (err) {
    return handleApiError(err, "POST /api/auth/register");
  }
}
