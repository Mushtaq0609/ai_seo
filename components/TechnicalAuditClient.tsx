"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

export interface TechnicalIssueItem {
  code: string;
  severity: "critical" | "warning";
  label: string;
  detail: string;
}

export interface TechnicalPageItem {
  id: string;
  url: string;
  finalUrl: string | null;
  normalizedPath: string;
  httpStatus: number | null;
  redirectCount: number;
  fetchError: string | null;
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  canonicalUrl: string | null;
  metaRobots: string | null;
  isNoindex: boolean;
  h1Count: number;
  h1Text: string | null;
  h2Count: number;
  wordCount: number;
  totalImages: number;
  missingAltImages: number;
  internalLinksCount: number;
  schemaTypes: string[];
  issues: TechnicalIssueItem[];
  criticalCount: number;
  warningCount: number;
}

export interface TechnicalAuditDetail {
  id: string;
  status: string;
  pagesChecked: number;
  criticalIssuesCount: number;
  warningsCount: number;
  robotsTxtFound: boolean;
  robotsStatus: number | null;
  robotsBlocksAll: boolean;
  sitemapFound: boolean;
  sitemapUrl: string | null;
  sitemapUrlCount: number;
  sitemapGscZeroCount: number;
  sitemapOrphanSample: string[];
  startedAt: string;
  completedAt: string | null;
  pages: TechnicalPageItem[];
}

interface TechnicalAuditClientProps {
  projectId: string;
  projectName: string;
  websiteUrl: string;
  initialAudit: TechnicalAuditDetail | null;
}

type IssueFilter = "all" | "critical" | "warning" | "healthy";

