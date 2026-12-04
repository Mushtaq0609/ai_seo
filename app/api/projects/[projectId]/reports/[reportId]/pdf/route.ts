import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { generateSeoReportPdf } from "@/lib/reports/pdf-generator";
import { getProjectReportDetail } from "@/lib/services/report-service";

type RouteContext = { params: Promise<{ projectId: string; reportId: string }> };

function sanitizeSlug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "site"
  );
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId, reportId } = await context.params;
    const { report } = await getProjectReportDetail(
      ctx.user.id,
      projectId,
      reportId
    );

    const pdfBuffer = await generateSeoReportPdf({
      title: report.title,
      snapshotData: report.snapshotData,
      includedSections: report.includedSections,
    });

    const slug = sanitizeSlug(
      report.snapshotData.metadata?.websiteDomain || report.title
    );
    const filename = `seo-report-${slug}-${report.dateTo}.pdf`;

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
        "Content-Length": String(pdfBuffer.byteLength),
      },
    });
  } catch (err) {
    return handleApiError(
      err,
      "GET /api/projects/[projectId]/reports/[reportId]/pdf"
    );
  }
}
