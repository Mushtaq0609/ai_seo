# 03 — API Specification

## 1. API Conventions

- **Base path:** `/api`
- **Format:** JSON (`Content-Type: application/json`), UTF-8.
- **Authentication:** HTTP-only `SameSite=Lax`, `Secure` (in production) session cookie validated against `sessions.expires_at` in MySQL on every protected request.
- **Authorization Rule:** Every workspace/project endpoint MUST verify the authenticated user is an active member of the target `workspaceId` (derived server-side from the URL parameter or project record). Never accept a bare `workspace_id` in the body without verifying membership.
- **Validation:** All path params, query params, and JSON bodies are validated with **Zod**. Unknown fields are stripped or rejected.
- **Standard Error Envelope:**
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message without internal stack traces or secrets.",
    "details": [{ "field": "primaryDomain", "issue": "Invalid domain format" }]
  }
}
```
- **Standard HTTP Status Codes:** `200 OK`, `201 Created`, `202 Accepted` (async job queued), `400 Bad Request`, `401 Unauthorized`, `403 Forbidden`, `404 Not Found`, `409 Conflict`, `422 Unprocessable Entity`, `429 Too Many Requests`, `500 Internal Server Error`.

---

## 2. Endpoints Overview

### 2.1 Health & System
| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Returns `{ status: "ok", db: "ok" }` (lightweight `SELECT 1`, no secrets). |

### 2.2 Authentication & Account
| Method | Path | Auth | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public (rate-limited) | Creates user + default workspace (`free` plan) + verification token + sets session cookie. |
| `POST` | `/api/auth/login` | Public (rate-limited) | Verifies email/password, creates session cookie. |
| `POST` | `/api/auth/logout` | Session | Invalidates current session in DB and clears cookie. |
| `POST` | `/api/auth/verify-email` | Public | Verifies single-use email verification token hash and marks `emailVerifiedAt`. |
| `POST` | `/api/auth/resend-verification` | Public/Session (rate-limited) | Issues a fresh verification token (invalidating prior unused tokens). |
| `POST` | `/api/auth/forgot-password` | Public (rate-limited) | Generates single-use password reset token without leaking email existence. |
| `POST` | `/api/auth/reset-password` | Public | Validates reset token hash, updates password hash, invalidates active sessions. |
| `GET` | `/api/auth/me` | Session | Returns current user profile + list of workspaces and roles. |
| `PATCH` | `/api/account/profile` | Session | Updates authenticated user's name. |
| `DELETE` | `/api/account` | Session + password confirm | Soft-deletes user/owned single-user workspaces, revokes Google tokens, queues purge. |

### 2.3 Workspaces & Members
| Method | Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces` | Session | Lists workspaces where user is a member. |
| `POST` | `/api/workspaces` | Session | Creates new workspace (checks plan limits). |
| `GET` | `/api/workspaces/:workspaceId` | Member+ | Workspace summary, plan limits, and monthly usage counters. |
| `PATCH` | `/api/workspaces/:workspaceId` | Admin/Owner | Updates workspace name/slug. |
| `GET` | `/api/workspaces/:workspaceId/members` | Member+ | Lists members and roles. |
| `POST` | `/api/workspaces/:workspaceId/members` | Admin/Owner | Invites/adds member (checks plan limits). |
| `PATCH` | `/api/workspaces/:workspaceId/members/:memberId` | Owner | Changes member role. |
| `DELETE` | `/api/workspaces/:workspaceId/members/:memberId` | Owner (or self) | Removes member (cannot remove last owner). |

### 2.4 Google OAuth & Property Discovery (Phase 2)
| Method | Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces/:workspaceId/google/connect` | Admin/Owner | Generates Google OAuth URL with signed CSRF `state`, redirects or returns URL. |
| `GET` | `/api/integrations/google/callback` | Session + valid `state` | Exchanges code for tokens, encrypts refresh token, saves `google_connections`. |
| `GET` | `/api/workspaces/:workspaceId/google/connections` | Member+ | Lists active/revoked Google connections (never returns tokens). |
| `DELETE` | `/api/workspaces/:workspaceId/google/connections/:connectionId` | Admin/Owner | Revokes token with Google (best effort) and removes/marks connection revoked. |
| `GET` | `/api/workspaces/:workspaceId/google/connections/:connectionId/properties` | Admin/Owner | Lists accessible GSC sites and GA4 properties from Google APIs. |

### 2.5 Projects & Data Sources
| Method | Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/workspaces/:workspaceId/projects` | Member+ | Lists workspace projects + latest sync/analysis timestamps. |
| `POST` | `/api/workspaces/:workspaceId/projects` | Admin/Owner | Creates project (`name`, `websiteDomain`, `websiteUrl`, `timezone`, `country`, `preferredReportingSettings`). |
| `GET` | `/api/projects/:projectId` | Member+ | Project details, bound GSC/GA4 sources, active jobs. |
| `PATCH` | `/api/projects/:projectId` | Admin/Owner | Updates project name, domain/URL, timezone, country, or reporting settings. |
| `DELETE` | `/api/projects/:projectId` | Admin/Owner | Deletes project and records audit log. |
| `PUT` | `/api/projects/:projectId/sources` | Admin/Owner | Binds or updates GSC and/or GA4 `external_property_id` for the project (Phase 2). |