export function TechnicalAuditClient({
  projectId,
  projectName,
  websiteUrl,
  initialAudit,
}: TechnicalAuditClientProps) {
  const [audit, setAudit] = useState<TechnicalAuditDetail | null>(initialAudit);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<IssueFilter>("all");
  const [expandedPageId, setExpandedPageId] = useState<string | null>(null);

  async function handleRunAudit() {
    setRunning(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/technical/audits`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to run technical SEO audit");
        return;
      }
      setAudit(data.audit);
      setExpandedPageId(null);
    } catch {
      setError("Network error while running technical SEO audit");
    } finally {
      setRunning(false);
    }
  }

  const filteredPages = useMemo(() => {
    if (!audit) return [];
    const term = search.trim().toLowerCase();
    return audit.pages.filter((p) => {
      if (filter === "critical" && p.criticalCount === 0) return false;
      if (filter === "warning" && p.warningCount === 0) return false;
      if (filter === "healthy" && (p.criticalCount > 0 || p.warningCount > 0)) return false;

      if (term) {
        const matchPath = p.normalizedPath.toLowerCase().includes(term);
        const matchUrl = p.url.toLowerCase().includes(term);
        const matchTitle = (p.title ?? "").toLowerCase().includes(term);
        return matchPath || matchUrl || matchTitle;
      }
      return true;
    });
  }, [audit, filter, search]);

  const robotsSitemapSummary = useMemo(() => {
    if (!audit) return "Not checked yet";
    if (audit.robotsBlocksAll) return "Blocked by robots.txt";
    if (!audit.robotsTxtFound && !audit.sitemapFound) return "Robots & sitemap missing";
    if (!audit.sitemapFound) return "Robots OK • No sitemap";
    if (!audit.robotsTxtFound) return `No robots • ${audit.sitemapUrlCount} sitemap URLs`;
    return `Healthy • ${audit.sitemapUrlCount} sitemap URLs`;
  }, [audit]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            <Link href={`/app/projects/${projectId}`} className="hover:underline">
              {projectName}
            </Link>{" "}
            / Technical SEO
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">Technical & On-Page SEO Audit</h1>
          <p className="mt-1 text-xs text-slate-500">
            Checks {websiteUrl} robots.txt, XML sitemap, and up to 25 top organic pages.{" "}
            {audit?.completedAt ? (
              <span>
                Last audit:{" "}
                <strong>{audit.completedAt.slice(0, 16).replace("T", " ")} UTC</strong>
              </span>
            ) : (
              <span>No technical audit run yet.</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={running}
            onClick={handleRunAudit}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {running ? "Auditing live pages..." : "Run Technical Audit"}
          </button>
          <Link
            href={`/app/projects/${projectId}`}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Back to project
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {!audit ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <h2 className="text-base font-semibold text-slate-900">No technical audit yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Click <strong>Run Technical Audit</strong> to check HTTP status, page titles, meta
            descriptions, canonical tags, headings, image alt text, schema markup, and sitemaps.
          </p>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Pages Checked</div>
              <div className="mt-1.5 text-2xl font-bold text-slate-900 tabular-nums">
                {audit.pagesChecked}
              </div>
              <div className="mt-1 text-xs text-slate-500">Homepage & top Search/GA4 URLs</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Critical Issues</div>
              <div
                className={`mt-1.5 text-2xl font-bold tabular-nums ${
                  audit.criticalIssuesCount > 0 ? "text-rose-700" : "text-emerald-700"
                }`}
              >
                {audit.criticalIssuesCount}
              </div>
              <div className="mt-1 text-xs text-slate-500">Broken status, noindex, canonical</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">On-Page Warnings</div>
              <div
                className={`mt-1.5 text-2xl font-bold tabular-nums ${
                  audit.warningsCount > 0 ? "text-amber-700" : "text-emerald-700"
                }`}
              >
                {audit.warningsCount}
              </div>
              <div className="mt-1 text-xs text-slate-500">Titles, meta descriptions, H1, alt</div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Robots & Sitemap Health</div>
              <div className="mt-1.5 text-sm font-bold text-slate-900">
                {robotsSitemapSummary}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {audit.sitemapFound && audit.sitemapGscZeroCount > 0
                  ? `${audit.sitemapGscZeroCount} sitemap URL(s) have 0 GSC impressions`
                  : audit.sitemapFound
                  ? "All checked sitemap URLs seen in GSC"
                  : "Add an XML sitemap at /sitemap.xml"}
              </div>
            </div>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "all", label: `All Pages (${audit.pages.length})` },
                    { id: "critical", label: "Critical Issues" },
                    { id: "warning", label: "Warnings" },
                    { id: "healthy", label: "Healthy" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFilter(item.id)}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                      filter === item.id
                        ? "bg-indigo-50 text-indigo-700"
                        : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by path or title..."
                className="w-full max-w-xs rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="overflow-x-auto">
              {filteredPages.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No audited pages match this filter.
                </div>
              ) : (
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Page</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Issues Found</th>
                      <th className="px-4 py-3 text-right">Words</th>
                      <th className="px-4 py-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPages.map((p) => {
                      const isExpanded = expandedPageId === p.id;
                      return (
                        <tr key={p.id} className="hover:bg-slate-50 align-top">
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900">{p.normalizedPath}</div>
                            <div className="text-xs text-slate-500">
                              {p.title ? p.title : "No title tag"}
                            </div>

                            {isExpanded && (
                              <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                                <div>
                                  <strong>Full URL:</strong> {p.url}
                                  {p.finalUrl && p.finalUrl !== p.url && (
                                    <span className="ml-2 text-slate-500">
                                      (Final: {p.finalUrl})
                                    </span>
                                  )}
                                </div>
                                <div>
                                  <strong>Title ({p.titleLength} chars):</strong>{" "}
                                  {p.title ?? "Missing"}
                                </div>
                                <div>
                                  <strong>Meta Description ({p.metaDescriptionLength} chars):</strong>{" "}
                                  {p.metaDescription ?? "Missing"}
                                </div>
                                <div>
                                  <strong>Canonical:</strong> {p.canonicalUrl ?? "Missing"}
                                </div>
                                <div className="grid gap-2 sm:grid-cols-4">
                                  <div>
                                    <strong>H1 ({p.h1Count}):</strong> {p.h1Text ?? "None"}
                                  </div>
                                  <div>
                                    <strong>H2 tags:</strong> {p.h2Count}
                                  </div>
                                  <div>
                                    <strong>Images missing alt:</strong> {p.missingAltImages} /{" "}
                                    {p.totalImages}
                                  </div>
                                  <div>
                                    <strong>Internal links:</strong> {p.internalLinksCount}
                                  </div>
                                </div>
                                <div>
                                  <strong>Structured Data (JSON-LD):</strong>{" "}
                                  {p.schemaTypes.length > 0 ? p.schemaTypes.join(", ") : "None detected"}
                                </div>
                                {p.issues.length > 0 && (
                                  <ul className="space-y-1 border-t border-slate-200 pt-2">
                                    {p.issues.map((issue, idx) => (
                                      <li key={`${issue.code}-${idx}`}>
                                        <span
                                          className={`font-semibold ${
                                            issue.severity === "critical"
                                              ? "text-rose-700"
                                              : "text-amber-700"
                                          }`}
                                        >
                                          [{issue.severity === "critical" ? "Critical" : "Warning"}]{" "}
                                          {issue.label}:
                                        </span>{" "}
                                        {issue.detail}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {p.fetchError ? (
                              <span className="rounded bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-800">
                                Error
                              </span>
                            ) : (
                              <span
                                className={`rounded px-2 py-0.5 text-xs font-semibold tabular-nums ${
                                  (p.httpStatus ?? 500) >= 400
                                    ? "bg-rose-100 text-rose-800"
                                    : "bg-emerald-100 text-emerald-800"
                                }`}
                              >
                                {p.httpStatus ?? "—"}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {p.issues.length === 0 ? (
                              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                                Looks good
                              </span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {p.issues.slice(0, 3).map((issue, idx) => (
                                  <span
                                    key={`${issue.code}-${idx}`}
                                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                                      issue.severity === "critical"
                                        ? "bg-rose-100 text-rose-800"
                                        : "bg-amber-100 text-amber-800"
                                    }`}
                                  >
                                    {issue.label}
                                  </span>
                                ))}
                                {p.issues.length > 3 && (
                                  <span className="text-xs text-slate-500">
                                    +{p.issues.length - 3} more
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                            {p.wordCount.toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => setExpandedPageId(isExpanded ? null : p.id)}
                              className="text-xs font-medium text-indigo-600 hover:underline"
                            >
                              {isExpanded ? "Hide" : "Inspect"}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
