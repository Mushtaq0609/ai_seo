import type { Prisma, PrismaClient } from "@prisma/client";
import { AuthError } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit";
import { requestGeminiRunInterpretation } from "@/lib/ai/gemini-client";
import { requestOpenAiRunInterpretation } from "@/lib/ai/openai-client";
import {
  computeAiInputHash,
  PROMPT_VERSION,
  selectAndSanitizeRunForAi,
} from "@/lib/ai/prompts";
import { prisma } from "@/lib/db";
import {
  getAiProvider,
  getGeminiConfig,
  getOpenAiConfig,
  type AiProvider,
} from "@/lib/env";
import { logger } from "@/lib/logger";
import {
  getWorkspaceAiQuotaStatus,
  type WorkspaceAiQuotaStatus,
} from "@/lib/ai/quota";
import { requireProjectAccess } from "@/lib/rbac";
import { getAnalysisRunDetail } from "@/lib/services/analysis-service";
import { incrementAiMonthlyUsage } from "@/lib/services/usage-service";

export { getWorkspaceAiQuotaStatus, type WorkspaceAiQuotaStatus };

export interface InterpretRunOptions {
  forceRefresh?: boolean;
  providerOverride?: AiProvider;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  apiKeyOverride?: string | null;
  modelOverride?: string;
  ipAddress?: string | null;
  now?: Date;
}

