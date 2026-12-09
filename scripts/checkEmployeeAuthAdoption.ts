/**
 * READ-ONLY reporting tool — answers one question: is it safe yet to permanently disable
 * Employee Impersonation (VITE_ENABLE_EMPLOYEE_IMPERSONATION)?
 *
 * Impersonation (src/components/EmployeeImpersonation.tsx,
 * supabase/functions/employee-impersonation) exists only as a temporary bridge for the
 * password-migration transition: it is meant to be switched off for good once every employee is
 * actually signing in with their own real password, not left on indefinitely. There was no
 * existing way to see how close that is without opening the Supabase dashboard and reasoning
 * about two different columns by hand — this script does that reasoning once, consistently, any
 * time it's run.
 *
 * WHAT IT CHECKS (two signals from public.users, no auth.users/Admin API call needed)
 * ------------------------------------------------------------------------------------
 * - auth_id is null       -> genuinely pending: no Supabase Auth account exists yet at all
 *                            (never provisioned via "Add Employee" + provisionAuthUsers.ts /
 *                            employee-invitation).
 * - last_seen_at is null  -> an Auth account exists, but this employee has never actually been
 *                            seen using the app under their own session. last_seen_at is ONLY
 *                            ever written by the touch_last_seen() RPC heartbeat
 *                            (20261030200000_touch_last_seen_rpc.sql), fired every ~3 minutes from
 *                            a real, already-authenticated App.tsx session (see its own comments)
 *                            — so null here is strong evidence this person has not completed
 *                            their own password setup and signed in, whatever their auth_id says.
 *
 * Anyone in either bucket is a plausible reason someone still reaches for Impersonation. Once both
 * buckets are empty, Impersonation has no one left to help — that is the signal to turn
 * VITE_ENABLE_EMPLOYEE_IMPERSONATION off for good (and, eventually, remove the feature).
 *
 * This performs SELECT only — it never writes to public.users, never touches Supabase Auth, and
 * never provisions or invites anyone. Safe to re-run any time, as often as wanted.
 *
 * Run with: `npx tsx scripts/checkEmployeeAuthAdoption.ts`
 * Requires SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY — same env vars as
 * scripts/provisionAuthUsers.ts, set for this run only, never written to disk.
 */

import { createClient } from '@supabase/supabase-js';
import { UserRecord } from '../src/types/database';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error(
    'Missing SUPABASE_URL (or VITE_SUPABASE_URL) and/or SUPABASE_SERVICE_ROLE_KEY.\n' +
      'Set these for this run only (same as scripts/provisionAuthUsers.ts), never written to disk.'
  );
  process.exit(1);
}

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function main() {
  const { data, error } = await supabaseAdmin
    .from('users')
    .select('id, name, email, role, auth_id, last_seen_at, deactivated_at')
    .order('name', { ascending: true });

  if (error) {
    console.error('Unable to query public.users:', error.message);
    process.exit(1);
  }

  const users = (data || []) as (UserRecord & { deactivated_at?: string | null })[];
  const active = users.filter((u) => !u.deactivated_at);

  const neverInvited = active.filter((u) => !u.auth_id);
  const invitedNeverSeen = active.filter((u) => u.auth_id && !u.last_seen_at);
  const adopted = active.filter((u) => u.auth_id && u.last_seen_at);

  console.log(`Active employees: ${active.length} (${users.length - active.length} deactivated, excluded)\n`);

  if (neverInvited.length > 0) {
    console.log(`Never invited (no Auth account yet) — ${neverInvited.length}:`);
    console.table(neverInvited.map((u) => ({ name: u.name, email: u.email || '(none)', role: u.role })));
    console.log('Fix: npm run provision-auth-users, or "Send Invitation" in Employee Admin Hub.\n');
  }

  if (invitedNeverSeen.length > 0) {
    console.log(`Invited, but never signed in under their own account — ${invitedNeverSeen.length}:`);
    console.table(invitedNeverSeen.map((u) => ({ name: u.name, email: u.email || '(none)', role: u.role })));
    console.log('Fix: resend their recovery link and confirm they actually complete it.\n');
  }

  console.log(`Fully adopted (signed in at least once under their own account): ${adopted.length} / ${active.length}\n`);

  const stillDependent = neverInvited.length + invitedNeverSeen.length;
  if (stillDependent === 0) {
    console.log(
      '=> No active employee still depends on Impersonation or an unset password. ' +
        'Safe to turn VITE_ENABLE_EMPLOYEE_IMPERSONATION off for good (and plan removing the feature).'
    );
  } else {
    console.log(
      `=> ${stillDependent} active employee(s) still have no confirmed real password of their own. ` +
        'Keep Impersonation enabled until the two lists above are both empty.'
    );
    process.exitCode = 1;
  }
}

main();
