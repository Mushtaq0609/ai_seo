import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "@/lib/crypto";
import { AuthError, createSessionRecord, toAuthenticatedUser } from "@/lib/auth";
import { revokeGoogleConnectionsBestEffort } from "@/lib/google/oauth";
import { sendTransactionalEmail } from "@/lib/email";
import { writeAuditLog } from "@/lib/audit";
import { provisionFreeSubscriptionForWorkspace } from "@/lib/services/usage-service";
import { cancelActiveSyncJobs } from "@/lib/workers/sync-utils";

const EMAIL_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

function slugifyWorkspaceName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return base || "workspace";
}

export async function registerUser(
  input: { name: string; email: string; password: string; workspaceName?: string },
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const existing = await client.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new AuthError("EMAIL_EXISTS", "An account with this email already exists", 409);
  }

  const passwordHash = await hashPassword(input.password);
  const rawVerifyToken = generateOpaqueToken(32);
  const verifyTokenHash = hashToken(rawVerifyToken);
  const verifyExpiresAt = new Date(Date.now() + EMAIL_VERIFY_TTL_MS);

  const freePlan = await client.plan.findUnique({ where: { code: "free" } });
  const wsName = input.workspaceName?.trim() || `${input.name}'s Workspace`;
  const wsSlug = `${slugifyWorkspaceName(wsName)}-${generateOpaqueToken(3)}`;

  const result = await client.$transaction(
    async (tx) => {
      const user = await tx.user.create({
        data: {
          name: input.name,
          email: input.email,
          passwordHash,
          emailVerificationTokens: {
            create: {
              tokenHash: verifyTokenHash,
              expiresAt: verifyExpiresAt,
            },
          },
        },
      });

      const workspace = await tx.workspace.create({
        data: {
          name: wsName,
          slug: wsSlug,
          ownerId: user.id,
          planId: freePlan?.id ?? null,
          members: {
            create: {
              userId: user.id,
              role: "OWNER",
            },
          },
        },
      });

      const session = await createSessionRecord(user.id, tx as unknown as PrismaClient);
      await provisionFreeSubscriptionForWorkspace(
        workspace.id,
        tx as unknown as PrismaClient
      );

      return { user, workspace, session };
    },
    { timeout: 15000, maxWait: 10000 }
  );

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const verifyUrl = `${appUrl}/verify-email?token=${encodeURIComponent(rawVerifyToken)}`;

  await sendTransactionalEmail({
    to: result.user.email,
    subject: "Verify your email address",
    text: `Verify your account by opening: ${verifyUrl}`,
    actionUrl: verifyUrl,
    kind: "verify_email",
  });

  await writeAuditLog(
    {
      workspaceId: result.workspace.id,
      userId: result.user.id,
      action: "user.registered",
      entityType: "user",
      entityId: result.user.id,
      metadata: { workspaceCreated: result.workspace.id },
      ipAddress,
    },
    client
  );

  return {
    user: toAuthenticatedUser(result.user),
    workspace: result.workspace,
    session: result.session,
  };
}

export async function loginUser(
  input: { email: string; password: string },
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const user = await client.user.findUnique({ where: { email: input.email } });
  if (!user) {
    await writeAuditLog(
      {
        action: "auth.login_failed",
        entityType: "user",
        metadata: { reason: "unknown_email" },
        ipAddress,
      },
      client
    );
    throw new AuthError("INVALID_CREDENTIALS", "Invalid email or password", 401);
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    await writeAuditLog(
      {
        userId: user.id,
        action: "auth.login_failed",
        entityType: "user",
        entityId: user.id,
        metadata: { reason: "invalid_password" },
        ipAddress,
      },
      client
    );
    throw new AuthError("INVALID_CREDENTIALS", "Invalid email or password", 401);
  }

  const session = await createSessionRecord(user.id, client);

  await writeAuditLog(
    {
      userId: user.id,
      action: "auth.login",
      entityType: "session",
      entityId: session.sessionId,
      ipAddress,
    },
    client
  );

  return {
    user: toAuthenticatedUser(user),
    session,
  };
}

export async function logoutSession(
  sessionId: string,
  userId: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  await client.session.deleteMany({ where: { id: sessionId } });
  await writeAuditLog(
    {
      userId,
      action: "auth.logout",
      entityType: "session",
      entityId: sessionId,
      ipAddress,
    },
    client
  );
}

export async function verifyEmailToken(
  rawToken: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const record = await client.emailVerificationToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!record) {
    throw new AuthError("INVALID_TOKEN", "Invalid verification token", 400);
  }
  if (record.usedAt) {
    throw new AuthError("TOKEN_USED", "Verification token has already been used", 400);
  }
  if (record.expiresAt <= now) {
    throw new AuthError("TOKEN_EXPIRED", "Verification token has expired", 400);
  }

  await client.$transaction(async (tx) => {
    const claimed = await tx.emailVerificationToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 0) {
      throw new AuthError("TOKEN_USED", "Verification token has already been used", 400);
    }

    await tx.user.update({
      where: { id: record.userId },
      data: { emailVerifiedAt: record.user.emailVerifiedAt ?? now },
    });
  });

  await writeAuditLog(
    {
      userId: record.userId,
      action: "user.email_verified",
      entityType: "user",
      entityId: record.userId,
      ipAddress,
    },
    client
  );

  return { verified: true };
}

