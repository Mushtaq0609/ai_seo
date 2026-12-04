import { safeEqual } from "@/lib/crypto";
import { jsonError, jsonOk } from "@/lib/http";
import { logger } from "@/lib/logger";
import { runUnifiedSyncBatch } from "@/lib/workers/sync-runner";

export async function POST(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) {
    return jsonError("CRON_NOT_CONFIGURED", "CRON_SECRET is not configured", 503);
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const expectedHeader = `Bearer ${cronSecret}`;
  if (!safeEqual(authHeader, expectedHeader)) {
    return jsonError("UNAUTHORIZED", "Invalid cron authorization token", 401);
  }

  try {
    // Keep HTTP cron bounded well under Hostinger's 120s HTTP timeout
    const summary = await runUnifiedSyncBatch({
      workerId: `http-cron-${process.pid}`,
      maxJobs: 2,
      maxChunks: 6,
      maxRuntimeMs: 75_000,
    });
    logger.info("cron_sync_http_completed", summary);
    return jsonOk(summary);
  } catch (err) {
    logger.error("cron_sync_http_failed", {
      error: err instanceof Error ? err.message : "unknown_error",
    });
    return jsonError("CRON_EXECUTION_FAILED", "Sync worker execution failed", 500);
  }
}
