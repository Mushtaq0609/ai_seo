# 02 — Database Design (MySQL + Prisma ORM)

## 1. Multi-Tenant Design Principles

1. **Single MySQL database, row-level tenant isolation:** Every workspace-owned table includes `workspace_id` (`CHAR(25)` / CUID or `CHAR(36)` UUID) with a foreign key to `workspaces.id` and composite indexes starting with `(workspace_id, ...)` or `(project_id, ...)`.
2. **Separation of Raw Data vs. Calculated Analysis:** Raw Google API metrics live in `gsc_*` and `ga4_*` tables; deterministic rule outputs and AI interpretations live in `analysis_runs` and `analysis_findings`.
3. **Immutable Historical Analysis Versions:** Re-running analysis creates a new `analysis_runs` version rather than overwriting prior snapshots.
4. **MySQL InnoDB Index Length Safety:** In MySQL `utf8mb4`, max index key length is 3072 bytes (~768 characters). URLs (`page_url` up to 2048 chars) and long queries cannot be indexed directly in composite unique keys. Therefore, raw tables store deterministic **SHA-256 hashes** (`url_hash CHAR(64)`, `query_hash CHAR(64)`) alongside the full text values for idempotent upserts.

---

## 2. Entity Relationship Overview

```
users 1---* sessions
users 1---* workspace_members *---1 workspaces
plans 1---* workspaces
workspaces 1---* projects
workspaces 1---* google_connections
workspaces 1---* background_jobs
workspaces 1---* audit_logs
workspaces 1---* usage_counters

projects 1---* project_data_sources *---1 google_connections
projects 1---* sync_runs
projects 1---* gsc_daily_site_metrics
projects 1---* gsc_daily_page_metrics
projects 1---* gsc_daily_query_metrics
projects 1---* gsc_daily_query_page_metrics
projects 1---* ga4_daily_organic_page_metrics
projects 1---* analysis_runs 1---* analysis_findings
```

---

## 3. Core Tables & Definitions

> All primary keys use `CHAR(26)` / `VARCHAR(30)` (CUID/ULID) unless noted (`BIGINT UNSIGNED AUTO_INCREMENT` is used for high-volume raw metric rows to keep InnoDB clustered indexes compact). Timestamps use `DATETIME(3)` in UTC.

### 3.1 Identity & Multi-Tenancy

#### `users`
- `id` (PK, `VARCHAR(30)`)
- `email` (`VARCHAR(255)`, `UNIQUE`)
- `password_hash` (`VARCHAR(255)`) — Argon2id or bcrypt hash
- `name` (`VARCHAR(120)`)
- `email_verified_at` (`DATETIME(3)`, nullable)
- `created_at`, `updated_at`, `deleted_at` (soft delete marker for safe async purge)

#### `sessions`
- `id` (PK, `VARCHAR(30)`)
- `user_id` (FK -> `users.id` ON DELETE CASCADE)
- `token_hash` (`VARCHAR(128)`, `UNIQUE`) — SHA-256 of opaque session token
- `expires_at` (`DATETIME(3)`)
- `ip_address` (`VARCHAR(45)`, nullable)
- `user_agent` (`VARCHAR(512)`, nullable)
- `created_at`
- **Index:** `(user_id, expires_at)`

#### `email_verification_tokens`
- `id` (PK, `VARCHAR(30)`)
- `user_id` (FK -> `users.id` ON DELETE CASCADE)
- `token_hash` (`VARCHAR(128)`, `UNIQUE`) — SHA-256 of verification token
- `expires_at` (`DATETIME(3)`)
- `used_at` (`DATETIME(3)`, nullable)
- `created_at`
- **Index:** `(user_id, expires_at)`

#### `password_reset_tokens`
- `id` (PK, `VARCHAR(30)`)
- `user_id` (FK -> `users.id` ON DELETE CASCADE)
- `token_hash` (`VARCHAR(128)`, `UNIQUE`) — SHA-256 of password reset token
- `expires_at` (`DATETIME(3)`)
- `used_at` (`DATETIME(3)`, nullable)
- `created_at`
- **Index:** `(user_id, expires_at)`

#### `rate_limits`
- `id` (PK, `VARCHAR(30)`)
- `key` (`VARCHAR(191)`, `UNIQUE`) — e.g. `auth:login:ip:1.2.3.4`
- `count` (`INT`)
- `reset_at` (`DATETIME(3)`)
- **Index:** `(reset_at)`

