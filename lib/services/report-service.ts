import type { Prisma, PrismaClient } from "@prisma/client";
import { AuthError } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import type { MetricDelta } from "@/lib/analytics/calculations";
import { parseIsoDateStrict } from "@/lib/analytics/date-ranges";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { requireProjectAccess } from "@/lib/rbac";
import { enforceAndConsumeReportUsage } from "@/lib/services/usage-service";
import {
  DEFAULT_REPORT_SECTIONS,
  type ReportFindingSnapshot,
  type ReportSectionsConfig,
  type ReportSnapshotData,
} from "@/lib/reports/types";
import { getAnalysisRunDetail } from "@/lib/services/analysis-service";
import {
  getAnalyticsCountries,
  getAnalyticsDevices,
  getAnalyticsOverview,
  getAnalyticsPages,
  getAnalyticsQueries,
} from "@/lib/services/analytics-service";

export interface CreateReportInput {
  title?: string;
  preset: "7d" | "28d" | "90d" | "prev_month" | "custom";
  from?: string;
  to?: string;
  compare: "previous_period" | "previous_year";
  analysisRunId?: string | null;
  includedSections?: Partial<ReportSectionsConfig>;
  ipAddress?: string | null;
}

function formatPctChangeText(delta: MetricDelta): string {
  if (delta.percentChange === null) return "N/A vs prior";
  const sign = delta.percentChange > 0 ? "+" : "";
  return `${sign}${delta.percentChange.toFixed(1)}%`;
}

function buildDeterministicSummary(params: {
  projectName: string;
  dateFrom: string;
  dateTo: string;
  gsc: ReportSnapshotData["gscPerformance"]["kpis"];
  ga4: ReportSnapshotData["ga4Performance"]["kpis"];
  findingsCount: number;
  severityCounts: ReportSnapshotData["executiveSummary"]["severityCounts"];
  linkedRunId: string | null;
}): { headline: string; summaryText: string } {
  const parts: string[] = [];

  if (params.gsc) {
    parts.push(
      `Google Search Console recorded ${params.gsc.clicks.current.toLocaleString()} clicks (${formatPctChangeText(params.gsc.clicks)}) and ${params.gsc.impressions.current.toLocaleString()} impressions (${formatPctChangeText(params.gsc.impressions)}) from ${params.dateFrom} to ${params.dateTo}, with weighted CTR of ${(params.gsc.ctr.current * 100).toFixed(2)}% and average position ${params.gsc.position.current.toFixed(1)}.`
    );
  } else {
    parts.push(
      `No active Google Search Console property metrics were available for ${params.projectName} in the ${params.dateFrom} to ${params.dateTo} window.`
    );
  }

  if (params.ga4) {
    parts.push(
      `GA4 Organic Search reported ${params.ga4.sessions.current.toLocaleString()} sessions (${formatPctChangeText(params.ga4.sessions)}), ${(params.ga4.engagementRate.current * 100).toFixed(1)}% engagement rate, and ${params.ga4.keyEvents.current.toLocaleString()} key events.`
    );
  } else {
    parts.push("GA4 Organic Search metrics were unavailable for this window.");
  }

  if (!params.linkedRunId) {
    parts.push(
      "No Phase 5 analysis run was attached to this report; attach an analysis run for deterministic rule findings and AI action plans."
    );
  } else if (params.findingsCount === 0) {
    parts.push(
      "The linked Phase 5 deterministic analysis run recorded 0 findings exceeding noise thresholds."
    );
  } else {
    parts.push(
      `The linked Phase 5 deterministic analysis run identified ${params.findingsCount} verified finding(s) (${params.severityCounts.CRITICAL} Critical, ${params.severityCounts.HIGH} High, ${params.severityCounts.MEDIUM} Medium, ${params.severityCounts.LOW} Low, ${params.severityCounts.INFO} Info).`
    );
  }

  return {
    headline: `${params.projectName} Organic Performance (${params.dateFrom} to ${params.dateTo})`,
    summaryText: parts.join(" "),
  };
}

