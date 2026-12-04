# 07 — Deployment & Operations (Hostinger Business Shared Hosting)

## 1. Hosting Constraints Checklist

Design and operational constraints for **Hostinger Business Shared Hosting**:
- **Node.js Runtime:** Node.js 20 LTS or 22 LTS.
- **RAM:** ~1.5 GB shared process limit (`NODE_OPTIONS="--max-old-space-size=1024"` recommended).
- **CPU & Processes:** Shared CPU and bounded NPROC (number of concurrent processes).
- **HTTP Request Timeout:** ~120 seconds.
- **WebSockets:** No inbound WebSockets supported.
- **Cron Jobs:** Run in **UTC**, automatically terminated after **30 minutes**, and do **not** inherit Node.js UI environment variables unless explicitly loaded from `.env` (or triggered via HTTPS `POST /api/cron/sync`).
- **No Redis / Docker / always-on daemon workers.**

---

## 2. Production `.env` Checklist

Never commit `.env` to Git (verify `.gitignore` excludes `.env` and `.env.*`, while keeping `.env.example` free of real secrets).

Generate strong 64-character hex secrets before configuring Hostinger:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Required production environment variables:
```env
NODE_ENV="production"
APP_URL="https://app.yourdomain.com"

# MySQL (set connection_limit=3..5 on Hostinger shared hosting)
DATABASE_URL="mysql://DB_USER:DB_PASSWORD@localhost:3306/DB_NAME?connection_limit=5"

# Session & OAuth state HMAC signing (>= 32 chars)
AUTH_SECRET="<64-char-hex>"

# AES-256-GCM encryption for stored Google OAuth tokens (64-char hex = 32 bytes)
ENCRYPTION_KEY="<64-char-hex>"
# Optional during key rotation only:
# ENCRYPTION_KEY_PREVIOUS="<previous-64-char-hex>"

# Google OAuth 2.0 (Search Console + GA4 read-only)
GOOGLE_CLIENT_ID="<google-oauth-client-id>"
GOOGLE_CLIENT_SECRET="<google-oauth-client-secret>"
GOOGLE_REDIRECT_URI="https://app.yourdomain.com/api/integrations/google/callback"

# Cron HTTP route secret
CRON_SECRET="<64-char-hex>"

# AI Interpretation (Gemini default; set AI_PROVIDER="openai" if switching to OpenAI)
AI_PROVIDER="gemini"
GEMINI_API_KEY="<gemini-api-key>"
GEMINI_MODEL="gemini-2.5-flash"
# OPENAI_API_KEY=""
# OPENAI_MODEL="gpt-4o-mini"

# SMTP transactional emails (verification + password reset)
SMTP_HOST="smtp.yourprovider.com"
SMTP_PORT="587"
SMTP_USER="<smtp-username>"
SMTP_PASS="<smtp-password>"
SMTP_FROM="SearchLens SEO <no-reply@yourdomain.com>"
```

---

## 3. Local / CI Build & `.next/standalone` Packaging

Running `next build` directly on shared hosting with ~1.5 GB RAM can hit OOM errors or CPU throttling. Build and verify locally or in GitHub Actions, then upload the standalone bundle:

1. **Run full validation and tests:**
   ```bash
   npx prisma validate
   npm run typecheck
   npm run lint
   npm test
   ```
2. **Build standalone bundle & stage required assets:**
   ```bash
   NODE_OPTIONS="--max-old-space-size=1024" npm run build
   npm run package:standalone
   ```
   `npm run package:standalone` copies `.next/static`, `public/` (if present), and `prisma/` (`schema.prisma`, `migrations/`, `seed.ts`) into `.next/standalone` and verifies `server.js` and `node_modules/pdfkit/js/standard-fonts/*.afm` are present.
3. **Upload to Hostinger:**
   - Upload the contents of `.next/standalone/` to your Hostinger app directory (e.g. `/home/uXXXXXXX/domains/yourdomain.com/app/`) via SFTP, rsync, or CI artifact deployment.
   - Ensure your production `.env` file resides in that directory with `600` permissions (`chmod 600 .env`).
   - Configure Hostinger hPanel Node.js startup file to `server.js` (or `PORT=3000 HOSTNAME=0.0.0.0 node server.js`).

---

## 4. Production Database Migrations & Seeding

1. Create the production MySQL database and user in Hostinger hPanel -> **Databases -> Management** (`utf8mb4` / `utf8mb4_unicode_ci`).
2. Run migrations and seed default Freemium plans (`free`, `pro`, `agency`) from SSH (or CI with DB access):
   ```bash
   npx prisma migrate deploy
   npm run prisma:seed
   ```
