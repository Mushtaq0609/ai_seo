import { notFound } from "next/navigation";
import { AuthError } from "@/lib/auth";
import { requireAppContext } from "@/lib/server-context";
import { getProjectById } from "@/lib/services/project-service";
import { AnalyticsDashboardClient } from "@/components/AnalyticsDashboardClient";

type PageProps = {
  params: Promise<{ projectId: string }>;
};

export default async function ProjectAnalyticsPage({ params }: PageProps) {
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

  return (
    <AnalyticsDashboardClient
      projectId={detail.project.id}
      projectName={detail.project.name}
    />
  );
}
