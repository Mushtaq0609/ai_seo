import { AuthError } from "@/lib/auth";
import { resolveDateRanges } from "@/lib/analytics/date-ranges";

export function parseAnalyticsSearchParams(requestUrl: string) {
  const url = new URL(requestUrl);
  const preset = url.searchParams.get("preset");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const compare = url.searchParams.get("compare");
  const search = url.searchParams.get("search");
  const sort = url.searchParams.get("sort");
  const dir = url.searchParams.get("dir");
  const pageRaw = Number(url.searchParams.get("page") ?? "1");
  const pageSizeRaw = Number(url.searchParams.get("pageSize") ?? "25");

  try {
    resolveDateRanges({ preset, from, to, compare });
  } catch (err) {
    throw new AuthError(
      "INVALID_DATE_RANGE",
      err instanceof Error ? err.message : "Invalid date range parameters",
      400
    );
  }

  return {
    preset,
    from,
    to,
    compare,
    search,
    sort,
    dir,
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
    pageSize:
      Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1
        ? Math.min(100, Math.floor(pageSizeRaw))
        : 25,
    type: url.searchParams.get("type"),
  };
}
