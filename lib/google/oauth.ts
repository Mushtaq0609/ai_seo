import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { decryptSecret, encryptSecret, hashToken, safeEqual } from "@/lib/crypto";
import { logger } from "@/lib/logger";

export const GOOGLE_WEBMASTERS_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
export const GOOGLE_ANALYTICS_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
export const GOOGLE_EMAIL_SCOPE = "https://www.googleapis.com/auth/userinfo.email";

export const GOOGLE_GSC_SCOPES = [
  GOOGLE_WEBMASTERS_SCOPE,
  GOOGLE_ANALYTICS_SCOPE,
  GOOGLE_EMAIL_SCOPE,
] as const;

export function parseScopes(scopesStr: string | null | undefined): string[] {
  if (!scopesStr) return [];
  return Array.from(
    new Set(
      scopesStr
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

export function hasScope(scopesStr: string | null | undefined, requiredScope: string): boolean {
  return parseScopes(scopesStr).includes(requiredScope);
}

export function hasGscScope(scopesStr: string | null | undefined): boolean {
  return hasScope(scopesStr, GOOGLE_WEBMASTERS_SCOPE);
}

export function hasGa4Scope(scopesStr: string | null | undefined): boolean {
  return hasScope(scopesStr, GOOGLE_ANALYTICS_SCOPE);
}

export function mergeGrantedScopes(
  existingScopes: string | null | undefined,
  newScopes: string | null | undefined
): string {
  return Array.from(new Set([...parseScopes(existingScopes), ...parseScopes(newScopes)])).join(" ");
}

export const GOOGLE_STATE_COOKIE_NAME = "seo_google_oauth_state";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface GoogleOAuthStatePayload {
  userId: string;
  workspaceId: string;
  projectId: string;
  nonce: string;
  exp: number;
}

export class GoogleOAuthError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function getSigningSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("AUTH_SECRET must be configured with at least 32 characters");
  }
  return secret;
}

export function createSignedOAuthState(input: {
  userId: string;
  workspaceId: string;
  projectId: string;
}): { state: string; nonceHash: string } {
  const nonce = crypto.randomBytes(16).toString("hex");
  const payload: GoogleOAuthStatePayload = {
    userId: input.userId,
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    nonce,
    exp: Date.now() + OAUTH_STATE_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");
  return {
    state: `${encoded}.${sig}`,
    nonceHash: hashToken(nonce),
  };
}

export function verifySignedOAuthState(
  state: string,
  expectedNonceHash?: string | null
): GoogleOAuthStatePayload {
  const parts = state.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new GoogleOAuthError("INVALID_STATE", "Invalid OAuth state format", 400);
  }
  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  if (!safeEqual(providedSig, expectedSig)) {
    throw new GoogleOAuthError("INVALID_STATE", "OAuth state signature mismatch", 400);
  }

  let payload: GoogleOAuthStatePayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as GoogleOAuthStatePayload;
  } catch {
    throw new GoogleOAuthError("INVALID_STATE", "Malformed OAuth state payload", 400);
  }

  if (!payload.userId || !payload.workspaceId || !payload.projectId || !payload.nonce || !payload.exp) {
    throw new GoogleOAuthError("INVALID_STATE", "Incomplete OAuth state payload", 400);
  }

  if (Date.now() > payload.exp) {
    throw new GoogleOAuthError("EXPIRED_STATE", "OAuth session expired. Please try again.", 400);
  }

  if (!expectedNonceHash || !safeEqual(hashToken(payload.nonce), expectedNonceHash)) {
    throw new GoogleOAuthError("CSRF_MISMATCH", "OAuth CSRF nonce validation failed", 403);
  }

  return payload;
}

export function getGoogleOAuthConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI?.trim() ||
    `${process.env.APP_URL || "http://localhost:3000"}/api/integrations/google/callback`;

  if (!clientId || !clientSecret) {
    throw new GoogleOAuthError(
      "GOOGLE_NOT_CONFIGURED",
      "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured",
      503
    );
  }

  return { clientId, clientSecret, redirectUri };
}

export function buildGoogleAuthUrl(state: string, requestedScopes?: string[]): string {
  const { clientId, redirectUri } = getGoogleOAuthConfig();
  const scopes =
    requestedScopes && requestedScopes.length > 0 ? requestedScopes : [...GOOGLE_GSC_SCOPES];
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", Array.from(new Set(scopes)).join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", state);
  return url.toString();
}

export interface GoogleTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  token_type?: string;
}

