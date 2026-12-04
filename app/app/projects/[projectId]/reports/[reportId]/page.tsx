import { notFound } from "next/navigation";
import { AuthError } from "@/lib/auth";
import { requireAppContext } from "@/lib/server-context";
import { getProjectReportDetail } from "@/lib/services/report-service";
import { ReportPreviewClient } from "@/components/ReportPreviewClient";

type PageProps = {
  params: Promise<{ projectId: string; reportId: string }>;
};

export default async function ProjectReportDetailPage({ params }: PageProps) {
  const { user } = await requireAppContext();
  const { projectId, reportId } = await params;

  let detail;
  try {
    detail = await getProjectReportDetail(user.id, projectId, reportId);
  } catch (err) {
    if (err instanceof AuthError && (err.status === 403 || err.status === 404)) {
      notFound();
    }
    throw err;
  }

  return (
    <ReportPreviewClient
      projectId={projectId}
      reportId={detail.report.id}
      title={detail.report.title}
      createdAt={detail.report.createdAt}
      includedSections={detail.report.includedSections}
      snapshotData={detail.report.snapshotData}
    />
  );
}
