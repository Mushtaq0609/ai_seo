# 08 — Phase Acceptance Criteria

> **Gate Rule (`AGENTS.md`):** Do not begin the next phase until the current phase meets all acceptance criteria, passes tests/typecheck/lint/build, and is reviewed and accepted.

---

## Phase 0 — Product Planning & Technical Foundation (Current)
- **Deliverables:**
  - All 10 documents in `docs/` (`00` through `08` + `decisions/ARCHITECTURE-DECISIONS.md`).
  - `AGENTS.md` finalized in project root.
- **Completion Criteria:**
  - No contradictions with `AGENTS.md` or Hostinger Business shared hosting constraints.
  - All Google API uncertainties and Product Owner open questions explicitly flagged.
  - Documentation reviewed and accepted by user before Phase 1 starts.

---

## Phase 1 — Repository Setup, Auth, Multi-Tenancy & Core UI Shell
- **Deliverables:**
  - Next.js + TypeScript (strict) + Tailwind CSS + Prisma + MySQL initialized.
  - `.env.example`, `.gitignore`, `README.md` updated.
  - Prisma schema for `users`, `sessions`, `plans`, `workspaces`, `workspace_members`, `projects`, `audit_logs` + seed script for default plans.
  - Auth endpoints (`/register`, `/login`, `/logout`, `/me`) with Argon2id/bcrypt and HTTP-only session cookies.
  - Workspace switcher, project CRUD, member RBAC enforcement, `/api/v1/health`.
  - App shell UI with loading, empty, error, and success states.
- **Testing Requirements:**
  - Unit tests for password hashing, session token hashing, Zod validators, and RBAC permission helpers.
  - Integration tests verifying tenant isolation (User A cannot read/mutate Workspace B or Project B).
- **Completion Criteria:**
  - `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass cleanly.
  - Verified early on Hostinger staging/environment (or confirmed Node/MySQL compatibility).

---

## Phase 2 — Google OAuth, Property Discovery & Bounded Ingestion Queue
- **Deliverables:**
  - AES-256-GCM token encryption helper + key rotation support.
  - Google OAuth connect/callback/disconnect routes + `google_connections` & `project_data_sources` tables.
  - Property discovery endpoints (GSC `sites.list` + GA4 Admin property list).
  - MySQL `background_jobs` queue + `sync_runs` + raw `gsc_*` & `ga4_*` tables.
  - Standalone `scripts/cron-worker.ts` implementing bounded date-chunk ingestion, idempotent upserts (`url_hash`/`query_hash`), stale lock recovery, and API limitation logging.
  - Project Setup Wizard UI & job status polling.
- **Testing Requirements:**
  - Unit tests for AES-256-GCM encryption/decryption, URL/query normalization & SHA-256 hashing, job claiming & stale-lock recovery.
  - Mocked GSC & GA4 API client tests verifying pagination (`startRow`), quota logging, and limitation flag capture.
- **Completion Criteria:**
  - End-to-end sync of a real test GSC & GA4 property completes via cron worker without exceeding memory or time bounds; repeated cron runs are idempotent.

---

## Phase 3 — Deterministic SEO Rules Engine & Dashboard Explorers
- **Deliverables:**
  - Weighted SEO metrics aggregation library (CTR, weighted avg position, matched comparison periods, 3-day freshness lag handling).
  - Deterministic rules engine implementing: traffic drops/gains, striking-distance queries, low-CTR opportunities, cannibalisation candidates, and GSC-vs-GA4 landing-page comparisons.
  - Versioned `analysis_runs` & `analysis_findings` persistence (without AI yet, or deterministic fallback).
  - Overview KPI dashboard, trend chart, paginated Pages & Queries explorers, and Finding detail view.
- **Testing Requirements:**
  - Comprehensive unit tests for every SEO rule (edge cases: zero impressions, small denominators, missing sync days, cannibalisation split ratios, URL normalization between GSC and GA4).
- **Completion Criteria:**
  - 100% of displayed metrics and rule findings trace deterministically to stored raw rows; zero invented metrics.

---

## Phase 4 — Structured OpenAI Interpretation & Historical Reports
- **Deliverables:**
  - OpenAI service with strict JSON Schema structured outputs, prompt-injection-safe data framing, and post-response grounding validation (verifying referenced metrics/URLs exist in rule inputs).
  - Integration of AI executive summary + diagnostic hypotheses + plain-English recommendations into `RUN_ANALYSIS` cron job.
  - Finding workflow status updates (`open`, `in_progress`, `resolved`, `dismissed`).
  - Historical analysis comparison & printable/exportable Reports view (`/reports/[analysisId]` + Markdown/JSON export).
- **Testing Requirements:**
  - Unit tests for grounding validator (rejecting hallucinated URLs/numbers) and fallback behavior when OpenAI fails/times out (rules findings still preserved!).
- **Completion Criteria:**
  - Full analysis produces plain-English, non-technical reports where every finding clearly separates Measured Fact, Calculated Observation, Diagnostic Hypothesis, and Recommendation.

---

## Phase 5 — Freemium Tier Gating, Rate Limiting & Account Lifecycle
- **Deliverables:**
  - Server-side plan enforcement (`max_workspaces`, `max_projects`, `max_members`, `max_sync_days`, `max_ai_runs_per_month`, `daily_cron_sync_enabled`).
  - Usage counter tracking (`usage_counters`) + Plan & Usage settings UI.
  - MySQL-backed cooldowns/rate limits for auth & manual syncs.
  - Account deletion & Google revocation + `PURGE_EXPIRED_DATA` cron cleanup.
- **Testing Requirements:**
  - Tests verifying Free vs. Pro limits block excess projects, excess sync depth, and excess AI runs with clean `403`/`429` responses.
- **Completion Criteria:**
  - All freemium boundaries enforced server-side; deletion cleanly revokes tokens and purges tenant data.

---

## Phase 6 — Hostinger Production Hardening, Security Audit & Launch Readiness
- **Deliverables:**
  - GitHub Actions CI pipeline (typecheck, lint, test, build artifact).
  - Hostinger deployment runbook verified on live Hostinger Business shared hosting + Cloudflare SSL/WAF.
  - Daily cron scheduler + database backup & recovery drill completed.
  - Privacy Policy / Terms / Google OAuth verification package prepared.
- **Completion Criteria:**
  - Production smoke tests pass; no secrets in repo; all Phase 0–6 acceptance criteria signed off.
