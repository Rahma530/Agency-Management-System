-- Makes Task Type mandatory for Creative & Design team tasks (owner's brief, 2026-12-01), as
-- part of the new Creative points system (Post=1, Story=1, Logo=5, Brand Identity/Profile=10 —
-- see src/lib/taskTypePoints.ts; the mapping itself lives entirely in frontend code, derived from
-- a task's existing task_type column at read time, so there is nothing new to store here).
--
-- Scoped to team = 'Creative & Design' only, not every team: tasks.task_type has been optional
-- since 20261031900000_task_types.sql, and most other teams/roles have never had any task_types
-- rows configured at all (only SEO and programming_agent do, besides graphic_designer — neither
-- is part of this feature). A table-wide NOT NULL (or unscoped CHECK) would have made it
-- impossible to create a task for any of those teams at all. This constraint only ever fires for
-- a Creative & Design task, matching the one place the frontend (CrossTeamTaskBoard.tsx's
-- handleCreateSubmit/handleEditSubmit) now enforces the same rule — this is the defense-in-depth
-- backstop, not a second independent rule.
--
-- NOT VALID is deliberate: Postgres still enforces this on every future insert/update (so new and
-- edited Creative tasks are covered from the moment this migration runs), but does NOT validate
-- it against existing rows at migration time — per the owner's explicit instruction, historical
-- Creative tasks that predate this feature and have no task_type are left exactly as they are,
-- with no backfill. Running `alter table ... validate constraint ...` later would retroactively
-- require every existing row to comply; deliberately not done here.
--
-- Applies uniformly regardless of insert path (create_task_copy() RPC, or App.tsx's direct
-- `.from('tasks').update(...)` for edits) since it's a plain table-level CHECK constraint, not
-- RLS or a trigger — no new queries, no new tables, no background jobs.
begin;

alter table public.tasks add constraint tasks_creative_task_type_required
  check (team is distinct from 'Creative & Design' or task_type is not null) not valid;

commit;