export async function interpretAnalysisRun(
  userId: string,
  projectId: string,
  runId: string,
  options: InterpretRunOptions = {},
  client: PrismaClient = prisma
) {
  const access = await requireProjectAccess(userId, projectId, "MEMBER", client);

  const run = await client.analysisRun.findFirst({
    where: {
      id: runId,
      projectId,
      workspaceId: access.workspace.id,
    },
    include: {
      findings: true,
      aiSummary: true,
    },
  });

  if (!run) {
    throw new AuthError("ANALYSIS_RUN_NOT_FOUND", "Analysis run not found", 404);
  }

  if (run.status !== "COMPLETED") {
    throw new AuthError(
      "ANALYSIS_RUN_NOT_READY",
      "Only completed analysis runs can be interpreted",
      409
    );
  }

  const { sanitizedInput, selectedFindingIds } = selectAndSanitizeRunForAi({
    project: {
      websiteDomain: access.project.websiteDomain,
      websiteUrl: access.project.websiteUrl,
      country: access.project.country,
      timezone: access.project.timezone,
    },
    run: {
      preset: run.preset,
      dateFrom: run.dateFrom.toISOString().slice(0, 10),
      dateTo: run.dateTo.toISOString().slice(0, 10),
      compareMode: run.compareMode,
      compareFrom: run.compareFrom.toISOString().slice(0, 10),
      compareTo: run.compareTo.toISOString().slice(0, 10),
      dataQualitySnapshot: run.dataQualitySnapshot,
    },
    findings: run.findings.map((f) => ({
      id: f.id,
      ruleId: f.ruleId,
      category: f.category,
      severity: f.severity,
      confidence: f.confidence,
      title: f.title,
      measuredFact: f.measuredFact,
      calculatedObservation: f.calculatedObservation,
      diagnosticHypothesis: f.diagnosticHypothesis,
      affectedUrl: f.affectedUrl,
      affectedQuery: f.affectedQuery,
      relatedEntities: f.relatedEntities,
      evidence: f.evidence,
      dataLimitations: f.dataLimitations,
    })),
  });

  const provider: AiProvider = options.providerOverride ?? getAiProvider();
  const model =
    options.modelOverride ??
    (provider === "openai" ? getOpenAiConfig().model : getGeminiConfig().model);
  const inputHash = computeAiInputHash(`${provider}:${model}`, sanitizedInput);

  // Selective AI scope: skip paid AI call if there are zero actionable findings
  if (selectedFindingIds.length === 0) {
    const emptySummaryText =
      run.findings.length === 0
        ? "No deterministic SEO issues or opportunities exceeded significance thresholds in this date window."
        : `This analysis run recorded ${run.findings.length} informational (INFO) observation(s) and zero CRITICAL/HIGH/MEDIUM/LOW issues. AI interpretation is reserved for actionable findings to conserve workspace quota.`;

    await client.aiRunSummary.upsert({
      where: { analysisRunId: run.id },
      update: {
        model: "deterministic-no-ai",
        promptVersion: PROMPT_VERSION,
        inputHash,
        executiveSummary: emptySummaryText,
        priorityThemes: [] as unknown as Prisma.InputJsonValue,
        dataCaveats:
          "No external AI request was sent because zero CRITICAL/HIGH/MEDIUM/LOW findings were present.",
        status: "COMPLETED",
        errorMessage: null,
      },
      create: {
        analysisRunId: run.id,
        workspaceId: access.workspace.id,
        projectId,
        model: "deterministic-no-ai",
        promptVersion: PROMPT_VERSION,
        inputHash,
        executiveSummary: emptySummaryText,
        priorityThemes: [] as unknown as Prisma.InputJsonValue,
        dataCaveats:
          "No external AI request was sent because zero CRITICAL/HIGH/MEDIUM/LOW findings were present.",
        status: "COMPLETED",
      },
    });

    const detail = await getAnalysisRunDetail(userId, projectId, run.id, {}, client);
    return {
      ...detail,
      interpretationMeta: {
        cacheHit: false,
        skippedAiCall: true,
        model: "deterministic-no-ai",
        promptVersion: PROMPT_VERSION,
      },
    };
  }

  // Deduplication / Cache lookup
  if (!options.forceRefresh && run.aiSummary?.status === "COMPLETED") {
    const summaryMatches =
      run.aiSummary.inputHash === inputHash &&
      run.aiSummary.promptVersion === PROMPT_VERSION;

    if (summaryMatches) {
      const existingInterpretationsCount =
        await client.aiFindingInterpretation.count({
          where: {
            analysisRunId: run.id,
            seoFindingId: { in: selectedFindingIds },
            inputHash,
          },
        });

      if (existingInterpretationsCount === selectedFindingIds.length) {
        await client.aiUsageLog.create({
          data: {
            workspaceId: access.workspace.id,
            projectId,
            analysisRunId: run.id,
            model: run.aiSummary.model,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
            estimatedCostUsd: 0,
            cacheHit: true,
            status: "SUCCESS",
          },
        });

        const detail = await getAnalysisRunDetail(
          userId,
          projectId,
          run.id,
          {},
          client
        );
        return {
          ...detail,
          interpretationMeta: {
            cacheHit: true,
            skippedAiCall: false,
            model: run.aiSummary.model,
            promptVersion: run.aiSummary.promptVersion,
          },
        };
      }
    }
  }

  // Enforce monthly workspace AI allowance before billing OpenAI
  const quota = await getWorkspaceAiQuotaStatus(
    access.workspace.id,
    client,
    options.now
  );
  if (quota.usedThisMonth >= quota.maxAiRunsPerMonth) {
    throw new AuthError(
      "AI_PLAN_LIMIT_REACHED",
      `Monthly AI interpretation limit reached (${quota.usedThisMonth}/${quota.maxAiRunsPerMonth} on ${quota.planName} plan). Deterministic findings remain fully accessible.`,
      429
    );
  }

  try {
    const aiResult =
      provider === "openai"
        ? await requestOpenAiRunInterpretation({
            sanitizedInput,
            submittedFindingIds: selectedFindingIds,
            apiKey: options.apiKeyOverride,
            model,
            timeoutMs: options.timeoutMs,
            maxRetries: options.maxRetries,
            fetchFn: options.fetchFn,
          })
        : await requestGeminiRunInterpretation({
            sanitizedInput,
            submittedFindingIds: selectedFindingIds,
            apiKey: options.apiKeyOverride,
            model,
            timeoutMs: options.timeoutMs,
            maxRetries: options.maxRetries,
            fetchFn: options.fetchFn,
          });

    await client.$transaction(
      async (tx) => {
        await tx.aiRunSummary.upsert({
          where: { analysisRunId: run.id },
          update: {
            model: aiResult.model,
            promptVersion: PROMPT_VERSION,
            inputHash,
            executiveSummary: aiResult.interpretation.executiveSummary,
            priorityThemes: aiResult.interpretation
              .priorityThemes as unknown as Prisma.InputJsonValue,
            dataCaveats: aiResult.interpretation.dataCaveats,
            status: "COMPLETED",
            errorMessage: null,
          },
          create: {
            analysisRunId: run.id,
            workspaceId: access.workspace.id,
            projectId,
            model: aiResult.model,
            promptVersion: PROMPT_VERSION,
            inputHash,
            executiveSummary: aiResult.interpretation.executiveSummary,
            priorityThemes: aiResult.interpretation
              .priorityThemes as unknown as Prisma.InputJsonValue,
            dataCaveats: aiResult.interpretation.dataCaveats,
            status: "COMPLETED",
          },
        });

        for (const item of aiResult.interpretation.findingInterpretations) {
          await tx.aiFindingInterpretation.upsert({
            where: { seoFindingId: item.findingId },
            update: {
              analysisRunId: run.id,
              workspaceId: access.workspace.id,
              model: aiResult.model,
              inputHash,
              plainEnglishExplanation: item.plainEnglishExplanation,
              whyItMatters: item.whyItMatters,
              whatDataIndicates: item.whatDataIndicates,
              whatItDoesNotProve: item.whatItDoesNotProve,
              recommendedAction: item.recommendedAction,
              implementationPriority: item.implementationPriority,
              expectedDirection: item.expectedDirection,
              verificationMethod: item.verificationMethod,
              confidenceAndLimitations: item.confidenceAndLimitations,
            },
            create: {
              seoFindingId: item.findingId,
              analysisRunId: run.id,
              workspaceId: access.workspace.id,
              model: aiResult.model,
              inputHash,
              plainEnglishExplanation: item.plainEnglishExplanation,
              whyItMatters: item.whyItMatters,
              whatDataIndicates: item.whatDataIndicates,
              whatItDoesNotProve: item.whatItDoesNotProve,
              recommendedAction: item.recommendedAction,
              implementationPriority: item.implementationPriority,
              expectedDirection: item.expectedDirection,
              verificationMethod: item.verificationMethod,
              confidenceAndLimitations: item.confidenceAndLimitations,
            },
          });
        }

        await tx.aiUsageLog.create({
          data: {
            workspaceId: access.workspace.id,
            projectId,
            analysisRunId: run.id,
            model: aiResult.model,
            promptTokens: aiResult.usage.promptTokens,
            completionTokens: aiResult.usage.completionTokens,
            totalTokens: aiResult.usage.totalTokens,
            estimatedCostUsd: aiResult.usage.estimatedCostUsd,
            cacheHit: false,
            status: "SUCCESS",
          },
        });

        await incrementAiMonthlyUsage(
          access.workspace.id,
          tx as unknown as PrismaClient,
          options.now
        );

        await writeAuditLog(
          {
            workspaceId: access.workspace.id,
            userId,
            action: "analysis.ai_interpreted",
            entityType: "analysis_run",
            entityId: run.id,
            ipAddress: options.ipAddress ?? null,
            metadata: {
              projectId,
              model: aiResult.model,
              promptVersion: PROMPT_VERSION,
              interpretedFindings: selectedFindingIds.length,
              totalTokens: aiResult.usage.totalTokens,
              estimatedCostUsd: aiResult.usage.estimatedCostUsd,
            },
          },
          tx as unknown as PrismaClient
        );
      },
      { timeout: 30000, maxWait: 10000 }
    );

    logger.info("ai_interpretation_completed", {
      analysisRunId: run.id,
      projectId,
      workspaceId: access.workspace.id,
      model: aiResult.model,
      totalTokens: aiResult.usage.totalTokens,
      estimatedCostUsd: aiResult.usage.estimatedCostUsd,
    });

    const detail = await getAnalysisRunDetail(
      userId,
      projectId,
      run.id,
      {},
      client
    );
    return {
      ...detail,
      interpretationMeta: {
        cacheHit: false,
        skippedAiCall: false,
        model: aiResult.model,
        promptVersion: PROMPT_VERSION,
        usage: aiResult.usage,
      },
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message.slice(0, 500) : "AI interpretation failed";

    await client.aiUsageLog
      .create({
        data: {
          workspaceId: access.workspace.id,
          projectId,
          analysisRunId: run.id,
          model,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          estimatedCostUsd: 0,
          cacheHit: false,
          status: "FAILED",
          errorMessage,
        },
      })
      .catch(() => undefined);

    if (!run.aiSummary || run.aiSummary.status !== "COMPLETED") {
      await client.aiRunSummary
        .upsert({
          where: { analysisRunId: run.id },
          update: {
            model,
            promptVersion: PROMPT_VERSION,
            inputHash,
            executiveSummary: "",
            priorityThemes: [] as unknown as Prisma.InputJsonValue,
            dataCaveats: errorMessage,
            status: "FAILED",
            errorMessage,
          },
          create: {
            analysisRunId: run.id,
            workspaceId: access.workspace.id,
            projectId,
            model,
            promptVersion: PROMPT_VERSION,
            inputHash,
            executiveSummary: "",
            priorityThemes: [] as unknown as Prisma.InputJsonValue,
            dataCaveats: errorMessage,
            status: "FAILED",
            errorMessage,
          },
        })
        .catch(() => undefined);
    }

    logger.warn("ai_interpretation_failed", {
      analysisRunId: run.id,
      projectId,
      workspaceId: access.workspace.id,
      error: errorMessage,
    });

    throw err;
  }
}
