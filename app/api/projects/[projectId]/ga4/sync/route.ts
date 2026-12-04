import { z } from "zod";
import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { getClientIp, jsonError, jsonOk, zodDetails } from "@/lib/http";
import { cancelGa4SyncJobs, enqueueGa4SyncJob } from "@/lib/services/ga4-service";

type RouteContext = { params: Promise<{ projectId: string }> };

const syncRequestSchema = z.object({
  days: z.union([z.literal(28), z.literal(90)]).optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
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
        "Invalid GA4 sync parameters",
        400,
        zodDetails(parsed.error.issues)
      );
    }

    const job = await enqueueGa4SyncJob(ctx.user.id, projectId, parsed.data, ip);
    return jsonOk({ job }, 202);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/ga4/sync");
  }
}

export async function DELETE(request: Request, context: RouteContext) {
  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const ip = getClientIp(request);
    const result = await cancelGa4SyncJobs(ctx.user.id, projectId, ip);
    return jsonOk(result);
  } catch (err) {
    return handleApiError(err, "DELETE /api/projects/[projectId]/ga4/sync");
  }
}
