import { NextRequest, NextResponse } from "next/server";

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function jsonError(
  code: string,
  message: string,
  status: number,
  details?: Array<{ field: string; issue: string }>
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(details && details.length > 0 ? { details } : {}),
      },
    },
    { status }
  );
}

export function getClientIp(request: NextRequest | Request): string {
  const xff = request.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "127.0.0.1";
}

export function assertSameOrigin(request: NextRequest | Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser clients / curl / server-to-server tests

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  try {
    const allowedOrigin = new URL(appUrl).origin;
    return origin === allowedOrigin;
  } catch {
    return false;
  }
}

export function zodDetails(issues: Array<{ path: (string | number)[]; message: string }>) {
  return issues.map((issue) => ({
    field: issue.path.join(".") || "body",
    issue: issue.message,
  }));
}
