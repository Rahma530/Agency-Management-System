/**
 * Agency Management System - Database Schema Types
 * Matched strictly to existing Supabase tables (16 tables) and Row Level Security (RLS)
 */

export type BuiltInRole =
  | 'executive'                 // Executive Management (C-level)
  | 'head_of_technical'         // Head of Technical
  | 'sales'                     // Sales Team (Sales)
  | 'am_team_lead'              // AM Team Leader
  | 'am_agent'                  // AM Agent
  | 'media_buying_team_lead'    // Media Buying Team Leader
  | 'media_buying_agent'        // Media Buying Agent
  | 'seo_team_lead'             // SEO Team Leader
  | 'seo_agent'                 // SEO Agent
  | 'store_manager'             // Store Manager — identical treatment to seo_agent everywhere
  | 'seo_content_agent'         // SEO Content Specialist — identical treatment to seo_agent everywhere
  | 'seo_backlink_agent'        // SEO Backlink Specialist — identical treatment to seo_agent everywhere
  // No dedicated team lead of its own — folded under seo_team_lead's oversight, the same way
  // graphic_designer/video_editor have no dedicated lead, but exclusively owned by seo_team_lead
  // rather than shared across every team lead the way the creative pool is.
  | 'programming_agent'         // Programming Agent
  | 'social_media_team_lead'    // Social Media Team Leader
  | 'social_media_agent'        // Social Media Agent
  | 'graphic_designer'          // Graphic Designer
  | 'video_editor'              // Video Editor
  | 'ui_ux_designer'            // UI/UX Designer — interface briefs + assigned tasks only
  | 'ai_engineer'                // AI Engineer
  // NOT a team lead of graphic_designer/video_editor — that shared resource pool stays exactly
  // as-is (no dedicated manager, visible to everyone but sales via employee_visible()'s existing
  // branch). marketing_manager is a narrow, cross-cutting exception layered on top: visibility
  // into and task-assignment rights over ONLY graphic_designer/video_editor's tasks, plus
  // read-only capacity visibility for the same two roles. No employee-management rights
  // (edit/deactivate/role-change) anywhere.
  | 'marketing_manager'          // Marketing Manager
  // Sales-leadership oversight role (owner's explicit request, 2026-11-09, scope widened same
  // day): sees every client in the agency (not owner-scoped like 'sales'), with full view access
  // to Overview & Contract, Assigned Team, and Service Briefs (view-only — ClientDashboard.tsx's
  // hasBriefViewAccess, same as every non-AM role already in that list; canEditServiceBrief stays
  // AM-only). Can also register new clients exactly like 'sales' (added to
  // CLIENT_REGISTRATION_ROLES in lib/permissions.ts — App.tsx's handleRegisterClient/
  // handleBulkAddClient already treat any non-AM/non-management role as sales-shaped, so no
  // frontend logic change was needed there beyond the allow-list). Explicitly excluded from Tasks
  // & Deliverables and Activity Logs (ClientDashboard.tsx's canViewTasksAndLogs gate) and, by
  // simply never being added to their allow-lists, from Campaigns, Team Activity, Reports &
  // Comparisons, Meetings, and Integrations too. No Tasks/Capacity/Reports/Employees module access
  // elsewhere in the app — see its own 'client_overview' AppModuleId in data/roles.ts, its only
  // allowedModule. Backing RLS: supabase/migrations/20270104000000_head_of_sales_role.sql (the
  // role itself + client visibility) and 20270105000000_head_of_sales_client_registration.sql
  // (client registration) — both authored for manual application, not applied from this session.
  | 'head_of_sales';             // Head of Sales


// users.role may also hold an admin-created custom role (public.custom_roles.id) — validated at
// the DB layer by users_role_valid_guard (20261101500000_users_role_validation_trigger.sql), not
// by TypeScript. Widened to `| string` so a custom role's id type-checks everywhere a UserRole is
// expected, without losing BuiltInRole's own exhaustiveness guarantee — code that must stay
// exhaustive over the 19 known roles (e.g. Record<BuiltInRole, X>) should use BuiltInRole instead
// of UserRole.
export type UserRole = BuiltInRole | string;

// 17. departments (20261101400000_custom_roles_departments_foundation.sql)
// sort_order: added by the PR 5 migration (not yet applied as of this frontend change — see its
// own commit) to preserve departmentStaffing.ts's current OPERATIONAL_TEAMS ordering once that
// list is derived from this table instead of hardcoded. Required (not optional) because every
// reader (data/customRoles.ts) only ever runs against a cache populated from a live fetch after
// that migration ships — this type describes the post-migration shape.
export interface DepartmentRecord {
  id: string;
  label: string;
  is_shared_resource: boolean;
  is_active: boolean;
  sort_order: number;
  created_at?: string;
}

// 18. department_member_teams — sort_order: see DepartmentRecord.sort_order above, same reasoning,
// orders the team values within one department (e.g. 'Creative & Design' before 'Video Production').
export interface DepartmentMemberTeamRecord {
  department_id: string;
  team_value: string;
  sort_order: number;
}

// 19. custom_roles — id is the literal value stored in users.role for an admin-created role.
export interface CustomRoleRecord {
  id: string;
  english_title: string;
  arabic_title?: string | null;
  portal_title_en: string;
  portal_slug: string;
  team?: string | null;
  department_id?: string | null;
  badge_bg?: string | null;
  badge_text?: string | null;
  default_module: string;
  is_active: boolean;
  created_by?: string | null;
  created_at?: string;
}

// 20. custom_role_modules — which AppModuleId values (src/data/roles.ts) a custom role may route to.
export interface CustomRoleModuleRecord {
  role_id: string;
  module_id: string;
}

// 21. custom_role_permissions — per-role override on top of a department's default permissions
// (public.department_permissions, not separately typed here — read via the same two columns).
export interface CustomRolePermissionRecord {
  role_id: string;
  permission_key: string;
  granted: boolean;
}

// 22. department_permissions — a department's default grantable permissions (presence = granted).
export interface DepartmentPermissionRecord {
  department_id: string;
  permission_key: string;
}

export type ServiceType =
  | 'seo'
  | 'social_media'
  | 'media_buying'
  | 'interface'
  | 'creation'
  | 'branding'
  | 'graphic_design'
  // 'moderation' — owner request, 2026-12-03: promoted from the Upsell-only free-text catalog
  // (upsell_service_options) into a first-class ServiceType, same treatment as 'branding': a
  // toggle-able "other" service (CLIENT_SERVICE_OPTIONS below), appears in Registration/Edit/
  // Upsell alike, and adds +0 to Team Size (renewalTeamSizes.ts's SERVICE_HEADCOUNT has no entry
  // for it, same as 'branding'/'graphic_design' — a client with only Moderation stays at the
  // base 4). No report-section routing or brief-eligibility role was requested for it either, so
  // it has none — same as 'branding' had none until explicitly given one.
  | 'moderation';
export type ClientSector = 'E-Commerce' | 'Service';

// Module 13: 5-value lifecycle, replacing the old 4-value 'lead'|'onboarding'|'active'|'renewal'|
// 'churned' set. 'lead' is gone — a ClientRecord is now only ever created at 'onboarding' (that
// creation IS the Sales -> AM Team Lead handoff, no separate stage before it). 'churned' is
// renamed 'closed'. 'paused' is new: a temporary halt, can return to 'active'.
export type ClientStatus = 'onboarding' | 'active' | 'paused' | 'renewal' | 'closed';

// 'closed' is a manual confirmation step after 'completed' — the task's creator, its assignee, or
// head_of_technical closes it out themselves (never automatic; a Done Link is optional and never
// required to do so — see canSubmitTaskForClosing() in lib/taskLifecycle.ts). Functionally
// identical to 'completed' for every downstream calculation (capacity, overdue, completion
// metrics) — see isTaskDone() in lib/taskLifecycle.ts, the single source of truth for that
// equivalence instead of checking either value inline.
//
// 'in_review' ("Reviewing") was retired (owner decision, 2026-11-08): In Progress now advances
// straight to Completed, with no in-between review step. See
// supabase/migrations/20270103000000_retire_in_review_add_edit_status.sql for the data migration
// (every existing in_review row becomes completed) and the tasks_status_check update — apply
// that migration BEFORE this code reaches production, or the DB will still reject 'edit' and
// still allow a client to write 'in_review'.
//
// 'edit' is new: a task lands here only as a fresh, separate row created by duplicating an
// existing task (or by being created directly with Edit as its starting status) — never by an
// ordinary status transition of the SAME row. It's deliberately left out of TASK_STATUS_ORDER
// (lib/taskLifecycle.ts) — same treatment as 'blocked' — since it's a side lane, not a step in
// the normal forward progression.
export type TaskStatus = 'todo' | 'in_progress' | 'edit' | 'completed' | 'blocked' | 'closed';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

