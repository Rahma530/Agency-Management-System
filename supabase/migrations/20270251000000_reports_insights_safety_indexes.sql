-- Indexes to support the fetches reworked in src/App.tsx for 6 tables that were each a bare
-- select('*') over their ENTIRE history, run once per login (loadData) plus on the rare
-- poll-only Realtime fallback -- part of the continued 2026-12-12 CPU-overload audit (the
-- follow-up to notifications/chat_messages).
--
-- reports, client_comparisons, social_insights, seo_insights (their matching refreshX functions):
-- a flat row cap was tried first for all 6 tables and dropped for these 4 once production data
-- showed it wasn't a real fix -- a bounded but still-large fetch on every login doesn't
-- meaningfully reduce cost once a table is genuinely big. These 4 now use real windowed loading
-- (`.gte(<date column>, sinceIso)` for a recent rolling window):
--   - reports/client_comparisons: the daily_logs/extra_notes/capacity_logs pattern exactly --
--     RECENT_DATA_WINDOW_DAYS, with on-demand backfill (ensureReportsSince/
--     ensureClientComparisonsSince) for an older period ReportsHub actually needs.
--   - social_insights/seo_insights: a wider, backfill-free window (TREND_INSIGHTS_WINDOW_DAYS =
--     400) sized from their one real local-state consumer's provable worst case (see that
--     constant's own comment in App.tsx) -- no screen ever asks this state for an older range.
--     seo_insights is windowed by week_start_date, not created_at -- see idx_seo_insights_week_start_date
--     below and refreshSeoInsights's own comment on why.
--
-- brief_revisions, brief_attachments (their matching refreshX functions): kept the simpler flat
-- 5,000-row cap, ordered most-recent-first, for now -- both are actually consumed per-brief
-- (filtered by brief_id/client_id+service_type), not by date range, so the real fix here is
-- on-demand per-brief loading (matching the task_comments/task_attachments pattern -- scoped to
-- briefs actually opened, not eagerly loaded for the whole company), which is the planned
-- follow-up. Their indexes support the interim `ORDER BY ... LIMIT 5000` (an index walk instead of
-- a full scan + sort as these tables grow) and stay valid groundwork afterward too (a per-brief
-- query still benefits from edited_at/uploaded_at ordering).
--
-- Idempotent (create index if not exists). No rollback needed beyond `drop index` -- purely
-- additive, changes no behavior, only how cheaply the existing/new query plans can satisfy them.

begin;

create index if not exists idx_reports_created_at on public.reports (created_at desc);
create index if not exists idx_social_insights_date on public.social_insights (date desc);
create index if not exists idx_seo_insights_week_start_date on public.seo_insights (week_start_date desc);
create index if not exists idx_client_comparisons_created_at on public.client_comparisons (created_at desc);
create index if not exists idx_brief_revisions_edited_at on public.brief_revisions (edited_at desc);
create index if not exists idx_brief_attachments_uploaded_at on public.brief_attachments (uploaded_at desc);

commit;
