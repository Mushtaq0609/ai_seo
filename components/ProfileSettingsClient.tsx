"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

interface ProfileSettingsClientProps {
  initialName: string;
  email: string;
  emailVerifiedAt: string | null;
}

export function ProfileSettingsClient({
  initialName,
  email,
  emailVerifiedAt,
}: ProfileSettingsClientProps) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [resendStatus, setResendStatus] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    setSaving(true);
    try {
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || "Failed to update profile");
        return;
      }
      setSuccess("Profile updated.");
      router.refresh();
    } catch {
      setError("Network error while updating profile");
    } finally {
      setSaving(false);
    }
  }

  async function handleResend() {
    setResendStatus(null);
    const res = await fetch("/api/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    if (res.ok) {
      setResendStatus("Verification link dispatched (check server console in local development).");
    } else {
      setResendStatus("Rate limit reached. Please wait before trying again.");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Your Profile</h1>
        <p className="mt-1 text-sm text-slate-600">Manage your account identity and verification status.</p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        {error && (
          <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800">
            {success}
          </div>
        )}

        <form onSubmit={handleSubmit} className="max-w-md space-y-4">
          <div>
            <label htmlFor="profile-name" className="block text-sm font-medium text-slate-700">
              Full name
            </label>
            <input
              id="profile-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div>
            <span className="block text-sm font-medium text-slate-700">Email address</span>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="text-sm text-slate-900">{email}</span>
              {emailVerifiedAt ? (
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                  Verified
                </span>
              ) : (
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  Unverified
                </span>
              )}
            </div>
            {!emailVerifiedAt && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={handleResend}
                  className="text-xs font-medium text-indigo-600 hover:underline"
                >
                  Resend verification email
                </button>
                {resendStatus && <p className="mt-1 text-xs text-slate-600">{resendStatus}</p>}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save profile"}
          </button>
        </form>
      </div>
    </div>
  );
}
