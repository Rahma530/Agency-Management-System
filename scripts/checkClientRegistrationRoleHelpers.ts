/**
 * Static scan (same pattern as checkNotificationUsersLoadedGuard.ts -- App.tsx can't be imported
 * directly by a plain tsx/node script, since its top level reads import.meta.env, a Vite-only
 * global) for the isAmRole()/isManagementRole() consolidation: these were extracted from
 * handleRegisterClient/handleBulkAddClient, which previously each re-typed the exact same two
 * role-check expressions independently (confirmed via a full-codebase duplication audit).
 *
 * Asserts:
 *   1. isAmRole()/isManagementRole() are defined exactly once each, with the original, unchanged
 *      boolean expressions (am_team_lead/am_agent; executive/head_of_technical/am_team_lead).
 *   2. Both handleRegisterClient and handleBulkAddClient now call these two helpers instead of
 *      re-typing the role comparisons inline -- i.e. the duplication is actually gone, not just
 *      that a correct helper exists unused alongside untouched copies.
 *   3. The ClientRegistrationModal/BulkClientUploadModal user-roster gate (previously duplicated
 *      verbatim at two JSX call sites) now reads from the single shared
 *      canSeeUserRosterForClientForms variable at both sites, computed once with the original
 *      condition.
 *
 * Run via `npm run lint` (chained after tsc --noEmit) or directly:
 * `npx tsx scripts/checkClientRegistrationRoleHelpers.ts`.
 */
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP_TSX = join(ROOT, 'src', 'App.tsx');
const source = readFileSync(APP_TSX, 'utf8');

function countOccurrences(text: string, pattern: RegExp): number {
  return (text.match(pattern) || []).length;
}

let failed = false;
function check(condition: boolean, label: string) {
  if (!condition) {
    console.error(`FAIL: ${label}`);
    failed = true;
  }
}

// 1. The two helpers exist, exactly once each, with the original expressions intact.
check(
  countOccurrences(source, /function isAmRole\(role: UserRole\): boolean \{\s*return role === 'am_team_lead' \|\| role === 'am_agent';\s*\}/g) === 1,
  "isAmRole() defined exactly once with its original expression (role === 'am_team_lead' || role === 'am_agent')"
);
check(
  countOccurrences(
    source,
    /function isManagementRole\(role: UserRole\): boolean \{\s*return role === 'executive' \|\| role === 'head_of_technical' \|\| role === 'am_team_lead';\s*\}/g
  ) === 1,
  "isManagementRole() defined exactly once with its original expression (executive || head_of_technical || am_team_lead)"
);

// 2. Both call sites now use the helpers -- and the old inline duplicated expressions are gone
// from those two assignment sites (a leftover old expression anywhere else, e.g. inside the
// helpers' own definitions matched above, is fine and expected).
check(
  countOccurrences(source, /const isAmRegistration = isAmRole\(currentUser\.role\);/g) === 1,
  'handleRegisterClient calls isAmRole(currentUser.role) for isAmRegistration'
);
check(
  countOccurrences(source, /const isManagementRegistration = isManagementRole\(currentUser\.role\);/g) === 1,
  'handleRegisterClient calls isManagementRole(currentUser.role) for isManagementRegistration'
);
check(
  countOccurrences(source, /const isAmUpload = isAmRole\(currentUser\.role\);/g) === 1,
  'handleBulkAddClient (bulk upload) calls isAmRole(currentUser.role) for isAmUpload'
);
check(
  countOccurrences(source, /const isManagementUpload = isManagementRole\(currentUser\.role\);/g) === 1,
  'handleBulkAddClient (bulk upload) calls isManagementRole(currentUser.role) for isManagementUpload'
);
check(
  countOccurrences(
    source,
    /const isAmRegistration = currentUser\.role === 'am_team_lead' \|\| currentUser\.role === 'am_agent';/g
  ) === 0,
  'no leftover old inline isAmRegistration expression remains'
);
check(
  countOccurrences(
    source,
    /const isAmUpload = currentUser\.role === 'am_team_lead' \|\| currentUser\.role === 'am_agent';/g
  ) === 0,
  'no leftover old inline isAmUpload expression remains'
);

// 3. The shared user-roster gate: computed once, used at both JSX call sites, old duplicated
// inline condition gone from both.
check(
  countOccurrences(
    source,
    /const canSeeUserRosterForClientForms = currentUser\.role === 'sales' \|\| currentUser\.role === 'am_agent' \|\| usersLoadedFromSupabase;/g
  ) === 1,
  'canSeeUserRosterForClientForms computed exactly once with the original condition'
);
check(
  countOccurrences(source, /amTeamLeaders=\{canSeeUserRosterForClientForms/g) === 1,
  'ClientRegistrationModal reads amTeamLeaders from the shared gate'
);
check(
  countOccurrences(source, /users=\{canSeeUserRosterForClientForms \? users : \[\]\}/g) === 1,
  'BulkClientUploadModal reads users from the shared gate'
);
check(
  countOccurrences(
    source,
    /\(currentUser\.role === 'sales' \|\| currentUser\.role === 'am_agent' \|\| usersLoadedFromSupabase\)\s*\n\s*\? users\.filter/g
  ) === 0,
  'no leftover old inline amTeamLeaders gate expression remains'
);

if (failed) process.exit(1);
console.log(
  'OK: isAmRole()/isManagementRole()/canSeeUserRosterForClientForms are each defined exactly once with their original expressions, and both handleRegisterClient/handleBulkAddClient plus both JSX call sites use the shared helpers/variable instead of re-typing the checks.'
);
