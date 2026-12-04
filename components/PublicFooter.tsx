import Link from "next/link";

export function PublicFooter() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>© {new Date().getFullYear()} SearchLens SEO. Evidence-first organic search diagnostics.</p>
        <div className="flex flex-wrap gap-5">
          <Link href="/features" className="hover:text-slate-800">
            Features
          </Link>
          <Link href="/pricing" className="hover:text-slate-800">
            Pricing
          </Link>
          <Link href="/privacy" className="hover:text-slate-800">
            Privacy Policy
          </Link>
          <Link href="/terms" className="hover:text-slate-800">
            Terms of Service
          </Link>
        </div>
      </div>
    </footer>
  );
}
