-- Indexes to support the fetches reworked in src/App.tsx for 6 tables that were each a bare
-- select('*') over their ENTIRE history, run once per login (loadData) plus on the rare
-- poll-only Realtime fallback -- part of the continued 2026-12-12 CPU-overload audit (the
-- follow-up to notifications/chat_messages).
--
-- reports, client_comparisons, social_insights, seo_insights (their matching refreshX functions):
-- a flat row cap was tried first for all 6 tables and dropped for these 4 once production data
-- showed it wasn't a real fix -- a bounded but still-large fetch on every login doesn't
-- meaningfully reduce cost once a table is genuinely big. These 4 now use real windowed loading
-- (`.gte(<date column>, sinceIso)` for a recent rolling window), PLUS real on-demand per-period
-- backfill (not just a fixed margin) for whichever period a screen actually asks for:
--   - reports/client_comparisons: the daily_logs/extra_notes/capacity_logs pattern exactly --
--     RECENT_DATA_WINDOW_DAYS, with on-demand backfill (ensureReportsSince/
--     ensureClientComparisonsSince) fired by ReportsHub's own custom-period picker.
--   - social_insights/seo_insights: TREND_INSIGHTS_WINDOW_DAYS (400) as the initial login default
--     only (sized from DepartmentComparisonPanel's provable worst case -- see that constant's own
--     comment in App.tsx), with the same real backfill (ensureSocialInsightsSince/
--     ensureSeoInsightsSince) now fired by DepartmentComparisonPanel's own granularity picker --
--     not relied on alone to keep covering every future case. seo_insights is windowed by
--     week_start_date, not created_at -- see idx_seo_insights_week_start_date below and
--     refreshSeoInsights's own comment on why.
--
-- brief_revisions, brief_attachments (their matching refreshX functions): the flat 5,000-row cap
-- tried first for these two was dropped entirely -- both are actually consumed per-brief
-- (BriefEditHistory/BriefAttachmentsPanel each filter by one brief_id at a time, never by date
-- range), so neither a row cap nor a date window was ever the right kind of fix here. Converted to
-- real on-demand per-brief loading instead (ensureBriefThreadLoaded in App.tsx, the brief_id-keyed
-- counterpart to the existing task_comments/task_attachments per-task pattern): nothing is
-- bulk-loaded at login anymore, and a brief's revisions/attachments are fetched the moment that
-- one brief is actually opened (DynamicBriefForm's effect, BriefRepositoryView's row-expand
-- action). Both tables already had a brief_id index from their original migrations
-- (idx_brief_revisions_brief_id, idx_brief_attachments_brief_id) -- the .eq('brief_id', ...)/
-- .in('brief_id', ids) queries this now runs are already covered, so no new index is added for
-- them here.
--
-- Idempotent (create index if not exists). No rollback needed beyond `drop index` -- purely
-- additive, changes no behavior, only how cheaply the existing/new query plans can satisfy them.

begin;

create index if not exists idx_reports_created_at on public.reports (created_at desc);
create index if not exists idx_social_insights_date on public.social_insights (date desc);
create index if not exists idx_seo_insights_week_start_date on public.seo_insights (week_start_date desc);
create index if not exists idx_client_comparisons_created_at on public.client_comparisons (created_at desc);

commit;
