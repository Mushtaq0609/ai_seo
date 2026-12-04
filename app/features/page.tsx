import Link from "next/link";
import { PublicNavbar } from "@/components/PublicNavbar";
import { PublicFooter } from "@/components/PublicFooter";

const FEATURES = [
  {
    title: "Multi-Tenant Workspaces",
    description:
      "Separate client engagements or business properties into isolated workspaces with role-based access control and audit logs.",
    status: "Available now",
  },
  {
    title: "Website Project Configuration",
    description:
      "Configure canonical domain, primary URL, reporting time zone, target country, and comparison preferences per site.",
    status: "Available now",
  },
  {
    title: "Google Search Console & GA4 Connectors",
    description:
      "Read-only OAuth integration with encrypted refresh tokens and bounded cron synchronization designed for shared hosting.",
    status: "Coming in Phase 2",
  },
  {
    title: "Deterministic SEO Rules & AI Summaries",
    description:
      "Rule-based detection for traffic drops, striking-distance queries, low-CTR top rankings, and cannibalisation candidates—interpreted in plain English.",
    status: "Coming in Phases 3–4",
  },
];

export default function FeaturesPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicNavbar />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-14 sm:px-6">
        <div className="max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Platform Features
          </h1>
          <p className="mt-3 text-base text-slate-600">
            Focused on verifiable first-party search and analytics data rather than estimated
            third-party metrics.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-slate-900">{f.title}</h2>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    f.status === "Available now"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {f.status}
                </span>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">{f.description}</p>
            </div>
          ))}
        </div>

        <div className="mt-12">
          <Link
            href="/register"
            className="inline-block rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Create your workspace
          </Link>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
