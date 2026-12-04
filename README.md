# AI SEO Analysis Platform

A multi-tenant, freemium SaaS platform built with **Next.js (App Router)**, **TypeScript (strict mode)**, **Tailwind CSS**, **Prisma ORM**, and **MySQL**, designed for deployment on **Hostinger Business shared hosting**.

## Current Status — Phase 9 (Security, Performance & Production Readiness)
- **Phase 1 Foundation:** Public pages, session auth, email verification, password reset, MySQL-backed rate limiting, multi-tenant workspaces, project CRUD, audit logs, and Nodemailer SMTP + dev outbox fallback.
- **Phase 2–3 Google Integrations:** Read-only GSC & GA4 OAuth with AES-256-GCM token encryption, property selection, and bounded MySQL `SyncJob` worker.
- **Phase 4 Analytics & Dashboards:**
  - Deterministic UTC date presets (`7d`, `28d`, `90d`, `prev_month`, `custom`) and `previous_period` / `previous_year` comparison windows
  - Impression-weighted CTR & average position, session-weighted engagement rate, zero-denominator `null` safety, and canonical URL path normalization joining GSC + GA4 landing pages
  - MySQL-aggregated analytics APIs (`overview`, `queries`, `pages`, `countries`, `devices`) and formula-safe CSV exports
  - Interactive Analytics Dashboard (`/app/projects/[projectId]/analytics`) with trend chart, searchable/sortable tables, and explicit data-quality limitations
- **Phase 5 Deterministic SEO Analysis Engine:**
  - Configurable, versioned rule thresholds (`THRESHOLDS_VERSION = "1.0.0"`) with position-band CTR benchmarks and noise/coverage filtering (`lib/seo/thresholds.ts`)
  - Reproducible rule evaluators (`lib/seo/rules/*`) covering page CTR, click/impression/ranking declines, CTR compression (`PAGE_IMPRESSIONS_UP_CLICKS_DOWN`), query demand/CTR/ranking shifts, multi-page query overlap (`QUERY_MULTI_PAGE_OVERLAP`), GA4 engagement gaps, gated key-event gaps, and GSC vs GA4 divergence (`GSC_GA4_DIVERGENCE`)
  - Immutable historical `AnalysisRun` and `SeoFinding` records persisted in MySQL via `/api/projects/[projectId]/analysis/runs` and `/api/projects/[projectId]/analysis/runs/[runId]`
- **Phase 6 AI-Powered SEO Interpretation & Recommendations:**
  - Server-side Google Gemini (`gemini-2.5-flash` default via `lib/ai/gemini-client.ts` and `x-goog-api-key` header) with optional OpenAI fallback (`AI_PROVIDER="openai"` via `lib/ai/openai-client.ts`)
  - Strict structured JSON outputs (`responseSchema` for Gemini / `json_schema` for OpenAI), Zod + grounding validation (`lib/ai/schemas.ts`), `AbortController` timeouts, and bounded transient retries
  - Strict PII & token sanitization (`lib/ai/prompts.ts`) sending only allowlisted deterministic `SeoFinding` evidence, project metadata, and window coverage (never user emails or OAuth tokens)
  - Cost control via selective scope (up to 15 highest-severity non-`INFO` findings), SHA-256 `inputHash` caching (`AiRunSummary`, `AiFindingInterpretation`), `AiUsageLog` token/USD tracking, and monthly workspace `Plan` quota enforcement
  - On-demand **"Generate AI Action Plan"** workflow via `POST /api/projects/[projectId]/analysis/runs/[runId]/interpret` and `/app/projects/[projectId]/analysis` with graceful fallback when the active provider API key is unconfigured or quota is exhausted
- **Phase 7 SEO Reporting & PDF Export:**
  - Immutable point-in-time `Report` snapshots (`lib/services/report-service.ts`) combining verbatim Phase 4 KPIs/tables, optional linked Phase 5/6 findings & AI executive summaries, and methodology/data limitations
  - Low-memory pure-Node A4 PDF generation using `pdfkit` (`lib/reports/pdf-generator.ts`) with `serverExternalPackages: ["pdfkit"]` in `next.config.ts` for Hostinger `output: "standalone"` compatibility
  - Protected report APIs (`/api/projects/[projectId]/reports`, `/api/projects/[projectId]/reports/[reportId]`, `/api/projects/[projectId]/reports/[reportId]/pdf`) and printable/exportable UI (`/app/projects/[projectId]/reports` and `/app/projects/[projectId]/reports/[reportId]`)
- **Phase 8 Freemium Plans, Usage Limits & Billing Foundation:**
  - Configurable DB `Plan` tiers (`free`, `pro`, `agency`), `WorkspaceSubscription` with automatic fallback to `free` when canceled/expired, and atomic monthly quota counters in `MonthlyUsage` (`lib/services/usage-service.ts`)
  - Strict server-side limit enforcement (`PLAN_LIMIT_REACHED`) across project creation, GSC/GA4 sync window & monthly count, SEO analysis runs & `previous_year` comparison, AI action plans, PDF reports, and workspace member invitations
  - Payment-provider-agnostic `BillingProvider` contract (`lib/billing/types.ts`, `ManualBillingProvider` placeholder in `lib/billing/provider.ts`), `/api/plans`, `/api/workspaces/[workspaceId]/usage`, `/app/settings/billing`, and dynamic `/pricing` page
