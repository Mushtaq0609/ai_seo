# Architecture Decision Records (ADRs)

## ADR-001: Single Next.js TypeScript Monolith + MySQL + Prisma
- **Status:** Accepted
- **Context:** We need a multi-tenant SaaS deployable on Hostinger Business shared hosting (~1.5 GB RAM, no root access, no Docker).
- **Decision:** Build frontend UI and backend API in a single Next.js (App Router) + TypeScript application using Prisma ORM and a single MySQL database.
- **Rationale:** Matches `AGENTS.md`, minimizes process count (NPROC) and memory footprint on shared hosting, enables type-sharing between frontend/API/cron scripts, and avoids managing separate microservices.
- **Alternatives Rejected:** Separate Python/FastAPI backend (prohibited by `AGENTS.md`, adds cross-language runtime overhead on shared hosting); microservices (unsupported without containers/VPS).

---

## ADR-002: MySQL-Backed Job Queue Executed by Standalone Node Cron Scripts
- **Status:** Accepted
- **Context:** Full GSC/GA4 ingestion and OpenAI analysis can exceed the ~120s HTTP request timeout, while shared hosting forbids always-running workers and Redis.
- **Decision:** Persist jobs in a `background_jobs` MySQL table with `idempotency_key` and resumable `cursor_json`. Run a standalone compiled Node CLI script (`dist/scripts/cron-worker.js`) via Hostinger Custom Cron Jobs with a 4-minute bounded execution budget per tick.
- **Rationale:** Standalone Node scripts avoid the 120s HTTP timeout (subject only to Hostinger's 30-minute cron cap), share Prisma/service code with the web app, survive app restarts without losing queue state, and require zero extra infrastructure.
- **Alternatives Rejected:**
  - *Redis + BullMQ:* Prohibited by `AGENTS.md` and requires an always-on daemon/Redis server.
  - *In-process `node-cron` / `setInterval`:* Unreliable on shared hosting where Hostinger recycles idle/redeployed Node processes.
  - *Cron hitting HTTP API routes via `curl`:* Subject to the 120s web request timeout.

---

## ADR-003: Deterministic SEO Rules Engine Before Structured OpenAI Interpretation
- **Status:** Accepted
- **Context:** LLMs hallucinate numbers, fabricate SEO causes, and invent metrics if asked to analyze raw tabular data directly.
- **Decision:** Compute all KPIs, deltas, and rule findings deterministically in TypeScript first, then pass verified `RuleFinding[]` JSON to OpenAI using Structured Outputs (JSON Schema) strictly to generate plain-English executive summaries, cautious hypotheses, and actionable recommendations—followed by a grounding check.
- **Rationale:** Guarantees mathematical accuracy, reproducibility across historical snapshots, and strict adherence to `AGENTS.md` SEO honesty rules. Even if OpenAI is unavailable, deterministic rule findings remain valid and viewable.
- **Alternatives Rejected:** Sending raw GSC/GA4 CSVs directly to an LLM prompt (high token cost, high hallucination risk, non-reproducible).

---

## ADR-004: Separate Raw Metric Tables + SHA-256 Hash Columns for MySQL Indexing
- **Status:** Accepted
- **Context:** URLs (`page_url`) can exceed 1,000–2,048 characters, exceeding MySQL InnoDB's 3072-byte `utf8mb4` composite index key limit when combined with `(project_id, metric_date, query)`.
- **Decision:** Store raw GSC and GA4 metrics in dedicated daily tables (`gsc_daily_*`, `ga4_daily_*`) separate from `analysis_runs`, and add `url_hash CHAR(64)` and `query_hash CHAR(64)` SHA-256 columns for `UNIQUE` idempotent upserts and fast lookups.
- **Rationale:** Prevents InnoDB index-length errors, keeps unique keys compact and fast, and guarantees idempotent re-syncs without duplicate rows.
- **Alternatives Rejected:** Indexing raw `TEXT` prefixes (e.g. `VARCHAR(255)` truncation risks colliding distinct URLs that share long prefixes) or storing unnormalized JSON blobs (slow aggregation and no SQL filtering).

---

## ADR-005: Database-Backed Opaque Sessions (Not Stateless JWTs)
- **Status:** Accepted
- **Context:** Multi-tenant SaaS needs immediate session revocation on logout, password change, role removal, or account deletion.
- **Decision:** Store SHA-256 hashes of opaque random session tokens in a MySQL `sessions` table paired with `HttpOnly`, `Secure`, `SameSite=Lax` cookies.
- **Rationale:** Instant server-side revocation, zero secret-rotation lockouts, and easy auditability on shared hosting.
- **Alternatives Rejected:** Stateless JWTs in cookies/localStorage (cannot be revoked immediately without adding a blocklist anyway).

---

## ADR-006: AES-256-GCM Application-Layer Encryption for Google Refresh Tokens
- **Status:** Accepted
- **Context:** Google OAuth refresh tokens grant ongoing read access to customer Search Console and Analytics properties and must be encrypted at rest (`AGENTS.md`).
- **Decision:** Encrypt refresh tokens in Node.js using AES-256-GCM with a 12-byte random IV per record and `key_version` tagging using `TOKEN_ENCRYPTION_KEY` from environment variables.
- **Rationale:** Protects tokens even if a MySQL backup or read-only SQL snapshot leaks, with built-in support for key rotation.
- **Alternatives Rejected:** Storing plaintext tokens or relying solely on disk-level encryption managed by shared hosting.

---

## ADR-007: Prefer CI Build Artifacts Over In-Place `next build` on Hostinger
- **Status:** Proposed (verify in Phase 1)
- **Context:** Next.js production builds can spike memory usage near or above Hostinger Business shared hosting's ~1.5 GB RAM ceiling.
- **Decision:** Build and test in GitHub Actions CI, then deploy pre-built `.next` and compiled `dist/scripts/` artifacts to Hostinger (or validate `NODE_OPTIONS="--max-old-space-size=1024"` if Hostinger Git deploy builds on-host).
- **Rationale:** Prevents OOM crashes and CPU throttling on live shared hosting during deployments.
- **Alternatives Rejected:** Unbounded `next build` directly on production shared hosting during live traffic.
