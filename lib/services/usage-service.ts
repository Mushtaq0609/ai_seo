import type {
  BillingProviderType,
  PrismaClient,
  SubscriptionStatus,
} from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireWorkspaceMember } from "@/lib/rbac";

export type PlanLimitKey =
  | "maxProjects"
  | "maxMembers"
  | "maxHistoryDays"
  | "maxSyncJobsPerMonth"
  | "maxAnalysisRunsPerMonth"
  | "maxAiRunsPerMonth"
  | "maxReportsPerMonth"
  | "allowPreviousYearComparison";

export interface PlanLimits {
  maxWorkspaces: number;
  maxProjects: number;
  maxMembers: number;
  maxHistoryDays: number;
  maxSyncJobsPerMonth: number;
  maxAnalysisRunsPerMonth: number;
  maxAiRunsPerMonth: number;
  maxReportsPerMonth: number;
  allowPreviousYearComparison: boolean;
  dailyCronSyncEnabled: boolean;
}

export const FREE_FALLBACK_LIMITS: PlanLimits = {
  maxWorkspaces: 1,
  maxProjects: 1,
  maxMembers: 1,
  maxHistoryDays: 28,
  maxSyncJobsPerMonth: 8,
  maxAnalysisRunsPerMonth: 4,
  maxAiRunsPerMonth: 2,
  maxReportsPerMonth: 1,
  allowPreviousYearComparison: false,
  dailyCronSyncEnabled: false,
};

export class PlanLimitError extends Error {
  public readonly code = "PLAN_LIMIT_REACHED" as const;

  constructor(
    public readonly limitKey: PlanLimitKey,
    public readonly current: number,
    public readonly limit: number,
    public readonly currentPlan: string,
    message: string,
    public readonly status: number = 403
  ) {
    super(message);
    this.name = "PlanLimitError";
  }
}

export function parsePlanLimits(raw: unknown): PlanLimits {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const num = (primary: unknown, fallbackKey: unknown, def: number): number => {
    if (typeof primary === "number" && Number.isFinite(primary)) {
      return Math.max(0, Math.floor(primary));
    }
    if (typeof fallbackKey === "number" && Number.isFinite(fallbackKey)) {
      return Math.max(0, Math.floor(fallbackKey));
    }
    return def;
  };

  return {
    maxWorkspaces: num(obj.maxWorkspaces, undefined, FREE_FALLBACK_LIMITS.maxWorkspaces),
    maxProjects: num(
      obj.maxProjects,
      obj.maxProjectsPerWorkspace,
      FREE_FALLBACK_LIMITS.maxProjects
    ),
    maxMembers: num(
      obj.maxMembers,
      obj.maxMembersPerWorkspace,
      FREE_FALLBACK_LIMITS.maxMembers
    ),
    maxHistoryDays: num(
      obj.maxHistoryDays,
      obj.maxSyncDays,
      FREE_FALLBACK_LIMITS.maxHistoryDays
    ),
    maxSyncJobsPerMonth: num(
      obj.maxSyncJobsPerMonth,
      undefined,
      FREE_FALLBACK_LIMITS.maxSyncJobsPerMonth
    ),
    maxAnalysisRunsPerMonth: num(
      obj.maxAnalysisRunsPerMonth,
      undefined,
      FREE_FALLBACK_LIMITS.maxAnalysisRunsPerMonth
    ),
    maxAiRunsPerMonth: num(
      obj.maxAiRunsPerMonth,
      undefined,
      FREE_FALLBACK_LIMITS.maxAiRunsPerMonth
    ),
    maxReportsPerMonth: num(
      obj.maxReportsPerMonth,
      undefined,
      FREE_FALLBACK_LIMITS.maxReportsPerMonth
    ),
    allowPreviousYearComparison:
      typeof obj.allowPreviousYearComparison === "boolean"
        ? obj.allowPreviousYearComparison
        : FREE_FALLBACK_LIMITS.allowPreviousYearComparison,
    dailyCronSyncEnabled:
      typeof obj.dailyCronSyncEnabled === "boolean"
        ? obj.dailyCronSyncEnabled
        : FREE_FALLBACK_LIMITS.dailyCronSyncEnabled,
  };
}

export function getPeriodKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function getUtcMonthBounds(now: Date = new Date()): {
  periodKey: string;
  start: Date;
  end: Date;
} {
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
  );
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0)
  );
  return {
    periodKey: getPeriodKey(now),
    start,
    end,
  };
}

