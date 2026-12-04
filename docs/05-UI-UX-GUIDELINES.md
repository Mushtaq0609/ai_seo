# 05 — UI/UX Guidelines

## 1. Design Principles

1. **Trust & Clarity First:** Non-technical website owners must immediately understand *what changed*, *why it matters*, and *what to do next* without decoding SEO jargon.
2. **Evidence One Click Away:** Every AI summary or severity badge links directly to the underlying numbers, date range, rule logic, and data caveats.
3. **Calm, High-Readability SaaS Aesthetic:** Clean light-mode-first neutral palette (slate/zinc backgrounds, crisp white cards, restrained semantic colors: emerald for positive, amber for medium/warning, rose for critical/drop, indigo for primary actions).
4. **Honest Async States:** Never fake instant results for background syncs/analyses. Clearly display `Queued`, `Syncing slice 2 of 4`, `Completed`, or `Failed (Retry)` states using gentle polling.
5. **Mandatory States Everywhere:** Every view and widget must implement **Loading (skeleton)**, **Empty (guided CTA)**, **Error (actionable message + retry)**, and **Success** states.

---

## 2. Navigation Structure

### 2.1 Application Shell
- **Top Header Bar:**
  - Workspace Switcher dropdown (shows workspace name + plan badge e.g. `Free` / `Pro`)
  - Project Switcher dropdown (active website domain)
  - Quick Sync status pill (last synced timestamp + `Sync Now` trigger)
  - User menu (Account settings, Plan & Usage, Sign out)
- **Left Sidebar (Desktop) / Collapsible Drawer (Mobile):**
  - `Overview` (KPIs, trends, latest AI summary)
  - `Findings` (prioritized SEO issues & opportunities with workflow status)
  - `Pages` (GSC + GA4 organic landing page explorer)
  - `Queries` (GSC search query explorer + cannibalisation indicators)
  - `Reports` (historical analysis versions + printable/exportable reports)
  - `Settings` (Project data sources, Google connections, Workspace members & billing/plan usage)

---

## 3. Core Screen Layouts

### 3.1 Dashboard Overview (`/projects/[projectId]`)
1. **Context Bar:** Date range selector (`Last 28 days`, `Last 90 days`, custom bounded range) + Comparison mode (`Previous period` / `YoY`) + `Run Analysis` CTA.
2. **Data Freshness / Limitation Banner:** Subtle info strip when GSC lag (last 3 days) applies or GA4 is not yet connected (with CTA to connect GA4).
3. **KPI Summary Row (4 cards):** Organic Clicks, Impressions, Average CTR, Weighted Avg Position (plus Organic Sessions & Key Events card when GA4 is linked). Each card shows current value, delta badge, and comparison period tooltip.
4. **Performance Trend Chart:** Dual-axis or toggleable daily line chart (Clicks & Impressions, optional GA4 Organic Sessions overlay).
5. **Executive Summary & Top 5 Findings:** Plain-English AI summary card + top prioritized findings sorted by severity/impact.

### 3.2 Finding Detail View / Drawer
Displays four distinct, clearly labelled visual blocks:
- **Measured Fact** (with raw metric pills & exact date ranges)
- **Calculated Observation** (rule name, formula, and % / absolute delta)
- **Diagnostic Hypothesis** (AI-interpreted possibilities framed cautiously)
- **Recommended Next Action** (step-by-step checklist + workflow status selector: `Open`, `In Progress`, `Resolved`, `Dismissed`)
- **Footer:** Confidence badge (`High` / `Medium` / `Low`) + explicit `Data Limitations` callout.

### 3.3 Project & Connection Setup Wizard
- Step 1: Create Project (Name, primary domain, timezone).
- Step 2: Connect Google Account (clear explanation of *read-only* permissions).
- Step 3: Select GSC Property (`sc-domain:` or URL-prefix) and optional GA4 Property.
- Step 4: Trigger Initial Sync (shows clear note: *"Initial sync runs in background batches and usually completes within a few minutes"*).

### 3.4 SEO Reports (`/projects/[projectId]/reports/[analysisId]`)
- Version selector dropdown (compare or view past snapshots).
- Print-friendly CSS (`@media print`) layout hiding navigation chrome so agencies/owners can save clean PDFs straight from browser Print or export Markdown/JSON.

---

## 4. Tables, Filters & Charts

- **Tables:**
  - Server-side pagination (`25` rows default), sorting, and debounced search (300ms).
  - Sticky header on scroll; horizontal scroll wrapper on mobile; numeric columns right-aligned (`tabular-nums`).
  - Include inline badges for findings attached to a URL or query (e.g., `Low CTR`, `2 URLs`).
- **Filters:** URL substring, query substring, minimum impressions threshold, finding category/severity, and workflow status.
- **Charts:** Lightweight responsive SVG/React chart library (e.g. Recharts or clean custom SVG) with accessible tooltips showing exact date, metric values, and "preliminary data" shading on the last 3 GSC days.

---

## 5. Mobile Responsiveness & Accessibility

- Responsive breakpoints (`sm`, `md`, `lg`, `xl`): sidebar collapses into slide-over drawer on `< lg`; KPI cards stack `1 col -> 2 cols -> 4 cols`.
- Keyboard-accessible dropdowns, modals, and status controls; visible focus rings; WCAG AA color contrast (never rely on color alone for positive/negative deltas — pair with `+`/`-` icons and text).
