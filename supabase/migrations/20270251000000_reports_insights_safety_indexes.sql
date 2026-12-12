-- Indexes to support the bounded, ordered fetches added in src/App.tsx's refreshReports,
-- refreshSocialInsights, refreshSeoInsights, refreshClientComparisons, refreshBriefRevisions, and
-- refreshBriefAttachments (each now `.order(<col>, {ascending:false}).limit(5000)`), part of the
-- continued 2026-12-12 CPU-overload audit (the follow-up to notifications/chat_messages).
--
-- Unlike notifications/chat_messages, none of these six tables were being refetched on a tight
-- poll -- they were each a bare select('*') run once per login (loadData) plus on the rare
-- poll-only Realtime fallback. The cap here is a safety net against unbounded growth over the
-- company's lifetime, not a fix for a repeating-request CPU spike like the circuit breaker or the
-- notifications/chat fixes were. Without an index on the ordering column, each of these queries
-- would still need a full table scan + sort to satisfy ORDER BY ... LIMIT 5000 as these tables
-- grow -- these indexes let Postgres walk the rows already in order and stop at 5,000 instead.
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