export async function createProjectReport(
  userId: string,
  projectId: string,
  input: CreateReportInput,
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const includedSections: ReportSectionsConfig = {
    ...DEFAULT_REPORT_SECTIONS,
    ...(input.includedSections ?? {}),
  };

  let linkedDetail: Awaited<ReturnType<typeof getAnalysisRunDetail>> | null = null;
  if (input.analysisRunId) {
    linkedDetail = await getAnalysisRunDetail(
      userId,
      projectId,
      input.analysisRunId,
      {},
      client
    );
  }

  const queryParams = {
    preset: input.preset,
    from: input.from ?? null,
    to: input.to ?? null,
    compare: input.compare,
  };

  const [overview, pagesRes, queriesRes, countriesRes, devicesRes] =
    await Promise.all([
      getAnalyticsOverview(userId, projectId, queryParams, client),
      getAnalyticsPages(
        userId,
        projectId,
        { ...queryParams, page: 1, pageSize: 25, sort: "clicks", dir: "desc" },
        client
      ),
      getAnalyticsQueries(
        userId,
        projectId,
        { ...queryParams, page: 1, pageSize: 25, sort: "clicks", dir: "desc" },
        client
      ),
      getAnalyticsCountries(userId, projectId, queryParams, client),
      getAnalyticsDevices(userId, projectId, queryParams, client),
    ]);

  await enforceAndConsumeReportUsage(access.workspace.id, client);

  const gscPerformance: ReportSnapshotData["gscPerformance"] = {
    connected: overview.dataQuality.gscConnected,
    siteUrl: overview.dataQuality.gscSiteUrl,
    kpis: overview.gsc,
    dailySeries: overview.timeSeries.map((pt) => ({
      date: pt.date,
      clicks: pt.clicks,
      impressions: pt.impressions,
      organicSessions: pt.organicSessions,
    })),
  };

  const ga4HasData = Boolean(
    overview.ga4 &&
      (overview.ga4.sessions.current > 0 || overview.ga4.sessions.previous > 0)
  );
  const ga4HasKeyEvents = Boolean(
    overview.ga4 &&
      (overview.ga4.keyEvents.current > 0 || overview.ga4.keyEvents.previous > 0)
  );

  let ga4StatusNote: string | null = null;
  if (!overview.dataQuality.ga4Connected) {
    ga4StatusNote =
      "Google Analytics 4 is not connected for this project; organic engagement and key-event metrics are unavailable.";
  } else if (!ga4HasData) {
    ga4StatusNote =
      "Google Analytics 4 is connected, but no Organic Search landing-page sessions were recorded in the selected windows.";
  } else if (!ga4HasKeyEvents) {
    ga4StatusNote =
      "GA4 Organic Search key events equal 0 across both windows (either no key events are configured in GA4 or none were attributed to Organic Search).";
  }

  const ga4Performance: ReportSnapshotData["ga4Performance"] = {
    connected: overview.dataQuality.ga4Connected,
    displayName: overview.dataQuality.ga4DisplayName,
    hasData: ga4HasData,
    hasKeyEventsConfigured: ga4HasKeyEvents,
    kpis: overview.ga4,
    statusNote: ga4StatusNote,
  };

  const defaultSeverityCounts: ReportSnapshotData["executiveSummary"]["severityCounts"] =
    linkedDetail?.run.severityCounts ?? {
      CRITICAL: 0,
      HIGH: 0,
      MEDIUM: 0,
      LOW: 0,
      INFO: 0,
    };

  const deterministicExec = buildDeterministicSummary({
    projectName: access.project.name,
    dateFrom: overview.ranges.current.from,
    dateTo: overview.ranges.current.to,
    gsc: gscPerformance.kpis,
    ga4: ga4Performance.kpis,
    findingsCount: linkedDetail?.findings.length ?? 0,
    severityCounts: defaultSeverityCounts,
    linkedRunId: linkedDetail?.run.id ?? null,
  });

  const aiSummary =
    linkedDetail?.aiSummary && linkedDetail.aiSummary.status === "COMPLETED"
      ? linkedDetail.aiSummary
      : null;

  const executiveSummary: ReportSnapshotData["executiveSummary"] = aiSummary
    ? {
        source: "ai_summary",
        model: aiSummary.model,
        headline: deterministicExec.headline,
        summaryText: aiSummary.executiveSummary,
        priorityThemes: Array.isArray(aiSummary.priorityThemes)
          ? (aiSummary.priorityThemes as Array<{
              theme: string;
              rationale: string;
              affectedCount: number;
            }>)
          : [],
        dataCaveats: aiSummary.dataCaveats,
        severityCounts: defaultSeverityCounts,
      }
    : {
        source: "deterministic_fallback",
        model: null,
        headline: deterministicExec.headline,
        summaryText: deterministicExec.summaryText,
        priorityThemes: [],
        dataCaveats: null,
        severityCounts: defaultSeverityCounts,
      };

  const findingsAndRecommendations: ReportFindingSnapshot[] = (
    linkedDetail?.findings ?? []
  ).map((f) => ({
    id: f.id,
    ruleId: f.ruleId,
    category: f.category,
    severity: f.severity,
    confidence: f.confidence,
    title: f.title,
    measuredFact: f.measuredFact,
    calculatedObservation: f.calculatedObservation,
    diagnosticHypothesis: f.diagnosticHypothesis,
    recommendedNextStep: f.recommendedNextStep,
    affectedUrl: f.affectedUrl,
    affectedQuery: f.affectedQuery,
    dataLimitations: f.dataLimitations,
    aiInterpretation: f.aiInterpretation
      ? {
          plainEnglishExplanation: f.aiInterpretation.plainEnglishExplanation,
          whyItMatters: f.aiInterpretation.whyItMatters,
          whatDataIndicates: f.aiInterpretation.whatDataIndicates,
          whatItDoesNotProve: f.aiInterpretation.whatItDoesNotProve,
          recommendedAction: f.aiInterpretation.recommendedAction,
          implementationPriority: f.aiInterpretation.implementationPriority,
          expectedDirection: f.aiInterpretation.expectedDirection,
          verificationMethod: f.aiInterpretation.verificationMethod,
          confidenceAndLimitations: f.aiInterpretation.confidenceAndLimitations,
        }
      : null,
  }));

  const runCoverageNotes: string[] = [];
  const snapshotCoverage = (linkedDetail?.run.dataQualitySnapshot as Record<
    string,
    unknown
  > | null)?.coverage as { notes?: unknown } | undefined;
  if (Array.isArray(snapshotCoverage?.notes)) {
    for (const n of snapshotCoverage.notes) {
      if (typeof n === "string" && n.trim()) {
        runCoverageNotes.push(n.trim());
      }
    }
  }

  const combinedLimitations = Array.from(
    new Set([
      ...overview.dataQuality.limitations,
      ...runCoverageNotes,
      "Metrics reflect Search Console and GA4 Organic Search data stored at the time of report generation.",
    ])
  );

  const generatedAt = new Date().toISOString();
  const snapshotData: ReportSnapshotData = {
    metadata: {
      reportVersion: "1.0",
      projectId: access.project.id,
      projectName: access.project.name,
      websiteDomain: access.project.websiteDomain,
      websiteUrl: access.project.websiteUrl,
      country: access.project.country,
      timezone: access.project.timezone,
      preset: overview.ranges.preset,
      dateFrom: overview.ranges.current.from,
      dateTo: overview.ranges.current.to,
      compareMode: overview.ranges.compareMode,
      compareFrom: overview.ranges.previous.from,
      compareTo: overview.ranges.previous.to,
      totalDays: overview.ranges.current.days,
      generatedAt,
      linkedAnalysisRunId: linkedDetail?.run.id ?? null,
      linkedAnalysisStartedAt: linkedDetail?.run.startedAt ?? null,
      thresholdsVersion: linkedDetail?.run.thresholdsVersion ?? null,
    },
    executiveSummary,
    gscPerformance,
    ga4Performance,
    topPages: pagesRes.rows.map((r) => ({
      normalizedPath: r.normalizedPath,
      gscUrl: r.gscUrl,
      ga4LandingPage: r.ga4LandingPage,
      gsc: r.gsc,
      ga4: r.ga4,
    })),
    topQueries: queriesRes.rows.map((r) => ({
      query: r.query,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position,
    })),
    countriesAndDevices: {
      gscCountries: countriesRes.gscCountries.slice(0, 15),
      ga4Countries: countriesRes.ga4Countries.slice(0, 15),
      devices: devicesRes.rows,
    },
    findingsAndRecommendations,
    dataLimitations: combinedLimitations,
  };

  const title =
    input.title?.trim() ||
    `${access.project.name} SEO Report (${overview.ranges.current.from} to ${overview.ranges.current.to})`;

  const created = await client.$transaction(async (tx) => {
    const report = await tx.report.create({
      data: {
        workspaceId: access.workspace.id,
        projectId: access.project.id,
        createdByUserId: userId,
        analysisRunId: linkedDetail?.run.id ?? null,
        title: title.slice(0, 255),
        preset: overview.ranges.preset,
        dateFrom: parseIsoDateStrict(overview.ranges.current.from),
        dateTo: parseIsoDateStrict(overview.ranges.current.to),
        compareMode: overview.ranges.compareMode,
        compareFrom: parseIsoDateStrict(overview.ranges.previous.from),
        compareTo: parseIsoDateStrict(overview.ranges.previous.to),
        includedSections: includedSections as unknown as Prisma.InputJsonValue,
        snapshotData: snapshotData as unknown as Prisma.InputJsonValue,
        status: "COMPLETED",
      },
      include: {
        createdBy: { select: { id: true, name: true, email: true } },
        analysisRun: {
          select: {
            id: true,
            preset: true,
            dateFrom: true,
            dateTo: true,
            findingsCount: true,
          },
        },
      },
    });

    await writeAuditLog(
      {
        workspaceId: access.workspace.id,
        userId,
        action: "report.generated",
        entityType: "report",
        entityId: report.id,
        ipAddress: input.ipAddress ?? null,
        metadata: {
          projectId: access.project.id,
          preset: overview.ranges.preset,
          compareMode: overview.ranges.compareMode,
          analysisRunId: linkedDetail?.run.id ?? null,
        },
      },
      tx as unknown as PrismaClient
    );

    return report;
  });

  logger.info("report_generated", {
    reportId: created.id,
    projectId: access.project.id,
    workspaceId: access.workspace.id,
    analysisRunId: linkedDetail?.run.id ?? null,
  });

  return serializeReportDetail(created);
}

