export interface Ga4PropertySummary {
  propertyId: string; // e.g. "properties/123456789"
  displayName: string;
  accountName: string | null;
}

export interface Ga4ReportRow {
  dimensions: string[];
  sessions: number;
  engagedSessions: number;
  engagementRate: number;
  keyEvents: number;
}

export interface Ga4PaginatedReportResult {
  rows: Ga4ReportRow[];
  isPartial: boolean;
  dataLossFromOtherRow: boolean;
  isSampled: boolean;
  pagesFetched: number;
}

export class Ga4ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly isQuotaError: boolean;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.isQuotaError = status === 429 || code === "RESOURCE_EXHAUSTED";
  }
}

export function normalizeGa4Date(yyyymmdd: string): string {
  if (/^\d{8}$/.test(yyyymmdd)) {
    return `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`;
  }
  return yyyymmdd;
}

export async function listGa4Properties(accessToken: string): Promise<Ga4PropertySummary[]> {
  const properties: Ga4PropertySummary[] = [];
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const url = new URL("https://analyticsadmin.googleapis.com/v1beta/accountSummaries");
    url.searchParams.set("pageSize", "200");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; status?: string };
      };
      throw new Ga4ApiError(
        res.status,
        errBody.error?.status || "GA4_ADMIN_FAILED",
        errBody.error?.message || `GA4 accountSummaries failed with status ${res.status}`
      );
    }

    const data = (await res.json()) as {
      accountSummaries?: Array<{
        displayName?: string;
        propertySummaries?: Array<{
          property?: string;
          displayName?: string;
        }>;
      }>;
      nextPageToken?: string;
    };

    for (const account of data.accountSummaries ?? []) {
      for (const prop of account.propertySummaries ?? []) {
        if (!prop.property) continue;
        properties.push({
          propertyId: prop.property,
          displayName: prop.displayName || prop.property,
          accountName: account.displayName ?? null,
        });
      }
    }

    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 20);

  return properties;
}

export async function runGa4OrganicReportPaginated(
  accessToken: string,
  propertyId: string,
  options: {
    startDate: string;
    endDate: string;
    dimensions: Array<"date" | "landingPagePlusQueryString" | "country" | "deviceCategory">;
    limit?: number;
    maxPages?: number;
  }
): Promise<Ga4PaginatedReportResult> {
  const normalizedProperty = propertyId.startsWith("properties/")
    ? propertyId
    : `properties/${propertyId}`;
  const limit = Math.min(options.limit ?? 10000, 100000);
  const maxPages = options.maxPages ?? 8;
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/${normalizedProperty}:runReport`;

  const allRows: Ga4ReportRow[] = [];
  let offset = 0;
  let pagesFetched = 0;
  let isPartial = false;
  let dataLossFromOtherRow = false;
  let isSampled = false;

  while (pagesFetched < maxPages) {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [{ startDate: options.startDate, endDate: options.endDate }],
        dimensions: options.dimensions.map((name) => ({ name })),
        metrics: [
          { name: "sessions" },
          { name: "engagedSessions" },
          { name: "engagementRate" },
          { name: "keyEvents" },
        ],
        dimensionFilter: {
          filter: {
            fieldName: "sessionDefaultChannelGroup",
            stringFilter: {
              matchType: "EXACT",
              value: "Organic Search",
            },
          },
        },
        returnPropertyQuota: true,
        limit,
        offset,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as {
        error?: { message?: string; status?: string };
      };
      throw new Ga4ApiError(
        res.status,
        errBody.error?.status || "GA4_REPORT_FAILED",
        errBody.error?.message || `GA4 runReport failed with status ${res.status}`
      );
    }

    const data = (await res.json()) as {
      rows?: Array<{
        dimensionValues?: Array<{ value?: string }>;
        metricValues?: Array<{ value?: string }>;
      }>;
      metadata?: {
        dataLossFromOtherRow?: boolean;
        samplingMetadatas?: Array<unknown>;
      };
    };

    if (data.metadata?.dataLossFromOtherRow) {
      dataLossFromOtherRow = true;
    }
    if (data.metadata?.samplingMetadatas && data.metadata.samplingMetadatas.length > 0) {
      isSampled = true;
    }

    const batch = data.rows ?? [];
    pagesFetched += 1;

    if (batch.length === 0) {
      break;
    }

    for (const row of batch) {
      const dims = (row.dimensionValues ?? []).map((d) => d.value ?? "");
      const m = row.metricValues ?? [];
      const sessions = Math.max(0, Math.round(Number(m[0]?.value ?? 0) || 0));
      const engagedSessions = Math.max(0, Math.round(Number(m[1]?.value ?? 0) || 0));
      const engagementRate = Number(m[2]?.value ?? 0) || 0;
      const keyEvents = Math.max(0, Math.round(Number(m[3]?.value ?? 0) || 0));

      allRows.push({
        dimensions: dims,
        sessions,
        engagedSessions,
        engagementRate,
        keyEvents,
      });
    }

    if (batch.length < limit) {
      break;
    }

    offset += limit;
    if (pagesFetched === maxPages) {
      isPartial = true;
    }
  }

  return {
    rows: allRows,
    isPartial,
    dataLossFromOtherRow,
    isSampled,
    pagesFetched,
  };
}
