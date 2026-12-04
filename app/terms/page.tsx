import { PublicNavbar } from "@/components/PublicNavbar";
import { PublicFooter } from "@/components/PublicFooter";

export default function TermsPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicNavbar />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-14 sm:px-6">
        <h1 className="text-3xl font-bold text-slate-900">Terms of Service</h1>
        <p className="mt-2 text-sm text-slate-500">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-700">
          <section>
            <h2 className="text-base font-semibold text-slate-900">1. Use of the Platform</h2>
            <p className="mt-2">
              SearchLens SEO provides analytical tools for website owners, business teams, and SEO
              consultants. You agree to provide accurate account information and only configure
              domains and properties you are authorized to manage.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              2. Analytical Scope & No Guaranteed Rankings
            </h2>
            <p className="mt-2">
              SEO diagnostics and recommendations are informational tools based on available data
              and explicit analytical rules. Search engine rankings depend on many external factors,
              and we do not guarantee specific traffic or ranking outcomes.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">3. Account Security</h2>
            <p className="mt-2">
              You are responsible for safeguarding your login credentials. Automated abuse or
              unauthorized attempts to access another workspace&apos;s data are strictly prohibited.
            </p>
          </section>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
