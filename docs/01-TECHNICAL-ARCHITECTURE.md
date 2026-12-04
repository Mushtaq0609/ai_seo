# 01 — Technical Architecture

## 1. System Architecture Overview

The platform is a monolithic **Next.js (App Router) + TypeScript** full-stack web application backed by **MySQL** (via **Prisma ORM**), using a **MySQL-backed job queue** triggered by **Hostinger Cron Jobs**, behind **Cloudflare** DNS/WAF.

```
[ Browser (Next.js React + Tailwind UI) ]
                 |
                 v  HTTPS (via Cloudflare)
[ Hostinger Business Shared Hosting ]
  ├── Next.js Node.js App (SSR + Route Handlers / REST API)
  │     ├── Auth & RBAC Middleware
  │     ├── Project / Workspace / Report Services
  │     └── Job Enqueue Service (writes to MySQL)
  │
  ├── Cron Runner (Hostinger Cron -> standalone Node CLI script or secured cron endpoint)
  │     ├── Batch Ingestion Worker (GSC API + GA4 Data API)
  │     ├── Deterministic SEO Rules Engine
  │     └── Structured AI Interpretation Service (Gemini / OpenAI)
  │
  └── [ MySQL Database (Single instance, tenant-isolated by workspace_id) ]
```

---

## 2. Frontend and Backend Responsibilities

### 2.1 Frontend (Next.js App Router + Tailwind CSS)
- Server Components for authenticated initial layout/shell checks; Client Components for interactive tables, date-range filters, charts, and polling job status.
- **No direct Google or OpenAI calls from the browser.**
- **No trusting client-supplied `workspace_id` or `project_id`** — URL params/headers are always validated against server session membership.
- Polls job status endpoints on a gentle interval (e.g., every 5–10 seconds while a sync/analysis is `queued` or `running`) since inbound WebSockets are unavailable on shared hosting.

### 2.2 Backend (Next.js Route Handlers + TypeScript Services)
- **API Layer (`app/api/...`)**: Request validation (Zod), session authentication, workspace/project membership authorization, rate limiting, and standardized JSON responses.
- **Service Layer (`lib/services/...`)**: Business logic decoupled from HTTP handlers so both API routes and Cron scripts reuse the exact same domain services.
- **Data Access Layer (`prisma/`)**: Parameterized queries via Prisma Client; shared singleton client with bounded `connection_limit` suitable for shared hosting.

---

## 3. Google Integration Architecture

### 3.1 OAuth 2.0 Flow
- Uses Google OAuth 2.0 Authorization Code flow with `access_type=offline` and `prompt=consent` (when needed to obtain a refresh token).
- Scopes (read-only, minimum privilege):
  - GSC: `https://www.googleapis.com/auth/webmasters.readonly`
  - GA4: `https://www.googleapis.com/auth/analytics.readonly`
- OAuth `state` parameter is cryptographically random, bound to the authenticated user + workspace + nonce in server-side storage/signed cookie to prevent CSRF and account-link hijacking.
- `refresh_token` is encrypted using AES-256-GCM before storing in MySQL. `access_token` is short-lived and refreshed server-side when expired.

### 3.2 Google Search Console API (`searchanalytics.query` & `sites.list`)
Verified capabilities and constraints to design around:
- **Property discovery:** `sites.list` returns verified Search Console properties (`sc-domain:...` and `https://...`).
- **Retention window:** Up to **16 months** of historical data.
- **Freshness lag:** Search Console data typically lags by **2–3 days** for finalized numbers (most recent days may be incomplete/preliminary). *Needs verification for exact `dataState` (`final` vs `all`) handling in our implementation.*
- **Row & pagination limits:** `rowLimit` max is **25,000** per call using `startRow` pagination; **50,000 rows per day per search type** ceiling for a site.
- **Privacy / Anonymization:** Google omits rare/anonymized queries from query-level breakdowns, meaning `SUM(query clicks)` can be lower than site-level total clicks. Our UI and rules engine must explicitly preserve and report site-level totals separately from query-level aggregates.
- **Load quotas:** Querying `query` + `page` across wide date ranges consumes heavy load quota. **Architecture rule:** Fetch in bounded chunks (e.g., 7-day or 14-day slices, or day-by-day for site totals, and bounded top-N `query+page` rows per window) rather than 16 months in a single call.
- **Flagged for verification during Phase 1/2:** Exact per-minute / per-day GSC API project QPM/QPD quota thresholds in our Google Cloud project, and exact behavior of `dataState: "final"` vs default.

### 3.3 Google Analytics Data API v1beta (`runReport` & Admin API property listing)
- **Property listing:** Requires Google Analytics Admin API (`accountSummaries.list`) using `analytics.readonly` scope to discover GA4 properties. *Flagged for verification: confirm exact Admin API endpoint/version and quotas in Phase 2.*
- **Reporting (`runReport`):** Uses a **token bucket quota system** per property and per project (standard GA4 property limits: 200,000 tokens/day, 40,000 tokens/hour, 14,000 tokens/project/property/hour, 10 concurrent requests/property). Pass `returnPropertyQuota: true` during syncs to log and respect remaining tokens.
- **Organic traffic filtering:** Filter `sessionDefaultChannelGroup == "Organic Search"` (or `sessionMedium == "organic"`) across `landingPagePlusQueryString` / `landingPage` and `date`. *Flagged for verification: verify exact GA4 dimension name availability (`landingPagePlusQueryString` vs `landingPage`) and key event/conversion metric naming (`keyEvents` vs `conversions` in recent GA4 API updates).*
- **Data limitations:** GA4 applies **data thresholding** (when Google Signals is active with low user counts) and **sampling** on large/complex queries. Always inspect `response.metadata.dataLossFromOtherRow` / thresholding indicators and store limitation flags on the sync run.

