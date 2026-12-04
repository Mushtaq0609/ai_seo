"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  emailVerifiedAt: string | null;
}

export interface ShellWorkspace {
  id: string;
  name: string;
  slug: string;
  role: string;
  planName: string;
  projectCount: number;
  memberCount: number;
}

interface AppShellProps {
  user: ShellUser;
  workspaces: ShellWorkspace[];
  activeWorkspace: ShellWorkspace | null;
  children: React.ReactNode;
}

export function AppShell({ user, workspaces, activeWorkspace, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();

  const [switching, setSwitching] = useState(false);
  const [showNewWsModal, setShowNewWsModal] = useState(false);
  const [newWsName, setNewWsName] = useState("");
  const [wsError, setWsError] = useState<string | null>(null);
  const [creatingWs, setCreatingWs] = useState(false);
  const [resendMsg, setResendMsg] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  async function handleWorkspaceChange(workspaceId: string) {
    if (!workspaceId || workspaceId === activeWorkspace?.id) return;
    setSwitching(true);
    try {
      await fetch(`/api/workspaces/${workspaceId}/switch`, { method: "POST" });
      router.refresh();
    } finally {
      setSwitching(false);
    }
  }

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    setWsError(null);
    setCreatingWs(true);
    try {
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newWsName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWsError(data?.error?.message || "Could not create workspace");
        return;
      }
      setNewWsName("");
      setShowNewWsModal(false);
      router.refresh();
    } catch {
      setWsError("Network error while creating workspace");
    } finally {
      setCreatingWs(false);
    }
  }

  async function handleResendVerification() {
    setResendMsg(null);
    const res = await fetch("/api/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email }),
    });
    if (res.ok) {
      setResendMsg("Verification email sent (check server console in local development).");
    } else {
      setResendMsg("Please wait before requesting another verification link.");
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  const navItems = [
    { href: "/app", label: "Overview" },
    { href: "/app/projects", label: "Projects" },
    { href: "/app/settings/workspace", label: "Workspace Settings" },
    { href: "/app/settings/billing", label: "Plan & Billing" },
    { href: "/app/settings/profile", label: "Profile" },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 lg:hidden"
            >
              Menu
            </button>
            <Link href="/app" className="flex shrink-0 items-center gap-2 whitespace-nowrap font-semibold text-slate-900">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-xs font-bold text-white">
                SL
              </span>
              <span className="hidden sm:inline">SearchLens SEO</span>
            </Link>

            <div className="flex items-center gap-2 border-l border-slate-200 pl-3">
              <label htmlFor="workspace-select" className="sr-only">
                Active workspace
              </label>
              <select
                id="workspace-select"
                disabled={switching || workspaces.length === 0}
                value={activeWorkspace?.id ?? ""}
                onChange={(e) => handleWorkspaceChange(e.target.value)}
                className="max-w-[190px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none"
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name} ({ws.planName})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowNewWsModal(true)}
                className="whitespace-nowrap rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                + Workspace
              </button>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-sm">
            <Link
              href="/app/settings/profile"
              className="hidden text-slate-600 hover:text-slate-900 sm:inline"
            >
              {user.name}
            </Link>
            <button
              type="button"
              onClick={handleLogout}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      {!user.emailVerifiedAt && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 sm:px-2">
            <span>
              Your email address (<strong>{user.email}</strong>) is not verified yet.
            </span>
            <div className="flex items-center gap-3">
              {resendMsg && <span className="text-amber-800">{resendMsg}</span>}
              <button
                type="button"
                onClick={handleResendVerification}
                className="font-semibold underline hover:text-amber-950"
              >
                Resend verification link
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:flex-row">
        <aside
          className={`w-full shrink-0 lg:block lg:w-56 ${
            mobileMenuOpen ? "block" : "hidden"
          }`}
        >
          <nav className="space-y-1 rounded-xl border border-slate-200 bg-white p-2">
            {navItems.map((item) => {
              const active =
                item.href === "/app"
                  ? pathname === "/app"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`block rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </aside>

        <main className="min-w-0 flex-1">{children}</main>
      </div>

      {showNewWsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold text-slate-900">Create new workspace</h2>
            <p className="mt-1 text-sm text-slate-600">
              Workspaces keep client websites, team members, and audit logs isolated.
            </p>

            {wsError && (
              <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-sm text-rose-700">
                {wsError}
              </div>
            )}

            <form onSubmit={handleCreateWorkspace} className="mt-4 space-y-4">
              <div>
                <label htmlFor="new-ws-name" className="block text-sm font-medium text-slate-700">
                  Workspace name
                </label>
                <input
                  id="new-ws-name"
                  type="text"
                  required
                  minLength={2}
                  value={newWsName}
                  onChange={(e) => setNewWsName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
                  placeholder="Client Brand Workspace"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewWsModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingWs}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {creatingWs ? "Creating..." : "Create workspace"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
