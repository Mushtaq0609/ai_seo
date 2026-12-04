import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  extractCookieHeader,
  prisma,
  resetTestDatabase,
} from "@/tests/helpers/test-db";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { hashToken } from "@/lib/crypto";
import { clearTestEmailOutbox, getTestEmailOutbox } from "@/lib/email";

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as meGet } from "@/app/api/auth/me/route";
import { POST as verifyEmailPost } from "@/app/api/auth/verify-email/route";
import { POST as resendVerificationPost } from "@/app/api/auth/resend-verification/route";
import { POST as forgotPasswordPost } from "@/app/api/auth/forgot-password/route";
import { POST as resetPasswordPost } from "@/app/api/auth/reset-password/route";
import { GET as workspacesGet, POST as workspacesPost } from "@/app/api/workspaces/route";
import {
  GET as workspaceDetailGet,
  PATCH as workspaceDetailPatch,
} from "@/app/api/workspaces/[workspaceId]/route";
import { POST as workspaceSwitchPost } from "@/app/api/workspaces/[workspaceId]/switch/route";
import {
  GET as workspaceProjectsGet,
  POST as workspaceProjectsPost,
} from "@/app/api/workspaces/[workspaceId]/projects/route";
import {
  DELETE as projectDelete,
  GET as projectGet,
  PATCH as projectPatch,
} from "@/app/api/projects/[projectId]/route";

