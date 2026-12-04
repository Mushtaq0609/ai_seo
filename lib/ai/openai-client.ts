import {
  postJsonWithTimeoutAndRetry,
  validateStructuredContentJson,
} from "@/lib/ai/client-shared";
import { AiClientError } from "@/lib/ai/errors";
import {
  buildAiPromptMessages,
  type SanitizedAiRunInput,
} from "@/lib/ai/prompts";
import {
  OPENAI_RUN_INTERPRETATION_JSON_SCHEMA,
  type AiRunInterpretationPayload,
} from "@/lib/ai/schemas";
import { getOpenAiConfig } from "@/lib/env";

export class OpenAiClientError extends AiClientError {}

interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

const MODEL_PRICING: Record<string, ModelPricing> = {
  "gpt-4o-mini": { inputPerMillionUsd: 0.15, outputPerMillionUsd: 0.6 },
  "gpt-4o": { inputPerMillionUsd: 2.5, outputPerMillionUsd: 10.0 },
  "gpt-4.1-mini": { inputPerMillionUsd: 0.4, outputPerMillionUsd: 1.6 },
  "gpt-4.1-nano": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
};

export function estimateOpenAiCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const pricing = MODEL_PRICING[model] ?? MODEL_PRICING["gpt-4o-mini"]!;
  const cost =
    (Math.max(0, promptTokens) / 1_000_000) * pricing.inputPerMillionUsd +
    (Math.max(0, completionTokens) / 1_000_000) * pricing.outputPerMillionUsd;
  return Number(cost.toFixed(6));
}

export interface OpenAiInterpretationResult {
  model: string;
  interpretation: AiRunInterpretationPayload;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
}

export async function requestOpenAiRunInterpretation(params: {
  sanitizedInput: SanitizedAiRunInput;
  submittedFindingIds: string[];
  apiKey?: string | null;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
}): Promise<OpenAiInterpretationResult> {
  const envCfg = getOpenAiConfig();
  const apiKey = params.apiKey !== undefined ? params.apiKey : envCfg.apiKey;
  const model = params.model ?? envCfg.model;

  if (!apiKey) {
    throw new OpenAiClientError(
      "OPENAI_NOT_CONFIGURED",
      "OPENAI_API_KEY is not configured on the server. Deterministic Phase 5 findings remain fully available.",
      503,
      false
    );
  }

  const messages = buildAiPromptMessages(params.sanitizedInput);
  const requestBody = JSON.stringify({
    model,
    temperature: 0.2,
    messages,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "seo_run_interpretation",
        strict: true,
        schema: OPENAI_RUN_INTERPRETATION_JSON_SCHEMA,
      },
    },
  });

  const rawJson = (await postJsonWithTimeoutAndRetry({
    providerLabel: "OpenAI",
    model,
    url: "https://api.openai.com/v1/chat/completions",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: requestBody,
    timeoutMs: params.timeoutMs,
    maxRetries: params.maxRetries,
    fetchFn: params.fetchFn,
    timeoutCode: "OPENAI_TIMEOUT",
    httpCode: "OPENAI_HTTP_ERROR",
  })) as {
    model?: string;
    choices?: Array<{
      message?: { content?: string | null; refusal?: string | null };
    }>;
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      total_tokens?: number;
    };
  };

  const message = rawJson.choices?.[0]?.message;
  if (message?.refusal) {
    throw new OpenAiClientError(
      "OPENAI_INVALID_OUTPUT",
      `OpenAI refused request: ${message.refusal.slice(0, 200)}`,
      502,
      false
    );
  }

  const interpretation = validateStructuredContentJson({
    providerLabel: "OpenAI",
    content: message?.content,
    submittedFindingIds: params.submittedFindingIds,
    invalidCode: "OPENAI_INVALID_OUTPUT",
  });

  const promptTokens = Math.max(0, Math.round(rawJson.usage?.prompt_tokens ?? 0));
  const completionTokens = Math.max(
    0,
    Math.round(rawJson.usage?.completion_tokens ?? 0)
  );
  const totalTokens = Math.max(
    promptTokens + completionTokens,
    Math.round(rawJson.usage?.total_tokens ?? 0)
  );
  const resolvedModel = rawJson.model || model;

  return {
    model: resolvedModel,
    interpretation,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateOpenAiCostUsd(
        resolvedModel,
        promptTokens,
        completionTokens
      ),
    },
  };
}