// 1. users
export interface UserRecord {
  id: string;
  name: string;
  email?: string;
  role: UserRole;
  team?: string | null;
  manager_id?: string | null;
  capacity_limit?: number | null;
  // Daily task-count target (tasks/day) — set via CapacityManagement.tsx, executive/
  // head_of_technical/team-lead-own-scope only, no self-edit (20261115000000_daily_task_target.sql).
  // Empty/null means no explicit target; resolveDailyTaskTarget() (lib/designerScheduling.ts) is
  // the one place that resolves the Creative-department default (6/day) on top of this.
  daily_task_target?: number | null;
  // Null for a "pending" employee created via the Add Employee admin flow (single form or bulk
  // upload) — real Supabase Auth account creation needs the service-role key, which never touches
  // the browser, so it happens out-of-band via scripts/provisionAuthUsers.ts. Use
  // lib/permissions.ts's isPendingEmployee() rather than checking this directly everywhere.
  auth_id: string | null;
  last_seen_at?: string | null;
  portal_entry_confirmed_at?: string | null;
  // Null while active. Set the moment an executive/head_of_technical/team-lead deactivates this
  // employee — the row is never deleted (so their name still displays correctly on every
  // historical task/brief/daily-log/report they're referenced from), but they lose all
  // capability: excluded from every active-employee picker/list (lib/permissions.ts's
  // isActiveEmployee()), can never receive new assignments, and their auth.users account is
  // separately banned (~100 year ban_duration, reversible) by scripts/deactivateAuthUser.ts.
  deactivated_at?: string | null;
  created_at?: string;
}

// 3. clients
export interface ClientRecord {
  id: string;
  name: string;
  // Structured top-level market category used by client registration. Nullable for clients
  // created before the dedicated sector column was introduced.
  sector?: ClientSector | null;
  industry?: string | null;
  // Which of the agency's own sibling companies (Kesra, Fast Growth, Top Rate — see
  // src/lib/clientCompany.ts's ClientCompanyId/CLIENT_COMPANY_OPTIONS) this client belongs to.
  // Display/organization only, never an access boundary (owner decision, 2026-11-07) — not the
  // same concept as is_inhouse below, see clientCompany.ts's own note on that. Nullable with no
  // backfill: every client registered before this field existed stays unset until tagged by hand
  // via EditClientModal.tsx.
  company?: string | null;
  // The individual point of contact at the client's company — distinct from `name` (the
  // company/business name itself), which may differ (e.g. name: "Apex Global Trading",
  // client_contact_name: "Khaled"). Optional, searchable alongside name/phone_number via
  // lib/clientSearch.ts's shared predicate.
  client_contact_name?: string | null;
  // Module 14: plain free-text contact number, no format enforcement (spans multiple countries/
  // formats). Optional at registration — collected via ClientRegistrationModal, searchable
  // alongside name via lib/clientSearch.ts's shared predicate.
  phone_number?: string | null;
  // Free text on purpose: a website URL and a social media handle/link are both valid, and a
  // client without a website yet may only have the latter. No format enforcement, same
  // convention as phone_number.
  website_or_social_link?: string | null;
  // Owner request (2026-11-17): one Drive folder per client for design/creative assets, set once
  // by the AM. Resolved live by client_id wherever a creative task needs it (never copied onto
  // individual tasks) — see 20270110000000_client_design_drive_link.sql.
  design_drive_link?: string | null;
  // Module 13 Phase 5: which services this client is directly subscribed to — SEO, Social Media,
  // Media Buying, interface design, any combination. Social Media includes designs and videos.
  // (package_id -> packages.services); no "package" concept exists in this schema anymore.
  // Never empty in practice, but the type allows it since a brand-new client mid-registration may
  // transiently have none selected yet.
  services: ServiceType[];
  // Non-core service entries: interface/creation/branding plus any genuinely free-text service a
  // client subscribes to that isn't one of the 3 core ServiceType values (seo/social_media/
  // media_buying — the only values `services` above ever holds now). Populated by
  // splitClientServices() (src/lib/clientServices.ts) at every write path; read via
  // getClientServices()/getClientCustomServices(), never directly (see
  // scripts/checkClientServicesAccess.ts). See 20261030700000_client_other_services_sales_brief.sql.
  other_services?: string[];
  status: ClientStatus;
  sales_owner_id?: string | null;
  am_agent_id?: string | null;
  am_team_lead_id?: string | null;
  contract_value?: number | null;
  start_date?: string | null;
  renewal_date?: string | null;
  renewal_history_count?: number | null;
  // Agreed value for the CURRENT/upcoming renewal cycle — distinct from contract_value (the
  // original signed-contract figure). Set by record_client_renewal_payment on every payment
  // logged for the open cycle; "paid"/"remaining" for that cycle are never stored here, always
  // derived by summing client_renewal_payments for the client's current renewal_sequence. See
  // 20270113000000_client_renewal_payments.sql.
  renewal_value?: number | null;
  // Set ONLY when this client was created through the AM Renewal page's own "New Client" event
  // (never by the general Client Onboarding flow, even for the same am_agent role) — see
  // 20270115000000_am_renewal_scope.sql. This, not sales_owner_id being null, is what the AM
  // Renewal page filters on.
  am_renewal_registered_by?: string | null;
  // The payment channel ("Paid To") used for this client's own registration, when registered via
  // the AM Renewal page's "New Client" event — owner's 2026-12-05 request to show "جهة الدفع" for
  // a New Client event too, the same as it already does for a renewal payment. Null for every
  // client NOT registered through that event, and for New Client rows registered before this field
  // existed. See 20270240000000_upsell_new_client_payment_channel.sql.
  am_renewal_registration_payment_channel?: RenewalPaymentChannel | null;
  // "Hold" (displayed label only — the stored status value stays 'paused', see
  // src/lib/clientStatus.ts) duration fields. Required when set_client_status() transitions a
  // client into 'paused'; cleared back to null by that same RPC whenever the client leaves
  // 'paused' for any other status, so a later Hold never inherits a previous one's dates. See
  // 20270212000000_client_hold_status_fields.sql.
  hold_started_on?: string | null;
  hold_expected_end_on?: string | null;
  hold_note?: string | null;
  am_team_lead_viewed_at?: string | null;
  // Field names kept as-is (Module 13 only renamed the status VALUE 'churned' -> 'closed', not
  // these columns) — set automatically by handleUpdateClientStatus (App.tsx) the moment status
  // transitions to 'closed'. Null for any client that closed before this column existed — not
  // retroactively backfillable, since there's no reliable prior signal for when that happened.
  // Consumers doing period-scoped math must treat a null churned_at on a closed client as
  // "unknown date", not as "not closed" or "closed now".
  churn_reason?: string | null;
  churned_at?: string | null;
  // Dedicated, rotatable client-portal URL identifier — deliberately not the same as `id`, so a
  // leaked or rotated portal link never touches the client's actual primary key. Null until
  // ClientDashboard.tsx's "Generate Portal Link" action creates one (portal_rotate_slug RPC).
  // Since 20270214000000_client_portal_slug_access.sql, this is a REAL, standalone access
  // credential, not cosmetic: opening #/client-portal/<portal_slug> grants full read access to
  // this client's portal with no Supabase Auth account at all — see that migration's header
  // comment for the security trade-off this accepts. Unrelated to client_portal_users
  // (email+password login), which still exists in parallel.
  portal_slug?: string | null;
  // Module 12 Phase 7: AM Team Lead payment-tracking, distinct from contract_value (Sales's
  // monthly retainer figure, set once at registration). Tracks the actual payment schedule
  // against a signed contract's total value — manually editable, never auto-computed.
  due_value?: number | null;
  remaining_value?: number | null;
  contract_duration_months?: number | null;
  // Free-text, collected at registration (Sales or leadership — whoever registers the client).
  // Content visibility mirrors contract_value/the Signed Contract file exactly (see
  // canSeeContractValue): Executive/Head of Technical/AM Team Lead/the specific responsible AM
  // Agent, plus Sales for their own registered clients only (sales_owner_id === them). Optional;
  // never blocks registration. Named `sales_brief` (not `notes`) as of
  // 20261030700000_client_other_services_sales_brief.sql.
  sales_brief?: string | null;
  // Module 13 Phase 4: cleared to null whenever am_agent_id changes, set to now() when it's
  // assigned — mirrors the viewed_at-clearing convention from Module 12 Phase 5. Drives the
  // period-scoped gained/lost client metrics in MyWorkHub; not a general "assigned since" display
  // field beyond that.
  am_agent_assigned_at?: string | null;
  // Media Buyers Mentorship Tracker: this client's profit margin as a fraction (0.3 = 30%),
  // used by get_mentorship_snapshot() to turn Sales into Profit. Optional — a client with no
  // margin set yet shows "Setup Needed" in the Mentorship tab until this is filled in. Editable
  // via EditClientModal.tsx (see 20261207000000_update_client_details_add_margin.sql).
  profit_margin_pct?: number | null;
  created_at?: string;
  // Inhouse module (2026-11-02): marks a client row that represents one of the agency's own
  // brands (Kesraa, Fast Growth) rather than a paying client — set manually once via SQL on the
  // two existing rows, never through the registration form. Excluded from every normal Sales/AM
  // client list (Client Portfolio, lead pipeline, registration pickers); the only place it's
  // meant to appear is the Inhouse module's "which company" picker. See
  // 20261226000000_client_inhouse_and_sort_order.sql.
  is_inhouse?: boolean;
  // Manual drag-and-drop position for the Client Portfolio board, independent of
  // compareByClientStatus (lib/clientStatus.ts)'s automatic status-based ordering. Null means
  // "never manually reordered" — the frontend falls back to the automatic sort for those rows.
  // Once a client is dragged, it gets an integer and manual order takes over for it from then on.
  sort_order?: number | null;
}