export async function exchangeCodeForGoogleTokens(code: string): Promise<GoogleTokenResponse> {
  const { clientId, clientSecret, redirectUri } = getGoogleOAuthConfig();
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(30_000),
  });

  const data = (await res.json()) as GoogleTokenResponse & {
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new GoogleOAuthError(
      data.error || "TOKEN_EXCHANGE_FAILED",
      data.error_description || "Failed to exchange Google authorization code",
      400
    );
  }

  return data;
}

export async function fetchGoogleAccountEmail(accessToken: string): Promise<string> {
  const res = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new GoogleOAuthError("USERINFO_FAILED", "Unable to retrieve Google account email", 502);
  }
  const data = (await res.json()) as { email?: string };
  if (!data.email) {
    throw new GoogleOAuthError("USERINFO_MISSING_EMAIL", "Google account email not returned", 502);
  }
  return data.email.toLowerCase();
}

export async function refreshGoogleAccessToken(
  connectionId: string,
  client: PrismaClient = prisma
): Promise<string> {
  const connection = await client.googleConnection.findUnique({
    where: { id: connectionId },
  });
  if (!connection) {
    throw new GoogleOAuthError("CONNECTION_NOT_FOUND", "Google connection not found", 404);
  }
  if (!connection.encryptedRefreshToken) {
    await client.googleConnection.update({
      where: { id: connection.id },
      data: {
        status: "REVOKED",
        lastError: "Missing refresh token. Please reconnect your Google account.",
      },
    });
    throw new GoogleOAuthError(
      "REFRESH_TOKEN_MISSING",
      "Google refresh token missing. Please reconnect.",
      401
    );
  }

  const refreshToken = decryptSecret(connection.encryptedRefreshToken);
  const { clientId, clientSecret } = getGoogleOAuthConfig();

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(30_000),
  });

  const data = (await res.json()) as GoogleTokenResponse & {
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    const isInvalidGrant = data.error === "invalid_grant";
    await client.googleConnection.update({
      where: { id: connection.id },
      data: {
        status: isInvalidGrant ? "REVOKED" : "ERROR",
        lastError: isInvalidGrant
          ? "Google access was revoked (invalid_grant). Please reconnect."
          : data.error_description || data.error || "Token refresh failed",
      },
    });
    logger.warn("google_token_refresh_failed", {
      connectionId: connection.id,
      error: data.error ?? "unknown",
      revoked: isInvalidGrant,
    });
    throw new GoogleOAuthError(
      isInvalidGrant ? "GOOGLE_REVOKED" : "TOKEN_REFRESH_FAILED",
      isInvalidGrant
        ? "Google permission was revoked. Please reconnect."
        : "Failed to refresh Google access token",
      401
    );
  }

  const tokenExpiresAt = data.expires_in
    ? new Date(Date.now() + data.expires_in * 1000)
    : new Date(Date.now() + 3500 * 1000);

  await client.googleConnection.update({
    where: { id: connection.id },
    data: {
      encryptedAccessToken: encryptSecret(data.access_token),
      ...(data.refresh_token
        ? { encryptedRefreshToken: encryptSecret(data.refresh_token) }
        : {}),
      tokenExpiresAt,
      status: "ACTIVE",
      lastError: null,
    },
  });

  return data.access_token;
}

export async function getValidGoogleAccessToken(
  connectionId: string,
  client: PrismaClient = prisma
): Promise<string> {
  const connection = await client.googleConnection.findUnique({
    where: { id: connectionId },
  });
  if (!connection) {
    throw new GoogleOAuthError("CONNECTION_NOT_FOUND", "Google connection not found", 404);
  }
  if (connection.status === "REVOKED") {
    throw new GoogleOAuthError(
      "GOOGLE_REVOKED",
      "Google connection is revoked. Please reconnect.",
      401
    );
  }

  const bufferMs = 60_000;
  if (
    connection.status === "ACTIVE" &&
    connection.tokenExpiresAt &&
    connection.tokenExpiresAt.getTime() > Date.now() + bufferMs
  ) {
    return decryptSecret(connection.encryptedAccessToken);
  }

  return refreshGoogleAccessToken(connectionId, client);
}

export async function revokeGoogleTokenBestEffort(rawToken: string): Promise<boolean> {
  try {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: rawToken }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function revokeGoogleConnectionsBestEffort(
  connections: Array<{
    encryptedRefreshToken: string | null;
    encryptedAccessToken: string;
  }>
): Promise<void> {
  for (const conn of connections) {
    try {
      const tokenToRevoke = conn.encryptedRefreshToken
        ? decryptSecret(conn.encryptedRefreshToken)
        : decryptSecret(conn.encryptedAccessToken);
      await revokeGoogleTokenBestEffort(tokenToRevoke);
    } catch {
      // Best-effort revocation; proceed with local cleanup
    }
  }
}