export async function provisionFreeSubscriptionForWorkspace(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  const freePlan = await client.plan.findUnique({ where: { code: "free" } });
  if (!freePlan) return null;

  const { start, end } = getUtcMonthBounds(now);
  return client.workspaceSubscription.upsert({
    where: { workspaceId },
    update: {},
    create: {
      workspaceId,
      planId: freePlan.id,
      status: "ACTIVE",
      provider: "NONE",
      currentPeriodStart: start,
      currentPeriodEnd: end,
      cancelAtPeriodEnd: false,
    },
    include: { plan: true },
  });
}

export interface EffectiveWorkspacePlan {
  workspaceId: string;
  effectivePlanCode: string;
  effectivePlanName: string;
  effectiveDescription: string | null;
  monthlyPriceCents: number;
  currency: string;
  limits: PlanLimits;
  subscriptionStatus: SubscriptionStatus;
  provider: BillingProviderType;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  subscribedPlanCode: string;
  subscribedPlanName: string;
  isFallbackToFree: boolean;
}

const ACTIVE_SUBSCRIPTION_STATUSES = new Set<SubscriptionStatus>([
  "ACTIVE",
  "TRIALING",
]);

export async function getEffectiveWorkspacePlan(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
): Promise<EffectiveWorkspacePlan> {
  const [workspace, freePlan] = await Promise.all([
    client.workspace.findUnique({
      where: { id: workspaceId },
      include: {
        plan: true,
        subscription: {
          include: { plan: true },
        },
      },
    }),
    client.plan.findUnique({ where: { code: "free" } }),
  ]);

  let subscription = workspace?.subscription ?? null;
  if (!subscription && workspace) {
    subscription = await provisionFreeSubscriptionForWorkspace(
      workspace.id,
      client,
      now
    );
  }

  const { start, end } = getUtcMonthBounds(now);
  const subscribedPlan = subscription?.plan ?? workspace?.plan ?? freePlan;
  const subStatus: SubscriptionStatus = subscription?.status ?? "ACTIVE";

  const isPaidPlan = Boolean(subscribedPlan && subscribedPlan.code !== "free");
  const statusDisallowed = !ACTIVE_SUBSCRIPTION_STATUSES.has(subStatus);
  const periodExpired =
    Boolean(subscription) &&
    subscription!.currentPeriodEnd.getTime() <= now.getTime() &&
    subscription!.cancelAtPeriodEnd;

  const shouldFallbackToFree =
    !subscribedPlan || (isPaidPlan && (statusDisallowed || periodExpired));

  const effectivePlan = shouldFallbackToFree
    ? freePlan ?? subscribedPlan
    : subscribedPlan;

  return {
    workspaceId,
    effectivePlanCode: effectivePlan?.code ?? "free",
    effectivePlanName: effectivePlan?.name ?? "Free",
    effectiveDescription: effectivePlan?.description ?? null,
    monthlyPriceCents: effectivePlan?.monthlyPriceCents ?? 0,
    currency: effectivePlan?.currency ?? "USD",
    limits: effectivePlan ? parsePlanLimits(effectivePlan.limits) : FREE_FALLBACK_LIMITS,
    subscriptionStatus: subStatus,
    provider: subscription?.provider ?? "NONE",
    currentPeriodStart: subscription?.currentPeriodStart ?? start,
    currentPeriodEnd: subscription?.currentPeriodEnd ?? end,
    cancelAtPeriodEnd: subscription?.cancelAtPeriodEnd ?? false,
    subscribedPlanCode: subscribedPlan?.code ?? "free",
    subscribedPlanName: subscribedPlan?.name ?? "Free",
    isFallbackToFree: Boolean(shouldFallbackToFree && isPaidPlan),
  };
}

export async function getOrCreateMonthlyUsage(
  workspaceId: string,
  periodKey: string,
  client: PrismaClient = prisma
) {
  return client.monthlyUsage.upsert({
    where: {
      workspaceId_periodKey: {
        workspaceId,
        periodKey,
      },
    },
    update: {},
    create: {
      workspaceId,
      periodKey,
    },
  });
}