// Phase 1 lifecycle history: one row per continuous period during which a client worked with
// KMS. `ended_on = null` identifies the current open period; the database guarantees at most one
// open period per client. These rows are the source of truth for relationship tenure whenever
// any history exists for a client.
export interface ClientLifecyclePeriodRecord {
  id: string;
  client_id: string;
  started_on: string;
  ended_on: string | null;
  closure_reason: string | null;
  created_at: string;
  updated_at: string;
}

// The 10 "Client Access" columns, factored out of ClientRecord: public.clients no longer grants
// authenticated SELECT on these (see 20261030500000_protect_client_access_columns.sql) — they are
// only ever fetched via the get_client_access(p_client_id) RPC (role-gated, audit-logged into
// client_access_log) and written via the existing update_client_access() RPC. Partial<...> of this
// is reused for update_client_access's updates argument instead of duplicating the field list.
export interface ClientAccessFields {
  general_email: string | null;
  general_email_password: string | null;
  store_platform_username: string | null;
  store_platform_password: string | null;
  social_media_username: string | null;
  social_media_password: string | null;
  ad_account_username: string | null;
  ad_account_password: string | null;
  ad_account_setup_type: 'existing' | 'new' | null;
  payment_card_details: string | null;
}

// Every public.clients column EXCEPT the 10 ClientAccessFields above — authenticated no longer
// holds a column-level SELECT grant on those 10 at all (see
// 20261030500000_protect_client_access_columns.sql), so a bare select('*') against public.clients
// now fails with "permission denied for table clients" for every authenticated caller, employee or
// client-portal session alike. Every select/insert/update('...').select() against clients (in both
// App.tsx and ClientPortalApp.tsx) uses this explicit list instead. Any new column added to
// public.clients in the future must be added here explicitly, or it will silently never appear in
// this app's client state even though the table itself has it.
//
// Must stay a single string literal with `as const` (not built via string concatenation) — the
// Supabase client's generated types parse this exact literal to infer the returned row shape;
// built from pieces, it widens to plain `string` and every .select(...) call site below falls back
// to an untyped `GenericStringError` result instead.
// HOTFIX (2026-11-17): design_drive_link (added by 20270110000000_client_design_drive_link.sql) was
// missed from this list when it was introduced — it never reached this app's `clients` state at
// all, so EditClientModal always showed the field blank (even for a client that already had a link
// saved) and every live preview of a client's current link (New Task form) always showed "not set".
// Also missed from the matching column-level SELECT grant — see
// 20270112000000_fix_design_drive_link_select_grant.sql, which fixed create_task_copy() failing
// outright for any client-linked task (a separate, more serious symptom of the same oversight).
export const NON_SENSITIVE_CLIENT_COLUMNS =
  'id, name, sector, industry, company, client_contact_name, phone_number, website_or_social_link, services, other_services, status, sales_owner_id, am_agent_id, am_team_lead_id, contract_value, start_date, renewal_date, renewal_history_count, am_team_lead_viewed_at, churn_reason, churned_at, portal_slug, due_value, remaining_value, contract_duration_months, sales_brief, am_agent_assigned_at, profit_margin_pct, created_at, is_inhouse, sort_order, design_drive_link, renewal_value, am_renewal_registered_by, am_renewal_registration_payment_channel, hold_started_on, hold_expected_end_on, hold_note' as const;
// IMPORTANT: this is a STAFF-side allowlist only. It is a frontend convenience, not a security
// boundary — Postgres RLS restricts which ROWS a session can see, never which COLUMNS, so any
// query that reaches a `clients` row (via RLS) can request `select=*` and read every column on
// it regardless of what the frontend asked for. Never use this constant, or any other `clients`
// column list wider than PORTAL_CLIENT_FIELDS below, for a client-portal session. See
// 20270128000000_portal_client_security_fix.sql.

// 2026-11-26 security fix: the client portal used to read `clients` directly with
// NON_SENSITIVE_CLIENT_COLUMNS above, which leaks commercially sensitive fields (contract_value,
// due_value, remaining_value, renewal_value, profit_margin_pct, churn_reason, churned_at,
// sales_brief, am_renewal_registered_by, etc.) to any client-portal session that bypasses the
// frontend and queries the REST API directly. The portal-facing RLS policy
// (clients_select_portal_rls) has been dropped entirely, so a client-portal session can no longer
// read `public.clients` at all; it now goes through the `portal_get_client()` SECURITY DEFINER
// RPC instead, whose return type is hard-coded to exactly this field list — see
// src/ClientPortalApp.tsx and the migration above. Keep this list in sync with that function's
// `returns table (...)` columns.
export type PortalClientRecord = Pick<
  ClientRecord,
  | 'id'
  | 'name'
  | 'sector'
  | 'industry'
  | 'company'
  | 'client_contact_name'
  | 'phone_number'
  | 'website_or_social_link'
  | 'services'
  | 'other_services'
  | 'portal_slug'
  | 'start_date'
  | 'design_drive_link'
>;

// 3b. client_portal_users — the client-portal analog of `users`: one row per external client
// login, parallel to (not merged with) the employee identity model. auth_id is null until the
// client claims the row via self-signup (see ClientPortalLogin.tsx) — this app has no
// service-role key to create another user's Supabase Auth account directly, so a login always
// starts as a staff-created placeholder.
export interface ClientPortalUserRecord {
  id: string;
  client_id: string;
  auth_id?: string | null;
  email: string;
  created_at?: string;
}

// 4. briefs
export interface BriefRecord {
  id: string;
  client_id: string;
  service_type: ServiceType;
  fields: Record<string, any>;
  submitted_by: string;
  version: number;
  // Cleared to null on every save; set when the relevant service Team Lead views this brief.
  // Shared per-role (no per-client "assigned service team lead" concept exists), unlike the
  // per-individual am_team_lead_viewed_at on ClientRecord.
  team_lead_viewed_at?: string | null;
  // null = still an AM-only draft; set once the AM/leadership deliberately publishes it via the
  // Submit/Publish action (never automatic completeness detection). Gates department team-lead/
  // agent read access at both the RLS layer (briefs_select_rls) and the UI layer
  // (canViewBriefContent in lib/permissions.ts) — AM/leadership always see the brief regardless.
  // Left untouched by later edits after submission — it does not revert to draft.
  submitted_at?: string | null;
  // One-off questions added to THIS client's brief only — never appear on any other client's
  // brief for this service, and never touch the global per-service question list in
  // brief_field_schemas. Rendered appended after that global list's fields. The answer to a
  // custom question lives in `fields` exactly like a built-in field's — only the question
  // definition itself lives here.
  custom_field_defs: BriefFieldDef[];
  created_at?: string;
  updated_at?: string;
}

