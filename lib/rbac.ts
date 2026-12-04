import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/auth";
import type { PrismaClient, Project, Workspace, WorkspaceMember, WorkspaceRole } from "@prisma/client";

const ROLE_WEIGHT: Record<WorkspaceRole, number> = {
  MEMBER: 1,
  ADMIN: 2,
  OWNER: 3,
};

export interface WorkspaceAccessContext {
  workspace: Workspace;
  membership: WorkspaceMember;
}

export interface ProjectAccessContext extends WorkspaceAccessContext {
  project: Project;
}

export function hasRequiredRole(actual: WorkspaceRole, minimum: WorkspaceRole): boolean {
  return ROLE_WEIGHT[actual] >= ROLE_WEIGHT[minimum];
}

export async function requireWorkspaceMember(
  userId: string,
  workspaceId: string,
  minimumRole: WorkspaceRole = "MEMBER",
  client: PrismaClient = prisma
): Promise<WorkspaceAccessContext> {
  const membership = await client.workspaceMember.findUnique({
    where: {
      workspaceId_userId: {
        workspaceId,
        userId,
      },
    },
    include: {
      workspace: true,
    },
  });

  if (!membership) {
    throw new AuthError("FORBIDDEN", "You do not have access to this workspace", 403);
  }

  if (!hasRequiredRole(membership.role, minimumRole)) {
    throw new AuthError("FORBIDDEN", "Insufficient workspace permissions", 403);
  }

  return {
    workspace: membership.workspace,
    membership,
  };
}

export async function requireProjectAccess(
  userId: string,
  projectId: string,
  minimumRole: WorkspaceRole = "MEMBER",
  client: PrismaClient = prisma
): Promise<ProjectAccessContext> {
  const project = await client.project.findUnique({
    where: { id: projectId },
  });

  if (!project) {
    throw new AuthError("NOT_FOUND", "Project not found", 404);
  }

  const access = await requireWorkspaceMember(userId, project.workspaceId, minimumRole, client);
  return {
    ...access,
    project,
  };
}
