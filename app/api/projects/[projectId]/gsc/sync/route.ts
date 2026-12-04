import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { cancelGscSyncJobs, enqueueGscSyncJob } from "@/lib/services/gsc-service";

type RouteContext = { params: Promise<{ projectId: string }> };

const syncRequestSchema = z.object({
  days: z.union([z.literal(28), z.literal(90)]).default(28),
});

export async function POST(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const ip = getClientIp(request);
    const body = await request.json().catch(() => ({}));
    const parsed = syncRequestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(
        "VALIDATION_ERROR",
        "days must be 28 or 90",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const job = await enqueueGscSyncJob(ctx.user.id, projectId, parsed.data.days, ip);
    return jsonOk({ job }, 202);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/gsc/sync");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const ip = getClientIp(request);
    const result = await cancelGscSyncJobs(ctx.user.id, projectId, ip);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "DELETE /api/projects/[projectId]/gsc/sync");
  }
}
