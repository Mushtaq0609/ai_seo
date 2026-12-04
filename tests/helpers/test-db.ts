import { prisma } from "@/lib/db";
import { seedPlans } from "@/prisma/seed";

export { prisma };

export async function resetTestDatabase() {
  const rows = await prisma.$queryRaw<Array<{ db: string | null }>>`SELECT DATABASE() AS db`;
  const activeDb = rows[0]?.db ?? "";
  if (!activeDb.endsWith("_test")) {
    throw new Error(`Refusing to wipe non-test database: "${activeDb}"`);
  }

  await prisma.auditLog.deleteMany();
  await prisma.rateLimit.deleteMany();
  await prisma.technicalPageAudit.deleteMany();
  await prisma.technicalAuditRun.deleteMany();
  await prisma.monthlyUsage.deleteMany();
  await prisma.workspaceSubscription.deleteMany();
  await prisma.report.deleteMany();
  await prisma.aiUsageLog.deleteMany();
  await prisma.aiFindingInterpretation.deleteMany();
  await prisma.aiRunSummary.deleteMany();
  await prisma.seoFinding.deleteMany();
  await prisma.analysisRun.deleteMany();
  await prisma.syncLog.deleteMany();
  await prisma.syncJob.deleteMany();
  await prisma.ga4CountryDeviceMetric.deleteMany();
  await prisma.ga4LandingPageMetric.deleteMany();
  await prisma.ga4Property.deleteMany();
  await prisma.gscCountryDeviceMetric.deleteMany();
  await prisma.gscPageQueryMetric.deleteMany();
  await prisma.gscDailyQueryMetric.deleteMany();
  await prisma.gscDailyPageMetric.deleteMany();
  await prisma.gscDailySiteMetric.deleteMany();
  await prisma.gscProperty.deleteMany();
  await prisma.googleConnection.deleteMany();
  await prisma.project.deleteMany();
  await prisma.workspaceMember.deleteMany();
  await prisma.workspace.deleteMany();
  await prisma.emailVerificationToken.deleteMany();
  await prisma.passwordResetToken.deleteMany();
  await prisma.session.deleteMany();
  await prisma.user.deleteMany();
  await seedPlans(prisma);
}

export function extractCookieHeader(response: Response, cookieName: string): string {
  const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] })
    .getSetCookie;
  const setCookies = getSetCookie ? getSetCookie.call(response.headers) : [];
  for (const header of setCookies) {
    const firstPart = header.split(";")[0];
    if (firstPart && firstPart.startsWith(`${cookieName}=`)) {
      return firstPart;
    }
  }
  const single = response.headers.get("set-cookie");
  if (single) {
    const match = single.match(new RegExp(`${cookieName}=([^;]+)`));
    if (match) {
      return `${cookieName}=${match[1]}`;
    }
  }
  return "";
}