#### `plans`
- `id` (PK, `VARCHAR(30)`)
- `code` (`VARCHAR(50)`, `UNIQUE`) — e.g. `free`, `pro`, `agency`
- `name` (`VARCHAR(80)`)
- `limits` (`JSON`) — `maxWorkspaces`, `maxProjectsPerWorkspace`, `maxMembersPerWorkspace`, `maxSyncDays`, `maxAiRunsPerMonth`, `dailyCronSyncEnabled`
- `is_active` (`BOOLEAN`)
- `created_at`

#### `workspaces`
- `id` (PK, `VARCHAR(30)`)
- `name` (`VARCHAR(120)`)
- `slug` (`VARCHAR(120)`, `UNIQUE`)
- `owner_user_id` (FK -> `users.id`)
- `plan_id` (FK -> `plans.id`)
- `created_at`, `updated_at`, `deleted_at`

#### `workspace_members`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `user_id` (FK -> `users.id` ON DELETE CASCADE)
- `role` (`ENUM('owner', 'admin', 'member', 'viewer')`)
- `created_at`, `updated_at`
- **Unique:** `(workspace_id, user_id)`
- **Index:** `(user_id)`

---

### 3.2 Projects & Google Connections

#### `google_connections`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `connected_by_user_id` (FK -> `users.id`)
- `google_account_email` (`VARCHAR(255)`)
- `google_subject_id` (`VARCHAR(255)`)
- `scopes` (`TEXT`) — space-separated granted scopes
- `encrypted_refresh_token` (`TEXT`) — AES-256-GCM ciphertext (`iv:tag:ciphertext`)
- `key_version` (`INT`, default 1) — supports encryption key rotation
- `status` (`ENUM('active', 'revoked', 'error')`)
- `last_error_code` (`VARCHAR(80)`, nullable)
- `created_at`, `updated_at`
- **Unique:** `(workspace_id, google_subject_id)`

#### `projects`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `name` (`VARCHAR(120)`)
- `website_domain` (`VARCHAR(255)`) — normalized domain e.g. `example.com`
- `website_url` (`VARCHAR(500)`) — canonical site URL e.g. `https://example.com`
- `timezone` (`VARCHAR(64)`, default `'UTC'`)
- `country` (`VARCHAR(8)`, default `'US'`)
- `preferred_reporting_settings` (`JSON`, nullable) — e.g. default date window, comparison mode, currency
- `last_gsc_sync_at` (`DATETIME(3)`, nullable)
- `last_ga4_sync_at` (`DATETIME(3)`, nullable)
- `last_analysis_at` (`DATETIME(3)`, nullable)
- `created_at`, `updated_at`, `deleted_at`
- **Index:** `(workspace_id, deleted_at)`

#### `project_data_sources`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `google_connection_id` (FK -> `google_connections.id`)
- `source_type` (`ENUM('gsc', 'ga4')`)
- `external_property_id` (`VARCHAR(255)`) — e.g. `sc-domain:example.com` or `properties/123456789`
- `external_property_name` (`VARCHAR(255)`)
- `is_active` (`BOOLEAN`, default true)
- `created_at`, `updated_at`
- **Unique:** `(project_id, source_type)` (1 active GSC + 1 active GA4 per project in MVP)
- **Index:** `(workspace_id, project_id)`

---

### 3.3 Raw Google Data & Sync Tracking

#### `sync_runs`
Tracks every bounded ingestion run and records any API limitations (sampling, thresholding, truncation).
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `source_type` (`ENUM('gsc', 'ga4')`)
- `trigger_type` (`ENUM('initial', 'manual', 'cron')`)
- `date_from` (`DATE`)
- `date_to` (`DATE`)
- `status` (`ENUM('queued', 'running', 'partial', 'completed', 'failed')`)
- `rows_fetched` (`INT UNSIGNED`, default 0)
- `rows_upserted` (`INT UNSIGNED`, default 0)
- `limitations_json` (`JSON`, nullable) — e.g., `{"gsc_privacy_filtered": true, "ga4_thresholded": false}`
- `error_message` (`VARCHAR(500)`, nullable)
- `started_at`, `finished_at`, `created_at`
- **Index:** `(workspace_id, project_id, created_at)`

