// Admin-side "Remove Portal Login" action for ClientDashboard's Client Portal Access card
// (src/components/ClientDashboard.tsx). This exists only because deleting a claimed
// client_portal_users row is not something the browser client can safely do on its own:
//   - When the login is still Pending (auth_id null), a plain table delete would be enough and
//     could in principle go through RLS — but there is no delete policy on client_portal_users
//     at all today (20260913100000_client_portal.sql only ever added select/insert/update), and
//     adding one just for this narrow admin action isn't worth the extra attack surface when this
//     function already has to exist for the Active case below.
//   - When the login is Active (auth_id set), the row's matching auth.users account also has to
//     go, or the email stays permanently unusable (idx_client_portal_users_email is a unique
//     index on lower(email)) even after the client_portal_users row itself is deleted — and
//     deleting an Auth account requires the Admin API (admin.auth.admin.deleteUser), which needs
//     the service-role key. Same reasoning as employee-invitation/test-identity-service: the
//     service-role key is used only here, never in React.
//
// One action, 'remove', by clientId (not portalUserId — the caller only ever has the client's id
// handy, and client_portal_users has no unique constraint on client_id so this deletes every
// matching row for that client, not just one, in case more than one ever existed). Idempotent:
// removing a client with no portal login is a no-op success, not an error.
//
// Permission: exactly canEditAM's role set in ClientDashboard.tsx (executive, head_of_technical,
// am_team_lead) — the same audience the "Create Portal Login" / "Remove Portal Login" buttons are
// gated to in the UI. Deliberately NOT extended to am_agent (the insert RLS policy's role set is
// slightly wider, allowing the client's own assigned am_agent too) and deliberately NOT extended
// to ai_engineer (see ClientDashboard.tsx's "ai_engineer was dropped from this bridge at the
// owner's explicit request" comment on the de-privileging pass) — keep this in sync with
// canEditAM if that ever changes.
//
// Deploy with JWT verification enabled. The service-role key is used only here, never in React.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('CLIENT_PORTAL_LOGIN_REMOVAL_ENABLED') === 'true';
const supportedOrigins = new Set([
  'http://localhost:3000',
  'https://agency-management-system-alpha.vercel.app',
  'https://kms.kesraa.com',
]);
const allowedOrigins = new Set((Deno.env.get('CLIENT_PORTAL_LOGIN_REMOVAL_ALLOWED_ORIGIN') || 'http://localhost:3000')
  .split(',').map((origin) => origin.trim()).filter((origin) => supportedOrigins.has(origin)));

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const response = (body: Record<string, unknown>, status = 200): Response => new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      ...(origin && allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
  if (origin && !allowedOrigins.has(origin)) {
    return response({ error: 'Origin not allowed.' }, 403);
  }
  if (req.method === 'OPTIONS') return response({ ok: true });
  if (req.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);
  if (!enabled || !supabaseUrl || !anonKey || !serviceKey) {
    return response({ error: 'Client portal login removal is disabled.' }, 503);
  }

  const bearer = req.headers.get('Authorization') || '';
  if (!bearer.startsWith('Bearer ')) return response({ error: 'Authentication required.' }, 401);
  const callerClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const { data: { user: caller }, error: callerError } = await callerClient.auth.getUser(bearer.slice(7));
  if (callerError || !caller) return response({ error: 'Authentication required.' }, 401);

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // canEditAM's exact role set (src/components/ClientDashboard.tsx) — kept as a literal list
  // here, not imported from src/: this function is deployed independently of the app bundle,
  // same as every other Edge Function in this repo.
  const { data: actor, error: actorError } = await admin.from('users')
    .select('id, role, deactivated_at').eq('auth_id', caller.id).maybeSingle();
  if (actorError || !actor || actor.deactivated_at
    || !['executive', 'head_of_technical', 'am_team_lead'].includes(actor.role)) {
    return response({ error: 'Only active Executive, Head of Technical, or AM Team Lead users may remove a portal login.' }, 403);
  }

  let input: { clientId?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }
  if (!input || typeof input !== 'object' || typeof input.clientId !== 'string'
    || !input.clientId || input.clientId.length > 150) {
    return response({ error: 'Invalid request.' }, 400);
  }

  const { data: client, error: clientError } = await admin.from('clients')
    .select('id').eq('id', input.clientId).maybeSingle();
  if (clientError || !client) return response({ error: 'Client not found.' }, 404);

  const { data: portalUsers, error: portalUsersError } = await admin.from('client_portal_users')
    .select('id, auth_id').eq('client_id', input.clientId);
  if (portalUsersError) return response({ error: 'Could not look up this client\'s portal login.' }, 500);
  if (!portalUsers || portalUsers.length === 0) {
    return response({ removed: 0 });
  }

  try {
    for (const row of portalUsers) {
      if (row.auth_id) {
        // "User not found" (already gone — e.g. a previous attempt deleted the Auth account but
        // failed before the table row) is not a reason to abort; every other error is.
        const { error: deleteAuthError } = await admin.auth.admin.deleteUser(row.auth_id);
        if (deleteAuthError && !/not.*found/i.test(deleteAuthError.message || '')) {
          throw deleteAuthError;
        }
      }
    }
    const { error: deleteRowsError } = await admin.from('client_portal_users')
      .delete().eq('client_id', input.clientId);
    if (deleteRowsError) throw deleteRowsError;

    return response({ removed: portalUsers.length });
  } catch (err) {
    console.error('client-portal-login-remove error:', err);
    return response({ error: 'Could not remove the portal login.' }, 500);
  }
});
