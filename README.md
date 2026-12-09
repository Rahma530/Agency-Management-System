# Agency Management System (AMS / KMS)

A full operations platform for a digital marketing agency: client lifecycle (onboarding through
renewal), task and brief workflows for every production team, daily work logging, performance and
capacity tracking, AI-assisted client reporting, and a self-service client portal — all on one
Supabase-backed data model with row-level security as the actual access-control boundary.

> **Status:** actively developed, internal line-of-business system. This README documents what is
> verifiably implemented in this repository today. Anything not described here should be assumed
> unimplemented rather than inferred.

---

## Table of contents

- [Why this exists](#why-this-exists)
- [Who uses it](#who-uses-it)
- [Key modules](#key-modules)
- [Technology stack](#technology-stack)
- [Architecture](#architecture)
- [Repository structure](#repository-structure)
- [Prerequisites](#prerequisites)
- [Environment variables](#environment-variables)
- [Getting started](#getting-started)
- [Database (Supabase) setup](#database-supabase-setup)
- [First admin account bootstrap](#first-admin-account-bootstrap)
- [Local development](#local-development)
- [Testing and verification](#testing-and-verification)
- [Deployment](#deployment)
- [Security and privacy notes](#security-and-privacy-notes)
- [Known limitations](#known-limitations)
- [Contributing](#contributing)
- [License](#license)

---

## Why this exists

A marketing agency running multiple service lines (SEO, social media, media buying, design,
creative production, etc.) across multiple client companies needs one shared source of truth for:
who is working on what, which client is at which stage of their lifecycle, whether renewal targets
and upsells are being hit, and what to report back to each client — without each team keeping its
own spreadsheet. This system replaces that spreadsheet sprawl with a single, role-scoped
application backed by Postgres (Supabase), where **Row Level Security (RLS) policies — not just
UI checks — are the real enforcement layer** for who can see or change what.

## Who uses it

Access is role-based. Roles found in this codebase (`src/data/roles.ts`) include:

| Role | Scope |
|---|---|
| `executive`, `head_of_technical` | Organization-wide visibility and administration |
| `head_of_sales`, `sales` | Sales pipeline and new-client registration |
| `am_team_lead`, `am_agent` | Account management: client renewals, upsells, onboarding handoff |
| `media_buying_team_lead`, `media_buying_agent` | Paid media campaigns and metrics |
| `seo_team_lead`, `seo_agent`, `seo_content_agent`, `seo_backlink_agent` | SEO production |
| `social_media_team_lead`, `social_media_agent` | Social media production |
| `graphic_designer`, `video_editor`, `ui_ux_designer` | Creative production |
| `programming_agent` | In-house/technical development tasks |
| `store_manager` | E-commerce store operations |
| `marketing_manager` | Internal marketing |
| `ai_engineer` | System administration/AI tooling (reduced-privilege by design — see `20261124000000_ai_engineer_deprivilege.sql`) |

Clients themselves can also get **read-only portal access** to their own daily work/reporting data
through a separate, more restricted client-portal login (see `src/components/clientPortal/`).

Custom roles and capability overrides are also supported (`src/data/customRoles.ts`,
`src/lib/capabilities.ts`, `RolesAndDepartmentsAdmin.tsx`) — the table above lists the built-in
roles shipped by default, not a hard ceiling.

Each role maps to a set of allowed modules (`AppModuleId` in `src/data/roles.ts`):
`onboarding`, `service_briefs`, `capacity`, `tasks`, `daily_operations`, `campaigns`, `reports`,
`dashboard`, `my_work`, `employees`, `brief_templates`, `mentorship`, `inhouse`,
`client_overview`, `renewals`.

## Key modules

These are modules with real, working implementations in `src/components/` as of this README:

- **Client lifecycle & onboarding** — clients move through a 5-stage status
  (`onboarding → active → paused → renewal → closed`, see `ClientStatus` in
  `src/types/database.ts`). New-client registration, editing, bulk CSV/Excel import
  (`ImportDataModal.tsx`), and merging duplicate client records (`MergeClientsModal.tsx`) are all
  implemented. Clients can be grouped under sibling companies (multi-brand support).
- **AM Renewal** (`ClientRenewalsPage.tsx`) — the account-management renewal workflow. A single
  "Register Event" action covers three distinct flows: **Renewal** (log a payment against a
  client's current cycle), **New Client** (register a client the AM personally brought in), and
  **Upsell** (add a service to an existing client's package). Achievements/Due tracking, per-AM and
  team-wide renewal targets, and a per-service, UI-editable "Team Size" weighting used in capacity
  math are all implemented.
- **Upsell tracking** — a dedicated event type and catalog (`upsell_service_options`,
  `client_upsell_events`) distinct from a renewal payment, with its own targets and history.
- **Task management** (`KanbanColumn.tsx`, `CrossTeamTaskBoard.tsx`, `SubtaskList.tsx`,
  `TaskCommentThread.tsx`, etc.) — Kanban-style task boards scoped per team/role, subtasks,
  comments, attachments, bulk actions, calendar view, and task-type configuration with point
  values used in capacity scoring.
- **Briefs** — structured, schema-driven creative/service briefs (`DynamicBriefForm.tsx`,
  `BriefFieldSchemaEditor.tsx`) with revision history, attachments, templates, and routing to the
  correct production team.
- **Creative team workflows** — graphic design, video editing, and UI/UX work is tracked through
  the same task system, with creative-specific scheduling (`src/config/designerScheduling.ts`) and
  a dedicated evidence/attachment trail distinct from ordinary work logs.
- **Daily operations / daily logs** (`DailyOperationsModule.tsx`) — per-employee daily work
  logging with file attachments, used as the primary evidence source for reporting.
- **Capacity management** (`CapacityManagement.tsx`, `src/lib/capacity.ts`,
  `src/lib/departmentStaffing.ts`) — workload/headcount modeling per department and service.
- **Reporting Engine** (`src/components/reporting/`, `src/lib/reportingEngine.ts`,
  `src/lib/pdfExport.ts`, `src/lib/reportHtmlExport.ts`) — generates per-employee ("Individual")
  and per-client ("Unified") reports from saved daily-log/task evidence, with an AI-assisted
  summary/rewrite step (see below), period-over-period comparison, and export to PDF or a
  self-contained branded HTML file. Reports can also have images inserted directly into the draft
  text, stored in a dedicated, access-controlled Supabase Storage bucket.
- **Client portal** (`src/components/clientPortal/`) — a separate, restricted login surface where
  a client can view their own daily work and reports without seeing internal agency data.
- **Dashboards** (`src/components/dashboards/`) — executive, Head of Technical, team-lead, and
  per-client KPI views, plus department comparison.
- **Employee administration** (`EmployeeAdminHub.tsx`) — adding employees (single or bulk),
  sending real password-setup invitations via Supabase Auth, role/department assignment, and a
  temporary, audited impersonation tool for the password-migration transition period (see
  [Known limitations](#known-limitations)).
- **Internal chat & notifications** (`MiniChat.tsx`, `NotificationBell.tsx`, `LiveActivityFeed.tsx`)
  — polling-based (not WebSocket/Realtime — see that decision's rationale in `src/App.tsx`'s own
  comments) direct messaging and an activity feed scoped by role.
- **Platform integrations tracker** (`PlatformManager.tsx`) — manual status tracking for which
  external platforms (ad accounts, analytics, etc.) are connected per client; this is a status
  board, not a live third-party API integration.
- **Global search** (`GlobalSearch.tsx`) across the records this system owns.

### AI-assisted reporting

An AI orchestrator (`supabase/functions/ai-router`) runs server-side (never calling any AI
provider directly from the browser) with a small, fixed registry of tasks — summarizing/rewriting
campaign updates, grouping similar work-log entries, and generating structured client reports from
already-saved evidence. It rotates across **Gemini, Groq, and OpenRouter's free tiers** by design,
specifically to keep this feature at zero ongoing AI cost; see the inline comments in
`.env.example` for the exact provider/model configuration required before deploying this function.
The AI step only rewrites/summarizes text that is already present in saved source data — it does
not invent facts, and a response that fails that check is rejected and falls back to the original
text.

## Technology stack

| Layer | Choice |
|---|---|
| Frontend framework | React 19 + TypeScript |
| Build tool | Vite 6 |
| Styling | Tailwind CSS 4 |
| Backend / database | Supabase (Postgres, Auth, Storage, Edge Functions, Row Level Security) |
| Serverless functions | Supabase Edge Functions (Deno), under `supabase/functions/` |
| AI providers | Google Gemini, Groq, OpenRouter (free-tier rotation via the `ai-router` function) |
| PDF export | `jspdf` |
| Spreadsheet import/export | `xlsx`, `papaparse` |
| Drag-and-drop (Kanban) | `@dnd-kit/core` |
| Animation | `motion` |
| Package manager | npm (a `bun.lock` is also present; npm is the scripted/documented path below) |

There is no separate application server: the built frontend is static, and all data access and
business-logic enforcement happens through Supabase (Postgres RLS policies, RPC functions, and
Edge Functions).

## Architecture

```mermaid
flowchart TB
    subgraph Client["Browser (React + Vite SPA)"]
        UI[React components]
        SupaJS["@supabase/supabase-js client"]
    end

    subgraph Supabase["Supabase project"]
        Auth[Supabase Auth]
        PG[(Postgres\nRLS-protected tables\n+ SECURITY DEFINER RPCs)]
        Storage[(Storage buckets\nprivate, RLS-protected)]
        Edge["Edge Functions\nai-router, employee-invitation,\nemployee-impersonation, client-portal-*,\ntest-identity-service"]
    end

    subgraph AIProviders["External AI providers (server-side only)"]
        Gemini[Google Gemini]
        Groq[Groq]
        OpenRouter[OpenRouter]
    end

    UI --> SupaJS
    SupaJS -->|authenticated requests| Auth
    SupaJS -->|SELECT/INSERT/UPDATE\nscoped by RLS| PG
    SupaJS -->|signed URLs, uploads| Storage
    UI -->|invoke, with Supabase JWT| Edge
    Edge --> PG
    Edge --> Storage
    Edge -->|server-only API keys| AIProviders

    CI["GitHub Actions\n(push to main)"] -->|npm run build| Dist[dist/]
    Dist -->|FTP deploy| Host[Hostinger static hosting]
```

Key architectural decisions worth knowing before changing anything:

- **RLS is the real security boundary**, not the UI. Most writes to sensitive tables go through
  `SECURITY DEFINER` Postgres RPC functions (e.g. `record_client_upsell`, `set_client_status`)
  rather than raw table writes, so permission logic lives in one place in the database.
- The Supabase **service-role key** is never used from the browser. It is only used by one-off
  terminal scripts (`scripts/bootstrapFirstAdmin.ts`, `scripts/provisionAuthUsers.ts`) and inside
  Edge Functions, which run server-side.
- Chat and notifications use **visibility-aware polling**, not a persistent Realtime WebSocket
  channel — this was a deliberate reversal after real-world incidents with too many simultaneous
  Realtime channels on login (see comments around `useConsolidatedRealtimeSync` in `src/App.tsx`).
- The initial data load on login is intentionally **batched** (small `Promise.all` groups run one
  batch after another, capped at a documented maximum queries per batch) to bound peak concurrent
  Postgres connections at login, instead of either one query at a time or all queries at once.

## Repository structure

```text
.
├── src/
│   ├── components/          # React components (~70 at top level)
│   │   ├── clientPortal/    # Client-facing portal views
│   │   ├── dashboards/      # Executive / team-lead / client KPI dashboards
│   │   └── reporting/       # Report drafting, comparison, PDF/HTML export UI
│   ├── lib/                 # Business logic: capacity, permissions, reporting engine,
│   │                         # task lifecycle, attachments, Supabase client wrapper, etc.
│   ├── data/                # Static role/catalog data (roles, custom roles, brief schemas)
│   ├── config/               # Small config modules (e.g. designer scheduling)
│   └── types/                # Shared TypeScript types, incl. the full database row shapes
├── supabase/
│   ├── migrations/           # Ordered, timestamped SQL migrations (schema + RLS + RPCs)
│   ├── verification/         # Rollback scripts and policy/behavior test SQL for migrations
│   ├── functions/            # Supabase Edge Functions (Deno)
│   │   ├── ai-router/         # AI task orchestrator (provider rotation, task registry)
│   │   ├── employee-invitation/
│   │   ├── employee-impersonation/
│   │   ├── employee-test-account/
│   │   ├── client-portal-login-remove/
│   │   ├── client-portal-design-files/
│   │   └── test-identity-service/
│   └── config.toml
├── scripts/                   # tsx scripts: the `npm run lint` check suite, plus one-off
│                               # operational scripts (bootstrap/provisioning, see below)
├── docs/                       # Operational docs (Hostinger deployment, employee testing)
├── public/                     # Static assets
├── .github/workflows/          # CI/CD: build + FTP deploy to Hostinger on push to main
├── .env.example                 # Documented environment variable template (no real values)
└── package.json
```

## Prerequisites

- **Node.js** (a recent LTS version; the CI pipeline uses Node 22)
- **npm** (the scripts documented below use npm; a `bun.lock` exists but is not the
  documented/supported path)
- A **Supabase project** (free tier is sufficient to start) — this application has no meaningful
  functionality without one, since there is no local/offline database mode
- Optional, only if you enable AI-assisted reporting: free-tier API keys for **Google Gemini**,
  **Groq**, and/or **OpenRouter**

## Environment variables

Copy `.env.example` to `.env.local` for local development and fill in your own values. **Never
commit `.env.local` or any file containing real keys** — `.gitignore` already excludes `.env*`
except `.env.example`.

Minimum required to run the app against a real Supabase project:

```bash
VITE_SUPABASE_URL="YOUR_SUPABASE_URL"
VITE_SUPABASE_ANON_KEY="YOUR_SUPABASE_ANON_KEY"
```

Everything else in `.env.example` is optional and documented inline with real context on what it
enables and the security tradeoffs involved — read the comments in that file before turning
anything on. In summary:

| Variable | Purpose |
|---|---|
| `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` | Required. Your Supabase project's public URL and anon key. |
| `VITE_ENABLE_DEMO_LOGIN` | Dev-only, no-password instant sign-in. Must stay `false` on any public deployment. |
| `VITE_ENABLE_EMPLOYEE_TESTING_MODE` | Dev-only real-account testing UI. Requires a matching server-side Edge Function opt-in. |
| `VITE_ENABLE_EMPLOYEE_IMPERSONATION` | Temporary admin tool to help employees onto their own real password without exposing it. Intended to be removed once migration is complete. |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | **Server/terminal only.** Used by `scripts/provisionAuthUsers.ts` and `scripts/bootstrapFirstAdmin.ts`. Never prefix with `VITE_`; never expose to the browser. |
| `GEMINI_API_KEY` / `GEMINI_MODEL`, `GROQ_API_KEY` / `GROQ_MODEL`, `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` | Server-only, set on the `ai-router` Edge Function deployment. Required only if you want AI-assisted report summarization. |
| `*_ENABLED`, `*_ALLOWED_ORIGIN` variables | Per-Edge-Function server-side toggles and CORS origin allowlists. Set on the function deployment, not in `.env.local`. |

## Getting started

```bash
git clone <this-repository-url>
cd agency-management-system
npm install
cp .env.example .env.local
# edit .env.local with your Supabase project's URL and anon key
```

## Database (Supabase) setup

1. Create a new Supabase project.
2. Apply every file in `supabase/migrations/` **in filename (timestamp) order**, via the Supabase
   SQL Editor or the Supabase CLI. There are 300+ migrations — applying them in order matters, since
   later migrations alter or depend on tables/functions earlier ones create.
3. Review `supabase/verification/` for the corresponding rollback and policy-test SQL for
   higher-risk migrations, if you need to verify a specific change or roll it back.
4. Set each Edge Function's own server-side secrets (see the [environment variables](#environment-variables)
   table above) on the Supabase dashboard for whichever functions you deploy — these are **not**
   read from `.env.local`.
5. In Supabase Dashboard → Authentication → URL Configuration, set your app's real origin as the
   Site URL and add it to Redirect URLs (required for password-recovery links to work).

## First admin account bootstrap

On a brand-new database, `public.users` is empty, which means no one can be authenticated as an
admin yet (every RLS policy resolves the caller's role via that table). Bootstrap the very first
account once, from the terminal:

```bash
# 1. Insert the first public.users row directly (bypasses RLS with the service-role key)
npm run bootstrap-first-admin -- "Full Name" "email@example.com" "executive"

# 2. Create the matching Supabase Auth account and get a one-time password-setup link
npm run provision-auth-users
```

This is a one-time-per-database step. After the first admin exists, every subsequent employee is
added through the in-app "Add Employee" screen, which sends a real invitation automatically.

## Local development

```bash
npm run dev
```

Starts the Vite dev server (default: `http://localhost:3000`, see `package.json`).

```bash
npm run build      # production build to dist/
npm run preview    # preview a production build locally
npm run clean      # remove dist/ and server.js
```

## Testing and verification

This project does not use a conventional unit-test runner (no Jest/Vitest in `package.json`).
Instead, `npm run lint` runs:

1. `tsc --noEmit` — a full TypeScript type check, and
2. ~40 standalone behavioral check scripts under `scripts/` (e.g.
   `checkReportAiSummaryFreshSources.ts`, `checkCapacityModel.ts`,
   `checkCustomRolesAndCapabilities.ts`) that assert specific business-logic invariants in
   isolation — each is self-contained and prints `OK: ...` or throws with a clear failure message.

Run it before opening a pull request:

```bash
npm run lint
```

Database-level correctness (RLS policies, RPC behavior) is verified separately via the paired SQL
files in `supabase/verification/`, which accompany higher-risk migrations.

## Deployment

CI/CD is configured for **Hostinger via FTP** (`.github/workflows/deploy.yml`): every push to
`main` builds the app with `npm run build` (using `VITE_*` values from GitHub Actions secrets) and
syncs `dist/` to the configured Hostinger document root. It can also be triggered manually from the
Actions tab. See `docs/HOSTINGER_DEPLOYMENT.md` for the full manual deployment checklist, including
required Supabase Auth URL configuration.

Because this is a static Vite build using hash-based navigation, it can also be hosted on any
static host (e.g. Vercel, which an earlier deployment of this project used) without server-side
routing configuration.

## Security and privacy notes

- Treat `.env.local` and any file with real Supabase/AI provider keys as secret. `.gitignore`
  already excludes all `.env*` files except `.env.example`.
- The Supabase **anon key** is meant to be public (it ships in the browser bundle) — RLS policies,
  not key secrecy, are what actually restrict access. The **service-role key** is the real secret:
  it bypasses RLS entirely and must only ever be used server-side (Edge Functions, one-off
  terminal scripts) — never in a `VITE_` variable.
- `VITE_ENABLE_DEMO_LOGIN` and `VITE_ENABLE_EMPLOYEE_TESTING_MODE` must stay disabled on any
  public/production deployment; both are explicitly documented in `.env.example` as dev-only.
- Client data visibility (which clients, tasks, and reports a given employee or client-portal user
  can see) is enforced by Postgres RLS policies, reviewed and tested in
  `supabase/verification/`, not by frontend checks alone.
- This README was written with a security review of tracked files: no real API keys, database
  credentials, or production secrets were found committed in the repository at the time of
  writing. All example configuration in `.env.example` uses empty or placeholder values.

## Known limitations

- **Employee impersonation** (`VITE_ENABLE_EMPLOYEE_IMPERSONATION`) is explicitly a *temporary*
  transition feature, intended for removal once every employee has set their own real password —
  it is not meant to be a permanent capability.
- **AI-assisted reporting** depends on free-tier quotas across three providers (Gemini, Groq,
  OpenRouter) and rotates between them; at least one specific provider/model detail (Gemini's
  thinking-token behavior interacting with output limits) is documented in `.env.example` as
  unverified against live provider documentation at the time it was written — verify before
  relying on it in production.
- **No automated test suite** in the traditional sense — correctness relies on TypeScript's type
  system plus the targeted behavioral check scripts described above, not integration/unit tests
  with mocking or fixtures.
- The **Unified (client) report** HTML export intentionally omits a per-campaign comparison
  breakdown and screenshot gallery that the **Individual (employee) report** includes — this is a
  known, deliberate scope gap pending a decision on how that additional data should be sourced, not
  a bug.
- Real-time features (chat, notifications, activity feed) are poll-based by design, not
  WebSocket-based, which trades near-instant delivery for documented reliability reasons — see
  `src/App.tsx`'s inline comments for the incident history behind that decision.

## Contributing

This is an internal project. If you have access to contribute:

1. Create a branch off `main`.
2. Run `npm run lint` before opening a pull request — it must pass (or any pre-existing, already
   known failure must be called out explicitly in the PR description).
3. If your change adds a new Supabase migration, include its full SQL in the PR description as
   well as the file — merging a PR only deploys the frontend; migrations must still be applied to
   the Supabase project manually.
4. Never commit real secrets, even temporarily, even in a WIP commit.

## License

No license file was found in this repository at the time of writing. Treat this codebase as
**proprietary / all rights reserved** by default unless an explicit license is added — do not
assume permissive terms.
