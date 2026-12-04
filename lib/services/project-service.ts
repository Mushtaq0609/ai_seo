import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireProjectAccess, requireWorkspaceMember } from "@/lib/rbac";
import { writeAuditLog } from "@/lib/audit";
import { enforceProjectCreationLimit } from "@/lib/services/usage-service";

export interface ProjectInput {
  name: string;
  websiteDomain: string;
  websiteUrl: string;
  timezone: string;
  country: string;
  preferredReportingSettings?: Record<string, unknown>;
}

export async function listProjectsForWorkspace(
  userId: string,
  workspaceId: string,
  client: PrismaClient = prisma
) {
  await requireWorkspaceMember(userId, workspaceId, "MEMBER", client);

  return client.project.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "desc" },
  });
}

export async function createProject(
  userId: string,
  workspaceId: string,
  input: ProjectInput,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  await requireWorkspaceMember(userId, workspaceId, "ADMIN", client);
  await enforceProjectCreationLimit(workspaceId, client);

  const project = await client.project.create({
    data: {
      workspaceId,
      name: input.name,
      websiteDomain: input.websiteDomain,
      websiteUrl: input.websiteUrl,
      timezone: input.timezone,
      country: input.country,
      preferredReportingSettings: input.preferredReportingSettings
        ? (input.preferredReportingSettings as Prisma.InputJsonValue)
        : Prisma.JsonNull,
    },
  });

  await writeAuditLog(
    {
      workspaceId,
      userId,
      action: "project.created",
      entityType: "project",
      entityId: project.id,
      metadata: { name: project.name, websiteDomain: project.websiteDomain },
      ipAddress,
    },
    client
  );

  return project;
}

export async function getProjectById(
  userId: string,
  projectId: string,
  client: PrismaClient = prisma
) {
  const { project, workspace, membership } = await requireProjectAccess(
    userId,
    projectId,
    "MEMBER",
    client
  );

  return {
    project,
    workspace,
    role: membership.role,
  };
}

export async function updateProject(
  userId: string,
  projectId: string,
  input: Partial<ProjectInput>,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "ADMIN", client);

  const updated = await client.project.update({
    where: { id: projectId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.websiteDomain !== undefined ? { websiteDomain: input.websiteDomain } : {}),
      ...(input.websiteUrl !== undefined ? { websiteUrl: input.websiteUrl } : {}),
      ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      ...(input.country !== undefined ? { country: input.country } : {}),
      ...(input.preferredReportingSettings !== undefined
        ? {
            preferredReportingSettings: input.preferredReportingSettings as Prisma.InputJsonValue,
          }
        : {}),
    },
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "project.updated",
      entityType: "project",
      entityId: projectId,
      metadata: { updatedFields: Object.keys(input) },
      ipAddress,
    },
    client
  );

  return updated;
}

export async function deleteProject(
  userId: string,
  projectId: string,
  ipAddress?: string,
  client: PrismaClient = prisma
) {
  const { project } = await requireProjectAccess(userId, projectId, "ADMIN", client);

  await client.project.delete({
    where: { id: projectId },
  });

  await writeAuditLog(
    {
      workspaceId: project.workspaceId,
      userId,
      action: "project.deleted",
      entityType: "project",
      entityId: projectId,
      metadata: { name: project.name, websiteDomain: project.websiteDomain },
      ipAddress,
    },
    client
  );

  return { deleted: true };
}
