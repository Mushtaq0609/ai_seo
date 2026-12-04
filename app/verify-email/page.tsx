"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PublicNavbar } from "@/components/PublicNavbar";

function VerifyEmailInner() {
  const searchParams = useSearchParams();
  const tokenFromQuery = searchParams.get("token");

  const [status, setStatus] = useState<"idle" | "verifying" | "success" | "error">(
    tokenFromQuery ? "verifying" : "idle"
  );
  const [message, setMessage] = useState<string>("");
  const [email, setEmail] = useState("");
  const [resendState, setResendState] = useState<string | null>(null);

  useEffect(() => {
    if (!tokenFromQuery) return;
    let cancelled = false;
    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: tokenFromQuery }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) {
          setStatus("success");
          setMessage("Your email address has been verified.");
        } else {
          setStatus("error");
          setMessage(data?.error?.message || "Verification link is invalid or expired.");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus("error");
          setMessage("Network error while verifying email.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [tokenFromQuery]);

  async function handleResend(e: FormEvent) {
    e.preventDefault();
    setResendState(null);
    const res = await fetch("/api/auth/resend-verification", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
    const data = await res.json();
    if (res.ok) {
      setResendState("If an unverified account exists for that email, a new link has been sent.");
    } else {
      setResendState(data?.error?.message || "Unable to resend verification email.");
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-bold text-slate-900">Email verification</h1>

      {status === "verifying" && (
        <p className="mt-4 text-sm text-slate-600">Verifying your token...</p>
      )}

      {status === "success" && (
        <div className="mt-4 space-y-4">
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800">
            {message}
          </div>
          <Link
            href="/app"
            className="inline-block rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Go to dashboard
          </Link>
        </div>
      )}

      {status === "error" && (
        <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-700">
          {message}
        </div>
      )}

      {status !== "success" && (
        <form onSubmit={handleResend} className="mt-6 space-y-3 border-t border-slate-100 pt-5">
          <p className="text-sm text-slate-600">Need a new verification link?</p>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
          >
            Resend verification link
          </button>
          {resendState && <p className="text-xs text-slate-600">{resendState}</p>}
        </form>
      )}
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicNavbar />
      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <Suspense fallback={<p className="text-sm text-slate-500">Loading...</p>}>
          <VerifyEmailInner />
        </Suspense>
      </main>
    </div>
  );
}
