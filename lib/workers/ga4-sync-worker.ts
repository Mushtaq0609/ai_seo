import type { Prisma, PrismaClient, SyncJob } from "@prisma/client";
import { prisma } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { getValidGoogleAccessToken, hasGa4Scope } from "@/lib/google/oauth";
import {
  normalizeGa4Date,
  runGa4OrganicReportPaginated,
  type Ga4ReportRow,
} from "@/lib/google/ga4-client";
import {
  addUtcDays,
  CHUNK_DAYS,
  DEFAULT_MAX_RUNTIME_MS,
  insertInBatches,
  parseUtcDate,
  recordSyncJobFailure,
} from "@/lib/workers/sync-utils";

interface Ga4SyncPayload {
  ga4PropertyId: string;
  propertyId: string;
  dateFrom: string;
  dateTo: string;
}

interface Ga4SyncProgress {
  nextChunkStart: string;
  rowsImported: number;
  isPartial: boolean;
  dataLossFromOtherRow: boolean;
  isSampled: boolean;
  chunksCompleted: number;
}

async function persistGa4ChunkMetrics(
  params: {
    projectId: string;
    ga4PropertyId: string;
    chunkFrom: string;
    chunkTo: string;
    landingRows: Ga4ReportRow[];
    countryDeviceRows: Ga4ReportRow[];
  },
  client: PrismaClient
): Promise<{ rowsCount: number; keyEventsTotal: number }> {
  const fromDate = parseUtcDate(params.chunkFrom);
  const toDate = parseUtcDate(params.chunkTo);
  let keyEventsTotal = 0;

  await client.$transaction(async (tx) => {
    const baseWhere = {
      projectId: params.projectId,
      ga4PropertyId: params.ga4PropertyId,
      date: { gte: fromDate, lte: toDate },
    };

    await tx.ga4LandingPageMetric.deleteMany({ where: baseWhere });
    await tx.ga4CountryDeviceMetric.deleteMany({ where: baseWhere });

    await insertInBatches(params.landingRows, async (batch) => {
      await tx.ga4LandingPageMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => {
          const isoDate = normalizeGa4Date(r.dimensions[0] ?? params.chunkFrom);
          const rawLandingPage = r.dimensions[1] ?? "(not set)";
          keyEventsTotal += r.keyEvents;
          return {
            projectId: params.projectId,
            ga4PropertyId: params.ga4PropertyId,
            date: parseUtcDate(isoDate),
            landingPage: rawLandingPage.slice(0, 1000),
            landingPageHash: sha256Hex(rawLandingPage),
            sessions: r.sessions,
            engagedSessions: r.engagedSessions,
            engagementRate: r.engagementRate,
            keyEvents: r.keyEvents,
          };
        }),
      });
    });

    await insertInBatches(params.countryDeviceRows, async (batch) => {
      await tx.ga4CountryDeviceMetric.createMany({
        skipDuplicates: true,
        data: batch.map((r) => {
          const isoDate = normalizeGa4Date(r.dimensions[0] ?? params.chunkFrom);
          return {
            projectId: params.projectId,
            ga4PropertyId: params.ga4PropertyId,
            date: parseUtcDate(isoDate),
            country: (r.dimensions[1] ?? "(not set)").slice(0, 120),
            deviceCategory: (r.dimensions[2] ?? "unknown").slice(0, 32),
            sessions: r.sessions,
            engagedSessions: r.engagedSessions,
            engagementRate: r.engagementRate,
            keyEvents: r.keyEvents,
          };
        }),
      });
    });
  }, { timeout: 30000, maxWait: 10000 });

  return {
    rowsCount: params.landingRows.length + params.countryDeviceRows.length,
    keyEventsTotal,
  };
}

