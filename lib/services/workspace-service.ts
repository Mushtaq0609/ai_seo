import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/auth";
import { generateOpaqueToken } from "@/lib/crypto";
import { revokeGoogleConnectionsBestEffort } from "@/lib/google/oauth";
import { requireWorkspaceMember } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import {
  enforceWorkspaceMemberLimit,
  provisionFreeSubscriptionForWorkspace,
} from "@/lib/services/usage-service";
import { cancelActiveSyncJobs } from "@/lib/workers/sync-utils";

function slugifyName(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return base || "workspace";
}

export async function listWorkspacesForUser(userId: string, client: PrismaClient = prisma) {
  const memberships = await client.workspaceMember.findMany({
    where: { userId },
    include: {
      workspace: {
        include: {
          plan: true,
          _count: {
            select: {
              projects: true,
              members: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  return memberships.map((m) => ({
    id: m.workspace.id,
    name: m.workspace.name,
    slug: m.workspace.slug,
    ownerId: m.workspace.ownerId,
    role: m.role,
    plan: m.workspace.plan
      ? {
          code: m.workspace.plan.code,
          name: m.workspace.plan.name,
          limits: m.workspace.plan.limits,
        }
      : null,
    counts: m.workspace._count,
    createdAt: m.workspace.createdAt,
  }));
}

export async function createWorkspace(
  userId: string,
  name: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const freePlan = await client.plan.findUnique({ where: { code: "free" } });
  const slug = `${slugifyName(name)}-${generateOpaqueToken(3)}`;

  const workspace = await client.workspace.create({
    data: {
      name,
      slug,
      ownerId: userId,
      planId: freePlan?.id ?? null,
      members: {
        create: {
          userId,
          role: "OWNER",
        },
      },
    },
    include: {
      plan: true,
      _count: {
        select: { projects: true, members: true },
      },
    },
  });

  await provisionFreeSubscriptionForWorkspace(workspace.id, client);

  await writeAuditLog(
    {
      workspaceId: workspace.id,
      userId,
      action: "workspace.created",
      entityType: "workspace",
      entityId: workspace.id,
      metadata: { name },
      ipAddress,
    },
    client
  );

  return workspace;
}

export async function getWorkspaceDetail(
  userId: string,
  workspaceId: string,
  client: PrismaClient = prisma
) {
  const { membership } = await requireWorkspaceMember(userId, workspaceId, "MEMBER", client);

  const workspace = await client.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    include: {
      plan: true,
      members: {
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              emailVerifiedAt: true,
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      _count: {
        select: { projects: true, members: true },
      },
    },
  });

  return {
    ...workspace,
    currentUserRole: membership.role,
  };
}

export async function updateWorkspace(
  userId: string,
  workspaceId: string,
  name: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  await requireWorkspaceMember(userId, workspaceId, "ADMIN", client);

  const updated = await client.workspace.update({
    where: { id: workspaceId },
    data: { name },
  });

  await writeAuditLog(
    {
      workspaceId,
      userId,
      action: "workspace.updated",
      entityType: "workspace",
      entityId: workspaceId,
      metadata: { name },
      ipAddress,
    },
    client
  );

  return updated;
}

export async function addWorkspaceMemberByEmail(
  actorUserId: string,
  workspaceId: string,
  email: string,
  role: "ADMIN" | "MEMBER" = "MEMBER",
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  await requireWorkspaceMember(actorUserId, workspaceId, "ADMIN", client);
  await enforceWorkspaceMemberLimit(workspaceId, client);

  const normalizedEmail = email.trim().toLowerCase();
  const targetUser = await client.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true, name: true, email: true, emailVerifiedAt: true },
  });

  if (!targetUser) {
    throw new AuthError(
      "USER_NOT_FOUND",
      "No registered user exists with that email address.",
      404
    );
  }

  const existing = await client.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId,
        userId: targetUser.id,
      },
    },
  });

  if (existing) {
    throw new AuthError(
      "MEMBER_ALREADY_EXISTS",
      "This user is already a member of this workspace.",
      409
    );
  }

  const member = await client.workspaceMember.create({
    data: {
      workspaceId,
      userId: targetUser.id,
      role,
    },
    include: {
      user: {
        select: { id: true, name: true, email: true, emailVerifiedAt: true },
      },
    },
  });

  await writeAuditLog(
    {
      workspaceId,
      userId: actorUserId,
      action: "workspace.member_added",
      entityType: "workspace_member",
      entityId: member.id,
      metadata: { addedUserId: targetUser.id, role },
      ipAddress,
    },
    client
  );

  return member;
}

export async function deleteWorkspace(
  userId: string,
  workspaceId: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { workspace } = await requireWorkspaceMember(userId, workspaceId, "OWNER", client);

  const connections = await client.googleConnection.findMany({
    where: { workspaceId },
    select: {
      id: true,
      encryptedRefreshToken: true,
      encryptedAccessToken: true,
    },
  });

  await revokeGoogleConnectionsBestEffort(connections);

  await client.$transaction(async (tx) => {
    await cancelActiveSyncJobs(
      {
        workspaceId,
        reason: "Cancelled because the workspace was deleted.",
      },
      tx as unknown as PrismaClient
    );

    if (connections.length > 0) {
      await tx.googleConnection.deleteMany({ where: { workspaceId } });
    }

    await tx.workspace.delete({
      where: { id: workspaceId },
    });
  });

  await writeAuditLog(
    {
      workspaceId: null,
      userId,
      action: "workspace.deleted",
      entityType: "workspace",
      entityId: workspaceId,
      metadata: {
        name: workspace.name,
        slug: workspace.slug,
        revokedConnectionsCount: connections.length,
      },
      ipAddress,
    },
    client
  );

  return {
    deleted: true,
    revokedConnectionsCount: connections.length,
  };
}
