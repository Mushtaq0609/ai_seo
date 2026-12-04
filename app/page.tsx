import Link from "next/link";
import { PublicNavbar } from "@/components/PublicNavbar";
import { PublicFooter } from "@/components/PublicFooter";

export default function HomePage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicNavbar />

      <main className="flex-1">
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <div className="max-w-3xl">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-medium text-indigo-700">
              Built for website owners, business teams & SEO consultants
            </span>
            <h1 className="mt-5 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
              Turn your Search Console and Analytics data into clear, verifiable SEO priorities.
            </h1>
            <p className="mt-5 text-lg leading-relaxed text-slate-600">
              SearchLens SEO organizes your client or company websites into isolated workspaces,
              evaluates organic performance with transparent rules, and separates measured facts
              from diagnostic hypotheses—without invented scores or guesswork.
            </p>
            <div className="mt-8 flex flex-wrap gap-4">
              <Link
                href="/register"
                className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors"
              >
                Create free workspace
              </Link>
              <Link
                href="/features"
                className="rounded-lg border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                Explore how it works
              </Link>
            </div>
          </div>
        </section>

        <section className="border-t border-slate-200 bg-white py-16">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className="text-2xl font-bold text-slate-900">Designed for trust and clarity</h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Every diagnostic finding follows a strict four-part structure so technical and
              non-technical stakeholders can verify the evidence before taking action.
            </p>

            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  step: "1. Measured Fact",
                  desc: "Exact clicks, impressions, CTR, positions, and sessions pulled from your verified properties with explicit date ranges.",
                },
                {
                  step: "2. Calculated Observation",
                  desc: "Deterministic period-over-period comparisons and weighted averages evaluated against clear thresholds.",
                },
                {
                  step: "3. Diagnostic Hypothesis",
                  desc: "AI-assisted explanations framed cautiously as possibilities to investigate—never presented as unproven certainties.",
                },
                {
                  step: "4. Next Action",
                  desc: "Concrete recommendations paired with confidence levels and any API sampling or freshness limitations.",
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-5"
                >
                  <h3 className="text-sm font-semibold text-indigo-700">{item.step}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{item.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 sm:flex sm:items-center sm:justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Start organizing your websites today
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Set up your workspace and website projects now. Google Search Console and GA4 sync
                connectors are rolling out in the next milestone.
              </p>
            </div>
            <Link
              href="/register"
              className="mt-5 inline-block rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 sm:mt-0"
            >
              Create account
            </Link>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
