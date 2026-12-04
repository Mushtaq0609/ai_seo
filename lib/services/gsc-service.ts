import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { requireProjectAccess, requireWorkspaceMember } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import {
  getValidGoogleAccessToken,
  revokeGoogleConnectionsBestEffort,
} from "@/lib/google/oauth";
import { listGscSites } from "@/lib/google/gsc-client";
import {
  cancelActiveSyncJobs,
  recoverStaleSyncJobs,
  STALE_LOCK_MS,
} from "@/lib/workers/sync-utils";
import { enforceAndConsumeSyncUsage } from "@/lib/services/usage-service";

export async function getProjectGscStatus(
  userId: string,
  projectId: string,
  client: PrismaClient = prisma
) {
  const { project, workspace, membership } = await requireProjectAccess(
    userId,
    projectId,
    "MEMBER",
    client
  );

  await recoverStaleSyncJobs({ projectId: project.id, type: "GSC_SYNC" }, client);

  const connections = await client.googleConnection.findMany({
    where: { workspaceId: workspace.id },
    select: {
      id: true,
      googleEmail: true,
      status: true,
      lastError: true,
      scopes: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  const properties = await client.gscProperty.findMany({
    where: { projectId: project.id },
    orderBy: [{ isSelected: "desc" }, { siteUrl: "asc" }],
  });

  const recentJobsRaw = await client.syncJob.findMany({
    where: { projectId: project.id, type: "GSC_SYNC" },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: {
      id: true,
      type: true,
      status: true,
      payload: true,
      progress: true,
      attempts: true,
      maxAttempts: true,
      lockedAt: true,
      lastError: true,
      completedAt: true,
      createdAt: true,
    },
  });

  const staleBefore = Date.now() - STALE_LOCK_MS;
  const recentJobs = recentJobsRaw.map((j) => ({
    ...j,
    isStale:
      j.status === "RUNNING" &&
      (j.lockedAt === null || j.lockedAt.getTime() < staleBefore),
  }));

  const recentLogs = await client.syncLog.findMany({
    where: { projectId: project.id },
    orderBy: { startedAt: "desc" },
    take: 10,
  });

  const [siteCount, pageCount, queryCount, pageQueryCount, countryDeviceCount] = await Promise.all([
    client.gscDailySiteMetric.count({ where: { projectId: project.id } }),
    client.gscDailyPageMetric.count({ where: { projectId: project.id } }),
    client.gscDailyQueryMetric.count({ where: { projectId: project.id } }),
    client.gscPageQueryMetric.count({ where: { projectId: project.id } }),
    client.gscCountryDeviceMetric.count({ where: { projectId: project.id } }),
  ]);

  return {
    role: membership.role,
    connections,
    properties,
    recentJobs,
    recentLogs,
    metricCounts: {
      siteDaily: siteCount,
      pageDaily: pageCount,
      queryDaily: queryCount,
      pageQuery: pageQueryCount,
      countryDevice: countryDeviceCount,
    },
  };
}

export async function refreshProjectGscProperties(
  userId: string,
  projectId: string,
  client: PrismaClient = prisma
) {
  const { project, workspace } = await requireProjectAccess(userId, projectId, "ADMIN", client);

  const connection = await client.googleConnection.findFirst({
    where: { workspaceId: workspace.id, status: "ACTIVE" },
    orderBy: { updatedAt: "desc" },
  });

  if (!connection) {
    throw new AuthError(
      "NO_ACTIVE_GOOGLE_CONNECTION",
      "Connect an active Google account before listing Search Console properties.",
      400
    );
  }

  const accessToken = await getValidGoogleAccessToken(connection.id, client);
  const sites = await listGscSites(accessToken);
  const now = new Date();

  const saved = [];
  for (const site of sites) {
    const siteUrlHash = sha256Hex(site.siteUrl);
    const prop = await client.gscProperty.upsert({
      where: {
        projectId_siteUrlHash: {
          projectId: project.id,
          siteUrlHash,
        },
      },
      update: {
        googleConnectionId: connection.id,
        siteUrl: site.siteUrl,
        propertyType: site.propertyType,
        permissionLevel: site.permissionLevel,
        lastVerifiedAt: now,
      },
      create: {
        projectId: project.id,
        googleConnectionId: connection.id,
        siteUrl: site.siteUrl,
        siteUrlHash,
        propertyType: site.propertyType,
        permissionLevel: site.permissionLevel,
        isSelected: false,
        lastVerifiedAt: now,
      },
    });
    saved.push(prop);
  }

  return saved;
}

export async function selectProjectGscProperty(
  userId: string,
  projectId: string,
  gscPropertyId: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "ADMIN", client);

  const target = await client.gscProperty.findUnique({
    where: { id: gscPropertyId },
  });
  if (!target || target.projectId !== project.id) {
    throw new AuthError("NOT_FOUND", "Search Console property not found for this project", 404);
  }

  const updated = await client.$transaction(async (tx) => {
    await tx.gscProperty.updateMany({
      where: { projectId: project.id },
      data: { isSelected: false },
    });
    return tx.gscProperty.update({
      where: { id: target.id },
      data: { isSelected: true, lastVerifiedAt: new Date() },
    });
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "gsc.property_selected",
      entityType: "gsc_property",
      entityId: updated.id,
      metadata: {
        projectId: project.id,
        siteUrl: updated.siteUrl,
        propertyType: updated.propertyType,
      },
      ipAddress,
    },
    client
  );

  return updated;
}

export async function disconnectGoogleConnection(
  userId: string,
  workspaceId: string,
  connectionId?: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  await requireWorkspaceMember(userId, workspaceId, "ADMIN", client);

  const connections = await client.googleConnection.findMany({
    where: {
      workspaceId,
      ...(connectionId ? { id: connectionId } : {}),
    },
  });

  if (connections.length === 0) {
    throw new AuthError("NOT_FOUND", "Google connection not found", 404);
  }

  await revokeGoogleConnectionsBestEffort(connections);

  await client.googleConnection.deleteMany({
    where: {
      workspaceId,
      id: { in: connections.map((c) => c.id) },
    },
  });

  await cancelActiveSyncJobs(
    {
      workspaceId,
      reason: "Cancelled because the workspace Google account was disconnected.",
    },
    client
  );

  await writeAuditLog(
    {
      workspaceId,
      userId,
      action: "google.disconnected",
      entityType: "google_connection",
      entityId: connections[0]?.id ?? null,
      metadata: { count: connections.length },
      ipAddress,
    },
    client
  );

  return { disconnected: true, count: connections.length };
}

export async function enqueueGscSyncJob(
  userId: string,
  projectId: string,
  days: 28 | 90,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "MEMBER", client);

  const selectedProperty = await client.gscProperty.findFirst({
    where: { projectId: project.id, isSelected: true },
    include: { googleConnection: true },
  });

  if (!selectedProperty) {
    throw new AuthError(
      "NO_PROPERTY_SELECTED",
      "Select a Google Search Console property before starting a sync.",
      400
    );
  }

  if (selectedProperty.googleConnection.status !== "ACTIVE") {
    throw new AuthError(
      "GOOGLE_CONNECTION_INACTIVE",
      "Google connection is not active. Please reconnect your Google account.",
      400
    );
  }

  await recoverStaleSyncJobs(
    {
      projectId: project.id,
      type: "GSC_SYNC",
      failAllStale: true,
      reason: "Previous sync worker did not finish within 15 minutes and was cleared.",
    },
    client
  );

  const activeJob = await client.syncJob.findFirst({
    where: {
      projectId: project.id,
      type: "GSC_SYNC",
      status: { in: ["PENDING", "RUNNING"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (activeJob) {
    throw new AuthError(
      "SYNC_ALREADY_QUEUED",
      "A Search Console sync job is already pending or running for this project.",
      409
    );
  }

  await enforceAndConsumeSyncUsage(project.workspaceId, days, client);

  const endDate = new Date();
  endDate.setUTCDate(endDate.getUTCDate() - 1);
  const startDate = new Date(endDate);
  startDate.setUTCDate(startDate.getUTCDate() - (days - 1));

  const dateFrom = startDate.toISOString().slice(0, 10);
  const dateTo = endDate.toISOString().slice(0, 10);

  const job = await client.syncJob.create({
    data: {
      workspaceId: project.workspaceId,
      projectId: project.id,
      type: "GSC_SYNC",
      status: "PENDING",
      payload: {
        gscPropertyId: selectedProperty.id,
        siteUrl: selectedProperty.siteUrl,
        dateFrom,
        dateTo,
        days,
      },
    },
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "gsc.sync_enqueued",
      entityType: "sync_job",
      entityId: job.id,
      metadata: { projectId: project.id, dateFrom, dateTo, days },
      ipAddress,
    },
    client
  );

  return job;
}

export async function cancelGscSyncJobs(
  userId: string,
  projectId: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const cancelledCount = await cancelActiveSyncJobs(
    {
      projectId: project.id,
      type: "GSC_SYNC",
      reason: "Cancelled manually by user.",
    },
    client
  );

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "gsc.sync_cancelled",
      entityType: "sync_job",
      metadata: { projectId: project.id, cancelledCount },
      ipAddress,
    },
    client
  );

  return { cancelledCount };
}