// 4a2. brief_field_schemas — the GLOBAL, per-service-type brief question list. Source of truth
// moved here from the old static src/data/briefFieldSchemas.ts object so it can be edited from
// the app (BriefFieldSchemaEditor.tsx) instead of requiring a code change + redeploy. Editing a
// row here affects every NEW brief filled out for that service_type going forward; a brief
// already submitted keeps whatever it already has in `fields`, regardless of later schema edits.
export type BriefFieldType = 'text' | 'textarea' | 'url' | 'tag-list';

export interface BriefFieldDef {
  key: string;
  label: string;
  type: BriefFieldType;
  placeholder?: string;
  span?: 'full' | 'half';
  rows?: number;
  fallback?: string;
  valueClassName?: string;
  chipClassName?: string;
  required?: boolean;
}

// The actual DB row shape (snake_case columns, matching every other *Record type in this file) —
// kept distinct from the camelCase BriefFieldDef the renderer components consume. See
// lib/briefFieldSchemas.ts's toBriefFieldDef() for the row -> BriefFieldDef mapping.
export interface BriefFieldSchemaRow {
  id: string;
  service_type: ServiceType;
  key: string;
  label: string;
  type: BriefFieldType;
  placeholder?: string | null;
  span?: 'full' | 'half' | null;
  rows?: number | null;
  fallback?: string | null;
  value_class_name?: string | null;
  chip_class_name?: string | null;
  required: boolean;
  sort_order: number;
  created_at?: string;
  updated_at?: string;
}

// 4b. brief_revisions — append-only audit log; one full field snapshot per brief save
export interface BriefRevisionRecord {
  id: string;
  brief_id: string;
  client_id: string; // denormalized from the parent brief, for RLS scoping without a join
  service_type: ServiceType; // denormalized, same reason
  version: number; // matches briefs.version at the moment of this save
  fields: Record<string, any>;
  edited_by: string;
  edited_at: string;
}

// 5. assignments
export interface AssignmentRecord {
  id: string;
  client_id: string;
  service_type: ServiceType;
  team_lead_id: string;
  agent_id: string;
  assigned_at: string;
  reason_notes?: string | null;
  // Module 12 Phase 5: cleared to null whenever agent_id changes (a
  // reassignment is a fresh "new client" for the new agent), set when the
  // assigned agent opens the client. Drives a "New" notification badge —
  // never gates access, mirrors clients.am_team_lead_viewed_at.
  viewed_at?: string | null;
}

// 6. tasks
export interface TaskRecord {
  id: string;
  // Global, sequential, human-facing task number ("#42") — assigned by a DB sequence
  // (public.tasks.task_number default, 20261222300000_task_number.sql), never per-client and
  // never reusing a deleted task's number. Shown next to the title everywhere a task appears
  // (Kanban cards, tables, Task Details). Optional only because older in-memory/mocked
  // TaskRecord values built before the migration ran may not carry it.
  task_number?: number | null;
  client_id: string;
  title: string;
  description: string;
  assigned_to?: string | null;
  created_by: string;
  team?: string | null;
  status: TaskStatus;
  due_date: string;
  priority: TaskPriority;
  estimated_hours?: number | null;
  actual_hours?: number | null;
  created_at?: string;
  // Self-reference for subtasks. Nesting is capped at 3 levels
  // (task -> subtask -> sub-subtask) by a DB trigger.
  parent_task_id?: string | null;
  // Set when status first becomes 'completed'; never cleared by a later 'closed' transition (see
  // handleUpdateTaskStatus/handleUpdateTask in App.tsx) — it records when the work was actually
  // finished, independent of the separate manual closing action. Needed to filter "completed
  // today" — status alone carries no timing information.
  completed_at?: string | null;
  // Set once, the first time status becomes 'in_progress' — never cleared or overwritten by a
  // later re-entry into 'in_progress' (e.g. after a blocked detour), same "first time only"
  // bookkeeping as completed_at above. Used to auto-compute actual_hours (elapsed wall-clock time
  // from started_at to completed_at) in handleUpdateTaskStatus/handleUpdateTask in App.tsx —
  // replaces the old manual "Quick time logging" box in DailyOperationsModule.tsx.
  started_at?: string | null;
  // Module 12 Phase 5: notification-badge equivalent of assignments.viewed_at
  // for roles with no AssignmentRecord relationship (programming_agent).
  // Cleared to null whenever assigned_to changes, set when the assignee
  // opens the client this task belongs to.
  assignee_viewed_at?: string | null;
  // Module 12 Phase 9: manually-pasted Google Drive URL. DEPRECATED — no longer read or written
  // by any UI; done_link below is now the one link field. Column kept (never dropped) so existing
  // values survive; see 20261109000000_task_done_link_backfill.sql, which one-time-copies any
  // value here into done_link wherever done_link is still blank.
  drive_link?: string | null;
  // The one general-purpose task link field (owner decision), optional on every task and never
  // required to close one (see canSubmitTaskForClosing() in lib/taskLifecycle.ts). Shown from
  // 'in_progress' onward — see canShowDoneLink() in lib/taskLifecycle.ts.
  done_link?: string | null;
  // Snapshot of the client's design_drive_link, taken once by create_task_copy() at task-creation
  // time — see 20270111000000_task_design_drive_link.sql. Fixed on this task from then on; editing
  // the client's own design_drive_link afterward does not change already-created tasks. Not the
  // same thing as the deprecated drive_link above (task-scoped manual link, phased out for
  // done_link) — this one is client-folder-scoped and set automatically, never edited by hand.
  design_drive_link?: string | null;
  // Optional, admin-editable task type tag. task_type is a task_types.id (or null if untagged);
  // task_type_other holds the free-text value when that row's is_other flag is set. See
  // TaskTypeRecord below.
  task_type?: string | null;
  task_type_other?: string | null;
  // "Task assignees" project, PR 1 (supabase/migrations/20261103000000_task_assignees_foundation.sql):
  // display-only grouping for the independent per-client task copies a later PR's "create for
  // multiple clients" flow will produce. Nothing reads this yet — it has no effect on capacity,
  // KPI, or any report aggregation.
  batch_id?: string | null;
  // "in_review is not workload" (20261112000000_in_review_not_workload.sql; updated by
  // 20270103000000_retire_in_review_add_edit_status.sql when 'in_review' was retired) — all three
  // are owned entirely by a DB trigger; the client never writes them directly (a write is
  // silently restored). delivered_at: when status FIRST reached completed — set once, never
  // moved by a later transition, including a later re-delivery after a revision. revision_count:
  // how many times a delivered task (was completed/closed) has been sent back to todo/in_progress
  // — 0 means never revised. revision_started_at: when the MOST RECENT revision began (unlike
  // delivered_at, this one DOES move on each new revision). See isTaskOverdueForAssignee() in
  // lib/employeeWork.ts for why revision_count, not delivered_at, is what keeps a revision out of
  // Overdue. 'edit' is deliberately NOT part of any of this — reaching it is never a delivery and
  // leaving it is never a revision (it was never delivered in the first place).
  delivered_at?: string | null;
  revision_count?: number;
  revision_started_at?: string | null;
  // Manual drag-and-drop position within a Kanban column (CrossTeamTaskBoard.tsx, 2026-11-02) —
  // same idea as ClientRecord.sort_order: null means "never manually reordered within its
  // current status", in which case the column keeps whatever order `tasks` was already in.
  sort_order?: number | null;
}

// 6a. task_assignees — "task assignees" project, PR 1 foundation (database only, not yet read by
// any frontend code). Currently kept in sync FROM tasks.assigned_to by a DB trigger — at most one
// row per task today, exactly mirroring assigned_to, until a later PR adds a write path that
// actually assigns more than one person. See the migration's own header for full context.
export interface TaskAssigneeRecord {
  task_id: string;
  user_id: string;
  added_by?: string | null;
  viewed_at?: string | null;
  created_at?: string;
}

