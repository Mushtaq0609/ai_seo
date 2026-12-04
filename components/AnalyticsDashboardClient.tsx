"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnalyticsTrendChart, type TimeSeriesPoint } from "@/components/AnalyticsTrendChart";
import type { MetricDelta } from "@/lib/analytics/calculations";

type TabType = "queries" | "movements" | "pages" | "countries" | "devices";

interface OverviewResponse {
  ranges: {
    preset: string;
    compareMode: string;
    current: { from: string; to: string; days: number };
    previous: { from: string; to: string; days: number };
  };
  gsc: {
    clicks: MetricDelta;
    impressions: MetricDelta;
    ctr: MetricDelta;
    position: MetricDelta;
  } | null;
  ga4: {
    sessions: MetricDelta;
    engagedSessions: MetricDelta;
    engagementRate: MetricDelta;
    keyEvents: MetricDelta;
  } | null;
  timeSeries: TimeSeriesPoint[];
  dataQuality: {
    gscConnected: boolean;
    gscSiteUrl: string | null;
    lastGscSyncAt: string | null;
    ga4Connected: boolean;
    ga4DisplayName: string | null;
    lastGa4SyncAt: string | null;
    limitations: string[];
  };
}

interface QueryRow {
  query: string;
  clicks: MetricDelta;
  impressions: MetricDelta;
  ctr: MetricDelta;
  position: MetricDelta;
  topPages: Array<{ pageUrl: string; normalizedPath: string; clicks: number; impressions: number }>;
}

interface QueryMovementRow {
  query: string;
  bucket: "lost" | "gained" | "needs_work";
  reason: string;
  clicks: MetricDelta;
  impressions: MetricDelta;
  ctr: MetricDelta;
  position: MetricDelta;
  topPages: Array<{ pageUrl: string; normalizedPath: string; clicks: number; impressions: number }>;
}

interface QueryMovementsResponse {
  counts: {
    all: number;
    lost: number;
    gained: number;
    needsWork: number;
  };
  total: number;
  rows: QueryMovementRow[];
}

interface PageRow {
  normalizedPath: string;
  gscUrl: string | null;
  ga4LandingPage: string | null;
  gsc: {
    clicks: MetricDelta;
    impressions: MetricDelta;
    ctr: MetricDelta;
    position: MetricDelta;
  } | null;
  ga4: {
    sessions: MetricDelta;
    engagedSessions: MetricDelta;
    engagementRate: MetricDelta;
    keyEvents: MetricDelta;
  } | null;
}

interface CountriesResponse {
  gscConnected: boolean;
  ga4Connected: boolean;
  gscCountries: Array<{
    country: string;
    clicks: MetricDelta;
    impressions: MetricDelta;
    ctr: MetricDelta;
    position: MetricDelta;
  }>;
  ga4Countries: Array<{
    country: string;
    sessions: MetricDelta;
    engagedSessions: MetricDelta;
    engagementRate: MetricDelta;
    keyEvents: MetricDelta;
  }>;
}

interface DevicesResponse {
  gscConnected: boolean;
  ga4Connected: boolean;
  rows: Array<{
    device: string;
    gsc: {
      clicks: MetricDelta;
      impressions: MetricDelta;
      ctr: MetricDelta;
      position: MetricDelta;
    } | null;
    ga4: {
      sessions: MetricDelta;
      engagedSessions: MetricDelta;
      engagementRate: MetricDelta;
      keyEvents: MetricDelta;
    } | null;
  }>;
}

function DeltaBadge({
  delta,
  invertGood = false,
}: {
  delta: MetricDelta;
  invertGood?: boolean;
}) {
  if (delta.percentChange === null) {
    return (
      <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-xs font-medium text-indigo-700">
        New
      </span>
    );
  }
  if (delta.absoluteChange === 0) {
    return <span className="text-xs text-slate-500">0.0%</span>;
  }
  const positive = invertGood ? delta.absoluteChange < 0 : delta.absoluteChange > 0;
  const sign = delta.percentChange > 0 ? "+" : "";
  return (
    <span
      className={`text-xs font-medium tabular-nums ${
        positive ? "text-emerald-700" : "text-rose-700"
      }`}
    >
      {sign}
      {delta.percentChange.toFixed(1)}%
    </span>
  );
}

