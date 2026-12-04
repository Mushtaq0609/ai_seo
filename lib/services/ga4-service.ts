import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/auth";
import { requireProjectAccess } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { getValidGoogleAccessToken, hasGa4Scope } from "@/lib/google/oauth";
import { listGa4Properties } from "@/lib/google/ga4-client";
import {
  cancelActiveSyncJobs,
  recoverStaleSyncJobs,
  STALE_LOCK_MS,
} from "@/lib/workers/sync-utils";
import { enforceAndConsumeSyncUsage } from "@/lib/services/usage-service";

export async function getProjectGa4Status(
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

  await recoverStaleSyncJobs({ projectId: project.id, type: "GA4_SYNC" }, client);

  const connections = await client.googleConnection.findMany({
    where: { workspaceId: workspace.id },
    select: {
      id: true,
      googleEmail: true,
      status: true,
      scopes: true,
      lastError: true,
      updatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });

  const primaryConnection = connections[0] ?? null;
  const ga4ScopeGranted = primaryConnection ? hasGa4Scope(primaryConnection.scopes) : false;

  const properties = await client.ga4Property.findMany({
    where: { projectId: project.id },
    orderBy: [{ isSelected: "desc" }, { displayName: "asc" }],
  });

  const recentJobsRaw = await client.syncJob.findMany({
    where: { projectId: project.id, type: "GA4_SYNC" },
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
    where: { projectId: project.id, source: "GA4" },
    orderBy: { startedAt: "desc" },
    take: 10,
  });

  const [landingPageRows, countryDeviceRows, agg] = await Promise.all([
    client.ga4LandingPageMetric.count({ where: { projectId: project.id } }),
    client.ga4CountryDeviceMetric.count({ where: { projectId: project.id } }),
    client.ga4LandingPageMetric.aggregate({
      where: { projectId: project.id },
      _sum: {
        sessions: true,
        engagedSessions: true,
        keyEvents: true,
      },
    }),
  ]);

  const totalSessions = agg._sum.sessions ?? 0;
  const totalEngaged = agg._sum.engagedSessions ?? 0;
  const totalKeyEvents = agg._sum.keyEvents ?? 0;

  return {
    role: membership.role,
    hasGa4Scope: ga4ScopeGranted,
    connections: connections.map((c) => ({
      id: c.id,
      googleEmail: c.googleEmail,
      status: c.status,
      hasGa4Scope: hasGa4Scope(c.scopes),
      lastError: c.lastError,
      updatedAt: c.updatedAt,
    })),
    properties,
    recentJobs,
    recentLogs,
    metricCounts: {
      landingPageRows,
      countryDeviceRows,
    },
    organicSummary:
      landingPageRows > 0
        ? {
            sessions: totalSessions,
            engagedSessions: totalEngaged,
            engagementRate: totalSessions > 0 ? totalEngaged / totalSessions : 0,
            keyEvents: totalKeyEvents,
          }
        : null,
  };
}

export async function refreshProjectGa4Properties(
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
      "Connect an active Google account before listing GA4 properties.",
      400
    );
  }

  if (!hasGa4Scope(connection.scopes)) {
    throw new AuthError(
      "MISSING_GA4_SCOPE",
      "Connected Google account does not include GA4 permission (analytics.readonly). Click 'Grant GA4 Access' to authorize.",
      403
    );
  }

  const accessToken = await getValidGoogleAccessToken(connection.id, client);
  const summaries = await listGa4Properties(accessToken);
  const now = new Date();

  const saved = [];
  for (const item of summaries) {
    const prop = await client.ga4Property.upsert({
      where: {
        projectId_propertyId: {
          projectId: project.id,
          propertyId: item.propertyId,
        },
      },
      update: {
        googleConnectionId: connection.id,
        displayName: item.displayName.slice(0, 255),
        accountName: item.accountName ? item.accountName.slice(0, 255) : null,
        lastVerifiedAt: now,
      },
      create: {
        projectId: project.id,
        googleConnectionId: connection.id,
        propertyId: item.propertyId.slice(0, 64),
        displayName: item.displayName.slice(0, 255),
        accountName: item.accountName ? item.accountName.slice(0, 255) : null,
        isSelected: false,
        lastVerifiedAt: now,
      },
    });
    saved.push(prop);
  }

  return saved;
}

