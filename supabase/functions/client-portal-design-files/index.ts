// Client Portal — "Graphic Design" tab. Returns a short-lived signed URL for every design file
// (daily_log_attachments) logged for one client under the Creative & Design / Video Production
// department, for either Client Portal access path:
//   - the no-login slug link (20270214000000_client_portal_slug_access.sql) -- body: { slug }
//   - the authenticated email/password session (20260913100000_client_portal.sql) -- Authorization
//     bearer token, resolved to a client via client_portal_users.auth_id, same as portal_client_id()
//
// Why this needs an Edge Function at all, and can't just be another portal_get_*_by_slug SQL
// RPC: the actual files live in Supabase Storage's private 'daily-log-attachments' bucket, and
// its storage.objects RLS policies (20261222100000_daily_log_attachments.sql) are `to
// authenticated` only -- the slug path is `anon`, with zero grant on that bucket, by design (no
// Auth session at all). A signed URL is also not something SQL can produce on its own; it has to
// come from the Storage API, which here is reached with the service-role key, used only
// server-side, never in React -- same pattern as every other Edge Function in this project.
//
// Department resolution mirrors portal_get_daily_work[_by_slug] exactly (task's own team, falling
// back to the logging employee's team, both resolved through department_member_teams): there is
// no separate SQL function to call for this (those two already bake the join into their own
// query), so it is duplicated here deliberately rather than introducing a third copy inside SQL
// just to share it with an Edge Function that cannot call a STABLE function returning a cursor
// anyway. Kept in sync by convention, flagged in both places.
//
// Deploy with JWT verification enabled.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('CLIENT_PORTAL_DESIGN_FILES_ENABLED') === 'true';

const supportedOrigins = new Set([
  'http://localhost:3000',
  'https://agency-management-system-alpha.vercel.app',
  'https://kms.kesraa.com',
]);
const allowedOrigins = new Set((Deno.env.get('CLIENT_PORTAL_DESIGN_FILES_ALLOWED_ORIGIN') || 'http://localhost:3000')
  .split(',').map((origin) => origin.trim()).filter((origin) => supportedOrigins.has(origin)));

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

const SIGNED_URL_TTL_SECONDS = 600; // matches SIGNED_URL_TTL_SECONDS used elsewhere in the app

// Only these two team_values resolve to the 'creative_design' department (see
// 20261101400000_custom_roles_departments_foundation.sql) -- the tab is scoped to that
// department, not to every attachment a client's logs happen to carry.
const DESIGN_TEAMS = new Set(['Creative & Design', 'Video Production']);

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
  if (origin && !allowedOrigins.has(origin)) return response({ error: 'Origin not allowed.' }, 403);
  if (req.method === 'OPTIONS') return response({ ok: true });
  if (req.method !== 'POST') return response({ error: 'Method not allowed.' }, 405);
  if (!enabled || !supabaseUrl || !anonKey || !serviceKey) return response({ error: 'Client Portal design files are disabled.' }, 503);

  let input: { slug?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  let clientId: string | null = null;
  const slug = (input?.slug || '').trim();
  if (slug) {
    const { data: client } = await admin.from('clients').select('id').eq('portal_slug', slug).maybeSingle();
    clientId = client?.id ?? null;
  } else {
    const bearer = req.headers.get('Authorization') || '';
    if (!bearer.startsWith('Bearer ')) return response({ error: 'Authentication required.' }, 401);
    const callerClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
    const { data: { user: caller }, error: callerError } = await callerClient.auth.getUser(bearer.slice(7));
    if (callerError || !caller) return response({ error: 'Authentication required.' }, 401);
    const { data: portalUser } = await admin.from('client_portal_users').select('client_id').eq('auth_id', caller.id).maybeSingle();
    clientId = portalUser?.client_id ?? null;
  }
  if (!clientId) return response({ files: [] });

  const { data: logs, error: logsError } = await admin.from('daily_logs')
    .select('id, date, user_id, linked_task_ids')
    .eq('client_id', clientId);
  if (logsError) return response({ error: 'Could not look up work logs.' }, 500);
  if (!logs || logs.length === 0) return response({ files: [] });

  const userIds = [...new Set(logs.map((l) => l.user_id).filter(Boolean))];
  const taskIds = [...new Set(logs.flatMap((l) => (l.linked_task_ids as string[] | null) || []))];

  const [{ data: users }, { data: tasks }] = await Promise.all([
    userIds.length ? admin.from('users').select('id, team').in('id', userIds) : Promise.resolve({ data: [] as { id: string; team: string | null }[] }),
    taskIds.length ? admin.from('tasks').select('id, team').in('id', taskIds) : Promise.resolve({ data: [] as { id: string; team: string | null }[] }),
  ]);
  const userTeam = new Map((users || []).map((u) => [u.id, u.team]));
  const taskTeam = new Map((tasks || []).map((t) => [t.id, t.team]));

  // Same resolution order as portal_get_daily_work[_by_slug]: the first linked task's team wins,
  // falling back to the logging employee's own team.
  const designLogIds = logs.filter((l) => {
    const firstTaskId = ((l.linked_task_ids as string[] | null) || [])[0];
    const team = (firstTaskId && taskTeam.get(firstTaskId)) || userTeam.get(l.user_id) || null;
    return team && DESIGN_TEAMS.has(team);
  }).map((l) => l.id);
  if (designLogIds.length === 0) return response({ files: [] });

  const logDate = new Map(logs.map((l) => [l.id, l.date]));

  const { data: attachments, error: attachmentsError } = await admin.from('daily_log_attachments')
    .select('id, daily_log_id, storage_path, filename, mime_type, uploaded_at')
    .in('daily_log_id', designLogIds)
    .order('uploaded_at', { ascending: false });
  if (attachmentsError) return response({ error: 'Could not look up design files.' }, 500);
  if (!attachments || attachments.length === 0) return response({ files: [] });

  const files = await Promise.all(attachments.map(async (a) => {
    const { data: signed } = await admin.storage.from('daily-log-attachments')
      .createSignedUrl(a.storage_path, SIGNED_URL_TTL_SECONDS);
    return {
      id: a.id,
      filename: a.filename,
      mimeType: a.mime_type,
      uploadedAt: a.uploaded_at,
      workDate: logDate.get(a.daily_log_id) ?? null,
      signedUrl: signed?.signedUrl ?? null,
    };
  }));

  return response({ files: files.filter((f) => f.signedUrl) });
});
