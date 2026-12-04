"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

interface MemberRow {
  id: string;
  role: string;
  user: {
    id: string;
    name: string;
    email: string;
    emailVerifiedAt: string | null;
  };
}

interface WorkspaceSettingsClientProps {
  workspaceId: string;
  initialName: string;
  slug: string;
  currentUserRole: string;
  planName: string;
  members: MemberRow[];
  projectCount: number;
}

export function WorkspaceSettingsClient({
  workspaceId,
  initialName,
  slug,
  currentUserRole,
  planName,
  members,
  projectCount,
}: WorkspaceSettingsClientProps) {
  const router = useRouter();
  const canEdit = currentUserRole === "OWNER" || currentUserRole === "ADMIN";
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to update workspace");
        return;
      }
      setSuccess("Workspace settings saved.");
      router.refresh();
    } catch {
      setError("Network error while saving workspace");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Workspace Settings</h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage workspace identity, plan tier, and members.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900">General</h2>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}
        {success && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
            {success}
          </div>
        )}

        <form onSubmit={handleSave} className="mt-4 max-w-md space-y-4">
          <div>
            <label htmlFor="ws-name" className="block text-sm font-medium text-slate-700">
              Workspace name
            </label>
            <input
              id="ws-name"
              type="text"
              required
              minLength={2}
              disabled={!canEdit}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-4 text-sm">
            <div>
              <span className="text-slate-500">Slug</span>
              <p className="font-mono text-xs text-slate-800">{slug}</p>
            </div>
            <div>
              <span className="text-slate-500">Plan & Projects</span>
              <p className="font-medium text-slate-800">
                {planName} ({projectCount} project{projectCount === 1 ? "" : "s"})
              </p>
            </div>
          </div>

          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save settings"}
            </button>
          )}
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Workspace Members</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Team invitations will be enabled in a future milestone.
            </p>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            {members.length} member{members.length === 1 ? "" : "s"}
          </span>
        </div>

        <ul className="mt-4 divide-y divide-slate-100 text-sm">
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between py-3">
              <div>
                <div className="font-medium text-slate-900">{m.user.name}</div>
                <div className="text-xs text-slate-500">{m.user.email}</div>
              </div>
              <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                {m.role}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
