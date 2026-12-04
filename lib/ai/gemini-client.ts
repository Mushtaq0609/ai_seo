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
  GEMINI_RUN_INTERPRETATION_RESPONSE_SCHEMA,
  type AiRunInterpretationPayload,
} from "@/lib/ai/schemas";
import { getGeminiConfig } from "@/lib/env";

interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

const GEMINI_PRICING: Record<string, ModelPricing> = {
  "gemini-2.5-flash": { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 },
  "gemini-2.5-pro": { inputPerMillionUsd: 1.25, outputPerMillionUsd: 10.0 },
  "gemini-2.0-flash": { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4 },
};

export function estimateGeminiCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number
): number {
  const pricing = GEMINI_PRICING[model] ?? GEMINI_PRICING["gemini-2.5-flash"]!;
  const cost =
    (Math.max(0, promptTokens) / 1_000_000) * pricing.inputPerMillionUsd +
    (Math.max(0, completionTokens) / 1_000_000) * pricing.outputPerMillionUsd;
  return Number(cost.toFixed(6));
}

export interface GeminiInterpretationResult {
  model: string;
  interpretation: AiRunInterpretationPayload;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
}

export async function requestGeminiRunInterpretation(params: {
  sanitizedInput: SanitizedAiRunInput;
  submittedFindingIds: string[];
  apiKey?: string | null;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
}): Promise<GeminiInterpretationResult> {
  const envCfg = getGeminiConfig();
  const apiKey = params.apiKey !== undefined ? params.apiKey : envCfg.apiKey;
  const model = params.model ?? envCfg.model;

  if (!apiKey) {
    throw new AiClientError(
      "AI_NOT_CONFIGURED",
      "GEMINI_API_KEY is not configured on the server. Deterministic Phase 5 findings remain fully available.",
      503,
      false
    );
  }

  const messages = buildAiPromptMessages(params.sanitizedInput);
  const systemMessage = messages.find((m) => m.role === "system")?.content ?? "";
  const userMessage = messages.find((m) => m.role === "user")?.content ?? "";

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const requestBody = JSON.stringify({
    systemInstruction: {
      parts: [{ text: systemMessage }],
    },
    contents: [
      {
        role: "user",
        parts: [{ text: userMessage }],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: GEMINI_RUN_INTERPRETATION_RESPONSE_SCHEMA,
    },
  });

  const rawJson = (await postJsonWithTimeoutAndRetry({
    providerLabel: "Gemini",
    model,
    url: endpoint,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: requestBody,
    timeoutMs: params.timeoutMs,
    maxRetries: params.maxRetries,
    fetchFn: params.fetchFn,
    timeoutCode: "AI_TIMEOUT",
    httpCode: "AI_HTTP_ERROR",
  })) as {
    modelVersion?: string;
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{
      finishReason?: string;
      content?: { parts?: Array<{ text?: string }> };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  };

  if (rawJson.promptFeedback?.blockReason) {
    throw new AiClientError(
      "AI_INVALID_OUTPUT",
      `Gemini blocked the request (${rawJson.promptFeedback.blockReason}).`,
      502,
      false
    );
  }

  const candidate = rawJson.candidates?.[0];
  if (candidate?.finishReason === "SAFETY" || candidate?.finishReason === "RECITATION") {
    throw new AiClientError(
      "AI_INVALID_OUTPUT",
      `Gemini stopped output due to ${candidate.finishReason}.`,
      502,
      false
    );
  }

  const partsText = (candidate?.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("")
    .trim();

  const interpretation = validateStructuredContentJson({
    providerLabel: "Gemini",
    content: partsText,
    submittedFindingIds: params.submittedFindingIds,
    invalidCode: "AI_INVALID_OUTPUT",
  });

  const promptTokens = Math.max(
    0,
    Math.round(rawJson.usageMetadata?.promptTokenCount ?? 0)
  );
  const completionTokens = Math.max(
    0,
    Math.round(rawJson.usageMetadata?.candidatesTokenCount ?? 0)
  );
  const totalTokens = Math.max(
    promptTokens + completionTokens,
    Math.round(rawJson.usageMetadata?.totalTokenCount ?? 0)
  );
  const resolvedModel = rawJson.modelVersion || model;

  return {
    model: resolvedModel,
    interpretation,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd: estimateGeminiCostUsd(
        model,
        promptTokens,
        completionTokens
      ),
    },
  };
}
