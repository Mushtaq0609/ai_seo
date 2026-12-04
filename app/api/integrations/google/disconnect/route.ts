import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { disconnectGoogleConnection } from "@/lib/services/gsc-service";

const disconnectSchema = z.object({
  workspaceId: z.string().min(1),
  connectionId: z.string().min(1).optional(),
});

async function handleDisconnect(request: Request) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const ip = getClientIp(request);
    const body = await request.json();
    const parsed = disconnectSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "workspaceId is required",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const result = await disconnectGoogleConnection(
      ctx.user.id,
      parsed.data.workspaceId,
      parsed.data.connectionId,
      ip
    );
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "POST /api/integrations/google/disconnect");
  }
}

export async function POST(request: Request) {
  return handleDisconnect(request);
}

export async function DELETE(request: Request) {
  return handleDisconnect(request);
}