export async function processClaimedGa4SyncJob(
  job: SyncJob,
  options?: { maxChunks?: number; maxRuntimeMs?: number },
  client: PrismaClient = prisma
): Promise<{ status: "COMPLETED" | "PENDING" | "FAILED"; rowsImported: number }> {
  const startedAt = Date.now();
  const maxRuntimeMs = options?.maxRuntimeMs ?? DEFAULT_MAX_RUNTIME_MS;
  const maxChunks = options?.maxChunks ?? 20;

  const payload = job.payload as unknown as Ga4SyncPayload;
  const prevProgress = (job.progress ?? null) as Ga4SyncProgress | null;

  let cursorStart = prevProgress?.nextChunkStart ?? payload.dateFrom;
  let totalRowsImported = prevProgress?.rowsImported ?? 0;
  let anyPartial = prevProgress?.isPartial ?? false;
  let anyDataLoss = prevProgress?.dataLossFromOtherRow ?? false;
  let anySampled = prevProgress?.isSampled ?? false;
  let chunksCompleted = prevProgress?.chunksCompleted ?? 0;
  let totalKeyEvents = 0;

  try {
    const property = await client.ga4Property.findUnique({
      where: { id: payload.ga4PropertyId },
      include: { googleConnection: true },
    });

    if (!property || property.projectId !== job.projectId) {
      throw new Error("Selected GA4 property no longer exists for this project");
    }

    if (!hasGa4Scope(property.googleConnection.scopes)) {
      throw new Error("Google connection does not include analytics.readonly permission");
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
              dataLossFromOtherRow: anyDataLoss,
              isSampled: anySampled,
              chunksCompleted,
            } as unknown as Prisma.InputJsonValue,
          },
        });
        return { status: "PENDING", rowsImported: totalRowsImported };
      }

      const candidateEnd = addUtcDays(cursorStart, CHUNK_DAYS - 1);
      const chunkTo = candidateEnd < payload.dateTo ? candidateEnd : payload.dateTo;

      const [landingRes, countryDeviceRes] = await Promise.all([
        runGa4OrganicReportPaginated(accessToken, payload.propertyId, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date", "landingPagePlusQueryString"],
        }),
        runGa4OrganicReportPaginated(accessToken, payload.propertyId, {
          startDate: cursorStart,
          endDate: chunkTo,
          dimensions: ["date", "country", "deviceCategory"],
        }),
      ]);

      if (landingRes.isPartial || countryDeviceRes.isPartial) anyPartial = true;
      if (landingRes.dataLossFromOtherRow || countryDeviceRes.dataLossFromOtherRow) {
        anyDataLoss = true;
      }
      if (landingRes.isSampled || countryDeviceRes.isSampled) anySampled = true;

      const chunkResult = await persistGa4ChunkMetrics(
        {
          projectId: job.projectId,
          ga4PropertyId: property.id,
          chunkFrom: cursorStart,
          chunkTo,
          landingRows: landingRes.rows,
          countryDeviceRows: countryDeviceRes.rows,
        },
        client
      );

      totalRowsImported += chunkResult.rowsCount;
      totalKeyEvents += chunkResult.keyEventsTotal;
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
            dataLossFromOtherRow: anyDataLoss,
            isSampled: anySampled,
            chunksCompleted,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }

    const notes: string[] = [
      "Filtered strictly to GA4 Organic Search (sessionDefaultChannelGroup == Organic Search).",
    ];
    if (anyPartial) notes.push("Pagination cap reached; rows may be truncated.");
    if (anyDataLoss) notes.push("GA4 reported dataLossFromOtherRow (cardinality grouping).");
    if (anySampled) notes.push("GA4 reported sampled results.");
    if (totalRowsImported > 0 && totalKeyEvents === 0) {
      notes.push("No key events recorded (property may not have GA4 key events configured).");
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
          source: "GA4",
          status: "COMPLETED",
          dateFrom: parseUtcDate(payload.dateFrom),
          dateTo: parseUtcDate(payload.dateTo),
          rowsImported: totalRowsImported,
          isPartial: anyPartial || anyDataLoss || anySampled,
          message: notes.join(" "),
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
        source: "GA4",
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
