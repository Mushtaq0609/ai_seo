type LogLevel = "info" | "warn" | "error";

const REDACTED_KEYS = new Set([
  "password",
  "passwordhash",
  "token",
  "rawtoken",
  "tokenhash",
  "authorization",
  "x-goog-api-key",
  "cookie",
  "set-cookie",
  "secret",
  "auth_secret",
  "session_secret",
  "encryption_key",
  "token_encryption_key",
  "token_encryption_key_previous",
  "cron_secret",
  "google_client_secret",
  "encryptedaccesstoken",
  "encryptedrefreshtoken",
  "refreshtoken",
  "accesstoken",
  "apikey",
  "gemini_api_key",
  "openai_api_key",
  "refresh_token",
  "access_token",
  "smtp_pass",
  "database_url",
  "test_database_url",
]);

function redactStringSecrets(input: string): string {
  let out = input;
  if (out.startsWith("Bearer ")) {
    return "[REDACTED_BEARER]";
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
  out = out.replace(/(mysql:\/\/[^:\s/@]+:)([^@\s]+)(@)/gi, "$1[REDACTED]$3");
  out = out.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_GEMINI_KEY]");
  out = out.replace(/\bsk-(?:proj-)?[0-9A-Za-z_-]{16,}\b/g, "[REDACTED_OPENAI_KEY]");
  return out;
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return redactStringSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function writeLog(level: LogLevel, message: string, context?: Record<string, unknown>) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(context ? { context: sanitizeValue(context) } : {}),
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export const logger = {
  info(message: string, context?: Record<string, unknown>) {
    writeLog("info", message, context);
  },
  warn(message: string, context?: Record<string, unknown>) {
    writeLog("warn", message, context);
  },
  error(message: string, context?: Record<string, unknown>) {
    writeLog("error", message, context);
  },
};
