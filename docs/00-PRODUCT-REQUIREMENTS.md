# 00 — Product Requirements Document (PRD)

## 1. Product Vision and Positioning

### 1.1 Vision
Build a trustworthy, evidence-backed, freemium SaaS platform that turns raw Google Search Console (GSC) and Google Analytics 4 (GA4) data into plain-English SEO diagnostics, prioritized opportunities, and client-ready reports.

### 1.2 Positioning
Unlike complex enterprise SEO suites overloaded with estimated third-party metrics, or raw Google dashboards that require spreadsheet wrangling to interpret, this platform:
- Uses **verified first-party Google property data** (GSC + GA4) rather than scraped or guessed keyword volumes.
- Separates **measured facts**, **calculated observations**, **diagnostic hypotheses**, and **actionable recommendations** so non-technical business owners and seasoned SEO consultants alike can trust every finding.
- Discloses **data limitations** explicitly (e.g., GSC 2–3 day lag, privacy-filtered queries, GA4 sampling/thresholding, missing GA4 linkage).

---

## 2. Target Users and User Journeys

### 2.1 Primary Personas
1. **Website Owners & Business Teams (Non-technical / Growth-focused)**
   - **Goals:** Understand whether organic traffic is growing or dropping, which pages drive business value, what to fix first, and why performance changed.
   - **Pain points:** GSC and GA4 interfaces are fragmented and jargon-heavy; hard to tell what matters vs. normal fluctuation.
2. **SEO Professionals, Consultants & Agencies**
   - **Goals:** Manage multiple client workspaces/projects, detect cannibalisation and striking-distance opportunities fast, preserve historical analysis snapshots, and export clean evidence-backed reports.
   - **Pain points:** Manual CSV exports and repetitive period-over-period comparisons across many client sites.

### 2.2 Core User Journeys
1. **Onboarding & Workspace Setup**
   - User signs up -> default personal workspace is created -> creates a Project (website/brand) -> connects Google OAuth (read-only GSC & GA4 scopes) -> selects a GSC property and optionally a GA4 property -> triggers initial bounded background sync.
2. **Sync & Automated Diagnosis**
   - Background cron jobs ingest GSC and GA4 metrics in bounded date batches -> deterministic SEO rules engine computes period-over-period metrics and flags findings -> OpenAI interprets verified rule outputs into plain-English summaries and structured recommendations -> user views dashboard and findings.
3. **Investigation & Action**
   - User filters findings by severity, type (e.g., CTR drop, cannibalisation, striking distance, traffic/engagement mismatch), or URL/query -> inspects the underlying evidence table, rule definition, confidence, and limitations -> marks finding status (`open`, `in_progress`, `resolved`, `dismissed`).
4. **Reporting & Multi-Client Management (Consultants/Agencies)**
   - Consultant switches between client workspaces/projects -> compares current vs. prior analysis snapshots -> generates/exports a structured report (Markdown/HTML/PDF print view or shareable snapshot).

---

## 3. Core Features

1. **Multi-Tenant Workspaces & Projects**
   - Workspace isolation, member roles (`owner`, `admin`, `member`, `viewer`), and project-level property bindings.
2. **Google OAuth Integration (GSC + GA4)**
   - Read-only OAuth connection with encrypted refresh tokens at rest, property discovery, and graceful handling of revoked/expired tokens.
3. **Idempotent Bounded Data Ingestion**
   - MySQL-backed job queue executed via Hostinger Cron Jobs to sync daily site totals, top queries, top pages, query+page pairs (bounded), and GA4 organic landing page metrics.
4. **Deterministic SEO Rules Engine**
   - Transparent rule evaluations with explicit evidence, date ranges, comparison windows, confidence levels, and data limitation flags.
5. **Structured AI Interpretation Layer**
   - OpenAI consumes verified rule outputs and aggregate data summaries (never raw unverified prompts inventing metrics) to produce executive summaries, diagnostic hypotheses, and non-technical action plans.
6. **Historical Analysis Snapshots**
   - Every analysis run creates an immutable versioned snapshot so users can track progress and compare findings over time.
