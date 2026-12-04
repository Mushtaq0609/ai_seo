export type AiErrorCode =
  | "AI_NOT_CONFIGURED"
  | "AI_TIMEOUT"
  | "AI_HTTP_ERROR"
  | "AI_INVALID_OUTPUT"
  | "OPENAI_NOT_CONFIGURED"
  | "OPENAI_TIMEOUT"
  | "OPENAI_HTTP_ERROR"
  | "OPENAI_INVALID_OUTPUT";

export class AiClientError extends Error {
  constructor(
    public readonly code: AiErrorCode,
    message: string,
    public readonly status: number = 502,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "AiClientError";
  }
}
