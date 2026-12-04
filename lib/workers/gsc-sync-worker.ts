import type { Prisma, PrismaClient, SyncJob } from "@prisma/client";
import { prisma } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { getValidGoogleAccessToken } from "@/lib/google/oauth";
import { querySearchAnalyticsPaginated, type GscAnalyticsRow } from "@/lib/google/gsc-client";
import {
  addUtcDays,
  CHUNK_DAYS,
  claimNextSyncJob,
  DEFAULT_MAX_RUNTIME_MS,
  insertInBatches,
  parseUtcDate,
  recordSyncJobFailure,
} from "@/lib/workers/sync-utils";

export { claimNextSyncJob };

interface GscSyncPayload {
  gscPropertyId: string;
  siteUrl: string;
  dateFrom: string;
  dateTo: string;
  days?: number;
}

interface GscSyncProgress {
  nextChunkStart: string;
  rowsImported: number;
  isPartial: boolean;
  chunksCompleted: number;
}

async function persistChunkMetrics(
  params: {
    projectId: string;
    gscPropertyId: string;
    chunkFrom: string;
    chunkTo: string;
    siteRows: GscAnalyticsRow[];
    pageRows: GscAnalyticsRow[];
    queryRows: GscAnalyticsRow[];
    pageQueryRows: GscAnalyticsRow[];
    countryDeviceRows: GscAnalyticsRow[];
  },
  client: PrismaClient
): Promise<number> {
  const fromDate = parseUtcDate(params.chunkFrom);
  const toDate = parseUtcDate(params.chunkTo);

  await client.$transaction(async (tx) => {
    const dateFilter = { gte: fromDate, lte: toDate };
    const baseWhere = {
      projectId: params.projectId,
      gscPropertyId: params.gscPropertyId,
      date: dateFilter,
    };

    await tx.gscDailySiteMetric.deleteMany({ where: baseWhere });
    await tx.gscDailyPageMetric.deleteMany({ where: baseWhere });
    await tx.gscDailyQueryMetric.deleteMany({ where: baseWhere });
    await tx.gscPageQueryMetric.deleteMany({ where: baseWhere });
    await tx.gscCountryDeviceMetric.deleteMany({ where: baseWhere });

    await insertInBatches(params.siteRows, async (batch) => {
      await tx.gscDailySiteMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => ({
          projectId: params.projectId,
          gscPropertyId: params.gscPropertyId,
          date: parseUtcDate(r.keys[0]!),
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          ctr: r.ctr,
          position: r.position,
        })),
      });
    });

    await insertInBatches(params.pageRows, async (batch) => {
      await tx.gscDailyPageMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => {
          const rawUrl = r.keys[1] ?? "";
          return {
            projectId: params.projectId,
            gscPropertyId: params.gscPropertyId,
            date: parseUtcDate(r.keys[0]!),
            pageUrl: rawUrl.slice(0, 1000),
            pageHash: sha256Hex(rawUrl),
            clicks: Math.round(r.clicks),
            impressions: Math.round(r.impressions),
            ctr: r.ctr,
            position: r.position,
          };
        }),
      });
    });

    await insertInBatches(params.queryRows, async (batch) => {
      await tx.gscDailyQueryMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => {
          const rawQuery = r.keys[1] ?? "";
          return {
            projectId: params.projectId,
            gscPropertyId: params.gscPropertyId,
            date: parseUtcDate(r.keys[0]!),
            query: rawQuery.slice(0, 500),
            queryHash: sha256Hex(rawQuery),
            clicks: Math.round(r.clicks),
            impressions: Math.round(r.impressions),
            ctr: r.ctr,
            position: r.position,
          };
        }),
      });
    });

    await insertInBatches(params.pageQueryRows, async (batch) => {
      await tx.gscPageQueryMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => {
          const rawUrl = r.keys[1] ?? "";
          const rawQuery = r.keys[2] ?? "";
          return {
            projectId: params.projectId,
            gscPropertyId: params.gscPropertyId,
            date: parseUtcDate(r.keys[0]!),
            pageUrl: rawUrl.slice(0, 1000),
            pageHash: sha256Hex(rawUrl),
            query: rawQuery.slice(0, 500),
            queryHash: sha256Hex(rawQuery),
            clicks: Math.round(r.clicks),
            impressions: Math.round(r.impressions),
            ctr: r.ctr,
            position: r.position,
          };
        }),
      });
    });

    await insertInBatches(params.countryDeviceRows, async (batch) => {
      await tx.gscCountryDeviceMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => ({
          projectId: params.projectId,
          gscPropertyId: params.gscPropertyId,
          date: parseUtcDate(r.keys[0]!),
          country: (r.keys[1] ?? "unk").slice(0, 16),
          device: (r.keys[2] ?? "UNKNOWN").slice(0, 32),
          clicks: Math.round(r.clicks),
          impressions: Math.round(r.impressions),
          ctr: r.ctr,
          position: r.position,
        })),
      });
    });
  }, { timeout: 30000, maxWait: 10000 });

  return (
    params.siteRows.length +
    params.pageRows.length +
    params.queryRows.length +
    params.pageQueryRows.length +
    params.countryDeviceRows.length
  );
}

