import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { getSessionContext } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { resendVerificationEmail } from "@/lib/services/auth-service";
import { resendVerificationSchema } from "@/lib/validators";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const rate = await checkRateLimit(`auth:resend:ip:${ip}`, 5, 15 * 60 * 1000);
    if (!rate.allowed) {
      return jsonError(
        "RATE_LIMITED",
        "Too many verification requests. Please wait before trying again.",
        429
      );
    }

    const body = await request.json().catch(() => ({}));
    const session = await getSessionContext(request);

    let targetEmail = session?.user.email;
    if (!targetEmail) {
      const parsed = resendVerificationSchema.safeParse(body);
      if (!parsed.success) {
        return jsonError(
          "VALIDATION_ERROR",
          "Valid email is required",
          400,
          zodDetails(parsed.error.issues)
        );
      }
      targetEmail = parsed.data.email;
    }

    const result = await resendVerificationEmail(targetEmail, ip);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "POST /api/auth/resend-verification");
  }
}
