import "dotenv/config";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export const DEFAULT_PLAN_DEFINITIONS = [
  {
    code: "free",
    name: "Free",
    description:
      "For individual website owners starting with verified GSC/GA4 diagnostics and monthly reporting.",
    monthlyPriceCents: 0,
    currency: "USD",
    isPublic: true,
    isActive: true,
    limits: {
      maxWorkspaces: 1,
      maxProjects: 1,
      maxProjectsPerWorkspace: 1,
      maxMembers: 1,
      maxMembersPerWorkspace: 1,
      maxHistoryDays: 28,
      maxSyncDays: 28,
      maxSyncJobsPerMonth: 8,
      maxAnalysisRunsPerMonth: 4,
      maxAiRunsPerMonth: 2,
      maxReportsPerMonth: 1,
      allowPreviousYearComparison: false,
      dailyCronSyncEnabled: false,
    },
  },
  {
    code: "pro",
    name: "Pro",
    description:
      "For growing websites and consultants managing multiple properties with 90-day depth and YoY comparisons.",
    monthlyPriceCents: 2900,
    currency: "USD",
    isPublic: true,
    isActive: true,
    limits: {
      maxWorkspaces: 5,
      maxProjects: 5,
      maxProjectsPerWorkspace: 5,
      maxMembers: 3,
      maxMembersPerWorkspace: 3,
      maxHistoryDays: 90,
      maxSyncDays: 90,
      maxSyncJobsPerMonth: 60,
      maxAnalysisRunsPerMonth: 40,
      maxAiRunsPerMonth: 30,
      maxReportsPerMonth: 20,
      allowPreviousYearComparison: true,
      dailyCronSyncEnabled: true,
    },
  },
  {
    code: "agency",
    name: "Agency",
    description:
      "For SEO agencies running multi-client workspaces, team collaboration, 16-month history, and client PDF exports.",
    monthlyPriceCents: 7900,
    currency: "USD",
    isPublic: true,
    isActive: true,
    limits: {
      maxWorkspaces: 25,
      maxProjects: 25,
      maxProjectsPerWorkspace: 25,
      maxMembers: 15,
      maxMembersPerWorkspace: 15,
      maxHistoryDays: 480,
      maxSyncDays: 480,
      maxSyncJobsPerMonth: 300,
      maxAnalysisRunsPerMonth: 200,
      maxAiRunsPerMonth: 150,
      maxReportsPerMonth: 100,
      allowPreviousYearComparison: true,
      dailyCronSyncEnabled: true,
    },
  },
] as const;

export async function seedPlans(client: PrismaClient = prisma) {
  for (const plan of DEFAULT_PLAN_DEFINITIONS) {
    await client.plan.upsert({
      where: { code: plan.code },
      update: {
        name: plan.name,
        description: plan.description,
        monthlyPriceCents: plan.monthlyPriceCents,
        currency: plan.currency,
        limits: plan.limits,
        isPublic: plan.isPublic,
        isActive: plan.isActive,
      },
      create: {
        code: plan.code,
        name: plan.name,
        description: plan.description,
        monthlyPriceCents: plan.monthlyPriceCents,
        currency: plan.currency,
        limits: plan.limits,
        isPublic: plan.isPublic,
        isActive: plan.isActive,
      },
    });
  }

  // Ensure any pre-existing workspaces have a WorkspaceSubscription record
  const freePlan = await client.plan.findUnique({ where: { code: "free" } });
  if (freePlan) {
    const workspacesWithoutSub = await client.workspace.findMany({
      where: { subscription: null },
      select: { id: true, planId: true },
    });

    if (workspacesWithoutSub.length > 0) {
      const now = new Date();
      const periodStart = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0)
      );
      const periodEnd = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0)
      );

      for (const ws of workspacesWithoutSub) {
        await client.workspaceSubscription.create({
          data: {
            workspaceId: ws.id,
            planId: ws.planId ?? freePlan.id,
            status: "ACTIVE",
            provider: "NONE",
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            cancelAtPeriodEnd: false,
          },
        });
      }
    }
  }
}

async function main() {
  await seedPlans();
  console.log("Seeded default plans: free, pro, agency");
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
