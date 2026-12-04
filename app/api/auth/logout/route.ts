import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { clearSessionCookie, getSessionContext } from "@/lib/auth";
import { getClientIp, jsonOk } from "@/lib/http";
import { logoutSession } from "@/lib/services/auth-service";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const ctx = await getSessionContext(request);
    if (ctx) {
      await logoutSession(ctx.sessionId, ctx.user.id, ip);
    }

    const response = jsonOk({ success: true });
    clearSessionCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err, "POST /api/auth/logout");
  }
}
