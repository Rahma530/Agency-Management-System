-- Indexes to support the fetches reworked in src/App.tsx for 6 tables that were each a bare
-- select('*') over their ENTIRE history, run once per login (loadData) plus on the rare
-- poll-only Realtime fallback -- part of the continued 2026-12-12 CPU-overload audit (the
-- follow-up to notifications/chat_messages).
--
-- reports and client_comparisons (refreshReports/refreshClientComparisons): a flat row cap was
-- tried first here and dropped once production data showed it wasn't a real fix -- a bounded but
-- still-large fetch on every login doesn't meaningfully reduce cost once a table is genuinely big.
-- These two now use the same WINDOWED-load pattern already proven for daily_logs/extra_notes/
-- capacity_logs: `.gte(created_at, sinceIso)` for a recent rolling window, with on-demand
-- backfill (ensureReportsSince/ensureClientComparisonsSince) for an older period ReportsHub
-- actually needs. idx_reports_created_at/idx_client_comparisons_created_at support that `gte`
-- filter.
--
-- social_insights, seo_insights, brief_revisions, brief_attachments (their matching refreshX
-- functions): kept the simpler flat 5,000-row cap, ordered most-recent-first, for now -- these
-- feed executive/trend dashboards whose actual look-back needs weren't fully mapped yet, so
-- windowing them the same way risked silently cutting a dashboard's history without knowing a
-- safe cutoff. Their indexes support that `ORDER BY ... LIMIT 5000` (an index walk instead of a
-- full scan + sort as these tables grow) and stay valid groundwork for windowing them the same
-- way once that follow-up lands.
--
-- Idempotent (create index if not exists). No rollback needed beyond `drop index` -- purely
-- additive, changes no behavior, only how cheaply the existing/new query plans can satisfy them.

begin;

create index if not exists idx_reports_created_at on public.reports (created_at desc);
create index if not exists idx_social_insights_date on public.social_insights (date desc);
create index if not exists idx_seo_insights_created_at on public.seo_insights (created_at desc);
create index if not exists idx_client_comparisons_created_at on public.client_comparisons (created_at desc);
create index if not exists idx_brief_revisions_edited_at on public.brief_revisions (edited_at desc);
create index if not exists idx_brief_attachments_uploaded_at on public.brief_attachments (uploaded_at desc);

commit;