export function AnalyticsDashboardClient({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const [preset, setPreset] = useState("28d");
  const [compare, setCompare] = useState("previous_period");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [appliedRange, setAppliedRange] = useState({
    preset: "28d",
    from: "",
    to: "",
    compare: "previous_period",
  });

  const [activeTab, setActiveTab] = useState<TabType>("queries");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [sort, setSort] = useState("clicks");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [queriesData, setQueriesData] = useState<{ total: number; rows: QueryRow[] } | null>(null);
  const [movementsData, setMovementsData] = useState<QueryMovementsResponse | null>(null);
  const [movementBucket, setMovementBucket] = useState<"all" | "lost" | "gained" | "needs_work">("all");
  const [pagesData, setPagesData] = useState<{ total: number; rows: PageRow[] } | null>(null);
  const [countriesData, setCountriesData] = useState<CountriesResponse | null>(null);
  const [devicesData, setDevicesData] = useState<DevicesResponse | null>(null);

  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingTable, setLoadingTable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedQuery, setExpandedQuery] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  function buildQueryString(extra?: Record<string, string | number>) {
    const sp = new URLSearchParams();
    sp.set("preset", appliedRange.preset);
    if (appliedRange.preset === "custom" && appliedRange.from && appliedRange.to) {
      sp.set("from", appliedRange.from);
      sp.set("to", appliedRange.to);
    }
    sp.set("compare", appliedRange.compare);
    if (extra) {
      for (const [k, v] of Object.entries(extra)) {
        if (v !== "" && v !== undefined) sp.set(k, String(v));
      }
    }
    return sp.toString();
  }

  useEffect(() => {
    let cancelled = false;
    setLoadingOverview(true);
    setError(null);
    fetch(`/api/projects/${projectId}/analytics/overview?${buildQueryString()}`)
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data?.error?.message || "Failed to load analytics overview");
          return;
        }
        setOverview(data);
      })
      .catch(() => {
        if (!cancelled) setError("Network error while loading analytics overview");
      })
      .finally(() => {
        if (!cancelled) setLoadingOverview(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, appliedRange]);

  useEffect(() => {
    let cancelled = false;
    setLoadingTable(true);
    const endpoint = activeTab === "movements" ? "query-movements" : activeTab;
    const qs = buildQueryString({
      search: debouncedSearch,
      sort: activeTab === "movements" ? "impact" : sort,
      dir,
      page,
      pageSize: 25,
      ...(activeTab === "movements" && movementBucket !== "all"
        ? { bucket: movementBucket }
        : {}),
    });
    fetch(`/api/projects/${projectId}/analytics/${endpoint}?${qs}`)
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data?.error?.message || `Failed to load ${activeTab}`);
          return;
        }
        if (activeTab === "queries") setQueriesData(data);
        else if (activeTab === "movements") setMovementsData(data);
        else if (activeTab === "pages") setPagesData(data);
        else if (activeTab === "countries") setCountriesData(data);
        else setDevicesData(data);
      })
      .catch(() => {
        if (!cancelled) setError(`Network error while loading ${activeTab}`);
      })
      .finally(() => {
        if (!cancelled) setLoadingTable(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, appliedRange, activeTab, debouncedSearch, sort, dir, page, movementBucket]);

  function selectPreset(nextPreset: string) {
    setPreset(nextPreset);
    setPage(1);
    if (nextPreset !== "custom") {
      setAppliedRange({ preset: nextPreset, from: "", to: "", compare });
    }
  }

  function applyCustomDates() {
    if (!customFrom || !customTo) return;
    setPage(1);
    setAppliedRange({ preset: "custom", from: customFrom, to: customTo, compare });
  }

  function toggleCompare(nextCompare: string) {
    setCompare(nextCompare);
    setPage(1);
    setAppliedRange((prev) => ({ ...prev, compare: nextCompare }));
  }

  function handleSort(col: string) {
    if (sort === col) {
      setDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSort(col);
      setDir(col === "position" ? "asc" : "desc");
    }
    setPage(1);
  }

  const exportUrl = `/api/projects/${projectId}/analytics/export?${buildQueryString({
    type: activeTab === "movements" ? "queries" : activeTab,
    search: debouncedSearch,
    sort,
    dir,
  })}`;

  const totalItems =
    activeTab === "queries"
      ? queriesData?.total ?? 0
      : activeTab === "movements"
      ? movementsData?.total ?? 0
      : activeTab === "pages"
      ? pagesData?.total ?? 0
      : 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / 25));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            <Link href={`/app/projects/${projectId}`} className="hover:underline">
              {projectName}
            </Link>{" "}
            / Analytics
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Organic Search Analytics</h1>
          {overview && (
            <p className="mt-1 text-xs text-slate-500">
              Current: <strong>{overview.ranges.current.from}</strong> to{" "}
              <strong>{overview.ranges.current.to}</strong> ({overview.ranges.current.days}d) vs.{" "}
              <strong>{overview.ranges.previous.from}</strong> to{" "}
              <strong>{overview.ranges.previous.to}</strong>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={exportUrl}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Export {activeTab} CSV
          </a>
          <Link
            href={`/app/projects/${projectId}/analysis`}
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            SEO Analysis
          </Link>
          <Link
            href={`/app/projects/${projectId}/reports`}
            className="rounded-lg border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-sm font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            Reports & PDF
          </Link>
          <Link
            href={`/app/projects/${projectId}`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Sync & Connections
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "7d", label: "7D" },
            { id: "28d", label: "28D" },
            { id: "90d", label: "90D" },
            { id: "prev_month", label: "Prev Month" },
            { id: "custom", label: "Custom" },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => selectPreset(p.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                preset === p.id
                  ? "bg-indigo-600 text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              {p.label}
            </button>
          ))}

          {preset === "custom" && (
            <div className="flex flex-wrap items-center gap-2 pl-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
              />
              <span className="text-xs text-slate-500">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
              />
              <button
                type="button"
                onClick={applyCustomDates}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Apply
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="text-slate-500">Compare:</span>
          <select
            value={compare}
            onChange={(e) => toggleCompare(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
          >
            <option value="previous_period">Previous Period</option>
            <option value="previous_year">Previous Year</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {overview && overview.dataQuality.limitations.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span>Data Quality & Limitations</span>
            <span className="font-normal text-amber-800">
              Last GSC sync:{" "}
              {overview.dataQuality.lastGscSyncAt
                ? overview.dataQuality.lastGscSyncAt.slice(0, 16).replace("T", " ") + " UTC"
                : "Never"}{" "}
              • Last GA4 sync:{" "}
              {overview.dataQuality.lastGa4SyncAt
                ? overview.dataQuality.lastGa4SyncAt.slice(0, 16).replace("T", " ") + " UTC"
                : "Never"}
            </span>
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            {overview.dataQuality.limitations.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {loadingOverview ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        overview && (
          <div className="space-y-4">
            {overview.gsc ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: "GSC Organic Clicks",
                    val: overview.gsc.clicks.current.toLocaleString(),
                    prev: overview.gsc.clicks.previous.toLocaleString(),
                    delta: overview.gsc.clicks,
                  },
                  {
                    label: "GSC Impressions",
                    val: overview.gsc.impressions.current.toLocaleString(),
                    prev: overview.gsc.impressions.previous.toLocaleString(),
                    delta: overview.gsc.impressions,
                  },
                  {
                    label: "GSC Weighted CTR",
                    val: `${(overview.gsc.ctr.current * 100).toFixed(2)}%`,
                    prev: `${(overview.gsc.ctr.previous * 100).toFixed(2)}%`,
                    delta: overview.gsc.ctr,
                  },
                  {
                    label: "GSC Avg Position",
                    val: overview.gsc.position.current.toFixed(1),
                    prev: overview.gsc.position.previous.toFixed(1),
                    delta: overview.gsc.position,
                    invert: true,
                  },
                ].map((card) => (
                  <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-medium text-slate-500">{card.label}</div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-2xl font-bold text-slate-900 tabular-nums">
                        {card.val}
                      </span>
                      <DeltaBadge delta={card.delta} invertGood={card.invert} />
                    </div>
                    <div className="mt-1 text-xs text-slate-500">Prev: {card.prev}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">
                Google Search Console is not connected yet.{" "}
                <Link href={`/app/projects/${projectId}`} className="font-medium text-indigo-600 underline">
                  Connect Search Console
                </Link>{" "}
                to populate GSC clicks, impressions, CTR, and position.
              </div>
            )}

            {overview.ga4 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {[
                  {
                    label: "GA4 Organic Sessions",
                    val: overview.ga4.sessions.current.toLocaleString(),
                    prev: overview.ga4.sessions.previous.toLocaleString(),
                    delta: overview.ga4.sessions,
                  },
                  {
                    label: "GA4 Engaged Sessions",
                    val: overview.ga4.engagedSessions.current.toLocaleString(),
                    prev: overview.ga4.engagedSessions.previous.toLocaleString(),
                    delta: overview.ga4.engagedSessions,
                  },
                  {
                    label: "GA4 Engagement Rate",
                    val: `${(overview.ga4.engagementRate.current * 100).toFixed(1)}%`,
                    prev: `${(overview.ga4.engagementRate.previous * 100).toFixed(1)}%`,
                    delta: overview.ga4.engagementRate,
                  },
                  {
                    label: "GA4 Key Events",
                    val: overview.ga4.keyEvents.current.toLocaleString(),
                    prev: overview.ga4.keyEvents.previous.toLocaleString(),
                    delta: overview.ga4.keyEvents,
                  },
                ].map((card) => (
                  <div key={card.label} className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs font-medium text-slate-500">{card.label}</div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-2xl font-bold text-slate-900 tabular-nums">
                        {card.val}
                      </span>
                      <DeltaBadge delta={card.delta} />
                    </div>
                    <div className="mt-1 text-xs text-slate-500">Prev: {card.prev}</div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-600">
                Google Analytics 4 is not connected yet.{" "}
                <Link href={`/app/projects/${projectId}`} className="font-medium text-indigo-600 underline">
                  Connect GA4
                </Link>{" "}
                to view organic sessions, engagement rate, and key events.
              </div>
            )}

            <AnalyticsTrendChart
              data={overview.timeSeries}
              gscConnected={overview.dataQuality.gscConnected}
              ga4Connected={overview.dataQuality.ga4Connected}
            />
          </div>
        )
      )}

      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex flex-wrap gap-1.5">
            {(["queries", "movements", "pages", "countries", "devices"] as TabType[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setActiveTab(t);
                  setPage(1);
                  setSort(t === "pages" && !overview?.dataQuality.gscConnected ? "sessions" : "clicks");
                }}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium capitalize transition-colors ${
                  activeTab === t
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-600 hover:bg-slate-100"
                }`}
              >
                {t === "pages"
                  ? "Landing Pages"
                  : t === "movements"
                  ? "Query Movements"
                  : t}
              </button>
            ))}
          </div>

          {(activeTab === "queries" || activeTab === "movements" || activeTab === "pages") && (
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={`Filter ${activeTab === "movements" ? "query movements" : activeTab}...`}
              className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
            />
          )}
        </div>

        {activeTab === "movements" && movementsData && (
          <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4">
            <div className="grid gap-3 sm:grid-cols-3">
              {[
                {
                  id: "lost" as const,
                  label: "Lost Queries",
                  sub: "Dropped 70%+ or disappeared",
                  count: movementsData.counts.lost,
                  activeClass: "border-rose-300 bg-rose-50 text-rose-900",
                },
                {
                  id: "gained" as const,
                  label: "Gained Queries",
                  sub: "New or up 100%+",
                  count: movementsData.counts.gained,
                  activeClass: "border-emerald-300 bg-emerald-50 text-emerald-900",
                },
                {
                  id: "needs_work" as const,
                  label: "Needs Work",
                  sub: "Low CTR (pos 4–20) or position drop",
                  count: movementsData.counts.needsWork,
                  activeClass: "border-amber-300 bg-amber-50 text-amber-900",
                },
              ].map((card) => {
                const selected = movementBucket === card.id;
                return (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => {
                      setMovementBucket(selected ? "all" : card.id);
                      setPage(1);
                    }}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      selected
                        ? card.activeClass
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        {card.label}
                      </span>
                      <span className="text-xl font-bold text-slate-900 tabular-nums">
                        {card.count.toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{card.sub}</p>
                  </button>
                );
              })}
            </div>
            {movementBucket !== "all" && (
              <div className="mt-2.5 flex items-center justify-between text-xs text-slate-600">
                <span>Showing only filtered queries ({movementsData.total} matching).</span>
                <button
                  type="button"
                  onClick={() => {
                    setMovementBucket("all");
                    setPage(1);
                  }}
                  className="font-medium text-indigo-600 hover:underline"
                >
                  Show all movements ({movementsData.counts.all})
                </button>
              </div>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          {loadingTable ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading {activeTab}...</div>
          ) : activeTab === "queries" ? (
            !queriesData || queriesData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No search query rows found for this date range.
              </div>
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">
                      <button type="button" onClick={() => handleSort("query")}>
                        Query
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("clicks")}>
                        Clicks
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("impressions")}>
                        Impressions
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("ctr")}>
                        CTR
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("position")}>
                        Position
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">Pages</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {queriesData.rows.map((row) => {
                    const isExpanded = expandedQuery === row.query;
                    return (
                      <tr key={row.query} className="hover:bg-slate-50 align-top">
                        <td className="px-4 py-3 font-medium text-slate-900">
                          <div>{row.query}</div>
                          {isExpanded && row.topPages.length > 0 && (
                            <ul className="mt-2 space-y-1 text-xs font-normal text-slate-600">
                              {row.topPages.map((tp) => (
                                <li key={tp.pageUrl}>
                                  {tp.normalizedPath} ({tp.clicks} clicks, {tp.impressions} impr)
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div>{row.clicks.current.toLocaleString()}</div>
                          <DeltaBadge delta={row.clicks} />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div>{row.impressions.current.toLocaleString()}</div>
                          <DeltaBadge delta={row.impressions} />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {(row.ctr.current * 100).toFixed(2)}%
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {row.position.current.toFixed(1)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {row.topPages.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => setExpandedQuery(isExpanded ? null : row.query)}
                              className="text-xs font-medium text-indigo-600 hover:underline"
                            >
                              {isExpanded ? "Hide" : `${row.topPages.length} URL(s)`}
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : activeTab === "movements" ? (
            !movementsData || movementsData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No notable query movements (&ge; 50 impressions) found for this comparison window.
              </div>
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Query & Landing Pages</th>
                    <th className="px-4 py-3">Status & Reason</th>
                    <th className="px-4 py-3 text-right">Clicks</th>
                    <th className="px-4 py-3 text-right">Impressions</th>
                    <th className="px-4 py-3 text-right">Avg Position</th>
                    <th className="px-4 py-3 text-right">CTR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movementsData.rows.map((row) => {
                    const badgeStyle =
                      row.bucket === "lost"
                        ? "bg-rose-100 text-rose-800"
                        : row.bucket === "gained"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-800";
                    const badgeText =
                      row.bucket === "lost"
                        ? "Lost"
                        : row.bucket === "gained"
                        ? "Gained"
                        : "Needs Work";
                    return (
                      <tr key={row.query} className="hover:bg-slate-50 align-top">
                        <td className="px-4 py-3 font-medium text-slate-900">
                          <div>{row.query}</div>
                          {row.topPages.length > 0 && (
                            <div className="mt-1 space-y-0.5 text-xs font-normal text-slate-500">
                              {row.topPages.map((tp) => (
                                <div key={tp.pageUrl}>{tp.normalizedPath}</div>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${badgeStyle}`}>
                            {badgeText}
                          </span>
                          <div className="mt-1 text-xs text-slate-600">{row.reason}</div>
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div>{row.clicks.current.toLocaleString()}</div>
                          <DeltaBadge delta={row.clicks} />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div>{row.impressions.current.toLocaleString()}</div>
                          <DeltaBadge delta={row.impressions} />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          <div>{row.position.current > 0 ? row.position.current.toFixed(1) : "—"}</div>
                          {row.position.previous > 0 && (
                            <div className="text-xs text-slate-400">
                              Prev: {row.position.previous.toFixed(1)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {(row.ctr.current * 100).toFixed(2)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )
          ) : activeTab === "pages" ? (
            !pagesData || pagesData.rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No landing page metrics found for this date range.
              </div>
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">
                      <button type="button" onClick={() => handleSort("path")}>
                        Normalized Path
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("clicks")}>
                        GSC Clicks
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("impressions")}>
                        GSC Impr
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("position")}>
                        GSC Pos
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("sessions")}>
                        GA4 Sessions
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("engagementRate")}>
                        GA4 Eng. Rate
                      </button>
                    </th>
                    <th className="px-4 py-3 text-right">
                      <button type="button" onClick={() => handleSort("keyEvents")}>
                        GA4 Key Events
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagesData.rows.map((r) => (
                    <tr key={r.normalizedPath} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div>{r.normalizedPath}</div>
                        {r.gscUrl && <div className="text-xs font-normal text-slate-400">{r.gscUrl}</div>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.gsc ? (
                          <>
                            <div>{r.gsc.clicks.current.toLocaleString()}</div>
                            <DeltaBadge delta={r.gsc.clicks} />
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.gsc ? r.gsc.impressions.current.toLocaleString() : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.gsc ? r.gsc.position.current.toFixed(1) : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.ga4 ? (
                          <>
                            <div>{r.ga4.sessions.current.toLocaleString()}</div>
                            <DeltaBadge delta={r.ga4.sessions} />
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.ga4 ? `${(r.ga4.engagementRate.current * 100).toFixed(1)}%` : "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {r.ga4 ? r.ga4.keyEvents.current.toLocaleString() : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : activeTab === "countries" ? (
            <div className="grid gap-6 p-5 lg:grid-cols-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Google Search Console (Country Code)
                </h3>
                {!countriesData?.gscCountries.length ? (
                  <p className="mt-2 text-xs text-slate-500">No GSC country rows.</p>
                ) : (
                  <table className="mt-3 min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Country</th>
                        <th className="px-3 py-2 text-right">Clicks</th>
                        <th className="px-3 py-2 text-right">Impr</th>
                        <th className="px-3 py-2 text-right">Pos</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {countriesData.gscCountries.map((c) => (
                        <tr key={c.country}>
                          <td className="px-3 py-2 font-medium uppercase">{c.country}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {c.clicks.current.toLocaleString()}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {c.impressions.current.toLocaleString()}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {c.position.current.toFixed(1)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Google Analytics 4 (Organic Search)
                </h3>
                {!countriesData?.ga4Countries.length ? (
                  <p className="mt-2 text-xs text-slate-500">No GA4 country rows.</p>
                ) : (
                  <table className="mt-3 min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Country</th>
                        <th className="px-3 py-2 text-right">Sessions</th>
                        <th className="px-3 py-2 text-right">Eng. Rate</th>
                        <th className="px-3 py-2 text-right">Key Events</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {countriesData.ga4Countries.map((c) => (
                        <tr key={c.country}>
                          <td className="px-3 py-2 font-medium">{c.country}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {c.sessions.current.toLocaleString()}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {(c.engagementRate.current * 100).toFixed(1)}%
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {c.keyEvents.current.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : !devicesData || devicesData.rows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No device metrics found for this date range.
            </div>
          ) : (
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Device</th>
                  <th className="px-4 py-3 text-right">GSC Clicks</th>
                  <th className="px-4 py-3 text-right">GSC Impr</th>
                  <th className="px-4 py-3 text-right">GSC Pos</th>
                  <th className="px-4 py-3 text-right">GA4 Sessions</th>
                  <th className="px-4 py-3 text-right">GA4 Eng. Rate</th>
                  <th className="px-4 py-3 text-right">GA4 Key Events</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {devicesData.rows.map((r) => (
                  <tr key={r.device} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-medium text-slate-900">{r.device}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.gsc ? r.gsc.clicks.current.toLocaleString() : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.gsc ? r.gsc.impressions.current.toLocaleString() : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.gsc ? r.gsc.position.current.toFixed(1) : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.ga4 ? r.ga4.sessions.current.toLocaleString() : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.ga4 ? `${(r.ga4.engagementRate.current * 100).toFixed(1)}%` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.ga4 ? r.ga4.keyEvents.current.toLocaleString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {(activeTab === "queries" || activeTab === "movements" || activeTab === "pages") && totalItems > 0 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-xs text-slate-600">
            <span>
              Page {page} of {totalPages} ({totalItems.toLocaleString()} total)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-300 px-3 py-1 font-medium disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded border border-slate-300 px-3 py-1 font-medium disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