async function consumeMonthlyQuota(params: {
  workspaceId: string;
  field: "syncJobsCount" | "analysisRunsCount" | "aiRunsCount" | "reportsCount";
  limitKey: PlanLimitKey;
  limit: number;
  planName: string;
  label: string;
  client: PrismaClient;
  now?: Date;
}) {
  const periodKey = getPeriodKey(params.now);
  const row = await getOrCreateMonthlyUsage(
    params.workspaceId,
    periodKey,
    params.client
  );

  const currentVal = row[params.field];
  if (currentVal >= params.limit) {
    throw new PlanLimitError(
      params.limitKey,
      currentVal,
      params.limit,
      params.planName,
      `${params.label} limit reached (${currentVal}/${params.limit} this month on the ${params.planName} plan). Upgrade in Billing to increase your allowance.`
    );
  }

  const updated = await params.client.monthlyUsage.updateMany({
    where: {
      workspaceId: params.workspaceId,
      periodKey,
      [params.field]: { lt: params.limit },
    },
    data: {
      [params.field]: { increment: 1 },
    },
  });

  if (updated.count === 0) {
    const refreshed = await getOrCreateMonthlyUsage(
      params.workspaceId,
      periodKey,
      params.client
    );
    throw new PlanLimitError(
      params.limitKey,
      refreshed[params.field],
      params.limit,
      params.planName,
      `${params.label} limit reached (${refreshed[params.field]}/${params.limit} this month on the ${params.planName} plan). Upgrade in Billing to increase your allowance.`
    );
  }
}

export async function enforceProjectCreationLimit(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  const [effective, projectCount] = await Promise.all([
    getEffectiveWorkspacePlan(workspaceId, client, now),
    client.project.count({ where: { workspaceId } }),
  ]);

  if (projectCount >= effective.limits.maxProjects) {
    throw new PlanLimitError(
      "maxProjects",
      projectCount,
      effective.limits.maxProjects,
      effective.effectivePlanName,
      `Project limit reached (${projectCount}/${effective.limits.maxProjects} on the ${effective.effectivePlanName} plan). Upgrade in Billing to add more website projects.`
    );
  }
  return effective;
}

export async function enforceWorkspaceMemberLimit(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  const [effective, memberCount] = await Promise.all([
    getEffectiveWorkspacePlan(workspaceId, client, now),
    client.workspaceMember.count({ where: { workspaceId } }),
  ]);

  if (memberCount >= effective.limits.maxMembers) {
    throw new PlanLimitError(
      "maxMembers",
      memberCount,
      effective.limits.maxMembers,
      effective.effectivePlanName,
      `Team member limit reached (${memberCount}/${effective.limits.maxMembers} on the ${effective.effectivePlanName} plan). Upgrade in Billing to add more members.`
    );
  }
  return effective;
}

export async function enforceAndConsumeSyncUsage(
  workspaceId: string,
  requestedDays: number,
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  const effective = await getEffectiveWorkspacePlan(workspaceId, client, now);
  if (requestedDays > effective.limits.maxHistoryDays) {
    throw new PlanLimitError(
      "maxHistoryDays",
      requestedDays,
      effective.limits.maxHistoryDays,
      effective.effectivePlanName,
      `Sync history window (${requestedDays} days) exceeds your ${effective.effectivePlanName} plan limit of ${effective.limits.maxHistoryDays} days. Upgrade in Billing for deeper historical syncs.`
    );
  }

  await consumeMonthlyQuota({
    workspaceId,
    field: "syncJobsCount",
    limitKey: "maxSyncJobsPerMonth",
    limit: effective.limits.maxSyncJobsPerMonth,
    planName: effective.effectivePlanName,
    label: "Monthly Google sync job",
    client,
    now,
  });

  return effective;
}

export async function enforceAndConsumeAnalysisUsage(
  workspaceId: string,
  compareMode: "previous_period" | "previous_year",
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  const effective = await getEffectiveWorkspacePlan(workspaceId, client, now);

  if (
    compareMode === "previous_year" &&
    !effective.limits.allowPreviousYearComparison
  ) {
    throw new PlanLimitError(
      "allowPreviousYearComparison",
      1,
      0,
      effective.effectivePlanName,
      `Year-over-year (previous_year) analysis comparison is not available on the ${effective.effectivePlanName} plan. Upgrade to Pro or Agency to unlock YoY comparisons.`
    );
  }

  await consumeMonthlyQuota({
    workspaceId,
    field: "analysisRunsCount",
    limitKey: "maxAnalysisRunsPerMonth",
    limit: effective.limits.maxAnalysisRunsPerMonth,
    planName: effective.effectivePlanName,
    label: "Monthly SEO analysis run",
    client,
    now,
  });

  return effective;
}