---

## 4. AI Analysis Architecture

AI **never** runs directly over raw unverified user prompts to invent SEO metrics or findings. Instead, it acts as a **structured interpretation and communication layer** on top of deterministic outputs:

```
[ Raw GSC & GA4 Tables ]
          |
          v
[ Deterministic Rules Engine (TypeScript) ]
  - Computes KPI deltas, CTR gaps, striking distance, cannibalisation, GSC-GA4 mismatches
  - Outputs strict Typed RuleFindings[] with exact Evidence + Rule ID + Confidence + Limitations
          |
          v
[ AI Interpretation Service (Gemini / OpenAI API) ]
  - Receives: Project metadata + Aggregate KPI summary + Verified RuleFindings[] (bounded token budget)
  - Forbidden from inventing numbers, URLs, or queries not in input payload
  - Returns: Strict JSON Schema (Executive Summary + per-finding Diagnostic Hypotheses & Plain-English Recommendations)
          |
          v
[ Schema Validator (Zod) + Grounding Check ]
  - Verifies JSON structure and ensures referenced URLs/queries/metrics match input evidence
  - Persists immutable AnalysisSnapshot + AnalysisFindings in MySQL
```

---

## 5. Background Processing Architecture (MySQL Queue + Hostinger Cron)

Because Hostinger Business shared hosting has **no Redis, no always-on workers, 120s HTTP timeout, and 30-min Cron execution limit**:
1. **Job Queue in MySQL (`background_jobs` table):**
   - Stores job type (`SYNC_GSC`, `SYNC_GA4`, `RUN_ANALYSIS`, `CLEANUP`), `workspace_id`, `project_id`, `payload_json`, `status`, `attempts`, `max_attempts`, `locked_at`, `locked_by`, `cursor_json`, `scheduled_for`.
   - Deduplication via `idempotency_key` (unique constraint for active/completed identical tasks) so duplicate clicks or overlapping crons never double-process.
2. **Bounded Execution per Cron Invocation:**
   - Hostinger Cron runs every 1–5 minutes (depending on Hostinger hPanel minimum interval — *needs verification on target Hostinger account*).
   - Recommended execution mode: **Standalone Node CLI script** (`node dist/scripts/cron-worker.js`) rather than HTTP `curl` (avoids the 120s HTTP timeout while staying well below the 30-min cron limit).
   - **Time & Memory Guardrails:** Each cron run acquires a short lease, processes a bounded batch (e.g., max 1–3 jobs or max 4 minutes elapsed runtime per invocation), saves incremental cursor/progress in MySQL after each date chunk, and exits cleanly with `process.exit(0)`.
   - **Stale Lock Recovery:** If a process crashes or is killed by Hostinger, jobs with `locked_at` older than e.g. 15 minutes are automatically eligible for retry up to `max_attempts`.

---

## 6. Hostinger Deployment Architecture

- **Runtime:** Hostinger Business shared hosting Node.js application manager (serves the Next.js production server).
- **Database:** Hostinger MySQL (local/internal MySQL host on the shared hosting plan).
- **DNS & Edge Security:** Cloudflare (DNS proxy, SSL/TLS, basic DDoS/bot protection, WAF rate-limiting rules on `/api/auth/*`).
- **Build Strategy (Important Shared-Hosting Constraint):** `next build` + TypeScript compilation can spike RAM near or above 1.5 GB. Recommended approach: build in **GitHub Actions** (or local CI) and deploy pre-built `.next` / compiled cron scripts + `prisma generate` output, or verify carefully if Hostinger's Git auto-deploy can complete `next build` within 1.5 GB RAM.

---

## 7. Security Boundaries

1. **Edge (Cloudflare):** TLS termination, basic bot/DDoS protection, rate limiting.
2. **Application Boundary (Next.js Server):** Authenticated HTTP-only session cookies, CSRF protection, Zod input validation, server-side workspace membership verification on every query/mutation.
3. **Database Boundary (MySQL + Prisma):** Every workspace-owned table includes `workspace_id`; all data access passes through repository helpers requiring `workspaceId` context; refresh tokens encrypted at application layer before DB write.
4. **External Integration Boundary (Google & AI Providers):** Minimum-scope OAuth tokens; Cron/worker secrets and `GEMINI_API_KEY` / `OPENAI_API_KEY` isolated in `.env`; strict grounding & schema validation on AI responses.

---

## 8. Data Flow Summary

1. **Connect:** User authorizes Google -> server exchanges code -> encrypts refresh token -> stores `google_connections`.
2. **Discover & Bind:** Server fetches GSC/GA4 property lists -> user picks property -> saved in `project_data_sources`.
3. **Queue Sync:** User (or daily scheduler) creates `SYNC_GSC` / `SYNC_GA4` jobs in `background_jobs`.
4. **Ingest (Cron):** Cron worker claims job -> fetches bounded date slices -> upserts raw rows into `gsc_*` / `ga4_*` tables -> records `sync_runs` status + limitations -> enqueues `RUN_ANALYSIS` on completion.
5. **Analyze:** Rules engine reads raw tables for date range & comparison range -> generates `RuleFinding[]` -> calls Gemini (`gemini-2.5-flash` default) or OpenAI with strict JSON schema -> saves versioned `analysis_runs` + `seo_findings` + AI interpretations.
6. **View & Report:** UI reads `analysis_runs` + `analysis_findings` + raw metrics via authenticated, workspace-scoped API endpoints.