- **Phase 9 Security, Performance & Hostinger Production Deployment:**
  - Defensive HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-DNS-Prefetch-Control`), enhanced secret redaction in `lib/logger.ts`, and `/api/health` returning `{ status: "ok", db: "connected" }`
  - Clean Google token revocation & cascade cleanup for `DELETE /api/workspaces/[workspaceId]` and `DELETE /api/account/profile`
  - Bounded HTTP cron window (`POST /api/cron/sync`), composite MySQL indexes on high-volume GSC & `SyncJob` tables, and repeatable standalone bundling via `npm run package:standalone` (`scripts/package-standalone.mjs`)
- **Phase 10 Query Movements & Standalone Technical SEO Audit:**
  - Deterministic query movement classification (`Lost`, `Gained`, `Needs Work`, noise `< 50` impressions excluded) via `lib/analytics/query-movements.ts`, `GET /api/projects/[projectId]/analytics/query-movements`, and the **Query Movements** tab in `/app/projects/[projectId]/analytics`
  - SSRF-safe on-page & crawlability auditor (`lib/technical/*`, `cheerio` + `fast-xml-parser`) checking `robots.txt`, XML sitemaps/indexes vs. GSC page coverage, and up to 25 top project URLs (HTTP status, redirects, titles/meta lengths & duplicates, canonicals, `noindex`, H1/H2, word count, missing image `alt`, internal links, and JSON-LD schema)
  - Standalone Technical SEO UI (`/app/projects/[projectId]/technical`) and APIs (`/api/projects/[projectId]/technical/audits`)

## Local Development Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set:
   - `DATABASE_URL` and `TEST_DATABASE_URL` (MySQL)
   - `AUTH_SECRET`, `ENCRYPTION_KEY` (64-char hex), and `CRON_SECRET`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI`
   - `AI_PROVIDER` (`"gemini"` default, or `"openai"`), `GEMINI_API_KEY`, and `GEMINI_MODEL` (default `"gemini-2.5-flash"`) — or `OPENAI_API_KEY` / `OPENAI_MODEL` when using OpenAI (optional locally; Phase 5 deterministic analysis remains 100% functional without an AI API key)

3. **Google Cloud Console Setup (for live GSC & GA4 OAuth):**
   1. Enable all required Google APIs in your Google Cloud project:
      - **Google Search Console API** (`searchconsole.googleapis.com`)
      - **Google Analytics Admin API** (`analyticsadmin.googleapis.com`)
      - **Google Analytics Data API** (`analyticsdata.googleapis.com`)
   2. Configure the OAuth Consent Screen and add test users while in Testing mode.
   3. Create an **OAuth 2.0 Client ID (Web application)** with Authorized Redirect URI:
      `http://localhost:3000/api/integrations/google/callback` (and your production HTTPS domain callback URL).
   4. Paste the Client ID and Client Secret into `.env`.

4. **Generate Prisma client, run migrations, and seed plans:**
   ```bash
   npx prisma generate
   npx prisma migrate dev
   npm run prisma:seed
   ```

5. **Start the development server & run pending syncs:**
   ```bash
   npm run dev
   ```
   To process queued `GSC_SYNC` and `GA4_SYNC` jobs locally via CLI:
   ```bash
   npm run cron:sync
   ```

## Hostinger Standalone Deployment & Cron Setup
Build and stage the `.next/standalone` bundle (includes `.next/static`, `prisma/`, and verified `pdfkit` fonts):
```bash
NODE_OPTIONS="--max-old-space-size=1024" npm run build
npm run package:standalone
```
Configure a **Custom Cron Job** in Hostinger hPanel (every 5 minutes, UTC):
```bash
*/5 * * * * /usr/bin/curl -fsS -X POST -H "Authorization: Bearer <CRON_SECRET>" https://yourdomain.com/api/cron/sync >> /home/uXXXXXXX/logs/seo-cron.log 2>&1
```
*(Or via CLI when full dependencies are deployed: `/usr/bin/node /home/uXXXXXXX/domains/yourdomain.com/app/node_modules/.bin/tsx /home/uXXXXXXX/domains/yourdomain.com/app/scripts/run-sync-worker.ts >> /home/uXXXXXXX/logs/seo-cron.log 2>&1`.)*
See [docs/07-DEPLOYMENT-HOSTINGER.md](docs/07-DEPLOYMENT-HOSTINGER.md) for the complete production checklist, Cloudflare setup, Google OAuth verification guide, and `mysqldump` backup/restore commands.

## Quality Checks & Tests

```bash
npx prisma validate
npm run typecheck
npm run lint
npm test
npm run build
npm run package:standalone
```

> **Test Database Safety:** Integration tests in `tests/` read `TEST_DATABASE_URL`, mock Google OAuth/GSC/GA4 HTTP calls, and refuse to run unless the database name ends in `_test`.

## Documentation
See `/docs` for architecture, database design, API specification, SEO analysis rules, security requirements, Hostinger deployment runbook, and phase acceptance criteria.