3. Verify the running app health endpoint:
   ```bash
   curl -fsS https://app.yourdomain.com/api/health
   # Expected: {"status":"ok","db":"connected"}
   ```

---

## 5. Hostinger Cron Jobs Configuration

Hostinger hPanel -> **Advanced -> Cron Jobs -> Custom**:

### Option A — HTTP Trigger (Recommended with `.next/standalone`)
Runs `POST /api/cron/sync` with bounded HTTP limits (`maxJobs: 2`, `maxChunks: 6`, `maxRuntimeMs: 75000`, well under Hostinger's 120s HTTP timeout):
```bash
*/5 * * * * /usr/bin/curl -fsS -X POST -H "Authorization: Bearer YOUR_CRON_SECRET" https://app.yourdomain.com/api/cron/sync >> /home/uXXXXXXX/logs/seo-cron.log 2>&1
```

### Option B — CLI Worker (`scripts/run-sync-worker.ts`)
When full workspace dependencies (including `tsx`) and `scripts/run-sync-worker.ts` are deployed alongside `.env` (`connection_limit=2` recommended for CLI runs):
```bash
*/5 * * * * cd /home/uXXXXXXX/domains/yourdomain.com/app && /usr/bin/node ./node_modules/.bin/tsx ./scripts/run-sync-worker.ts >> /home/uXXXXXXX/logs/seo-cron.log 2>&1
```
Both modes use atomic DB claiming (`claimNextSyncJob` in `lib/workers/sync-utils.ts`) and 15-minute stale-lock recovery (`STALE_LOCK_MS`) so overlapping cron runs cannot double-process a job.

---

## 6. Cloudflare SSL/TLS, DNS & WAF

1. **DNS:** Enable Cloudflare Proxy (**Orange Cloud**) on the production `A`/`CNAME` record.
2. **SSL/TLS Mode:** Set Cloudflare SSL/TLS to **Full (Strict)** with valid origin certificates on Hostinger.
3. **Cache Rules:** Do **not** cache `/api/*` routes or `/app/*` authenticated pages.
4. **WAF / Rate Limiting:** Add Cloudflare WAF rate-limiting rules on:
   - `/api/auth/login`
   - `/api/auth/register`
   - `/api/auth/forgot-password`
   - `/api/integrations/google/*`

---

## 7. Google Cloud Console OAuth Verification Checklist

Before moving Google OAuth Consent Screen from **Testing** (>100 users) to **In Production**:
- [ ] Enabled APIs in Google Cloud Console:
  - Google Search Console API (`searchconsole.googleapis.com`)
  - Google Analytics Admin API (`analyticsadmin.googleapis.com`)
  - Google Analytics Data API (`analyticsdata.googleapis.com`)
- [ ] Requested scopes limited strictly to read-only:
  - `https://www.googleapis.com/auth/webmasters.readonly`
  - `https://www.googleapis.com/auth/analytics.readonly`
  - `https://www.googleapis.com/auth/userinfo.email`
- [ ] Authorized Redirect URI matches production exact origin:
  `https://app.yourdomain.com/api/integrations/google/callback`
- [ ] Public Privacy Policy (`/privacy`) and Terms of Service (`/terms`) pages live and accessible without authentication, disclosing Google API Services User Data Policy (Limited Use).
- [ ] Verified domain ownership in Google Search Console for your Cloudflare/Hostinger domain.
- [ ] Unlisted YouTube demo video showing OAuth consent flow, property selection, and dashboard usage ready for Google Trust & Safety review.

---

## 8. MySQL Backup & Restore (`mysqldump`)

1. **Backup Command (weekly or pre-migration):**
   ```bash
   mysqldump --single-transaction --routines --triggers -u DB_USER -p DB_NAME > /home/uXXXXXXX/backups/ai_seo_$(date -u +%Y%m%d_%H%M%S).sql
   ```
   Store dumps **outside** `public_html` with restricted file permissions (`chmod 600`).
2. **Restore Command:**
   ```bash
   mysql -u DB_USER -p DB_NAME < /home/uXXXXXXX/backups/ai_seo_YYYYMMDD_HHMMSS.sql
   ```
3. **Encryption Key Vault:** Store `ENCRYPTION_KEY` in a secure password manager/vault. **Losing `ENCRYPTION_KEY` renders stored Google OAuth tokens undecryptable**, requiring users to reconnect Google OAuth.
4. **Recovery Drill:** Before public launch, test restoring a `.sql` backup into a scratch MySQL database (`npx prisma migrate status` + verify `/api/health` and token decryption).