7. **Interactive Dashboards, Tables & Reports**
   - Overview KPIs, trend charts, query/page explorers, finding detail drawers, and printable/exportable reports.
8. **Freemium Plan & Quota Enforcement**
   - Server-enforced limits on workspaces/projects, sync frequency, historical retention window, and AI report generations.

---

## 4. MVP Scope

Included in MVP (Phases 1–6):
- Email/password authentication (plus optional Google Sign-In if kept cleanly separate from GSC/GA4 OAuth, or unified carefully — *see open questions*).
- Single-owner and multi-member workspaces with strict server-side RBAC.
- Project creation with 1 GSC property and 1 optional GA4 property per project.
- Bounded initial backfill (e.g., up to 90 days on Free, up to 180/365 days on Pro — exact limits configurable) + daily incremental sync via MySQL job queue + Hostinger Cron.
- Core deterministic SEO rules:
  - Traffic/Click/Impression period-over-period drops & gains (site, page, query)
  - Striking-distance keywords (positions 4–20 with meaningful impressions)
  - Low-CTR opportunities (high impressions, high position, below-benchmark CTR)
  - Keyword cannibalisation candidates (multiple URLs competing for the same query)
  - GSC vs. GA4 landing-page comparison (clicks vs. organic sessions/engagement/conversions when GA4 is connected)
- Versioned analysis runs with structured OpenAI interpretation (JSON-schema validated).
- Dashboard UI with loading, empty, error, and success states; query/page tables with search/sort/filter; finding detail view; printable HTML/PDF-ready report view.
- Freemium tier gating (Free vs. Paid plan configuration in DB, ready for billing integration or manual/Stripe upgrade later).
- Account/workspace deletion and Google disconnect flows.

---

## 5. Features Excluded from MVP

Explicitly out of scope for MVP to protect shared-hosting stability and delivery focus:
- Automated HTML site crawler / headless browser rendering (Screaming Frog–style crawling exceeds Hostinger 1.5 GB RAM / 30-min cron limits).
- Real-time rank tracking / SERP scraping.
- Backlink database or third-party link authority metrics.
- Competitor keyword scraping.
- Direct CMS auto-publishing (WordPress/Shopify write-back).
- Always-running background workers, WebSockets, or live streaming progress bars.
- White-label custom domains for agency portals.
- Automated Stripe webhook billing (can be added in a post-MVP phase once core SaaS & plan entitlements are verified; *see product-owner questions*).

---

## 6. Freemium Product Logic

All limits must be stored in plan configuration and enforced server-side before creating projects, queueing sync jobs, or calling OpenAI.

| Capability | Free Tier (Proposed Default) | Pro / Agency Tier (Proposed) |
| :--- | :--- | :--- |
| Workspaces | 1 | Multiple (e.g., 5–20) |
| Projects (Websites) | 1 | 10+ |
| Historical Sync Depth | Last 90 days | Up to 16 months (GSC max, chunked) |
| Sync Cadence | Manual (rate-limited) / Weekly cron | Daily cron + manual refresh |
| AI Analysis Runs | 2–4 runs / month | Higher monthly quota |
| Team Members | 1 (Owner only) | Multi-seat RBAC |
| Report Export | Print / Markdown summary | Branded client report export |

> **Note:** Exact numeric tier limits and pricing/billing triggers require Product Owner confirmation before Phase 5/6 implementation.

---

## 7. Main Success Criteria

1. **Trustworthiness:** 100% of displayed metrics trace back to stored GSC/GA4 rows; 0 invented metrics; every finding clearly separates Measured Fact, Calculated Observation, Diagnostic Hypothesis, and Recommendation.
2. **Reliability on Hostinger:** All HTTP requests complete well under the ~120s timeout (target < 5s for UI/API calls); background sync and analysis execute cleanly in bounded batches inside Cron (< 30 min max, target < 2–5 min per cron tick) within 1.5 GB RAM.
3. **Tenant Security:** Zero cross-workspace data leakage; encrypted refresh tokens at rest; strict server-side authorization checks on every endpoint.
4. **Usability:** A non-technical website owner can connect GSC/GA4, run their first analysis, and understand their top 3 SEO priorities within minutes.