function jsonReq(url: string, method: string, body?: unknown, cookie?: string, ip = "10.0.0.1") {
  const headers = new Headers({
    "content-type": "application/json",
    "x-forwarded-for": ip,
  });
  if (cookie) {
    headers.set("cookie", cookie);
  }
  return new Request(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

describe("Phase 1 API: Auth, Security, Workspaces & Projects", () => {
  beforeEach(async () => {
    clearTestEmailOutbox();
    await resetTestDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("registers a user, hashes tokens, rejects duplicate email, and verifies email lifecycle", async () => {
    const regRes = await registerPost(
      jsonReq("http://localhost:3000/api/auth/register", "POST", {
        name: "Alice Owner",
        email: "alice@example.com",
        password: "StrongPassword123!",
        workspaceName: "Alice Agency",
      })
    );
    expect(regRes.status).toBe(201);
    const regData = await regRes.json();
    expect(regData.user.email).toBe("alice@example.com");
    expect(regData.workspace.name).toBe("Alice Agency");

    const sessionCookie = extractCookieHeader(regRes, SESSION_COOKIE_NAME);
    expect(sessionCookie).toContain(`${SESSION_COOKIE_NAME}=`);

    // Duplicate email rejected
    const dupRes = await registerPost(
      jsonReq("http://localhost:3000/api/auth/register", "POST", {
        name: "Alice Two",
        email: "alice@example.com",
        password: "StrongPassword123!",
      })
    );
    expect(dupRes.status).toBe(409);

    // Verification token stored as hash, sent to outbox
    const outbox = getTestEmailOutbox();
    expect(outbox).toHaveLength(1);
    const verifyUrl = new URL(outbox[0]!.actionUrl);
    const rawToken = verifyUrl.searchParams.get("token")!;
    expect(rawToken).toBeTruthy();

    const dbToken = await prisma.emailVerificationToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
    });
    expect(dbToken).not.toBeNull();

    // Valid token verifies email
    const verifyRes = await verifyEmailPost(
      jsonReq("http://localhost:3000/api/auth/verify-email", "POST", { token: rawToken })
    );
    expect(verifyRes.status).toBe(200);

    const updatedUser = await prisma.user.findUnique({ where: { id: regData.user.id } });
    expect(updatedUser?.emailVerifiedAt).not.toBeNull();

    // Reused token rejected
    const reuseRes = await verifyEmailPost(
      jsonReq("http://localhost:3000/api/auth/verify-email", "POST", { token: rawToken })
    );
    expect(reuseRes.status).toBe(400);

    // Expired token rejected
    const expiredRaw = "a".repeat(64);
    await prisma.emailVerificationToken.create({
      data: {
        userId: regData.user.id,
        tokenHash: hashToken(expiredRaw),
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expRes = await verifyEmailPost(
      jsonReq("http://localhost:3000/api/auth/verify-email", "POST", { token: expiredRaw })
    );
    expect(expRes.status).toBe(400);
  });

  it("handles login, logout, session expiry, and unauthenticated 401 checks", async () => {
    const unauthMe = await meGet(jsonReq("http://localhost:3000/api/auth/me", "GET"));
    expect(unauthMe.status).toBe(401);

    const unauthWs = await workspacesGet(jsonReq("http://localhost:3000/api/workspaces", "GET"));
    expect(unauthWs.status).toBe(401);

    await registerPost(
      jsonReq("http://localhost:3000/api/auth/register", "POST", {
        name: "Bob User",
        email: "bob@example.com",
        password: "StrongPassword123!",
      })
    );

    const badLogin = await loginPost(
      jsonReq("http://localhost:3000/api/auth/login", "POST", {
        email: "bob@example.com",
        password: "WrongPassword123",
      })
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await loginPost(
      jsonReq("http://localhost:3000/api/auth/login", "POST", {
        email: "bob@example.com",
        password: "StrongPassword123!",
      })
    );
    expect(goodLogin.status).toBe(200);
    const cookie = extractCookieHeader(goodLogin, SESSION_COOKIE_NAME);

    const meRes = await meGet(jsonReq("http://localhost:3000/api/auth/me", "GET", undefined, cookie));
    expect(meRes.status).toBe(200);

    // Expire session in DB -> rejected with 401
    const rawSess = cookie.split("=")[1]!;
    await prisma.session.update({
      where: { tokenHash: hashToken(rawSess) },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });
    const expiredMe = await meGet(
      jsonReq("http://localhost:3000/api/auth/me", "GET", undefined, cookie)
    );
    expect(expiredMe.status).toBe(401);

    // Re-login and logout invalidates session
    const relogin = await loginPost(
      jsonReq("http://localhost:3000/api/auth/login", "POST", {
        email: "bob@example.com",
        password: "StrongPassword123!",
      })
    );
    const cookie2 = extractCookieHeader(relogin, SESSION_COOKIE_NAME);
    const outRes = await logoutPost(
      jsonReq("http://localhost:3000/api/auth/logout", "POST", {}, cookie2)
    );
    expect(outRes.status).toBe(200);

    const afterLogoutMe = await meGet(
      jsonReq("http://localhost:3000/api/auth/me", "GET", undefined, cookie2)
    );
    expect(afterLogoutMe.status).toBe(401);
  });

  it("supports password reset and invalidates existing sessions", async () => {
    const reg = await registerPost(
      jsonReq("http://localhost:3000/api/auth/register", "POST", {
        name: "Cara Reset",
        email: "cara@example.com",
        password: "OldPassword123!",
      })
    );
    const oldCookie = extractCookieHeader(reg, SESSION_COOKIE_NAME);
    clearTestEmailOutbox();

    const forgotRes = await forgotPasswordPost(
      jsonReq("http://localhost:3000/api/auth/forgot-password", "POST", {
        email: "cara@example.com",
      })
    );
    expect(forgotRes.status).toBe(200);

    const outbox = getTestEmailOutbox();
    expect(outbox).toHaveLength(1);
    const resetToken = new URL(outbox[0]!.actionUrl).searchParams.get("token")!;

    const resetRes = await resetPasswordPost(
      jsonReq("http://localhost:3000/api/auth/reset-password", "POST", {
        token: resetToken,
        password: "NewStrongPassword999!",
      })
    );
    expect(resetRes.status).toBe(200);

    // Old session invalidated
    const oldMe = await meGet(
      jsonReq("http://localhost:3000/api/auth/me", "GET", undefined, oldCookie)
    );
    expect(oldMe.status).toBe(401);

    // Token cannot be reused
    const reuseReset = await resetPasswordPost(
      jsonReq("http://localhost:3000/api/auth/reset-password", "POST", {
        token: resetToken,
        password: "AnotherPassword999!",
      })
    );
    expect(reuseReset.status).toBe(400);

    // Login succeeds with new password
    const newLogin = await loginPost(
      jsonReq("http://localhost:3000/api/auth/login", "POST", {
        email: "cara@example.com",
        password: "NewStrongPassword999!",
      })
    );
    expect(newLogin.status).toBe(200);
  });

  it("enforces MySQL rate limiting on auth endpoints", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await resendVerificationPost(
        jsonReq(
          "http://localhost:3000/api/auth/resend-verification",
          "POST",
          { email: "nobody@example.com" },
          undefined,
          "10.0.0.99"
        )
      );
      expect(res.status).toBe(200);
    }

    const blocked = await resendVerificationPost(
      jsonReq(
        "http://localhost:3000/api/auth/resend-verification",
        "POST",
        { email: "nobody@example.com" },
        undefined,
        "10.0.0.99"
      )
    );
    expect(blocked.status).toBe(429);
  });

  it("supports workspace creation, switching, project CRUD, validation, and cross-tenant isolation", async () => {
    // User A
    const regA = await registerPost(
      jsonReq("http://localhost:3000/api/auth/register", "POST", {
        name: "User A",
        email: "usera@example.com",
        password: "StrongPassword123!",
        workspaceName: "Workspace A",
      })
    );
    const cookieA = extractCookieHeader(regA, SESSION_COOKIE_NAME);
    const dataA = await regA.json();
    const wsA = dataA.workspace.id as string;

    // User A creates a second workspace and switches to it
    const wsA2Res = await workspacesPost(
      jsonReq(
        "http://localhost:3000/api/workspaces",
        "POST",
        { name: "Workspace A2" },
        cookieA
      )
    );
    expect(wsA2Res.status).toBe(201);
    const wsA2 = (await wsA2Res.json()).workspace.id as string;

    const switchRes = await workspaceSwitchPost(
      jsonReq(`http://localhost:3000/api/workspaces/${wsA}/switch`, "POST", {}, cookieA),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(switchRes.status).toBe(200);
    expect(wsA2).not.toBe(wsA);

    // Invalid project input rejected with 400
    const badProj = await workspaceProjectsPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${wsA}/projects`,
        "POST",
        {
          name: "Bad Site",
          websiteDomain: "not a domain",
          websiteUrl: "not-a-url",
          timezone: "UTC",
          country: "US",
        },
        cookieA
      ),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(badProj.status).toBe(400);

    // Valid project creation in Workspace A
    const createProj = await workspaceProjectsPost(
      jsonReq(
        `http://localhost:3000/api/workspaces/${wsA}/projects`,
        "POST",
        {
          name: "Alpha Site",
          websiteDomain: "alpha.example.com",
          websiteUrl: "https://alpha.example.com",
          timezone: "America/New_York",
          country: "US",
          preferredReportingSettings: {
            defaultDateRangeDays: 28,
            compareMode: "previous_period",
            excludeFreshnessLagDays: true,
          },
        },
        cookieA
      ),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(createProj.status).toBe(201);
    const projectA = (await createProj.json()).project;

    // User B registers separately
    const regB = await registerPost(
      jsonReq(
        "http://localhost:3000/api/auth/register",
        "POST",
        {
          name: "User B",
          email: "userb@example.com",
          password: "StrongPassword123!",
          workspaceName: "Workspace B",
        },
        undefined,
        "10.0.0.2"
      )
    );
    const cookieB = extractCookieHeader(regB, SESSION_COOKIE_NAME);

    // Cross-tenant checks: User B CANNOT access, edit, switch, or create in Workspace A or Project A
    const bGetWsA = await workspaceDetailGet(
      jsonReq(`http://localhost:3000/api/workspaces/${wsA}`, "GET", undefined, cookieB),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(bGetWsA.status).toBe(403);

    const bPatchWsA = await workspaceDetailPatch(
      jsonReq(`http://localhost:3000/api/workspaces/${wsA}`, "PATCH", { name: "Hacked" }, cookieB),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(bPatchWsA.status).toBe(403);

    const bSwitchWsA = await workspaceSwitchPost(
      jsonReq(`http://localhost:3000/api/workspaces/${wsA}/switch`, "POST", {}, cookieB),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(bSwitchWsA.status).toBe(403);

    const bListProjA = await workspaceProjectsGet(
      jsonReq(`http://localhost:3000/api/workspaces/${wsA}/projects`, "GET", undefined, cookieB),
      { params: Promise.resolve({ workspaceId: wsA }) }
    );
    expect(bListProjA.status).toBe(403);

    const bGetProjA = await projectGet(
      jsonReq(`http://localhost:3000/api/projects/${projectA.id}`, "GET", undefined, cookieB),
      { params: Promise.resolve({ projectId: projectA.id }) }
    );
    expect(bGetProjA.status).toBe(403);

    const bPatchProjA = await projectPatch(
      jsonReq(
        `http://localhost:3000/api/projects/${projectA.id}`,
        "PATCH",
        { name: "Tampered" },
        cookieB
      ),
      { params: Promise.resolve({ projectId: projectA.id }) }
    );
    expect(bPatchProjA.status).toBe(403);

    const bDelProjA = await projectDelete(
      jsonReq(`http://localhost:3000/api/projects/${projectA.id}`, "DELETE", undefined, cookieB),
      { params: Promise.resolve({ projectId: projectA.id }) }
    );
    expect(bDelProjA.status).toBe(403);

    // User A can update and delete their own project
    const aPatchProj = await projectPatch(
      jsonReq(
        `http://localhost:3000/api/projects/${projectA.id}`,
        "PATCH",
        { name: "Alpha Site Updated", country: "GB" },
        cookieA
      ),
      { params: Promise.resolve({ projectId: projectA.id }) }
    );
    expect(aPatchProj.status).toBe(200);
    expect((await aPatchProj.json()).project.country).toBe("GB");

    const aDelProj = await projectDelete(
      jsonReq(`http://localhost:3000/api/projects/${projectA.id}`, "DELETE", undefined, cookieA),
      { params: Promise.resolve({ projectId: projectA.id }) }
    );
    expect(aDelProj.status).toBe(200);

    // Audit logs recorded key actions
    const logs = await prisma.auditLog.findMany({ where: { workspaceId: wsA } });
    expect(logs.some((l) => l.action === "project.created")).toBe(true);
    expect(logs.some((l) => l.action === "project.updated")).toBe(true);
    expect(logs.some((l) => l.action === "project.deleted")).toBe(true);
  });
});
