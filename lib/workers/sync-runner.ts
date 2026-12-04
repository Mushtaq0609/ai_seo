import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { claimNextSyncJob, DEFAULT_MAX_RUNTIME_MS } from "@/lib/workers/sync-utils";
import { processClaimedSyncJob } from "@/lib/workers/gsc-sync-worker";
import { processClaimedGa4SyncJob } from "@/lib/workers/ga4-sync-worker";

export async function runUnifiedSyncBatch(
  options?: {
    workerId?: string;
    maxJobs?: number;
    projectId?: string;
    type?: "GSC_SYNC" | "GA4_SYNC";
    maxChunks?: number;
    maxRuntimeMs?: number;
  },
  client: PrismaClient = prisma
) {
  const workerId = options?.workerId ?? `worker-${process.pid}`;
  const maxJobs = options?.maxJobs ?? 2;
  const maxRuntimeMs = options?.maxRuntimeMs ?? DEFAULT_MAX_RUNTIME_MS;
  const batchStartedAt = Date.now();

  const results: Array<{
    jobId: string;
    type: string;
    status: string;
    rowsImported: number;
  }> = [];

  for (let i = 0; i < maxJobs; i++) {
    const elapsedMs = Date.now() - batchStartedAt;
    if (i > 0 && elapsedMs >= maxRuntimeMs) {
      break;
    }

    const job = await claimNextSyncJob(
      workerId,
      { projectId: options?.projectId, type: options?.type },
      client
    );
    if (!job) break;

    const remainingRuntimeMs = Math.max(10_000, maxRuntimeMs - (Date.now() - batchStartedAt));
    const jobOptions = {
      maxChunks: options?.maxChunks,
      maxRuntimeMs: remainingRuntimeMs,
    };

    const outcome =
      job.type === "GA4_SYNC"
        ? await processClaimedGa4SyncJob(job, jobOptions, client)
        : await processClaimedSyncJob(job, jobOptions, client);

    results.push({
      jobId: job.id,
      type: job.type,
      status: outcome.status,
      rowsImported: outcome.rowsImported,
    });
  }

  return {
    workerId,
    jobsProcessed: results.length,
    results,
  };
}