function serializeReportDetail(report: {
  id: string;
  workspaceId: string;
  projectId: string;
  title: string;
  preset: string;
  dateFrom: Date;
  dateTo: Date;
  compareMode: string;
  compareFrom: Date;
  compareTo: Date;
  includedSections: unknown;
  snapshotData: unknown;
  status: string;
  createdAt: Date;
  analysisRunId: string | null;
  createdBy: { id: string; name: string | null; email: string };
  analysisRun: {
    id: string;
    preset: string;
    dateFrom: Date;
    dateTo: Date;
    findingsCount: number;
  } | null;
}) {
  return {
    report: {
      id: report.id,
      workspaceId: report.workspaceId,
      projectId: report.projectId,
      analysisRunId: report.analysisRunId,
      title: report.title,
      preset: report.preset,
      dateFrom: report.dateFrom.toISOString().slice(0, 10),
      dateTo: report.dateTo.toISOString().slice(0, 10),
      compareMode: report.compareMode,
      compareFrom: report.compareFrom.toISOString().slice(0, 10),
      compareTo: report.compareTo.toISOString().slice(0, 10),
      includedSections: {
        ...DEFAULT_REPORT_SECTIONS,
        ...((report.includedSections as Partial<ReportSectionsConfig>) ?? {}),
      },
      snapshotData: report.snapshotData as ReportSnapshotData,
      status: report.status,
      createdAt: report.createdAt.toISOString(),
      createdBy: report.createdBy,
      analysisRun: report.analysisRun
        ? {
            id: report.analysisRun.id,
            preset: report.analysisRun.preset,
            dateFrom: report.analysisRun.dateFrom.toISOString().slice(0, 10),
            dateTo: report.analysisRun.dateTo.toISOString().slice(0, 10),
            findingsCount: report.analysisRun.findingsCount,
          }
        : null,
    },
  };
}

