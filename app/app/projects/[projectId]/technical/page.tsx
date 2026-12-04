import { notFound } from "next/navigation";
import { AuthError } from "@/lib/auth";
import { requireAppContext } from "@/lib/server-context";
import { getProjectById } from "@/lib/services/project-service";
import { listTechnicalAudits } from "@/lib/technical/auditor";
import {
  TechnicalAuditClient,
  type TechnicalAuditDetail,
  type TechnicalIssueItem,
} from "@/components/TechnicalAuditClient";

type PageProps = {
  params: Promise<{ projectId: string }>;
};

export default async function ProjectTechnicalSeoPage({ params }: PageProps) {
  const { user } = await requireAppContext();
  const { projectId } = await params;

  let detail;
  try {
    detail = await getProjectById(user.id, projectId);
  } catch (err) {
    if (err instanceof AuthError && (err.status === 403 || err.status === 404)) {
      notFound();
    }
    throw err;
  }

  const { latest } = await listTechnicalAudits(user.id, detail.project.id);

  const initialAudit: TechnicalAuditDetail | null = latest
    ? {
        id: latest.id,
        status: latest.status,
        pagesChecked: latest.pagesChecked,
        criticalIssuesCount: latest.criticalIssuesCount,
        warningsCount: latest.warningsCount,
        robotsTxtFound: latest.robotsTxtFound,
        robotsStatus: latest.robotsStatus,
        robotsBlocksAll: latest.robotsBlocksAll,
        sitemapFound: latest.sitemapFound,
        sitemapUrl: latest.sitemapUrl,
        sitemapUrlCount: latest.sitemapUrlCount,
        sitemapGscZeroCount: latest.sitemapGscZeroCount,
        sitemapOrphanSample: Array.isArray(latest.sitemapOrphanSample)
          ? (latest.sitemapOrphanSample as string[])
          : [],
        startedAt: latest.startedAt.toISOString(),
        completedAt: latest.completedAt ? latest.completedAt.toISOString() : null,
        pages: latest.pages.map((p) => ({
          id: p.id,
          url: p.url,
          finalUrl: p.finalUrl,
          normalizedPath: p.normalizedPath,
          httpStatus: p.httpStatus,
          redirectCount: p.redirectCount,
          fetchError: p.fetchError,
          title: p.title,
          titleLength: p.titleLength,
          metaDescription: p.metaDescription,
          metaDescriptionLength: p.metaDescriptionLength,
          canonicalUrl: p.canonicalUrl,
          metaRobots: p.metaRobots,
          isNoindex: p.isNoindex,
          h1Count: p.h1Count,
          h1Text: p.h1Text,
          h2Count: p.h2Count,
          wordCount: p.wordCount,
          totalImages: p.totalImages,
          missingAltImages: p.missingAltImages,
          internalLinksCount: p.internalLinksCount,
          schemaTypes: Array.isArray(p.schemaTypes) ? (p.schemaTypes as string[]) : [],
          issues: Array.isArray(p.issues) ? (p.issues as unknown as TechnicalIssueItem[]) : [],
          criticalCount: p.criticalCount,
          warningCount: p.warningCount,
        })),
      }
    : null;

  return (
    <TechnicalAuditClient
      projectId={detail.project.id}
      projectName={detail.project.name}
      websiteUrl={detail.project.websiteUrl}
      initialAudit={initialAudit}
    />
  );
}
