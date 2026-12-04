import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { checkRateLimit } from "@/lib/rate-limit";
import { requestPasswordReset } from "@/lib/services/auth-service";
import { forgotPasswordSchema } from "@/lib/validators";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const rateIp = await checkRateLimit(`auth:forgot:ip:${ip}`, 10, 15 * 60 * 1000);
    if (!rateIp.allowed) {
      return jsonError(
        "RATE_LIMITED",
        "Too many password reset requests. Please try again later.",
        429
      );
    }

    const body = await request.json();
    const parsed = forgotPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Enter a valid email address",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    await checkRateLimit(`auth:forgot:email:${parsed.data.email}`, 5, 15 * 60 * 1000).then(
      (res) => {
        if (!res.allowed) {
          throw new Error("RATE_LIMIT_EMAIL");
        }
      }
    ).catch((e) => {
      if (e instanceof Error && e.message === "RATE_LIMIT_EMAIL") {
        throw { isRateLimit: true };
      }
      throw e;
    });

    const result = await requestPasswordReset(parsed.data.email, ip);
    return jsonOk(result);
  } catch (err) {
    if (typeof err === "object" && err !== null && "isRateLimit" in err) {
      return jsonError(
        "RATE_LIMITED",
        "Too many password reset requests. Please try again later.",
        429
      );
    }
    return handleApiError(err, "POST /api/auth/forgot-password");
  }
}
