# Project Instructions — AI SEO Analysis Platform

## 1. Product objective

Build a multi-tenant, freemium SaaS platform that connects users' Google Search Console and Google Analytics 4 properties, analyses organic search performance, identifies SEO opportunities and issues, and generates evidence-backed recommendations and reports.

The product serves:
- Website owners and business teams
- SEO consultants and agencies

The product must be trustworthy, easy to understand, and useful to non-technical users.

## 2. Approved technology architecture

Use:
- Next.js with TypeScript
- Node.js API using TypeScript
- MySQL database
- Prisma ORM
- Tailwind CSS
- Google Search Console API
- Google Analytics Data API
- Google Gemini API (`gemini-2.5-flash` default) or OpenAI API (`AI_PROVIDER="openai"`) for structured AI interpretation
- MySQL-backed background job queue
- Hostinger Cron Jobs for scheduled processing
- Cloudflare for DNS and basic security
- GitHub for version control

The application must be deployable on Hostinger Business shared hosting.

Do not introduce:
- Python, FastAPI or Django
- Redis, Celery or BullMQ
- Docker
- Kubernetes
- Always-running background workers
- Services requiring root access
- Unnecessary paid infrastructure

Do not change the approved stack without explaining the reason and obtaining approval.

## 3. Hosting constraints

Design for:
- Shared hosting
- Approximately 1.5 GB RAM
- Shared CPU resources
- Node.js application process limits
- Request execution timeout of approximately 120 seconds
- No inbound WebSockets
- Cron-based background processing
- Cron executions limited to 30 minutes

Never perform a complete data import or SEO analysis in a normal HTTP request.

Use short, bounded background batches. Save progress in MySQL. Support retries and prevent duplicate processing.

## 4. Architecture principles

- Use a single MySQL database with tenant isolation.
- Every workspace-owned record must be associated with a workspace or project.
- Enforce authorization on the server for every protected operation.
- Never trust workspace_id or project_id supplied by the browser without checking membership.
- Keep raw Google data separate from calculated analysis.
- Keep historical analysis versions.
- Make data ingestion and processing idempotent.
- Encrypt Google refresh tokens at rest.
- Keep secrets outside source control.
- Use environment variables and provide .env.example without real secrets.

## 5. SEO analysis principles

Every finding must distinguish:
1. Measured fact
2. Calculated observation
3. Diagnostic hypothesis
4. Recommendation

Each finding should include:
- Finding title
- Severity
- Evidence
- Relevant URL or query
- Date range
- Comparison period where applicable
- Calculation or rule used
- Confidence level
- Data limitations
- Recommended next action

Never invent metrics, keyword rankings, traffic, conversions, causes or technical errors.

Do not claim that correlation proves causation.

If data is missing, incomplete, sampled, unavailable or restricted by an API, disclose that limitation.

AI must interpret verified data and structured rule outputs. It must not independently invent SEO findings.

## 6. Development standards

- TypeScript strict mode.
- Reusable components and services.
- Validate all external input.
- Use secure authentication and session handling.
- Use parameterised database access through Prisma.
- Add loading, empty, error and success states.
- Add server-side logging without exposing tokens or personal data.
- Write tests for important business logic.
- Avoid hardcoded metrics and fake dashboard data in production.
- Use mock data only in clearly labelled development/demo environments.

## 7. Working method

Before implementation:
1. Read the project documentation.
2. Inspect the existing repository.
3. Identify conflicts and missing requirements.
4. Propose a concise implementation plan.
5. Confirm which files and database changes will be made.

After implementation:
1. Run relevant tests.
2. Run TypeScript checks.
3. Run linting and production build.
4. Fix errors before declaring completion.
5. Update README and technical documentation.
6. Report completed work, changed files, test results and remaining risks.

Do not silently skip tests or mark unfinished features as complete.

Do not begin the next phase until the current phase meets its acceptance criteria.
