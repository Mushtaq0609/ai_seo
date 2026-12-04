import { AiClientError, type AiErrorCode } from "@/lib/ai/errors";
import {
  aiRunInterpretationResponseSchema,
  validateAiGrounding,
  type AiRunInterpretationPayload,
} from "@/lib/ai/schemas";
import { logger } from "@/lib/logger";

export const DEFAULT_AI_TIMEOUT_MS = 35_000;
export const DEFAULT_MAX_RETRIES = 1;
export const RETRY_DELAY_MS = 350;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function postJsonWithTimeoutAndRetry(params: {
  providerLabel: string;
  model: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
  maxRetries?: number;
  fetchFn?: typeof fetch;
  timeoutCode: AiErrorCode;
  httpCode: AiErrorCode;
}): Promise<unknown> {
  const timeoutMs = params.timeoutMs ?? DEFAULT_AI_TIMEOUT_MS;
  const maxRetries = params.maxRetries ?? DEFAULT_MAX_RETRIES;
  const fetchFn = params.fetchFn ?? fetch;

  let lastError: AiClientError | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchFn(params.url, {
        method: "POST",
        headers: params.headers,
        body: params.body,
        signal: controller.signal,
      });

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        let apiMsg = `${params.providerLabel} API returned HTTP ${response.status}`;
        try {
          const errJson = (await response.json()) as {
            error?: { message?: string };
          };
          if (errJson?.error?.message) {
            apiMsg = `${apiMsg}: ${errJson.error.message.slice(0, 200)}`;
          }
        } catch {
          // ignore unparseable error body
        }

        const httpErr = new AiClientError(
          params.httpCode,
          apiMsg,
          response.status === 429 ? 429 : 502,
          retryable
        );
        lastError = httpErr;

        if (retryable && attempt < maxRetries) {
          logger.warn("ai_retryable_error", {
            provider: params.providerLabel,
            attempt: attempt + 1,
            status: response.status,
            model: params.model,
          });
          await sleep(RETRY_DELAY_MS * (attempt + 1));
          continue;
        }
        throw httpErr;
      }

      return await response.json();
    } catch (err) {
      if (err instanceof AiClientError) {
        lastError = err;
        if (err.retryable && attempt < maxRetries) {
          await sleep(RETRY_DELAY_MS * (attempt + 1));
          continue;
        }
        throw err;
      }

      if (err instanceof Error && err.name === "AbortError") {
        throw new AiClientError(
          params.timeoutCode,
          `${params.providerLabel} interpretation request timed out after ${Math.round(timeoutMs / 1000)}s.`,
          504,
          false
        );
      }

      const netErr = new AiClientError(
        params.httpCode,
        err instanceof Error
          ? `${params.providerLabel} network failure: ${err.message}`
          : `${params.providerLabel} network failure`,
        502,
        true
      );
      lastError = netErr;
      if (attempt < maxRetries) {
        await sleep(RETRY_DELAY_MS * (attempt + 1));
        continue;
      }
      throw netErr;
    } finally {
      clearTimeout(timer);
    }
  }

  throw (
    lastError ??
    new AiClientError(
      params.httpCode,
      `${params.providerLabel} request failed after retries`,
      502,
      false
    )
  );
}

export function validateStructuredContentJson(params: {
  providerLabel: string;
  content: string | null | undefined;
  submittedFindingIds: string[];
  invalidCode: AiErrorCode;
}): AiRunInterpretationPayload {
  if (!params.content) {
    throw new AiClientError(
      params.invalidCode,
      `${params.providerLabel} returned an empty response payload`,
      502,
      false
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(params.content);
  } catch {
    throw new AiClientError(
      params.invalidCode,
      `${params.providerLabel} returned malformed JSON`,
      502,
      false
    );
  }

  const validated = aiRunInterpretationResponseSchema.safeParse(parsedRaw);
  if (!validated.success) {
    throw new AiClientError(
      params.invalidCode,
      `${params.providerLabel} JSON failed schema validation: ${validated.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .slice(0, 3)
        .join("; ")}`,
      502,
      false
    );
  }

  const grounding = validateAiGrounding(
    validated.data,
    params.submittedFindingIds
  );
  if (!grounding.valid) {
    throw new AiClientError(params.invalidCode, grounding.reason, 502, false);
  }

  return validated.data;
}
