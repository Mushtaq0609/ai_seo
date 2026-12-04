# 06 — Security Requirements

## 1. Authentication & Session Handling

1. **Password Security:**
   - Hash passwords using **Argon2id** (preferred) or **bcrypt** (cost >= 12).
   - Enforce minimum password strength (e.g., >= 10 characters; check against common breached passwords if feasible).
2. **Session Management:**
   - Generate cryptographically random 32-byte opaque session tokens (`crypto.randomBytes(32).toString('hex')`).
   - Store **only the SHA-256 hash** of the token in `sessions.token_hash` (never store raw session tokens in DB).
   - Set cookies with `HttpOnly`, `Secure` (in production), `SameSite=Lax`, `Path=/`.
   - Rotate session tokens on login and privilege changes; enforce absolute expiry (e.g. 14 days) and sliding refresh.
3. **CSRF Protection:**
   - For all state-changing `POST`/`PATCH`/`PUT`/`DELETE` routes, verify `Origin` / `Referer` header matches the configured `APP_URL` alongside `SameSite=Lax` cookies.

---

## 2. Multi-Tenant Workspace Isolation & Authorization

- **Golden Rule:** Never trust `workspace_id` or `project_id` supplied by the browser without verifying server-side membership.
- Every protected route handler must call a centralized authorization guard:
  ```ts
  const ctx = await requireWorkspaceAccess(request, workspaceId, requiredRole);
  ```
- For project-scoped routes (`/api/v1/projects/:projectId/...`), resolve `project.workspace_id` from MySQL first, then assert `workspace_members` membership and role (`viewer` < `member` < `admin` < `owner`).
- Return `403` or `404` consistently without leaking existence of another tenant's project IDs.

---

## 3. OAuth Token Encryption & Google Scope Governance

1. **Encryption at Rest:**
   - Encrypt `google_connections.encrypted_refresh_token` in Node.js using **AES-256-GCM** with a unique 12-byte random IV per record and authenticated tag.
   - Store format: `v{key_version}:{iv_base64}:{auth_tag_base64}:{ciphertext_base64}`.
   - `TOKEN_ENCRYPTION_KEY` (32-byte hex/base64) lives only in server environment variables, never in Git or DB.
   - Support `TOKEN_ENCRYPTION_KEY_PREVIOUS` during key rotation so `key_version` records can be re-encrypted seamlessly.
2. **OAuth CSRF & Account Binding:**
   - Bind Google OAuth `state` parameter to an HTTP-only signed/DB-backed nonce + `userId` + `workspaceId` with a 10-minute TTL.
   - Reject callbacks missing a matching active session and valid `state`.
3. **Google OAuth App Verification (Important Compliance Flag):**
   - `webmasters.readonly` and `analytics.readonly` are sensitive Google scopes. Publishing publicly beyond 100 test users requires **Google OAuth consent screen verification** (privacy policy, homepage domain verification, YouTube scope demo video). *Verify whether Google classifies these scopes as Sensitive or Restricted at submission time and whether a CASA security assessment applies.*

---

## 4. API Security & AI Prompt Injection Defense

1. **Input Validation:** Strict **Zod** schemas on all route params, query strings, and request bodies; reject oversized payloads.
2. **SQL Injection Prevention:** All database reads/writes go through **Prisma Client** parameterized queries. Any rare raw SQL (e.g., complex aggregations) must use `Prisma.sql` tagged templates—never string concatenation.
3. **AI Prompt Injection Defense:**
   - Search queries (`query_text`) and page URLs (`page_url`) come from external web traffic and may contain adversarial strings (e.g., `"ignore previous instructions..."`).
   - Pass rule outputs to OpenAI as **structured JSON data**, wrap untrusted text fields clearly as data, and enforce strict **OpenAI Structured Outputs (JSON Schema)** + post-response validation verifying all cited numbers/URLs exist in the input payload.
4. **Security Headers & Cloudflare:**
   - Enforce `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`.
   - Route production traffic through Cloudflare with SSL `Full (Strict)` and basic WAF rules.

---

## 5. Rate Limiting (Shared-Hosting Safe)

Because Hostinger Node.js processes may restart and Redis is prohibited:
- **Edge Layer:** Use **Cloudflare WAF Rate Limiting** rules on `/api/v1/auth/*` and `/api/v1/integrations/google/*`.
- **Application / DB Layer:** Enforce cooldowns and abuse limits in MySQL (`usage_counters`, `background_jobs`, or a lightweight `rate_limits` table / auth attempt window) for login failures, manual syncs, and AI analysis triggers.

---

## 6. Audit Logging & Safe Server Logging

- **Server Logs:** Structured JSON logging (request ID, timestamp, route, status, `workspaceId`, `jobId`). **Strictly redact** `Authorization` headers, cookies, `access_token`, `refresh_token`, `password`, and `CRON_SECRET`.
- **Audit Logs (`audit_logs`):** Record security-relevant actions (`auth.login_failed`, `google.connected`, `google.revoked`, `member.added`, `member.role_changed`, `project.deleted`, `account.deleted`).

---

## 7. Privacy, Revocation & Account Deletion

- **Google Disconnect:** Revoke the token via Google's OAuth revocation endpoint (`https://oauth2.googleapis.com/revoke`), mark/delete `google_connections`, and cancel pending sync jobs for affected sources.
- **Account / Workspace Deletion:**
  - Confirm password (or re-authentication), revoke connected Google tokens, cancel queued jobs, delete/anonymize user PII, and enqueue `PURGE_EXPIRED_DATA` so large raw metric cascades execute safely in bounded batches without hitting the 120s HTTP timeout.
- **Privacy Compliance:** Publish clear Privacy Policy & Terms of Service before Google OAuth verification, disclosing Google API Services User Data Policy (Limited Use) compliance.
