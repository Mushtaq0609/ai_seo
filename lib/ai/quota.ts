import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getActiveAiConfig, type AiProvider } from "@/lib/env";
import {
  getAiMonthlyUsageCount,
  getEffectiveWorkspacePlan,
} from "@/lib/services/usage-service";

export interface WorkspaceAiQuotaStatus {
  planCode: string;
  planName: string;
  usedThisMonth: number;
  maxAiRunsPerMonth: number;
  remaining: number;
  aiProvider: AiProvider;
  aiConfigured: boolean;
  defaultModel: string;
}

export async function getWorkspaceAiQuotaStatus(
  workspaceId: string,
  client: PrismaClient = prisma,
  now: Date = new Date()
): Promise<WorkspaceAiQuotaStatus> {
  const [effective, usedThisMonth] = await Promise.all([
    getEffectiveWorkspacePlan(workspaceId, client, now),
    getAiMonthlyUsageCount(workspaceId, client, now),
  ]);

  const maxAiRunsPerMonth = effective.limits.maxAiRunsPerMonth;
  const activeAi = getActiveAiConfig();

  return {
    planCode: effective.effectivePlanCode,
    planName: effective.effectivePlanName,
    usedThisMonth,
    maxAiRunsPerMonth,
    remaining: Math.max(0, maxAiRunsPerMonth - usedThisMonth),
    aiProvider: activeAi.provider,
    aiConfigured: activeAi.configured,
    defaultModel: activeAi.model,
  };
}