### 2.6 Sync & Analysis Jobs (Bounded Async)
| Method | Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/v1/projects/:projectId/sync` | Member/Admin/Owner | Enqueues `SYNC_GSC` / `SYNC_GA4` job (returns `202` + `jobId`). Enforces cooldown & idempotency. |
| `POST` | `/api/v1/projects/:projectId/analyses` | Member/Admin/Owner | Enqueues `RUN_ANALYSIS` for date range + comparison period (`202 Accepted`). Enforces AI monthly quota. |
| `GET` | `/api/v1/projects/:projectId/jobs` | Member+ | Lists recent `background_jobs` and `sync_runs` for status polling. |

### 2.7 Metrics & Reports
| Method | Path | Auth / Role | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/v1/projects/:projectId/overview` | Member+ | Returns time-series & KPI deltas from `gsc_daily_site_metrics` + GA4 totals for `from..to` vs compare period, plus limitation flags. |
| `GET` | `/api/v1/projects/:projectId/pages` | Member+ | Paginated, sortable, searchable page metrics (GSC + joined GA4 organic metrics where available). |
| `GET` | `/api/v1/projects/:projectId/queries` | Member+ | Paginated, sortable, searchable query metrics (`clicks`, `impressions`, `ctr`, `avgPosition`, delta vs compare period). |
| `GET` | `/api/v1/projects/:projectId/analyses` | Member+ | Lists historical `analysis_runs` versions. |
| `GET` | `/api/v1/projects/:projectId/analyses/:analysisId` | Member+ | Full analysis snapshot: KPIs, executive summary, limitations, and `analysis_findings[]`. |
| `PATCH` | `/api/v1/projects/:projectId/findings/:findingId` | Member/Admin/Owner | Updates `workflow_status` (`open`, `in_progress`, `resolved`, `dismissed`). |
| `GET` | `/api/v1/projects/:projectId/analyses/:analysisId/export` | Member+ | Returns structured Markdown or JSON export payload for report rendering/printing. |

---

## 3. Key Request & Response Examples

### `POST /api/v1/projects/:projectId/analyses`
Request:
```json
{
  "currentFrom": "2026-10-01",
  "currentTo": "2026-10-28",
  "compareMode": "previous_period"
}
```
Validation rules:
- `currentFrom <= currentTo`, valid `YYYY-MM-DD`.
- Span between 7 and 90 days (MVP cap to keep SQL + AI bounded).
- `currentTo` cannot be in the future; warns in metadata if within GSC's 2–3 day lag window.
- `compareMode`: `"previous_period"` or `"year_over_year"` (only allowed if project has >= 13 months of synced data).

Response (`202 Accepted`):
```json
{
  "job": {
    "id": "job_01J...",
    "status": "pending",
    "jobType": "RUN_ANALYSIS",
    "scheduledFor": "2026-12-03T05:00:00.000Z"
  },
  "analysisRun": {
    "id": "anr_01J...",
    "versionNumber": 4,
    "status": "queued"
  }
}
```

### `GET /api/v1/projects/:projectId/overview?from=2026-10-01&to=2026-10-28`
Response (`200 OK`):
```json
{
  "period": { "from": "2026-10-01", "to": "2026-10-28" },
  "comparePeriod": { "from": "2026-09-03", "to": "2026-09-30" },
  "gsc": {
    "clicks": 12450,
    "clicksDeltaPct": 8.4,
    "impressions": 310200,
    "impressionsDeltaPct": 12.1,
    "ctr": 0.0401,
    "avgPosition": 14.2
  },
  "ga4": {
    "connected": true,
    "organicSessions": 10980,
    "engagedSessions": 6420,
    "keyEvents": 142
  },
  "limitations": [
    "GSC data from the last 3 days may be preliminary.",
    "Query-level totals exclude anonymized queries omitted by Google Search Console."
  ],
  "series": [
    { "date": "2026-10-01", "clicks": 412, "impressions": 10200, "organicSessions": 370 }
  ]
}
```

---

## 4. Pagination, Filtering & Rate Limiting Rules

- **Pagination:** All list endpoints (`pages`, `queries`, `findings`, `jobs`) enforce `page >= 1` and `limit` between `1` and `100` (default `25`). Never return unbounded result sets.
- **Rate Limits:**
  - Auth endpoints: strict IP + email rate limit (e.g. 10 req/min).
  - Manual sync trigger: cooldown per project (e.g. 1 manual sync every 15 minutes on Free, 5 minutes on Pro) + `idempotency_key` preventing duplicate active jobs.
  - General API reads: e.g. 120 req/min per session.
