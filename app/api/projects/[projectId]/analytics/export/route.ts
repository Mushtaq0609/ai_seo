import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/api-handler";
import { requireAuth } from "@/lib/auth";
import { jsonError } from "@/lib/http";
import { buildCsvDocument } from "@/lib/analytics/calculations";
import { parseAnalyticsSearchParams } from "@/lib/analytics/request-params";
import {
  getAnalyticsCountries,
  getAnalyticsDevices,
  getAnalyticsPages,
  getAnalyticsQueries,
} from "@/lib/services/analytics-service";

type RouteContext = { params: Promise<{ projectId: string }> };

export async function GET(request: Request, context: RouteContext) {
  try {
    const ctx = await requireAuth(request);
    const { projectId } = await context.params;
    const params = parseAnalyticsSearchParams(request.url);
    const exportType = params.type ?? "queries";

    let csv = "";
    let filename = `analytics-${exportType}.csv`;

    if (exportType === "queries") {
      const data = await getAnalyticsQueries(ctx.user.id, projectId, {
        ...params,
        page: 1,
        pageSize: 1000,
      });
      filename = `queries-${data.ranges.current.from}-to-${data.ranges.current.to}.csv`;
      csv = buildCsvDocument(
        [
          "Query",
          "Clicks",
          "Prev Clicks",
          "Impressions",
          "Prev Impressions",
          "CTR (%)",
          "Avg Position",
          "Top Landing Page",
        ],
        data.rows.map((r) => [
          r.query,
          r.clicks.current,
          r.clicks.previous,
          r.impressions.current,
          r.impressions.previous,
          (r.ctr.current * 100).toFixed(2),
          r.position.current.toFixed(2),
          r.topPages[0]?.pageUrl ?? "",
        ])
      );
    } else if (exportType === "pages") {
      const data = await getAnalyticsPages(ctx.user.id, projectId, {
        ...params,
        page: 1,
        pageSize: 1000,
      });
      filename = `pages-${data.ranges.current.from}-to-${data.ranges.current.to}.csv`;
      csv = buildCsvDocument(
        [
          "Normalized Path",
          "GSC URL",
          "GSC Clicks",
          "GSC Impressions",
          "GSC CTR (%)",
          "GSC Avg Position",
          "GA4 Landing Page",
          "GA4 Organic Sessions",
          "GA4 Engaged Sessions",
          "GA4 Engagement Rate (%)",
          "GA4 Key Events",
        ],
        data.rows.map((r) => [
          r.normalizedPath,
          r.gscUrl ?? "",
          r.gsc?.clicks.current ?? "",
          r.gsc?.impressions.current ?? "",
          r.gsc ? (r.gsc.ctr.current * 100).toFixed(2) : "",
          r.gsc ? r.gsc.position.current.toFixed(2) : "",
          r.ga4LandingPage ?? "",
          r.ga4?.sessions.current ?? "",
          r.ga4?.engagedSessions.current ?? "",
          r.ga4 ? (r.ga4.engagementRate.current * 100).toFixed(2) : "",
          r.ga4?.keyEvents.current ?? "",
        ])
      );
    } else if (exportType === "countries") {
      const data = await getAnalyticsCountries(ctx.user.id, projectId, params);
      filename = `countries-${data.ranges.current.from}-to-${data.ranges.current.to}.csv`;
      const rows: Array<Array<string | number>> = [
        ...data.gscCountries.map((c) => [
          "GSC",
          c.country,
          c.clicks.current,
          c.impressions.current,
          (c.ctr.current * 100).toFixed(2),
          c.position.current.toFixed(2),
          "",
          "",
          "",
        ]),
        ...data.ga4Countries.map((c) => [
          "GA4",
          c.country,
          "",
          "",
          "",
          "",
          c.sessions.current,
          (c.engagementRate.current * 100).toFixed(2),
          c.keyEvents.current,
        ]),
      ];
      csv = buildCsvDocument(
        [
          "Source",
          "Country",
          "GSC Clicks",
          "GSC Impressions",
          "GSC CTR (%)",
          "GSC Avg Position",
          "GA4 Organic Sessions",
          "GA4 Engagement Rate (%)",
          "GA4 Key Events",
        ],
        rows
      );
    } else if (exportType === "devices") {
      const data = await getAnalyticsDevices(ctx.user.id, projectId, params);
      filename = `devices-${data.ranges.current.from}-to-${data.ranges.current.to}.csv`;
      csv = buildCsvDocument(
        [
          "Device",
          "GSC Clicks",
          "GSC Impressions",
          "GSC CTR (%)",
          "GSC Avg Position",
          "GA4 Organic Sessions",
          "GA4 Engagement Rate (%)",
          "GA4 Key Events",
        ],
        data.rows.map((r) => [
          r.device,
          r.gsc?.clicks.current ?? "",
          r.gsc?.impressions.current ?? "",
          r.gsc ? (r.gsc.ctr.current * 100).toFixed(2) : "",
          r.gsc ? r.gsc.position.current.toFixed(2) : "",
          r.ga4?.sessions.current ?? "",
          r.ga4 ? (r.ga4.engagementRate.current * 100).toFixed(2) : "",
          r.ga4?.keyEvents.current ?? "",
        ])
      );
    } else {
      return jsonError(
        "VALIDATION_ERROR",
        "type must be queries, pages, countries, or devices",
        400
      );
    }

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return handleApiError(err, "GET /api/projects/[projectId]/analytics/export");
  }
}
