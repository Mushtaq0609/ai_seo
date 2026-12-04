import { PublicNavbar } from "@/components/PublicNavbar";
import { PublicFooter } from "@/components/PublicFooter";

export default function PrivacyPage() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <PublicNavbar />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-14 sm:px-6">
        <h1 className="text-3xl font-bold text-slate-900">Privacy Policy</h1>
        <p className="mt-2 text-sm text-slate-500">Last updated: December 2026</p>

        <div className="mt-8 space-y-6 text-sm leading-relaxed text-slate-700">
          <section>
            <h2 className="text-base font-semibold text-slate-900">1. Information We Collect</h2>
            <p className="mt-2">
              We collect account registration details (name, email address, and a securely hashed
              password), workspace and website project configuration metadata, and security audit logs
              (such as login timestamps and IP addresses) to protect your account.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              2. Google Property Data (Upcoming Integration)
            </h2>
            <p className="mt-2">
              When you choose to connect Google Search Console or Google Analytics 4 in a later
              release, the platform will request read-only access strictly to analyze your selected
              properties. Refresh tokens are encrypted at rest and never shared with third parties
              for advertising.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              3. Cookies & Session Security
            </h2>
            <p className="mt-2">
              We use essential HTTP-only session and workspace cookies to keep you signed in and
              enforce workspace isolation on the server.
            </p>
          </section>

          <section>
            <h2 className="text-base font-semibold text-slate-900">
              4. Data Retention & Deletion
            </h2>
            <p className="mt-2">
              You may delete website projects at any time from your workspace settings. Full account
              and workspace purge workflows are maintained in accordance with applicable privacy
              standards.
            </p>
          </section>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
}