export async function selectProjectGa4Property(
  userId: string,
  projectId: string,
  ga4PropertyId: string | null,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "ADMIN", client);

  if (!ga4PropertyId) {
    await client.ga4Property.updateMany({
      where: { projectId: project.id },
      data: { isSelected: false },
    });
    await writeAuditLog(
      {
        workspaceId: project.workspaceId,
        userId,
        action: "ga4.property_disconnected",
        entityType: "ga4_property",
        metadata: { projectId: project.id },
        ipAddress,
      },
      client
    );
    return null;
  }

  const target = await client.ga4Property.findUnique({
    where: { id: ga4PropertyId },
  });
  if (!target || target.projectId !== project.id) {
    throw new AuthError("NOT_FOUND", "GA4 property not found for this project", 404);
  }

  const updated = await client.$transaction(async (tx) => {
    await tx.ga4Property.updateMany({
      where: { projectId: project.id },
      data: { isSelected: false },
    });
    return tx.ga4Property.update({
      where: { id: target.id },
      data: { isSelected: true, lastVerifiedAt: new Date() },
    });
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "ga4.property_selected",
      entityType: "ga4_property",
      entityId: updated.id,
      metadata: {
        projectId: project.id,
        propertyId: updated.propertyId,
        displayName: updated.displayName,
      },
      ipAddress,
    },
    client
  );

  return updated;
}

export async function enqueueGa4SyncJob(
  userId: string,
  projectId: string,
  options: { days?: 28 | 90; dateFrom?: string; dateTo?: string },
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "MEMBER", client);

  const selectedProperty = await client.ga4Property.findFirst({
    where: { projectId: project.id, isSelected: true },
    include: { googleConnection: true },
  });

  if (!selectedProperty) {
    throw new AuthError(
      "NO_GA4_PROPERTY_SELECTED",
      "Select a GA4 property before starting a sync.",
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

  if (!hasGa4Scope(selectedProperty.googleConnection.scopes)) {
    throw new AuthError(
      "MISSING_GA4_SCOPE",
      "Connected Google account lacks GA4 permission (analytics.readonly).",
      403
    );
  }

  let dateFrom: string;
  let dateTo: string;
  let requestedDays: number;

  if (options.dateFrom && options.dateTo) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(options.dateFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(options.dateTo)) {
      throw new AuthError("INVALID_DATE_RANGE", "Dates must use YYYY-MM-DD format", 400);
    }
    const fromD = new Date(`${options.dateFrom}T00:00:00.000Z`);
    const toD = new Date(`${options.dateTo}T00:00:00.000Z`);
    if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime()) || fromD > toD) {
      throw new AuthError("INVALID_DATE_RANGE", "dateFrom must be on or before dateTo", 400);
    }
    const spanDays = Math.floor((toD.getTime() - fromD.getTime()) / 86_400_000) + 1;
    if (spanDays > 180) {
      throw new AuthError("INVALID_DATE_RANGE", "Sync date range cannot exceed 180 days", 400);
    }
    dateFrom = options.dateFrom;
    dateTo = options.dateTo;
    requestedDays = spanDays;
  } else {
    const days = options.days ?? 28;
    const endDate = new Date();
    endDate.setUTCDate(endDate.getUTCDate() - 1);
    const startDate = new Date(endDate);
    startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
    dateFrom = startDate.toISOString().slice(0, 10);
    dateTo = endDate.toISOString().slice(0, 10);
    requestedDays = days;
  }

  await recoverStaleSyncJobs(
    {
      projectId: project.id,
      type: "GA4_SYNC",
      failAllStale: true,
      reason: "Previous GA4 sync worker did not finish within 15 minutes and was cleared.",
    },
    client
  );

  const activeJob = await client.syncJob.findFirst({
    where: {
      projectId: project.id,
      type: "GA4_SYNC",
      status: { in: ["PENDING", "RUNNING"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (activeJob) {
    throw new AuthError(
      "SYNC_ALREADY_QUEUED",
      "A GA4 sync job is already pending or running for this project.",
      409
    );
  }

  await enforceAndConsumeSyncUsage(project.workspaceId, requestedDays, client);

  const job = await client.syncJob.create({
    data: {
      workspaceId: project.workspaceId,
      projectId: project.id,
      type: "GA4_SYNC",
      status: "PENDING",
      payload: {
        ga4PropertyId: selectedProperty.id,
        propertyId: selectedProperty.propertyId,
        dateFrom,
        dateTo,
        days: options.days,
      },
    },
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "ga4.sync_enqueued",
      entityType: "sync_job",
      entityId: job.id,
      metadata: { projectId: project.id, dateFrom, dateTo },
      ipAddress,
    },
    client
  );

  return job;
}

export async function cancelGa4SyncJobs(
  userId: string,
  projectId: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const cancelledCount = await cancelActiveSyncJobs(
    {
      projectId: project.id,
      type: "GA4_SYNC",
      reason: "Cancelled manually by user.",
    },
    client
  );

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "ga4.sync_cancelled",
      entityType: "sync_job",
      metadata: { projectId: project.id, cancelledCount },
      ipAddress,
    },
    client
  );

  return { cancelledCount };
}
