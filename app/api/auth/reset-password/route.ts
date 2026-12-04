import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { resetPasswordWithToken } from "@/lib/services/auth-service";
import { resetPasswordSchema } from "@/lib/validators";

export async function POST(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = resetPasswordSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid password reset payload",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await resetPasswordWithToken(parsed.data.token, parsed.data.password, ip);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "POST /api/auth/reset-password");
  }
}
