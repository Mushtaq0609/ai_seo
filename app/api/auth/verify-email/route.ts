import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { verifyEmailToken } from "@/lib/services/auth-service";
import { verifyEmailSchema } from "@/lib/validators";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = verifyEmailSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid verification request",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await verifyEmailToken(parsed.data.token, ip);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "POST /api/auth/verify-email");
  }
}