// 6b. task_assignee_log — append-only audit trail of every task_assignees add/remove, written by
// the same sync trigger as TaskAssigneeRecord above. task_id is a plain string, not a real FK (see
// the migration), so a row here can outlive its task.
export interface TaskAssigneeLogRecord {
  id: string;
  task_id: string;
  user_id: string;
  action: 'added' | 'removed';
  actor_id?: string | null;
  created_at: string;
}

// 6c. task_types — admin-managed reference list of selectable task types, each scoped to either
// a team (scope_value is an OPERATIONAL_TEAMS value) or a role (scope_value is a UserRole). See
// supabase/migrations/20261031900000_task_types.sql.
//
// points (20270216100000_task_types_points_column.sql): the Creative points system's own points
// value for this type — admin-set (executive/head_of_technical, same task_types_write_rls/
// task_types_update_rls as every other column here), fully editable from the UI
// (TaskTypeManager.tsx/TaskTypeInlineManager.tsx — add a type, set its points, change or clear
// them later, no code change ever needed again). 0 for a type nobody has assigned points to yet
// (every non-Creative type, and "Other"). Read by src/lib/taskTypePoints.ts's getTaskTypePoints()
// wherever a task's points need resolving — never hardcoded elsewhere.
export interface TaskTypeRecord {
  id: string;
  scope_type: 'team' | 'role';
  scope_value: string;
  label: string;
  is_other: boolean;
  sort_order: number;
  is_active: boolean;
  points: number;
  created_at?: string;
  updated_at?: string;
}

// 6d. platforms — admin-managed reference list of selectable social platforms (Instagram/TikTok/
// Snapchat/...), independent of task_types. See supabase/migrations/20261108000000_task_platforms.sql.
export interface PlatformRecord {
  id: string;
  name: string;
  sort_order: number;
  active: boolean;
  created_at?: string;
  updated_at?: string;
}

// 6e. task_platform_links — join table, task_id -> platform_id. Writable only via the
// set_task_platforms() RPC (SECURITY DEFINER); no direct insert/update/delete grant exists.
export interface TaskPlatformLinkRecord {
  task_id: string;
  platform_id: string;
  created_at?: string;
}

// 6f. task_events — append-only task history, backing the Task Details "History" tab. Writable
// only by the two SECURITY DEFINER triggers in supabase/migrations/20261116000000_task_events.sql
// (tasks_log_events_trigger, task_assignees_log_events_trigger); no insert/update/delete grant
// exists for any client role. No FK on task_id (survives a hard task delete, by that migration's
// own design), so a row here can outlive its task.
export type TaskEventType =
  | 'created'
  | 'status_changed'
  | 'priority_changed'
  | 'due_date_changed'
  | 'title_changed'
  | 'team_changed'
  | 'assignee_added'
  | 'assignee_removed';