export async function processClaimedSyncJob(
  job: SyncJob,
  options?: { maxChunks?: number; maxRuntimeMs?: number },
  client: PrismaClient = prisma
): Promise<{ status: "COMPLETED" | "PENDING" | "FAILED"; rowsImported: number }> {
  const startedAt = Date.now();
  const maxRuntimeMs = options?.maxRuntimeMs ?? DEFAULT_MAX_RUNTIME_MS;
  const maxChunks = options?.maxChunks ?? 20;

  const payload = job.payload as unknown as GscSyncPayload;
  const prevProgress = (job.progress ?? null) as GscSyncProgress | null;

  let cursorStart = prevProgress?.nextChunkStart ?? payload.dateFrom;
  let totalRowsImported = prevProgress?.rowsImported ?? 0;
  let anyPartial = prevProgress?.isPartial ?? false;
  let chunksCompleted = prevProgress?.chunksCompleted ?? 0;

  try {
    const property = await client.gscProperty.findUnique({
      where: { id: payload.gscPropertyId },
    });

    if (!property || property.projectId !== job.projectId) {
      throw new Error("Selected Search Console property no longer exists for this project");
    }

    const accessToken = await getValidGoogleAccessToken(property.googleConnectionId, client);

    let chunksThisRun = 0;
    while (cursorStart <= payload.dateTo) {
      if (chunksThisRun >= maxChunks || Date.now() - startedAt > maxRuntimeMs) {
        await client.syncJob.update({
          where: { id: job.id },
          data: {
            status: "PENDING",
            lockedAt: null,
            lockedBy: null,
            nextRunAt: new Date(),
            progress: {
              nextChunkStart: cursorStart,
              rowsImported: totalRowsImported,
              isPartial: anyPartial,
              chunksCompleted,
            } as unknown as Prisma.InputJsonValue,
          },
        });
        return { status: "PENDING", rowsImported: totalRowsImported };
      }

      const candidateEnd = addUtcDays(cursorStart, CHUNK_DAYS - 1);
      const chunkTo = candidateEnd < payload.dateTo ? candidateEnd : payload.dateTo;

      const [siteRes, pageRes, queryRes, pageQueryRes, countryDeviceRes] = await Promise.all([
        querySearchAnalyticsPaginated(accessToken, payload.siteUrl, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date"],
        }),
        querySearchAnalyticsPaginated(accessToken, payload.siteUrl, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date", "page"],
        }),
        querySearchAnalyticsPaginated(accessToken, payload.siteUrl, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date", "query"],
        }),
        querySearchAnalyticsPaginated(accessToken, payload.siteUrl, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date", "page", "query"],
          maxPages: 4,
        }),
        querySearchAnalyticsPaginated(accessToken, payload.siteUrl, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date", "country", "device"],
        }),
      ]);

      if (
        siteRes.isPartial ||
        pageRes.isPartial ||
        queryRes.isPartial ||
        pageQueryRes.isPartial ||
        countryDeviceRes.isPartial
      ) {
        anyPartial = true;
      }

      const chunkRows = await persistChunkMetrics(
        {
          projectId: job.projectId,
          gscPropertyId: property.id,
          chunkFrom: cursorStart,
          chunkTo,
          siteRows: siteRes.rows,
          pageRows: pageRes.rows,
          queryRows: queryRes.rows,
          pageQueryRows: pageQueryRes.rows,
          countryDeviceRows: countryDeviceRes.rows,
        },
        client
      );

      totalRowsImported += chunkRows;
      chunksCompleted += 1;
      chunksThisRun += 1;
      cursorStart = addUtcDays(chunkTo, 1);

      await client.syncJob.update({
        where: { id: job.id },
        data: {
          progress: {
            nextChunkStart: cursorStart,
            rowsImported: totalRowsImported,
            isPartial: anyPartial,
            chunksCompleted,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }

    const finishedAt = new Date();
    await client.$transaction(async (tx) => {
      await tx.syncJob.update({
        where: { id: job.id },
        data: {
          status: "COMPLETED",
          lockedAt: null,
          lockedBy: null,
          lastError: null,
          completedAt: finishedAt,
        },
      });

      await tx.syncLog.create({
        data: {
          projectId: job.projectId,
          syncJobId: job.id,
          source: "GSC",
          status: "COMPLETED",
          dateFrom: parseUtcDate(payload.dateFrom),
          dateTo: parseUtcDate(payload.dateTo),
          rowsImported: totalRowsImported,
          isPartial: anyPartial,
          message: anyPartial
            ? "Completed with partial pagination truncation. Note: GSC omits anonymized low-volume queries from query-level reports, and the most recent 2-3 days may be preliminary."
            : "Completed successfully. Note: GSC omits anonymized low-volume queries from query-level reports, and the most recent 2-3 days may be preliminary.",
          startedAt: new Date(startedAt),
          finishedAt,
        },
      });
    });

    return { status: "COMPLETED", rowsImported: totalRowsImported };
  } catch (err) {
    await recordSyncJobFailure(
      {
        job,
        source: "GSC",
        dateFrom: payload.dateFrom,
        dateTo: payload.dateTo,
        rowsImported: totalRowsImported,
        startedAt,
        err,
      },
      client
    );
    return { status: "FAILED", rowsImported: totalRowsImported };
  }
}

export async function runPendingSyncBatch(
  options?: { workerId?: string; maxJobs?: number; projectId?: string; maxChunks?: number },
  client: PrismaClient = prisma
) {
  const workerId = options?.workerId ?? `worker-${process.pid}`;
  const maxJobs = options?.maxJobs ?? 2;

  const processed: Array<{ jobId: string; status: string; rowsImported: number }> = [];

  for (let i = 0; i < maxJobs; i++) {
    const job = await claimNextSyncJob(
      workerId,
      { projectId: options?.projectId, type: "GSC_SYNC" },
      client
    );
    if (!job) break;

    const outcome = await processClaimedSyncJob(
      job,
      { maxChunks: options?.maxChunks },
      client
    );
    processed.push({
      jobId: job.id,
      status: outcome.status,
      rowsImported: outcome.rowsImported,
    });
  }

  return {
    workerId,
    jobsProcessed: processed.length,
    results: processed,
  };
}
