import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { clearActiveWorkspaceCookie, clearSessionCookie, requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { deleteUserAccount, updateUserProfile } from "@/lib/services/auth-service";
import { deleteAccountSchema, updateProfileSchema } from "@/lib/validators";

export async function PATCH(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Invalid profile update",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const user = await updateUserProfile(ctx.user.id, parsed.data.name, ip);
    return jsonOk({ user });
  } catch (err) {
    return handleApiError(err, "PATCH /api/account/profile");
  }
}

export async function DELETE(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = deleteAccountSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "Password confirmation is required",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await deleteUserAccount(ctx.user.id, parsed.data.password, ip);
    const response = jsonOk(result);
    clearSessionCookie(response);
    clearActiveWorkspaceCookie(response);
    return response;
  } catch (err) {
    return handleApiError(err, "DELETE /api/account/profile");
  }
}