export async function enforceAndConsumeReportUsage(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  const effective = await getEffectiveWorkspacePlan(workspaceId, client, now);

  await consumeMonthlyQuota({
    workspaceId,
    field: "reportsCount",
    limitKey: "maxReportsPerMonth",
    limit: effective.limits.maxReportsPerMonth,
    planName: effective.effectivePlanName,
    label: "Monthly SEO report",
    client,
    now,
  });

  return effective;
}

export async function getAiMonthlyUsageCount(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
): Promise<number> {
  const { periodKey, start, end } = getUtcMonthBounds(now);
  const [monthlyRow, logCount] = await Promise.all([
    client.monthlyUsage.findUnique({
      where: { workspaceId_periodKey: { workspaceId, periodKey } },
      select: { aiRunsCount: true },
    }),
    client.aiUsageLog.count({
      where: {
        workspaceId,
        cacheHit: false,
        status: "SUCCESS",
        createdAt: { gte: start, lt: end },
      },
    }),
  ]);

  return Math.max(monthlyRow?.aiRunsCount ?? 0, logCount);
}

export async function incrementAiMonthlyUsage(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
): Promise<void> {
  const periodKey = getPeriodKey(now);
  await client.monthlyUsage.upsert({
    where: {
      workspaceId_periodKey: {
        workspaceId,
        periodKey,
      },
    },
    update: {
      aiRunsCount: { increment: 1 },
    },
    create: {
      workspaceId,
      periodKey,
      aiRunsCount: 1,
    },
  });
}

export async function getWorkspaceUsageSummary(
  userId: string,
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
) {
  await requireWorkspaceMember(userId, workspaceId, "MEMBER", client);

  const { periodKey, start, end } = getUtcMonthBounds(now);

  const [workspace, effective, monthlyUsage, projectCount, memberCount, aiLogCount] =
    await Promise.all([
      client.workspace.findUniqueOrThrow({
        where: { id: workspaceId },
        select: { id: true, name: true, slug: true },
      }),
      getEffectiveWorkspacePlan(workspaceId, client, now),
      getOrCreateMonthlyUsage(workspaceId, periodKey, client),
      client.project.count({ where: { workspaceId } }),
      client.workspaceMember.count({ where: { workspaceId } }),
      client.aiUsageLog.count({
        where: {
          workspaceId,
          cacheHit: false,
          status: "SUCCESS",
          createdAt: { gte: start, lt: end },
        },
      }),
    ]);

  const aiRunsThisMonth = Math.max(monthlyUsage.aiRunsCount, aiLogCount);

  return {
    workspace,
    subscription: {
      status: effective.subscriptionStatus,
      provider: effective.provider,
      currentPeriodStart: effective.currentPeriodStart.toISOString(),
      currentPeriodEnd: effective.currentPeriodEnd.toISOString(),
      cancelAtPeriodEnd: effective.cancelAtPeriodEnd,
      subscribedPlanCode: effective.subscribedPlanCode,
      subscribedPlanName: effective.subscribedPlanName,
      isFallbackToFree: effective.isFallbackToFree,
    },
    effectivePlan: {
      code: effective.effectivePlanCode,
      name: effective.effectivePlanName,
      description: effective.effectiveDescription,
      monthlyPriceCents: effective.monthlyPriceCents,
      currency: effective.currency,
      limits: effective.limits,
    },
    periodKey,
    resetsAt: end.toISOString(),
    usage: {
      projects: projectCount,
      members: memberCount,
      syncJobsThisMonth: monthlyUsage.syncJobsCount,
      analysisRunsThisMonth: monthlyUsage.analysisRunsCount,
      aiRunsThisMonth,
      reportsThisMonth: monthlyUsage.reportsCount,
    },
  };
}

export async function listPublicPlans(client: PrismaClient = prisma) {
  const plans = await client.plan.findMany({
    where: { isActive: true, isPublic: true },
    orderBy: { monthlyPriceCents: "asc" },
  });

  return plans.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    monthlyPriceCents: p.monthlyPriceCents,
    currency: p.currency,
    limits: parsePlanLimits(p.limits),
  }));
}