export interface TaskEventRecord {
  id: string;
  task_id: string;
  actor_id: string | null;
  event_type: TaskEventType;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

// Row shape returned by the team_task_activity_feed(p_limit, p_before) RPC
// (20261118000000_key_task_notifications_team_feed.sql) — a team-scoped equivalent of
// TaskEventRecord for the four team-lead roles, carrying task_title/actor_name resolved
// server-side (the RPC's own caller may not have task_visible_v2 access to every task_id it
// returns, so the client never looks these up itself).
export interface TeamTaskActivityFeedRow {
  id: string;
  task_id: string;
  task_title: string;
  actor_id: string | null;
  actor_name: string;
  event_type: TaskEventType;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

// 6b. task_comments — threaded comments on a task, capped at 3 levels
// (comment -> reply -> reply-to-reply) by a DB trigger, same as tasks
// nesting. Soft-delete via deleted_at (never a real DELETE) so a deleted
// comment's replies stay attached to a real row instead of orphaning.
export interface TaskCommentRecord {
  id: string;
  task_id: string;
  parent_comment_id?: string | null;
  author_id: string;
  body: string;
  created_at: string;
  edited_at?: string | null;
  deleted_at?: string | null;
}

// 6c. task_attachments — files attached to a task. Bytes live in the private
// 'task-attachments' Storage bucket at storage_path; this row is just the
// metadata index. Hard-deleted (unlike comments — nothing references an
// attachment as a parent, so there's no orphaning concern).
export interface TaskAttachmentRecord {
  id: string;
  task_id: string;
  storage_path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

// 6c. client_contracts — Module 12 Phase 6, same shape as TaskAttachmentRecord, one level up
// (client instead of task) for Sales's signed-contract upload.
export interface ClientContractRecord {
  id: string;
  client_id: string;
  storage_path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

// client_renewal_events — one row per confirmed renewal (see
// 20261031300000_client_lifecycle_renewal_history.sql / confirm_client_renewal RPC).
// completed_target_date is the renewal_date that was being confirmed; actual_renewal_date is the
// calendar date the confirmation actually happened; renewal_sequence numbers them 1, 2, 3...
// per client. The client's own start_date (ClientRecord) is the onboarding date that precedes
// renewal_sequence 1.
export interface ClientRenewalEventRecord {
  id: string;
  client_id: string;
  completed_target_date: string;
  actual_renewal_date: string;
  renewal_sequence: number;
  created_at: string;
  recorded_by: string;
  // Owner's 2026-12-03 request: a renewal that happened before client_renewal_payments existed
  // has no payment row to attach proof to — so the proof (a self-uploaded transfer screenshot)
  // is attached directly to the renewal record it's actually about, here, instead of creating a
  // separate payment row just to carry it. Optional/nullable — most events predate this and have
  // none; added via update_client_renewal_event (20270225000000_renewal_event_screenshot.sql).
  transfer_screenshot_path?: string | null;
}

// client_renewal_payments — one row per payment collected toward a client's CURRENT renewal
// cycle (see 20270113000000_client_renewal_payments.sql). "Paid so far"/"remaining" for a
// client's open cycle are always derived by summing these rows for that client's current
// renewal_sequence (clients.renewal_history_count + 1) — never a separately stored number.
// Owner's 2026-12-02 request added 3 new channels (al_mashreq/western_union/saudi_bank) to the
// original 5 — see the CHECK constraint widened in 20270218000000_renewal_payment_channels_extended.sql.
// 'masry' keeps its original DB value (existing rows untouched) even though the owner now wants
// it displayed as "Egyptian Bank Account" (PAYMENT_CHANNEL_LABELS in ClientRenewalsPage.tsx) —
// only the label changed, not the stored value.
export type RenewalPaymentChannel =
  | 'masry'
  | 'al_mashreq'
  | 'western_union'
  | 'saudi_bank'
  | 'mahdy'
  | 'tabby'
  | 'tamara'
  | 'kesra';

export interface ClientRenewalPaymentRecord {
  id: string;
  client_id: string;
  renewal_sequence: number;
  renewal_value: number;
  amount_paid: number;
  payment_channel: RenewalPaymentChannel;
  payment_date: string;
  renewal_duration_months: 1 | 3 | 6 | 12;
  transfer_screenshot_path: string;
  new_contract_path?: string | null;
  recorded_by: string;
  created_at: string;
}

// client_upsell_events — one row per Upsell (see 20270229000000_client_upsell_events.sql).
// Owner's 2026-12-03 clarification: a monthly renewal and an Upsell are two separate things — a
// renewal is the recurring end-of-cycle event (client_renewal_events/client_renewal_payments
// above); an Upsell is a client, still mid-cycle, adding an extra service on top of what they
// already have, which raises the contract value they'll carry INTO their next renewal. Logged
// here (via record_client_upsell) so it has its own history/tab in ClientRenewalsPage.tsx,
// distinct from the renewal timeline, while still crediting the same AM in Team Performance —
// added_value (never the client's full new contract total, which would double-count whatever was
// already credited at their last renewal) is what Team Performance sums alongside
// client_renewal_payments.amount_paid for that employee.
export interface ClientUpsellEventRecord {
  id: string;
  client_id: string;
  services_added: ServiceType[];
  other_services_added: string[];
  previous_renewal_value: number | null;
  new_renewal_value: number;
  added_value: number;
  recorded_by: string;
  created_at: string;
  // Owner's 2026-12-05 request: "جهة الدفع" (Paid To) shown for an Upsell too, same as a renewal
  // payment already has. Null for every Upsell recorded before this field existed. See
  // 20270240000000_upsell_new_client_payment_channel.sql.
  payment_channel: RenewalPaymentChannel | null;
}

// upsell_service_options — 2026-12-03, see 20270217000000_upsell_service_catalog.sql. A small
// admin-managed catalog of extra labels the AM Renewal screen's Upsell "Add Service" dropdown
// can offer beyond the closed ServiceType enum (e.g. "Moderation") — added to a client's package
// as free text in other_services (the same lane any other custom service already uses), never
// widening ServiceType itself. Anyone who can open the AM Renewal page can see this list; only
// executive/head_of_technical/am_team_lead can add/remove an option (via
// add_upsell_service_option/delete_upsell_service_option), so extending it never needs a code
// change/deploy going forward.
export interface UpsellServiceOption {
  id: string;
  label: string;
  created_by: string | null;
  created_at: string;
}

// service_team_sizes (2026-12-03) — each ServiceType's Team Size weight (how many extra employees
// that service adds on top of the fixed 4-person base — see renewalTeamSizes.ts), now editable
// from the AM Renewal page's Team Performance tab instead of hardcoded. Same visibility as the
// Team Size column itself (am_agent included); only executive/head_of_technical/am_team_lead can
// write, via set_service_team_size.
export interface ServiceTeamSizeRecord {
  service_type: ServiceType;
  headcount: number;
  updated_by: string | null;
  updated_at: string;
}

// report_images (2026-12-04) — an image inserted manually by whoever is editing a report's draft
// text, at an arbitrary point in that text (not one that arrived automatically via a linked
// task's own attachments). Same shape as TaskAttachmentRecord/DailyLogAttachmentRecord.
export interface ReportImageRecord {
  id: string;
  report_id: string;
  storage_path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

// renewal_employee_targets — one row per employee per month, set by that employee's manager or
// team lead (never by the employee themselves). "Achieved" is never stored: the Renewals page
// derives it by summing client_renewal_payments.amount_paid for that employee/month. See
// 20270114000000_renewal_employee_targets.sql.
export interface RenewalEmployeeTargetRecord {
  id: string;
  employee_id: string;
  month: string; // first-of-month date, e.g. "2026-11-01"
  target_value: number;
  set_by: string;
  created_at: string;
  updated_at: string;
}

// Owner's 2026-12-02 request: one team-wide target per month, shown/edited next to "Achieved" on
// the Due/Achievements header bar — distinct from the per-employee targets above.
export interface RenewalOverallTargetRecord {
  id: string;
  month: string; // first-of-month date, e.g. "2026-12-01"
  target_value: number;
  set_by: string;
  created_at: string;
  updated_at: string;
}

// 6d. brief_attachments — same shape as ClientContractRecord/TaskAttachmentRecord, one level up
// (brief instead of client/task). RLS mirrors briefs_select_rls/briefs_update_rls exactly (see
// 20261130000000_brief_attachments.sql) — who can see/edit the brief can see/edit its attachments.
export interface BriefAttachmentRecord {
  id: string;
  brief_id: string;
  storage_path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

// 6e. client_access_attachments — the attachment analog of ClientAccessFields. Never fetched via a
// bare select('*') like the other *Record types above: the table carries no SELECT/INSERT/DELETE
// grant for `authenticated` at all (20261201000000_client_access_attachments.sql) — every row only
// ever reaches the browser through get_client_access_attachments()/insert_client_access_attachment()/
// delete_client_access_attachment(), same lockdown posture as the 10 ClientAccessFields columns.
export interface ClientAccessAttachmentRecord {
  id: string;
  storage_path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  label: string | null;
  uploaded_by: string;
  uploaded_at: string;
}

// 7. campaigns
export type CampaignStatus = 'draft' | 'active' | 'paused' | 'completed' | 'archived';

export interface CampaignRecord {
  id: string;
  client_id: string;
  name?: string;
  platform: 'meta' | 'google' | 'tiktok' | 'linkedin' | 'snapchat' | 'x' | string;
  objective?: string;
  status?: CampaignStatus;
  campaign_id_external?: string | null;
  spend: number;
  budget?: number | null;
  start_date?: string | null;
  end_date?: string | null;
  owner_id?: string | null;
  team?: string | null;
  results: Record<string, any>;
  date: string;
  created_at?: string;
}

// 8. social_insights
export interface SocialInsightRecord {
  id: string;
  client_id: string;
  platform: 'facebook' | 'instagram' | 'tiktok' | 'x' | 'linkedin' | string;
  metrics: Record<string, any>;
  date: string;
  // Set only on rows created by the weekly manual-entry form (see LogSocialMetricsModal.tsx /
  // App.tsx's handleLogSocialMetrics) — kept equal to `date` on every such write so
  // aggregateSocialMetrics() in reportingEngine.ts needs no changes to read these rows. Null on any
  // pre-existing/legacy daily row that predates this column.
  week_start_date?: string | null;
}

// 8a. seo_insights — weekly manual-entry periodic metrics for SEO, additive alongside the
// existing task-derived proxy (aggregateSeoMetrics' completed_tasks/on_time_rate): that answers
// "did we deliver the work on time," this answers "did it produce results" — a real performance
// signal this schema has never had. See supabase/migrations/20261028000000_seo_insights.sql.
export interface SeoInsightRecord {
  id: string;
  client_id: string;
  week_start_date: string;
  organic_traffic?: number | null;
  keywords_top10_count?: number | null;
  backlinks_acquired?: number | null;
  // 'manual' for every row entered through LogSeoMetricsModal.tsx today; 'platform_api' is
  // reserved for a real SEO analytics/rank-tracking integration landing later — a synced row joins
  // this same table additively, distinguished only by this column, with no schema change.
  source?: 'manual' | 'platform_api';
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
}

// Module 6 (External Integrations Hub) scaffolding — see
// supabase/migrations/20260915100000_platform_connections.sql. No
// credential/token field exists here on purpose; see that migration's
// header comment for where real credentials would eventually live.
export type PlatformCategory = 'media_buying' | 'analytics' | 'social_media';
export type PlatformConnectionStatus = 'not_connected' | 'pending' | 'connected';

export interface PlatformConnectionRecord {
  id: string;
  client_id: string;
  platform_category: PlatformCategory;
  platform_name: string;
  status: PlatformConnectionStatus;
  connected_by?: string | null;
  connected_at?: string | null;
  last_synced_at?: string | null;
  notes?: string | null;
  created_at?: string;
  updated_at?: string;
}

// Destination table for performance/analytics/traffic data (e.g. GA4,
// Search Console) — mirrors SocialInsightRecord exactly. Nothing writes to
// this yet; it exists so the data model is complete ahead of a real pull.
export interface AnalyticsInsightRecord {
  id: string;
  client_id: string;
  platform: 'google_analytics' | 'google_search_console' | string;
  metrics: Record<string, any>;
  date: string;
}

// 9. reports
export interface ReportRecord {
  id: string;
  // Null for an aggregate report (all-my-clients or a specific agent's clients) — those have no
  // single client. The report's actual subject (one client, or an agent's pooled clients) always
  // lives on the client_comparisons row it points to via comparison_id, which is the single
  // source of truth for scope; this column is a display convenience for the single-client case.
  client_id?: string | null;
  type: 'internal' | 'client';
  period: string;
  generated_by: string;
  file_url?: string | null;
  // Points at the client_comparisons row backing this report's analytical content — a monthly
  // report is, content-wise, a current-vs-previous-period comparison. Null only for reports
  // created before this link existed.
  comparison_id?: string | null;
  // 'final' for every report created before this column existed (see migration default) and for
  // the existing "Generate Report" flow, which is already a deliberate, reviewed action. 'draft'
  // is used only by the new auto-compiled monthly report draft (Module 9) — a richer document
  // (period summary + brief snapshot + task completion) that a human must explicitly approve
  // before it's treated as final.
  status?: 'draft' | 'final';
  approved_by?: string | null;
  approved_at?: string | null;
  scope_type?: 'client' | 'employee' | null;
  subject_user_id?: string | null;
  responsible_user_id?: string | null;
  period_start?: string | null;
  period_end_exclusive?: string | null;
  creator_note?: string;
  current_version_id?: string | null;
  source_hash?: string | null;
  employee_scope_mode?: 'all_clients' | 'selected_clients' | 'employee_overall' | null;
  employee_scope_client_ids?: string[] | null;
  creation_key?: string | null;
  // Which service a CLIENT-scope report's sources were filtered to: null means "All services"
  // (the only behavior before this column existed). 'own_entries' means the caller had no
  // classifiable service (a creative/tech or custom role) and was locked to just their own
  // daily_log rows. Always the server-computed EFFECTIVE filter (after the caller's own lock),
  // never necessarily what the UI requested. See report_caller_client_service_lock() /
  // report_source_manifest_v2() in 20261125000000_report_client_service_filter.sql.
  client_service_filter?: ServiceType | 'own_entries' | null;
  archived_at?: string | null;
  archived_by?: string | null;
  archive_reason?: string | null;
  updated_at?: string;
  created_at?: string;
}

export interface ReportContentVersionRecord {
  id: string;
  report_id: string;
  version_no: number;
  content_text: string;
  source_hash: string;
  origin: 'generated' | 'manual' | 'ai_applied' | 'regenerated';
  created_by: string;
  created_at?: string;
}

export interface ReportSourceItemRecord {
  id: string;
  report_id: string;
  source_kind: 'daily_log' | 'extra_note' | 'task';
  source_id: string;
  source_date: string;
  user_id: string;
  client_id?: string | null;
  snapshot: Record<string, unknown>;
  created_at?: string;
}

export interface ReportAiSuggestionRecord {
  id: string;
  report_id: string;
  base_version_id: string;
  source_hash: string;
  suggested_text: string;
  status: 'pending' | 'applied' | 'rejected';
  requested_by: string;
  created_at?: string;
  applied_at?: string | null;
  applied_by?: string | null;
}

export interface ReportAuditEventRecord {
  id: string;
  report_id: string;
  actor_id: string;
  action: 'created' | 'edited' | 'approved' | 'ai_requested' | 'ai_applied' | 'archived' | 'restored';
  metadata: Record<string, unknown>;
  created_at?: string;
}

export interface ReportDeletionTombstoneRecord {
  id: string;
  report_id: string;
  report_type: string;
  scope_type?: string | null;
  client_id?: string | null;
  subject_user_id?: string | null;
  generated_by: string;
  deleted_by: string;
  period: string;
  period_start?: string | null;
  period_end_exclusive?: string | null;
  deletion_reason: string;
  current_version_id?: string | null;
  content_hash?: string | null;
  source_hash?: string | null;
  version_count: number;
  source_count: number;
  suggestion_count: number;
  audit_snapshot: Array<Record<string, unknown>>;
  deleted_at: string;
}

// 10. capacity_logs
export interface CapacityLogRecord {
  id: string;
  agent_id: string;
  date: string;
  active_clients_count: number;
}

// 11. daily_logs
export interface DailyLogRecord {
  id: string;
  user_id: string;
  date: string;
  summary_text: string;
  linked_task_ids?: string[] | null;
  // Which client this entry's work relates to, if any — single nullable id, matching every other
  // work-artifact table in this schema (tasks/briefs/campaigns), not an array. A day genuinely
  // spanning multiple clients is already handled today by writing multiple log rows.
  client_id?: string | null;
  created_at?: string;
}

// 11b. daily_log_attachments — same shape as TaskAttachmentRecord/BriefAttachmentRecord, one
// level up (daily log instead of task/brief). Bytes live in the private
// 'daily-log-attachments' Storage bucket at storage_path; this row is just the metadata index.
export interface DailyLogAttachmentRecord {
  id: string;
  daily_log_id: string;
  storage_path: string;
  filename: string;
  file_size: number;
  mime_type: string;
  uploaded_by: string;
  uploaded_at: string;
}

export interface KpiRecord {
  id: string;
  user_id?: string | null;
  team?: string | null;
  metric_name: string;
  target_value: number;
  current_value: number;
  period: string;
}

// 17. notifications
export interface NotificationRecord {
  id: string;
  user_id: string;
  title: string;
  message: string;
  // null = system-generated (no human sender to attribute it to) — see
  // notifications_insert_rls in the Phase 1 real-time migration.
  sender_id?: string | null;
  is_read: boolean;
  type: 'task_assigned' | 'task_updated' | 'task_overdue' | 'general';
  link_url?: string | null;
  created_at: string;
}

// 18. activities
export interface ActivityRecord {
  id: string;
  user_id: string; // The person who did the action
  action_type: 'create' | 'update' | 'delete' | 'complete' | 'status_change';
  target_type: 'task' | 'client' | 'campaign' | 'brief';
  target_id: string;
  target_name: string;
  details?: string | null;
  created_at: string;
}

// 19. chat_messages
export interface ChatMessageRecord {
  id: string;
  sender_id: string;
  receiver_id: string;
  content: string;
  is_read: boolean;
  reply_to_id?: string | null;
  attachment_url?: string | null;
  attachment_name?: string | null;
  attachment_type?: string | null;
  created_at: string;
}

export interface ChatConversationClearRecord {
  user_id: string;
  other_user_id: string;
  cleared_at: string;
}

// Minimal org-wide employee directory for MiniChat's colleague list, from the
// chat_directory() RPC — deliberately NOT the RLS-scoped UserRecord shape:
// messaging is unrestricted by design (any employee can message any employee),
// while everything else that reads `users` stays scoped by employee_visible().
export interface ChatDirectoryEntry {
  id: string;
  name: string;
  role: UserRole;
  last_seen_at?: string | null;
}

// Minimal org-wide employee directory for resolving a task's assigned_to id to a name across
// teams, from the task_directory() RPC — same reasoning as ChatDirectoryEntry above: name
// resolution for a cross-team task's assignee must not be limited by `users`' own
// employee_visible() RLS scoping.
export interface TaskDirectoryEntry {
  id: string;
  name: string;
  role: UserRole;
  team?: string | null;
}

// 12. extra_notes
export interface ExtraNoteRecord {
  id: string;
  user_id: string;
  date: string;
  note_text: string;
  category?: string | null;
  created_at?: string;
}

// 13. performance_reviews
export interface PerformanceReviewRecord {
  id: string;
  user_id: string;
  period: string;
  efficiency_score: number;
  strengths?: string | null;
  improvement_areas?: string | null;
  growth_recommendation?: string | null;
  reviewed_by: string;
  created_at?: string;
}

// 14. meetings
export interface MeetingRecord {
  id: string;
  client_id: string;
  am_agent_id: string;
  meeting_date: string;
  recording_url?: string | null;
  transcript_text?: string | null;
  ai_summary_text?: string | null;
  action_items?: Record<string, any> | Array<any> | null;
  created_at?: string;
}

// 15. kpi_scores
// NOTE: the performance-scoring feature (computation engine, generation UI, and every score/
// rating display) was removed from the app — see the commit that added this note. These types
// and the underlying kpi_scores table are kept as-is, unused by any current UI or calculation,
// solely to preserve historical rows already written; do not delete this table or these types
// as part of unrelated cleanup.
export type PerformancePeriodType = 'monthly' | 'quarterly';

// Shape of KpiScoreRecord.metrics (stored as JSONB — untyped at the DB
// layer, typed here for the app side). client_satisfaction and
// task_execution_quality stay null since no real data source for them was ever built — the
// overall score (when this was still computed) was derived only from the three indicators that
// do have real data, with weights renormalized across those three.
export interface KpiScoreMetrics {
  period_type: PerformancePeriodType;
  period_start: string;
  period_end: string;
  on_time_completion_rate: number | null; // 0-100, null = no completions in period
  capacity_utilization_score: number | null; // 0-100, null = untracked (capacity_limit 0)
  initiative_score: number | null; // 0-100, from extra_notes count
  client_satisfaction: null; // no data source yet
  task_execution_quality: null; // no data source yet
  weights: Record<'on_time_completion_rate' | 'capacity_utilization_score' | 'initiative_score', number>;
}

export interface KpiScoreRecord {
  id: string;
  user_id: string;
  period: string;
  metrics: KpiScoreMetrics;
  overall_score: number;
  suggested_status?: 'promotion' | 'raise' | 'development_plan' | 'stable' | string | null;
  reviewed_by?: string | null;
  created_at?: string;
}

// 16. client_comparisons
// Per-service-type indicator shapes for ClientComparisonRecord.metrics_current/metrics_previous
// (stored as JSONB — untyped at the DB layer, typed here for the app side). A client only
// carries the block(s) for the services in its package, so every block is optional. See
// src/lib/reportingEngine.ts for how each is aggregated.
export interface ComparisonMediaBuyingMetrics {
  spend: number;
  roas: number | null; // null when no campaigns had spend in the period (nothing to average)
  conversions: number;
  cpa: number | null; // null when conversions is 0 (undefined cost per acquisition)
}

// completed_tasks/on_time_rate are an operational delivery proxy from `tasks` where
// team === 'SEO' — not a true performance metric (no analytics/keyword-ranking table existed when
// this was written). organic_traffic/keywords_top10_count/backlinks_acquired are additive, from
// seo_insights' weekly manual entry (see 20261028000000_seo_insights.sql) — a real performance
// signal alongside the delivery one, not a replacement for it: one answers "did we do the work on
// time," the other "did it produce results."
export interface ComparisonSeoMetrics {
  completed_tasks: number;
  on_time_rate: number | null; // null when completed_tasks is 0
  organic_traffic?: number | null;
  keywords_top10_count?: number | null;
  backlinks_acquired?: number | null;
}

// social_insights.metrics is an untyped JSON blob per platform row with no guaranteed keys —
// every field here is defensively optional/nullable, pulled only when present in the source rows.
export interface ComparisonSocialMetrics {
  reach: number | null;
  engagement_rate: number | null;
  follower_growth: number | null;
}

export interface ClientComparisonMetrics {
  media_buying?: ComparisonMediaBuyingMetrics;
  seo?: ComparisonSeoMetrics;
  social_media?: ComparisonSocialMetrics;
}

// % change per indicator, current vs. previous period. null where either side is null/undefined
// (nothing meaningful to compare, e.g. no spend in either period).
export interface ClientComparisonDelta {
  media_buying?: Partial<Record<keyof ComparisonMediaBuyingMetrics, number | null>>;
  seo?: Partial<Record<keyof ComparisonSeoMetrics, number | null>>;
  social_media?: Partial<Record<keyof ComparisonSocialMetrics, number | null>>;
}

export interface ClientComparisonRecord {
  id: string;
  // Exactly one of client_id / agent_id is set (enforced by a DB check constraint):
  //  - client_id set, agent_id null: a single client's comparison (the original, unchanged shape).
  //  - agent_id set, client_id null: an aggregate pooled across an agent's resolved client set —
  //    either that agent's own "all my clients" report, or a team lead generating one for a
  //    specific direct report. See reportingEngine.ts's resolveClientsForSubject().
  client_id?: string | null;
  agent_id?: string | null;
  // Which clients actually got pooled into this row, recorded at generation time. Only set for
  // agent-scoped rows (client-scoped rows have exactly one client, already in client_id). Purely
  // for audit/drill-down display — RLS cannot re-verify this against current assignments (they
  // may have changed since generation), so it is not part of the access-control model.
  covered_client_ids?: string[] | null;
  // Explicit discriminant for which shape this row is, set directly at generation time (the
  // generator always knows which mode it's running) rather than inferred from period_previous:
  //  - 'comparison': the original shape — period_previous/metrics_previous/delta all populated.
  //  - 'period_summary': a single-period snapshot, no prior period to compare against —
  //    period_previous is null, metrics_previous/delta are {} (already valid: every field on
  //    those two types is optional), and ai_recommendations_text is null (no threshold rules run
  //    with nothing to compare).
  row_kind: 'comparison' | 'period_summary';
  period_current: string;
  // Null only for a 'period_summary' row.
  period_previous: string | null;
  metrics_current: ClientComparisonMetrics;
  metrics_previous: ClientComparisonMetrics;
  delta: ClientComparisonDelta;
  // Rule-generated summary + recommendation text (see reportingEngine.ts's threshold rules) —
  // deterministic, not a model call, despite the DB column's name.
  ai_recommendations_text?: string | null;
  created_at?: string;
}

export interface Database {
  public: {
    Tables: {
      users: { Row: UserRecord; Insert: Partial<UserRecord>; Update: Partial<UserRecord>; Relationships: any[] };
      clients: { Row: ClientRecord; Insert: Partial<ClientRecord>; Update: Partial<ClientRecord>; Relationships: any[] };
      briefs: { Row: BriefRecord; Insert: Partial<BriefRecord>; Update: Partial<BriefRecord>; Relationships: any[] };
      brief_revisions: { Row: BriefRevisionRecord; Insert: Partial<BriefRevisionRecord>; Update: Partial<BriefRevisionRecord>; Relationships: any[] };
      assignments: { Row: AssignmentRecord; Insert: Partial<AssignmentRecord>; Update: Partial<AssignmentRecord>; Relationships: any[] };
      tasks: { Row: TaskRecord; Insert: Partial<TaskRecord>; Update: Partial<TaskRecord>; Relationships: any[] };
      task_assignees: { Row: TaskAssigneeRecord; Insert: Partial<TaskAssigneeRecord>; Update: Partial<TaskAssigneeRecord>; Relationships: any[] };
      task_comments: { Row: TaskCommentRecord; Insert: Partial<TaskCommentRecord>; Update: Partial<TaskCommentRecord>; Relationships: any[] };
      task_attachments: { Row: TaskAttachmentRecord; Insert: Partial<TaskAttachmentRecord>; Update: Partial<TaskAttachmentRecord>; Relationships: any[] };
      campaigns: { Row: CampaignRecord; Insert: Partial<CampaignRecord>; Update: Partial<CampaignRecord>; Relationships: any[] };
      social_insights: { Row: SocialInsightRecord; Insert: Partial<SocialInsightRecord>; Update: Partial<SocialInsightRecord>; Relationships: any[] };
      seo_insights: { Row: SeoInsightRecord; Insert: Partial<SeoInsightRecord>; Update: Partial<SeoInsightRecord>; Relationships: any[] };
      reports: { Row: ReportRecord; Insert: Partial<ReportRecord>; Update: Partial<ReportRecord>; Relationships: any[] };
      report_content_versions: { Row: ReportContentVersionRecord; Insert: Partial<ReportContentVersionRecord>; Update: Partial<ReportContentVersionRecord>; Relationships: any[] };
      report_source_items: { Row: ReportSourceItemRecord; Insert: Partial<ReportSourceItemRecord>; Update: Partial<ReportSourceItemRecord>; Relationships: any[] };
      report_ai_suggestions: { Row: ReportAiSuggestionRecord; Insert: Partial<ReportAiSuggestionRecord>; Update: Partial<ReportAiSuggestionRecord>; Relationships: any[] };
      report_audit_events: { Row: ReportAuditEventRecord; Insert: Partial<ReportAuditEventRecord>; Update: Partial<ReportAuditEventRecord>; Relationships: any[] };
      capacity_logs: { Row: CapacityLogRecord; Insert: Partial<CapacityLogRecord>; Update: Partial<CapacityLogRecord>; Relationships: any[] };
      daily_logs: { Row: DailyLogRecord; Insert: Partial<DailyLogRecord>; Update: Partial<DailyLogRecord>; Relationships: any[] };
      daily_log_attachments: { Row: DailyLogAttachmentRecord; Insert: Partial<DailyLogAttachmentRecord>; Update: Partial<DailyLogAttachmentRecord>; Relationships: any[] };
      extra_notes: { Row: ExtraNoteRecord; Insert: Partial<ExtraNoteRecord>; Update: Partial<ExtraNoteRecord>; Relationships: any[] };
      performance_reviews: { Row: PerformanceReviewRecord; Insert: Partial<PerformanceReviewRecord>; Update: Partial<PerformanceReviewRecord>; Relationships: any[] };
      meetings: { Row: MeetingRecord; Insert: Partial<MeetingRecord>; Update: Partial<MeetingRecord>; Relationships: any[] };
      kpi_scores: { Row: KpiScoreRecord; Insert: Partial<KpiScoreRecord>; Update: Partial<KpiScoreRecord>; Relationships: any[] };
      client_comparisons: { Row: ClientComparisonRecord; Insert: Partial<ClientComparisonRecord>; Update: Partial<ClientComparisonRecord>; Relationships: any[] };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      [_ in never]: never;
    };
    Enums: {
      [_ in never]: never;
    };
  };
}
