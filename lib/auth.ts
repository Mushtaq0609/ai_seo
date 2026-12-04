import { cookies } from "next/headers";
import type { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { generateOpaqueToken, hashToken } from "@/lib/crypto";
import type { PrismaClient, User } from "@prisma/client";

export const SESSION_COOKIE_NAME = "seo_session";
export const ACTIVE_WORKSPACE_COOKIE_NAME = "seo_workspace";
export const SESSION_TTL_DAYS = 14;

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  emailVerifiedAt: Date | null;
  createdAt: Date;
}

export interface SessionContext {
  user: AuthenticatedUser;
  sessionId: string;
  rawToken: string;
}

export function getSessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  };
}

export function applySessionCookie(response: NextResponse, rawToken: string, expiresAt: Date): void {
  response.cookies.set(SESSION_COOKIE_NAME, rawToken, getSessionCookieOptions(expiresAt));
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export function applyActiveWorkspaceCookie(response: NextResponse, workspaceId: string): void {
  response.cookies.set(ACTIVE_WORKSPACE_COOKIE_NAME, workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export function clearActiveWorkspaceCookie(response: NextResponse): void {
  response.cookies.set(ACTIVE_WORKSPACE_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

export async function createSessionRecord(
  userId: string,
  client: PrismaClient = prisma
): Promise<{ rawToken: string; expiresAt: Date; sessionId: string }> {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

  const session = await client.session.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
    },
  });

  return { rawToken, expiresAt, sessionId: session.id };
}

export function extractSessionTokenFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return null;

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(pair.slice(idx + 1).trim());
    }
  }
  return null;
}

export async function resolveSessionFromToken(
  rawToken: string | null | undefined,
  client: PrismaClient = prisma
): Promise<SessionContext | null> {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const session = await client.session.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session) return null;

  if (session.expiresAt <= now) {
    await client.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }

  return {
    sessionId: session.id,
    rawToken,
    user: toAuthenticatedUser(session.user),
  };
}

export function toAuthenticatedUser(user: User): AuthenticatedUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerifiedAt: user.emailVerifiedAt,
    createdAt: user.createdAt,
  };
}

export async function getSessionContext(request?: Request): Promise<SessionContext | null> {
  if (request) {
    const token = extractSessionTokenFromRequest(request);
    return resolveSessionFromToken(token);
  }
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return resolveSessionFromToken(token);
}

export async function requireAuth(request?: Request): Promise<SessionContext> {
  const ctx = await getSessionContext(request);
  if (!ctx) {
    throw new AuthError("UNAUTHORIZED", "Authentication required", 401);
  }
  return ctx;
}

export class AuthError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
