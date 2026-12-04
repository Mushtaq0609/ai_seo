export type GscDimension = "date" | "page" | "query" | "country" | "device";

export interface GscSiteEntry {
  siteUrl: string;
  propertyType: "DOMAIN" | "URL_PREFIX";
  permissionLevel: string;
}

export interface GscAnalyticsRow {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface GscPaginatedQueryResult {
  rows: GscAnalyticsRow[];
  isPartial: boolean;
  pagesFetched: number;
}

export class GscApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function listGscSites(accessToken: string): Promise<GscSiteEntry[]> {
  const res = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; status?: string };
    };
    throw new GscApiError(
      res.status,
      errBody.error?.status || "GSC_SITES_FAILED",
      errBody.error?.message || `GSC sites.list failed with status ${res.status}`
    );
  }

  const data = (await res.json()) as {
    siteEntry?: Array<{ siteUrl?: string; permissionLevel?: string }>;
  };

  return (data.siteEntry ?? [])
    .filter((entry): entry is { siteUrl: string; permissionLevel?: string } => Boolean(entry.siteUrl))
    .map((entry) => ({
      siteUrl: entry.siteUrl,
      propertyType: entry.siteUrl.startsWith("sc-domain:") ? "DOMAIN" : "URL_PREFIX",
      permissionLevel: entry.permissionLevel ?? "siteRestrictedUser",
    }));
}

export async function querySearchAnalyticsPaginated(
  accessToken: string,
  siteUrl: string,
  options: {
    startDate: string;
    endDate: string;
    dimensions: GscDimension[];
    rowLimit?: number;
    maxPages?: number;
  }
): Promise<GscPaginatedQueryResult> {
  const rowLimit = Math.min(options.rowLimit ?? 25000, 25000);
  const maxPages = options.maxPages ?? 8;
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(
    siteUrl
  )}/searchAnalytics/query`;

  const allRows: GscAnalyticsRow[] = [];
  let startRow = 0;
  let pagesFetched = 0;
  let isPartial = false;

  while (pagesFetched < maxPages) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        startDate: options.startDate,
        endDate: options.endDate,
        dimensions: options.dimensions,
        rowLimit,
        startRow,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; status?: string };
      };
      throw new GscApiError(
        res.status,
        errBody.error?.status || "GSC_QUERY_FAILED",
        errBody.error?.message || `GSC searchanalytics.query failed with status ${res.status}`
      );
    }

    const data = (await res.json()) as { rows?: GscAnalyticsRow[] };
    const batch = data.rows ?? [];
    pagesFetched += 1;

    if (batch.length === 0) {
      break;
    }

    allRows.push(...batch);

    if (batch.length < rowLimit) {
      break;
    }

    startRow += rowLimit;
    if (pagesFetched === maxPages) {
      isPartial = true;
    }
  }

  return {
    rows: allRows,
    isPartial,
    pagesFetched,
  };
}
