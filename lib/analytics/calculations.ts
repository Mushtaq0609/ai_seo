export interface MetricDelta {
  current: number;
  previous: number;
  absoluteChange: number;
  percentChange: number | null;
}

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "gclid",
  "fbclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
]);

export function computeCtr(clicks: number, impressions: number): number {
  if (impressions <= 0) return 0;
  return clicks / impressions;
}

export function computeWeightedPosition(
  weightedPositionSum: number,
  impressions: number
): number {
  if (impressions <= 0) return 0;
  return weightedPositionSum / impressions;
}

export function computeEngagementRate(engagedSessions: number, sessions: number): number {
  if (sessions <= 0) return 0;
  return engagedSessions / sessions;
}

export function computeDelta(current: number, previous: number): MetricDelta {
  const absoluteChange = current - previous;
  let percentChange: number | null;

  if (previous === 0) {
    percentChange = current === 0 ? 0 : null;
  } else {
    percentChange = ((current - previous) / Math.abs(previous)) * 100;
  }

  return {
    current,
    previous,
    absoluteChange,
    percentChange,
  };
}

/**
 * Normalizes a full GSC URL (https://example.com/blog/post/?utm_source=x) or a
 * GA4 landingPagePlusQueryString (/blog/post?utm_source=x) into a canonical path
 * string for deterministic joining without conflating source metrics.
 */
export function normalizeUrlPath(rawUrlOrPath: string): string {
  const trimmed = rawUrlOrPath.trim();
  if (!trimmed || trimmed === "(not set)") return "(not set)";

  let pathname = "/";
  let searchParams = new URLSearchParams();

  try {
    const parsed = /^https?:\/\//i.test(trimmed)
      ? new URL(trimmed)
      : new URL(trimmed.startsWith("/") ? trimmed : `/${trimmed}`, "https://placeholder.local");
    pathname = parsed.pathname || "/";
    searchParams = parsed.searchParams;
  } catch {
    const noHash = trimmed.split("#")[0] ?? trimmed;
    const [rawPath, rawQuery] = noHash.split("?");
    pathname = rawPath ? (rawPath.startsWith("/") ? rawPath : `/${rawPath}`) : "/";
    if (rawQuery) {
      searchParams = new URLSearchParams(rawQuery);
    }
  }

  let normalizedPath = pathname.replace(/\/{2,}/g, "/").toLowerCase();
  if (normalizedPath.length > 1 && normalizedPath.endsWith("/")) {
    normalizedPath = normalizedPath.slice(0, -1);
  }
  if (!normalizedPath.startsWith("/")) {
    normalizedPath = `/${normalizedPath}`;
  }

  const keptParams: Array<[string, string]> = [];
  for (const [key, val] of searchParams.entries()) {
    if (!TRACKING_PARAMS.has(key.toLowerCase())) {
      keptParams.push([key, val]);
    }
  }

  if (keptParams.length === 0) {
    return normalizedPath;
  }

  keptParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const qs = new URLSearchParams(keptParams).toString();
  return qs ? `${normalizedPath}?${qs}` : normalizedPath;
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvDocument(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(","),
    ...rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(",")),
  ];
  return lines.join("\r\n");
}