export async function listProjectReports(
  userId: string,
  projectId: string,
  limit = 25,
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limit)));

  const reports = await client.report.findMany({
    where: {
      workspaceId: access.workspace.id,
      projectId,
    },
    orderBy: { createdAt: "desc" },
    take: safeLimit,
    select: {
      id: true,
      title: true,
      preset: true,
      dateFrom: true,
      dateTo: true,
      compareMode: true,
      compareFrom: true,
      compareTo: true,
      status: true,
      analysisRunId: true,
      includedSections: true,
      createdAt: true,
      createdBy: { select: { id: true, name: true, email: true } },
      analysisRun: {
        select: {
          id: true,
          preset: true,
          dateFrom: true,
          dateTo: true,
          findingsCount: true,
        },
      },
    },
  });

  return {
    project: {
      id: access.project.id,
      name: access.project.name,
      websiteDomain: access.project.websiteDomain,
    },
    reports: reports.map((r) => ({
      id: r.id,
      title: r.title,
      preset: r.preset,
      dateFrom: r.dateFrom.toISOString().slice(0, 10),
      dateTo: r.dateTo.toISOString().slice(0, 10),
      compareMode: r.compareMode,
      compareFrom: r.compareFrom.toISOString().slice(0, 10),
      compareTo: r.compareTo.toISOString().slice(0, 10),
      status: r.status,
      analysisRunId: r.analysisRunId,
      includedSections: {
        ...DEFAULT_REPORT_SECTIONS,
        ...((r.includedSections as Partial<ReportSectionsConfig>) ?? {}),
      },
      createdAt: r.createdAt.toISOString(),
      createdBy: r.createdBy,
      analysisRun: r.analysisRun
        ? {
            id: r.analysisRun.id,
            preset: r.analysisRun.preset,
            dateFrom: r.analysisRun.dateFrom.toISOString().slice(0, 10),
            dateTo: r.analysisRun.dateTo.toISOString().slice(0, 10),
            findingsCount: r.analysisRun.findingsCount,
          }
        : null,
    })),
  };
}