export async function resendVerificationEmail(
  email: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const user = await client.user.findUnique({ where: { email } });
  if (!user || user.emailVerifiedAt) {
    return { sent: true };
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + EMAIL_VERIFY_TTL_MS);

  await client.$transaction(async (tx) => {
    await tx.emailVerificationToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    });
    await tx.emailVerificationToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const verifyUrl = `${appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;

  await sendTransactionalEmail({
    to: user.email,
    subject: "Verify your email address",
    text: `Verify your account by opening: ${verifyUrl}`,
    actionUrl: verifyUrl,
    kind: "verify_email",
  });

  await writeAuditLog(
    {
      userId: user.id,
      action: "user.verification_resent",
      entityType: "user",
      entityId: user.id,
      ipAddress,
    },
    client
  );

  return { sent: true };
}

export async function requestPasswordReset(
  email: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const user = await client.user.findUnique({ where: { email } });
  if (!user) {
    return { sent: true };
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

  await client.$transaction(async (tx) => {
    await tx.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    });
    await tx.passwordResetToken.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt,
      },
    });
  });

  const appUrl = process.env.APP_URL || "http://localhost:3000";
  const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

  await sendTransactionalEmail({
    to: user.email,
    subject: "Reset your password",
    text: `Reset your password by opening: ${resetUrl}`,
    actionUrl: resetUrl,
    kind: "password_reset",
  });

  await writeAuditLog(
    {
      userId: user.id,
      action: "auth.password_reset_requested",
      entityType: "user",
      entityId: user.id,
      ipAddress,
    },
    client
  );

  return { sent: true };
}

export async function resetPasswordWithToken(
  rawToken: string,
  newPassword: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const record = await client.passwordResetToken.findUnique({
    where: { tokenHash },
  });

  if (!record) {
    throw new AuthError("INVALID_TOKEN", "Invalid password reset token", 400);
  }
  if (record.usedAt) {
    throw new AuthError("TOKEN_USED", "Password reset token has already been used", 400);
  }
  if (record.expiresAt <= now) {
    throw new AuthError("TOKEN_EXPIRED", "Password reset token has expired", 400);
  }

  const passwordHash = await hashPassword(newPassword);

  await client.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 0) {
      throw new AuthError("TOKEN_USED", "Password reset token has already been used", 400);
    }

    await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash },
    });

    await tx.session.deleteMany({
      where: { userId: record.userId },
    });
  });

  await writeAuditLog(
    {
      userId: record.userId,
      action: "auth.password_reset",
      entityType: "user",
      entityId: record.userId,
      ipAddress,
    },
    client
  );

  return { reset: true };
}

export async function updateUserProfile(
  userId: string,
  name: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const user = await client.user.update({
    where: { id: userId },
    data: { name },
  });

  await writeAuditLog(
    {
      userId,
      action: "user.profile_updated",
      entityType: "user",
      entityId: userId,
      metadata: { name },
      ipAddress,
    },
    client
  );

  return toAuthenticatedUser(user);
}

export async function deleteUserAccount(
  userId: string,
  password: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const user = await client.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, passwordHash: true },
  });

  if (!user) {
    throw new AuthError("NOT_FOUND", "Account not found", 404);
  }

  const validPassword = await verifyPassword(password, user.passwordHash);
  if (!validPassword) {
    throw new AuthError("INVALID_CREDENTIALS", "Incorrect password", 401);
  }

  const ownedWorkspaces = await client.workspace.findMany({
    where: { ownerId: userId },
    include: {
      _count: {
        select: { members: true },
      },
    },
  });

  const sharedOwned = ownedWorkspaces.find((ws) => ws._count.members > 1);
  if (sharedOwned) {
    throw new AuthError(
      "WORKSPACE_HAS_OTHER_MEMBERS",
      `Workspace "${sharedOwned.name}" still has other members. Delete or remove other members first.`,
      409
    );
  }

  const ownedWorkspaceIds = ownedWorkspaces.map((ws) => ws.id);
  const connections = await client.googleConnection.findMany({
    where: {
      OR: [
        { userId },
        ...(ownedWorkspaceIds.length > 0
          ? [{ workspaceId: { in: ownedWorkspaceIds } }]
          : []),
      ],
    },
    select: {
      id: true,
      encryptedRefreshToken: true,
      encryptedAccessToken: true,
    },
  });

  await revokeGoogleConnectionsBestEffort(connections);

  await client.$transaction(async (tx) => {
    for (const wsId of ownedWorkspaceIds) {
      await cancelActiveSyncJobs(
        {
          workspaceId: wsId,
          reason: "Cancelled because the workspace owner deleted their account.",
        },
        tx as unknown as PrismaClient
      );
    }

    if (connections.length > 0) {
      await tx.googleConnection.deleteMany({
        where: { id: { in: connections.map((c) => c.id) } },
      });
    }

    if (ownedWorkspaceIds.length > 0) {
      await tx.workspace.deleteMany({
        where: { id: { in: ownedWorkspaceIds } },
      });
    }

    await tx.session.deleteMany({ where: { userId } });
    await tx.user.delete({ where: { id: userId } });
  });

  await writeAuditLog(
    {
      workspaceId: null,
      userId: null,
      action: "account.deleted",
      entityType: "user",
      entityId: userId,
      metadata: {
        deletedWorkspacesCount: ownedWorkspaceIds.length,
        revokedConnectionsCount: connections.length,
      },
      ipAddress,
    },
    client
  );

  return {
    deleted: true,
    deletedWorkspacesCount: ownedWorkspaceIds.length,
    revokedConnectionsCount: connections.length,
  };
}