#### `gsc_daily_site_metrics`
Preserves true un-anonymized site totals per day.
- `id` (PK, `BIGINT UNSIGNED AUTO_INCREMENT`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `metric_date` (`DATE`)
- `search_type` (`ENUM('web', 'image', 'video')`, default `'web'`)
- `clicks` (`INT UNSIGNED`)
- `impressions` (`INT UNSIGNED`)
- `ctr` (`DECIMAL(8,6)`)
- `avg_position` (`DECIMAL(8,3)`)
- `sync_run_id` (FK -> `sync_runs.id`)
- **Unique:** `(project_id, metric_date, search_type)`
- **Index:** `(workspace_id, project_id, metric_date)`

#### `gsc_daily_page_metrics`
- `id` (PK, `BIGINT UNSIGNED AUTO_INCREMENT`)
- `workspace_id` (`VARCHAR(30)`)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `metric_date` (`DATE`)
- `page_url` (`TEXT`)
- `url_hash` (`CHAR(64)`) — SHA-256 of normalized `page_url`
- `clicks` (`INT UNSIGNED`)
- `impressions` (`INT UNSIGNED`)
- `ctr` (`DECIMAL(8,6)`)
- `avg_position` (`DECIMAL(8,3)`)
- **Unique:** `(project_id, metric_date, url_hash)`
- **Index:** `(workspace_id, project_id, metric_date)`

#### `gsc_daily_query_metrics`
- `id` (PK, `BIGINT UNSIGNED AUTO_INCREMENT`)
- `workspace_id` (`VARCHAR(30)`)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `metric_date` (`DATE`)
- `query_text` (`VARCHAR(512)`)
- `query_hash` (`CHAR(64)`)
- `clicks` (`INT UNSIGNED`)
- `impressions` (`INT UNSIGNED`)
- `ctr` (`DECIMAL(8,6)`)
- `avg_position` (`DECIMAL(8,3)`)
- **Unique:** `(project_id, metric_date, query_hash)`
- **Index:** `(workspace_id, project_id, metric_date)`

#### `gsc_daily_query_page_metrics`
Bounded query+page combinations (used for cannibalisation and query-to-URL mapping).
- `id` (PK, `BIGINT UNSIGNED AUTO_INCREMENT`)
- `workspace_id` (`VARCHAR(30)`)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `metric_date` (`DATE`)
- `query_text` (`VARCHAR(512)`)
- `query_hash` (`CHAR(64)`)
- `page_url` (`TEXT`)
- `url_hash` (`CHAR(64)`)
- `clicks` (`INT UNSIGNED`)
- `impressions` (`INT UNSIGNED`)
- `ctr` (`DECIMAL(8,6)`)
- `avg_position` (`DECIMAL(8,3)`)
- **Unique:** `(project_id, metric_date, query_hash, url_hash)`
- **Index:** `(project_id, query_hash, metric_date)`
- **Index:** `(project_id, url_hash, metric_date)`

#### `ga4_daily_organic_page_metrics`
- `id` (PK, `BIGINT UNSIGNED AUTO_INCREMENT`)
- `workspace_id` (`VARCHAR(30)`)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `metric_date` (`DATE`)
- `landing_page` (`TEXT`)
- `landing_page_hash` (`CHAR(64)`)
- `sessions` (`INT UNSIGNED`)
- `engaged_sessions` (`INT UNSIGNED`)
- `engagement_rate` (`DECIMAL(8,6)`)
- `avg_engagement_time_sec` (`DECIMAL(10,2)`)
- `key_events` (`INT UNSIGNED`) — formerly conversions; *confirm exact GA4 metric name in Phase 2*
- `total_revenue` (`DECIMAL(14,2)`, nullable)
- **Unique:** `(project_id, metric_date, landing_page_hash)`
- **Index:** `(workspace_id, project_id, metric_date)`

---

### 3.4 Historical Analysis & Findings

#### `analysis_runs`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `version_number` (`INT UNSIGNED`) — sequential per project (`1, 2, 3...`)
- `current_period_start`, `current_period_end` (`DATE`)
- `compare_period_start`, `compare_period_end` (`DATE`)
- `status` (`ENUM('queued', 'running_rules', 'running_ai', 'completed', 'failed')`)
- `summary_kpis_json` (`JSON`) — verified aggregate metrics + deltas
- `executive_summary` (`TEXT`, nullable) — AI-interpreted plain-English summary
- `ai_model` (`VARCHAR(64)`, nullable)
- `ai_prompt_version` (`VARCHAR(32)`, nullable)
- `data_limitations_json` (`JSON`) — aggregated limitations from underlying syncs
- `error_message` (`VARCHAR(500)`, nullable)
- `created_at`, `completed_at`
- **Unique:** `(project_id, version_number)`
- **Index:** `(workspace_id, project_id, created_at)`

#### `analysis_findings`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (`VARCHAR(30)`)
- `project_id` (FK -> `projects.id` ON DELETE CASCADE)
- `analysis_run_id` (FK -> `analysis_runs.id` ON DELETE CASCADE)
- `rule_code` (`VARCHAR(64)`) — e.g. `LOW_CTR_TOP_RANK`, `CANNIBALISATION_MULTI_URL`
- `category` (`ENUM('traffic_change', 'ctr_opportunity', 'striking_distance', 'cannibalisation', 'ga4_mismatch')`)
- `severity` (`ENUM('critical', 'high', 'medium', 'low', 'info')`)
- `confidence` (`ENUM('high', 'medium', 'low')`)
- `title` (`VARCHAR(200)`)
- `target_type` (`ENUM('site', 'page', 'query', 'query_page')`)
- `target_url` (`TEXT`, nullable)
- `target_query` (`VARCHAR(512)`, nullable)
- `measured_fact` (`TEXT`)
- `calculated_observation` (`TEXT`)
- `diagnostic_hypothesis` (`TEXT`)
- `recommendation` (`TEXT`)
- `evidence_json` (`JSON`) — exact metrics, periods, rule formula, threshold values
- `data_limitations` (`TEXT`)
- `workflow_status` (`ENUM('open', 'in_progress', 'resolved', 'dismissed')`, default `'open'`)
- `created_at`, `updated_at`
- **Index:** `(analysis_run_id, severity)`
- **Index:** `(workspace_id, project_id, workflow_status)`

---

### 3.5 Background Queue, Usage & Audit Logs

#### `background_jobs`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (`VARCHAR(30)`, nullable for system cleanup)
- `project_id` (`VARCHAR(30)`, nullable)
- `job_type` (`ENUM('SYNC_GSC', 'SYNC_GA4', 'RUN_ANALYSIS', 'PURGE_EXPIRED_DATA')`)
- `idempotency_key` (`VARCHAR(128)`, `UNIQUE`, nullable)
- `payload_json` (`JSON`)
- `cursor_json` (`JSON`, nullable) — stores next date slice / `startRow` for resumable batches
- `status` (`ENUM('pending', 'running', 'completed', 'failed', 'cancelled')`)
- `attempts` (`TINYINT UNSIGNED`, default 0)
- `max_attempts` (`TINYINT UNSIGNED`, default 3)
- `scheduled_for` (`DATETIME(3)`)
- `locked_at` (`DATETIME(3)`, nullable)
- `locked_by` (`VARCHAR(64)`, nullable)
- `last_error` (`TEXT`, nullable)
- `completed_at` (`DATETIME(3)`, nullable)
- `created_at`, `updated_at`
- **Index:** `(status, scheduled_for)`
- **Index:** `(workspace_id, project_id, status)`

#### `usage_counters`
- `id` (PK, `VARCHAR(30)`)
- `workspace_id` (FK -> `workspaces.id` ON DELETE CASCADE)
- `period_ym` (`CHAR(7)`) — e.g. `2026-12`
- `ai_runs_count` (`INT UNSIGNED`, default 0)
- `manual_syncs_count` (`INT UNSIGNED`, default 0)
- **Unique:** `(workspace_id, period_ym)`

#### `audit_logs`
- `id` (PK, `BIGINT UNSIGNED AUTO_INCREMENT`)
- `workspace_id` (`VARCHAR(30)`, nullable)
- `actor_user_id` (`VARCHAR(30)`, nullable)
- `action` (`VARCHAR(100)`) — e.g. `google.connected`, `project.deleted`, `member.role_updated`
- `resource_type` (`VARCHAR(64)`)
- `resource_id` (`VARCHAR(64)`, nullable)
- `metadata_json` (`JSON`, nullable) — strictly non-PII, no tokens
- `ip_address` (`VARCHAR(45)`, nullable)
- `created_at`
- **Index:** `(workspace_id, created_at)`
- **Index:** `(actor_user_id, created_at)`

---

## 4. Data Retention & Shared-Hosting Storage Control

To keep MySQL disk usage and query latency healthy on shared hosting:
- **Free Tier:** Retain raw daily rows for up to **90–120 days**; keep summary `analysis_runs` indefinitely (or up to 12 months).
- **Pro Tier:** Retain raw daily rows up to **16 months** (matching GSC ceiling), with `gsc_daily_query_page_metrics` capped to top-N rows per date window (e.g. top 2,500–5,000 query+page pairs by impressions/clicks per 7-day chunk) to prevent multi-million-row table bloat on small sites or massive enterprise sites.
- **Completed `background_jobs`:** Pruned after 30 days via scheduled `PURGE_EXPIRED_DATA` job.
- **Expired `sessions`:** Pruned weekly via cron.
