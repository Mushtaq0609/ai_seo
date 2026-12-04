import { enforceCsrfOrigin, handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonError, jsonOk } from "@/lib/http";
import { requireProjectAccess } from "@/lib/rbac";
import { runUnifiedSyncBatch } from "@/lib/workers/sync-runner";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function POST(request: Request, context: RouteContext) {
  if (process.env.NODE_ENV === "production") {
    return jsonError(
      "FORBIDDEN_IN_PRODUCTION",
      "Manual in-request sync execution is disabled in production; use Hostinger Cron.",
      403
    );
  }

  const originError = enforceCsrfOrigin(request);
  if (originError) return originError;

  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    await requireProjectAccess(ctx.user.id, projectId, "MEMBER");

    const summary = await runUnifiedSyncBatch({
      workerId: `dev-ga4-${process.pid}`,
      maxJobs: 1,
      projectId,
      type: "GA4_SYNC",
    });

    return jsonOk(summary);
  } catch (err) {
    return handleApiError(err, "POST /api/projects/[projectId]/ga4/sync/run-dev");
  }
}
