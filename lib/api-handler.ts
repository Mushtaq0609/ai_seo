import { NextResponse } from "next/server";
import { AuthError } from "@/lib/auth";
import { assertSameOrigin, jsonError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { GoogleOAuthError } from "@/lib/google/oauth";
import { GscApiError } from "@/lib/google/gsc-client";
import { Ga4ApiError } from "@/lib/google/ga4-client";
import { AiClientError } from "@/lib/ai/errors";
import { PlanLimitError } from "@/lib/services/usage-service";

export async function handleApiError(err: unknown, route: string): Promise<NextResponse> {
  if (err instanceof PlanLimitError) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          limitKey: err.limitKey,
          current: err.current,
          limit: err.limit,
          currentPlan: err.currentPlan,
          upgradeUrl: "/app/settings/billing",
        },
      },
      { status: err.status }
    );
  }

  if (err instanceof AuthError) {
    return jsonError(err.code, err.message, err.status);
  }

  if (err instanceof AiClientError) {
    return jsonError(err.code, err.message, err.status);
  }

  if (err instanceof GoogleOAuthError) {
    return jsonError(err.code, err.message, err.status);
  }

  if (err instanceof GscApiError) {
    const status = err.status === 401 || err.status === 403 ? err.status : 502;
    return jsonError(err.code, err.message, status);
  }

  if (err instanceof Ga4ApiError) {
    const status =
      err.status === 401 || err.status === 403 || err.status === 429 ? err.status : 502;
    return jsonError(err.code, err.message, status);
  }

  if (err instanceof SyntaxError) {
    return jsonError("INVALID_JSON", "Malformed JSON request body", 400);
  }

  logger.error("api_unhandled_error", {
    route,
    error: err instanceof Error ? err.message : "unknown_error",
  });

  return jsonError("INTERNAL_ERROR", "An unexpected error occurred", 500);
}

export function enforceCsrfOrigin(request: Request): NextResponse | null {
  if (!assertSameOrigin(request)) {
    return jsonError("FORBIDDEN_ORIGIN", "Invalid request origin", 403);
  }
  return null;
}
