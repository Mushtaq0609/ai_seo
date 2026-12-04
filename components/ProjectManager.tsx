"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isPlanLimitApiError, PlanErrorNotice } from "@/components/PlanErrorNotice";

export interface ProjectItem {
  id: string;
  name: string;
  websiteDomain: string;
  websiteUrl: string;
  timezone: string;
  country: string;
  preferredReportingSettings: {
    defaultDateRangeDays?: number;
    compareMode?: string;
    excludeFreshnessLagDays?: boolean;
  } | null;
  createdAt: string;
}

interface ProjectManagerProps {
  workspaceId: string;
  workspaceRole: string;
  initialProjects: ProjectItem[];
}

export function ProjectManager({
  workspaceId,
  workspaceRole,
  initialProjects,
}: ProjectManagerProps) {
  const router = useRouter();
  const canEdit = workspaceRole === "OWNER" || workspaceRole === "ADMIN";

  const [projects, setProjects] = useState<ProjectItem[]>(initialProjects);
  const [showForm, setShowForm] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null);
  const [deletingProject, setDeletingProject] = useState<ProjectItem | null>(null);

  const [name, setName] = useState("");
  const [websiteDomain, setWebsiteDomain] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [country, setCountry] = useState("US");
  const [defaultRange, setDefaultRange] = useState<28 | 90>(28);
  const [compareMode, setCompareMode] = useState<"previous_period" | "year_over_year">(
    "previous_period"
  );
  const [excludeLag, setExcludeLag] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlanLimit, setIsPlanLimit] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  function resetForm() {
    setName("");
    setWebsiteDomain("");
    setWebsiteUrl("");
    setTimezone("UTC");
    setCountry("US");
    setDefaultRange(28);
    setCompareMode("previous_period");
    setExcludeLag(true);
    setEditingProject(null);
    setError(null);
  }

  function openCreate() {
    resetForm();
    setShowForm(true);
  }

  function openEdit(project: ProjectItem) {
    setEditingProject(project);
    setName(project.name);
    setWebsiteDomain(project.websiteDomain);
    setWebsiteUrl(project.websiteUrl);
    setTimezone(project.timezone);
    setCountry(project.country);
    const settings = project.preferredReportingSettings;
    setDefaultRange(settings?.defaultDateRangeDays === 90 ? 90 : 28);
    setCompareMode(
      settings?.compareMode === "year_over_year" ? "year_over_year" : "previous_period"
    );
    setExcludeLag(settings?.excludeFreshnessLagDays !== false);
    setError(null);
    setShowForm(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setIsPlanLimit(false);
    setSuccess(null);
    setSubmitting(true);

    const payload = {
      name,
      websiteDomain,
      websiteUrl,
      timezone,
      country,
      preferredReportingSettings: {
        defaultDateRangeDays: defaultRange,
        compareMode,
        excludeFreshnessLagDays: excludeLag,
      },
    };

    try {
      const url = editingProject
        ? `/api/projects/${editingProject.id}`
        : `/api/workspaces/${workspaceId}/projects`;
      const method = editingProject ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

      if (!res.ok) {
        const detail = data?.error?.details?.[0]?.issue;
        setIsPlanLimit(isPlanLimitApiError(data));
        setError(detail || data?.error?.message || "Failed to save project");
        return;
      }

      if (editingProject) {
        setProjects((prev) =>
          prev.map((p) => (p.id === editingProject.id ? data.project : p))
        );
        setSuccess("Project updated successfully.");
      } else {
        setProjects((prev) => [data.project, ...prev]);
        setSuccess("Project created successfully.");
      }

      setShowForm(false);
      resetForm();
      router.refresh();
    } catch {
      setError("Network error while saving project");
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete() {
    if (!deletingProject) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/projects/${deletingProject.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to delete project");
        return;
      }
      setProjects((prev) => prev.filter((p) => p.id !== deletingProject.id));
      setSuccess(`Deleted project "${deletingProject.name}".`);
      setDeletingProject(null);
      router.refresh();
    } catch {
      setError("Network error while deleting project");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Website Projects</h1>
          <p className="mt-1 text-sm text-slate-600">
            Configure domains, canonical URLs, time zones, and reporting defaults.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openCreate}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            + New project
          </button>
        )}
      </div>

      {success && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {success}
        </div>
      )}

      {error && !showForm && (
        <PlanErrorNotice message={error} isPlanLimit={isPlanLimit} />
      )}

      {showForm && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-lg font-semibold text-slate-900">
            {editingProject ? `Edit ${editingProject.name}` : "Create website project"}
          </h2>

          <PlanErrorNotice message={error} isPlanLimit={isPlanLimit} className="mt-3" />

          <form onSubmit={handleSubmit} className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="proj-name" className="block text-sm font-medium text-slate-700">
                Project name
              </label>
              <input
                id="proj-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Main Marketing Site"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="proj-domain" className="block text-sm font-medium text-slate-700">
                Website domain
              </label>
              <input
                id="proj-domain"
                type="text"
                required
                value={websiteDomain}
                onChange={(e) => setWebsiteDomain(e.target.value)}
                placeholder="example.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="proj-url" className="block text-sm font-medium text-slate-700">
                Website URL
              </label>
              <input
                id="proj-url"
                type="url"
                required
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                placeholder="https://example.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="proj-tz" className="block text-sm font-medium text-slate-700">
                Time zone (IANA)
              </label>
              <input
                id="proj-tz"
                type="text"
                required
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                placeholder="UTC"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="proj-country" className="block text-sm font-medium text-slate-700">
                Target country (2-letter ISO)
              </label>
              <input
                id="proj-country"
                type="text"
                required
                maxLength={2}
                value={country}
                onChange={(e) => setCountry(e.target.value.toUpperCase())}
                placeholder="US"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm uppercase focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="proj-range" className="block text-sm font-medium text-slate-700">
                Default reporting window
              </label>
              <select
                id="proj-range"
                value={defaultRange}
                onChange={(e) => setDefaultRange(Number(e.target.value) === 90 ? 90 : 28)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value={28}>Last 28 days</option>
                <option value={90}>Last 90 days</option>
              </select>
            </div>

            <div>
              <label htmlFor="proj-compare" className="block text-sm font-medium text-slate-700">
                Preferred comparison mode
              </label>
              <select
                id="proj-compare"
                value={compareMode}
                onChange={(e) =>
                  setCompareMode(
                    e.target.value === "year_over_year" ? "year_over_year" : "previous_period"
                  )
                }
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
              >
                <option value="previous_period">Previous period</option>
                <option value="year_over_year">Year over year</option>
              </select>
            </div>

            <div className="sm:col-span-2 flex items-center gap-2">
              <input
                id="proj-lag"
                type="checkbox"
                checked={excludeLag}
                onChange={(e) => setExcludeLag(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              <label htmlFor="proj-lag" className="text-sm text-slate-700">
                Exclude latest 3-day Search Console freshness lag by default
              </label>
            </div>

            <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  resetForm();
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
              >
                {submitting
                  ? "Saving..."
                  : editingProject
                  ? "Save changes"
                  : "Create project"}
              </button>
            </div>
          </form>
        </div>
      )}

      {projects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <h2 className="text-base font-semibold text-slate-900">No projects in this workspace</h2>
          <p className="mt-1 text-sm text-slate-600">
            Create your first website project to record its domain, URL, and reporting defaults.
          </p>
          {canEdit && !showForm && (
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Create project
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Domain & URL</th>
                <th className="px-4 py-3">Locale</th>
                <th className="px-4 py-3">Google Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {projects.map((p) => (
                <tr key={p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">
                    <Link href={`/app/projects/${p.id}`} className="hover:text-indigo-600">
                      {p.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    <div className="font-medium text-slate-800">{p.websiteDomain}</div>
                    <div className="text-xs text-slate-500">{p.websiteUrl}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {p.country} • {p.timezone}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-600">
                      Phase 2 pending
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    <Link
                      href={`/app/projects/${p.id}/analytics`}
                      className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
                    >
                      Analytics
                    </Link>
                    <Link
                      href={`/app/projects/${p.id}`}
                      className="text-xs font-medium text-slate-700 hover:text-slate-900"
                    >
                      Setup
                    </Link>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEdit(p)}
                          className="text-xs font-medium text-slate-700 hover:text-slate-900"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingProject(p)}
                          className="text-xs font-medium text-rose-600 hover:text-rose-700"
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {deletingProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">Delete project?</h2>
            <p className="mt-2 text-sm text-slate-600">
              This will permanently remove <strong>{deletingProject.name}</strong> (
              {deletingProject.websiteDomain}) from this workspace. This action is logged and cannot
              be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingProject(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={confirmDelete}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {submitting ? "Deleting..." : "Delete project"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