export async function getProjectReportDetail(
  userId: string,
  projectId: string,
  reportId: string,
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);

  const report = await client.report.findFirst({
    where: {
      id: reportId,
      projectId,
      workspaceId: access.workspace.id,
    },
    include: {
      createdBy: { select: { id: true, name: true, email: true } },
      analysisRun: {
        select: {
          id: true,
          preset: true,
          dateFrom: true,
          dateTo: true,
          findingsCount: true,
        },
      },
    },
  });

  if (!report) {
    throw new AuthError("REPORT_NOT_FOUND", "Report not found", 404);
  }

  return serializeReportDetail(report);
}

export async function deleteProjectReport(
  userId: string,
  projectId: string,
  reportId: string,
  ipAddress?: string | null,
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);

  const existing = await client.report.findFirst({
    where: {
      id: reportId,
      projectId,
      workspaceId: access.workspace.id,
    },
    select: { id: true, title: true },
  });

  if (!existing) {
    throw new AuthError("REPORT_NOT_FOUND", "Report not found", 404);
  }

  await client.$transaction(async (tx) => {
    await tx.report.delete({ where: { id: existing.id } });
    await writeAuditLog(
      {
        workspaceId: access.workspace.id,
        userId,
        action: "report.deleted",
        entityType: "report",
        entityId: existing.id,
        ipAddress: ipAddress ?? null,
        metadata: { projectId, title: existing.title },
      },
      tx as unknown as PrismaClient
    );
  });

  return { deleted: true, id: existing.id };
}
