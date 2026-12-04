import type { PrismaClient, SyncJob } from "@prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { GoogleOAuthError } from "@/lib/google/oauth";

export const STALE_LOCK_MS = 15 * 60 * 1000;
export const CHUNK_DAYS = 7;
export const BATCH_INSERT_SIZE = 500;
export const DEFAULT_MAX_RUNTIME_MS = 4 * 60 * 1000;

export function parseUtcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function formatUtcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addUtcDays(isoDate: string, days: number): string {
  const d = parseUtcDate(isoDate);
  d.setUTCDate(d.getUTCDate() + days);
  return formatUtcDate(d);
}

export async function insertInBatches<T>(
  items: T[],
  inserter: (batch: T[]) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += BATCH_INSERT_SIZE) {
    await inserter(items.slice(i, i + BATCH_INSERT_SIZE));
  }
}

export async function recoverStaleSyncJobs(
  options?: {
    projectId?: string;
    type?: string;
    failAllStale?: boolean;
    reason?: string;
  },
  client: PrismaClient = prisma
): Promise<number> {
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS);
  const staleJobs = await client.syncJob.findMany({
    where: {
      ...(options?.projectId ? { projectId: options.projectId } : {}),
      ...(options?.type ? { type: options.type } : {}),
      status: "RUNNING",
      OR: [{ lockedAt: { lt: staleBefore } }, { lockedAt: null }],
    },
    select: { id: true, attempts: true, maxAttempts: true },
  });

  let transitioned = 0;
  for (const job of staleJobs) {
    if (options?.failAllStale || job.attempts >= job.maxAttempts) {
      const res = await client.syncJob.updateMany({
        where: { id: job.id, status: "RUNNING" },
        data: {
          status: "FAILED",
          lockedAt: null,
          lockedBy: null,
          lastError:
            options?.reason ??
            "Previous sync worker stopped unexpectedly before finishing (stale lock expired).",
        },
      });
      transitioned += res.count;
    }
  }
  return transitioned;
}

export async function cancelActiveSyncJobs(
  options: {
    workspaceId?: string;
    projectId?: string;
    type?: string;
    reason: string;
  },
  client: PrismaClient = prisma
): Promise<number> {
  const res = await client.syncJob.updateMany({
    where: {
      ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.type ? { type: options.type } : {}),
      status: { in: ["PENDING", "RUNNING"] },
    },
    data: {
      status: "FAILED",
      lockedAt: null,
      lockedBy: null,
      lastError: options.reason,
    },
  });
  return res.count;
}

export async function claimNextSyncJob(
  workerId: string,
  options?: { projectId?: string; type?: string },
  client: PrismaClient = prisma
): Promise<SyncJob | null> {
  await recoverStaleSyncJobs(options, client);

  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);

  const candidates = await client.syncJob.findMany({
    where: {
      ...(options?.projectId ? { projectId: options.projectId } : {}),
      ...(options?.type ? { type: options.type } : {}),
      OR: [
        {
          status: "PENDING",
          nextRunAt: { lte: now },
        },
        {
          status: "FAILED",
          nextRunAt: { lte: now },
        },
        {
          status: "RUNNING",
          lockedAt: { lt: staleBefore },
        },
      ],
    },
    orderBy: [{ nextRunAt: "asc" }, { createdAt: "asc" }],
    take: 5,
  });

  for (const candidate of candidates) {
    if (candidate.attempts >= candidate.maxAttempts) {
      continue;
    }

    const updated = await client.syncJob.updateMany({
      where: {
        id: candidate.id,
        status: candidate.status,
        attempts: candidate.attempts,
      },
      data: {
        status: "RUNNING",
        lockedAt: now,
        lockedBy: workerId,
        attempts: candidate.attempts + 1,
      },
    });

    if (updated.count === 1) {
      return client.syncJob.findUnique({ where: { id: candidate.id } });
    }
  }

  return null;
}

export async function recordSyncJobFailure(
  params: {
    job: SyncJob;
    source: "GSC" | "GA4";
    dateFrom: string;
    dateTo: string;
    rowsImported: number;
    startedAt: number;
    err: unknown;
  },
  client: PrismaClient = prisma
): Promise<void> {
  const safeMsg = params.err instanceof Error ? params.err.message.slice(0, 1000) : "Sync failed";
  const isRevoked =
    params.err instanceof GoogleOAuthError && params.err.code === "GOOGLE_REVOKED";
  const backoffMinutes = Math.pow(2, Math.max(1, params.job.attempts));
  const nextRunAt = new Date(Date.now() + backoffMinutes * 60 * 1000);

  await client.syncJob.update({
    where: { id: params.job.id },
    data: {
      status: "FAILED",
      lockedAt: null,
      lockedBy: null,
      lastError: safeMsg,
      ...(isRevoked ? { attempts: params.job.maxAttempts } : { nextRunAt }),
    },
  });

  await client.syncLog.create({
    data: {
      projectId: params.job.projectId,
      syncJobId: params.job.id,
      source: params.source,
      status: "FAILED",
      dateFrom: parseUtcDate(params.dateFrom),
      dateTo: parseUtcDate(params.dateTo),
      rowsImported: params.rowsImported,
      isPartial: true,
      message: safeMsg,
      startedAt: new Date(params.startedAt),
      finishedAt: new Date(),
    },
  });

  logger.error("sync_job_failed", {
    source: params.source,
    jobId: params.job.id,
    projectId: params.job.projectId,
    attempts: params.job.attempts,
    error: safeMsg,
  });
}
