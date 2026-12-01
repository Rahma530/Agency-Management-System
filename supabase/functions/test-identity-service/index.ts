// Testing Portal (simplified flow) — Phase 2: creates a synthetic test identity + minimal
// synthetic data on request, returns one direct sign-in link to it, and tears that same identity
// and its data down again on close. See supabase/migrations/20270201000000_test_identity_
// foundation.sql for the schema/RLS half of this (is_test / is_test_identity columns,
// app_user_is_test_identity(), the restrictive policies, and the per-function guards) — this
// function is useless without that migration applied first.
//
// Deliberately NOT a reuse of employee-impersonation's verifyOtp-in-the-same-tab approach: that
// flow swaps the *admin's own* open browser session in place, which only works because the admin
// is already signed in in that same tab. A test link is meant to be opened fresh, by anyone it's
// handed to, in any browser — so this follows scripts/provisionAuthUsers.ts's / employee-
// invitation's pattern instead: admin.auth.admin.generateLink()'s `action_link` is a real,
// standalone, clickable URL that Supabase's own hosted verify endpoint consumes, then redirects
// into the app with a real session already established — no new frontend route or page needed,
// the Supabase JS client already detects and consumes a session from the URL on load (same
// mechanism that already makes password-recovery and invitation links work in this app today).
//
// Two actions:
//   'create' — ai_engineer / head_of_technical only. For a built-in staff role: creates a
//               synthetic Auth user + public.users row (is_test_identity = true, role = the
//               requested role) and one synthetic client + one synthetic task (is_test = true)
//               so that role actually has something to act on, then returns a sign-in link
//               (admin.auth.admin.generateLink()). For targetRole 'client' (the Client Portal,
//               added alongside the slug-link access path — see 20270214000000_client_portal_
//               slug_access.sql): creates only a synthetic clients row (is_test = true) with a
//               portal_slug set directly — no Auth account, no public.users row, no magic link,
//               matching how a real client's "Portal Link" works. Either way, logs one
//               public.test_sessions row and returns { sessionId, testLink, expiresAt }.
//   'close'  — the original requester, or executive/head_of_technical/ai_engineer. Deletes
//               whatever the session created (task/client/user/Auth account, in FK-safe order —
//               a 'client' session simply has no user/task to delete), and marks the
//               test_sessions row closed. Idempotent: closing an already-closed session is a
//               no-op success, not an error.
//   'sweep'  — service-role only (called by a once-daily scheduled invocation, not from the
//               browser): closes every session whose expires_at has passed and was never
//               manually closed. Safety net only — see the migration's comment on expires_at.
//
// Scope, matching the migration: built-in roles only (the 19 fixed UserRole values) plus the
// special-cased 'client' target above. Custom roles (public.custom_roles / departments) are a
// separate, newer system this pass does not touch — requesting one is rejected with a clear
// message rather than silently mishandled.
//
// Deploy with JWT verification enabled. The service-role key is used only here, never in React.
import { createClient } from 'npm:@supabase/supabase-js@2.114.0';

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const enabled = Deno.env.get('TEST_IDENTITY_SERVICE_ENABLED') === 'true';
const sweepSecret = Deno.env.get('TEST_IDENTITY_SWEEP_SECRET') || '';

const supportedOrigins = new Set([
  'http://localhost:3000',
  'https://agency-management-system-alpha.vercel.app',
  'https://kms.kesraa.com',
]);
const allowedOrigins = new Set((Deno.env.get('TEST_IDENTITY_SERVICE_ALLOWED_ORIGIN') || 'http://localhost:3000')
  .split(',').map((origin) => origin.trim()).filter((origin) => supportedOrigins.has(origin)));
const getRedirectUrl = (): string => {
  const value = (Deno.env.get('TEST_IDENTITY_REDIRECT_URL') || '').trim();
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash
      || !supportedOrigins.has(url.origin)) {
      return '';
    }
    return url.origin;
  } catch {
    return '';
  }
};
const redirectUrl = getRedirectUrl();

const cors = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
};

// The 19 built-in UserRole values — kept literally in sync with users_role_valid_guard()
// (supabase/migrations/20261101500000_users_role_validation_trigger.sql), minus custom roles,
// which this pass deliberately does not support yet (see header comment).
const BUILT_IN_ROLES = new Set([
  'executive', 'head_of_technical', 'sales', 'am_team_lead', 'am_agent',
  'media_buying_team_lead', 'media_buying_agent', 'seo_team_lead', 'seo_agent',
  'seo_content_agent', 'seo_backlink_agent', 'store_manager', 'programming_agent',
  'social_media_team_lead', 'social_media_agent', 'graphic_designer', 'video_editor',
  'ai_engineer', 'marketing_manager',
]);

// Matches src/data/roles.ts's AGENCY_ROLES[*].team exactly, so a synthetic identity's `team`
// behaves the same way a real employee's would for any team-scoped visibility rule.
const ROLE_TEAM: Record<string, string> = {
  executive: 'Executive',
  head_of_technical: 'Technical',
  sales: 'Sales',
  am_team_lead: 'Account Management',
  am_agent: 'Account Management',
  media_buying_team_lead: 'Media Buying',
  media_buying_agent: 'Media Buying',
  seo_team_lead: 'SEO',
  seo_agent: 'SEO',
  store_manager: 'SEO',
  seo_content_agent: 'SEO',
  seo_backlink_agent: 'SEO',
  programming_agent: 'Programming',
  social_media_team_lead: 'Social Media',
  social_media_agent: 'Social Media',
  graphic_designer: 'Creative & Design',
  video_editor: 'Video Production',
  ai_engineer: 'AI Engineering',
  marketing_manager: 'Marketing',
};

const randomDiscardedPassword = () => crypto.randomUUID() + crypto.randomUUID();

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
  if (!enabled || !supabaseUrl || !anonKey || !serviceKey) return response({ error: 'Test identity service is disabled.' }, 503);

  let input: { action?: string; targetRole?: string; description?: string; sessionId?: string };
  try { input = await req.json(); } catch { return response({ error: 'Invalid request.' }, 400); }
  if (!input || typeof input !== 'object') return response({ error: 'Invalid request.' }, 400);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // --- 'sweep' is the only action with no human caller — authenticated by a shared secret
  // header instead of a Bearer user token, meant to be invoked by a once-daily scheduled trigger.
  //
  // FIXED (2026-12-01, found via net._http_response.error_msg on a real sweep: "Timeout of 5000ms
  // reached" with timed_out = true): this used to await closeSession() one session at a time in a
  // plain for-loop. Each closeSession() is several sequential round-trips (an Auth admin delete, a
  // cleanup_test_identity_session() RPC that itself walks pg_constraint across the whole schema,
  // and a test_sessions update) — fine for one session, but with several backlogged sessions
  // (every requester who forgot to close, accumulating day over day) the sequential total
  // regularly exceeded the sweep cron's own 5s pg_net timeout (see
  // 20270216000000_test_identity_sweep_timeout.sql, which also raises that timeout as a second,
  // independent layer of defense). Worse, a caller-side timeout here does NOT necessarily stop
  // this function from still running server-side, but it also gives no confirmation any of it
  // finished — so a slow sweep just silently failed to report success, the backlog never shrank,
  // and the NEXT day's sweep had even more sessions to get through, making the timeout more
  // likely each time. Running every session's close independently in parallel (Promise.all, not
  // one at a time) means the total wall-clock time is roughly the SLOWEST single session, not the
  // sum of all of them — each session's own close touches only its own distinct synthetic
  // user/client/task rows, so there is no shared state between them to race on.
  if (input.action === 'sweep') {
    if (!sweepSecret || req.headers.get('X-Sweep-Secret') !== sweepSecret) {
      return response({ error: 'Not authorized.' }, 401);
    }
    const { data: expired, error: expiredError } = await admin.from('test_sessions')
      .select('id').is('closed_at', null).lt('expires_at', new Date().toISOString());
    if (expiredError) return response({ error: 'Could not look up expired sessions.' }, 500);
    const results = await Promise.all(
      (expired || []).map(async (row) => ({ sessionId: row.id, ok: await closeSession(admin, row.id) }))
    );
    return response({ swept: results.length, results });
  }

  // --- Every other action requires a real signed-in caller.
  const bearer = req.headers.get('Authorization') || '';
  if (!bearer.startsWith('Bearer ')) return response({ error: 'Authentication required.' }, 401);
  const callerClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false } });
  const { data: { user: caller }, error: callerError } = await callerClient.auth.getUser(bearer.slice(7));
  if (callerError || !caller) return response({ error: 'Authentication required.' }, 401);

  const { data: requester, error: requesterError } = await admin.from('users')
    .select('id, role, deactivated_at').eq('auth_id', caller.id).maybeSingle();
  if (requesterError || !requester || requester.deactivated_at) {
    return response({ error: 'Authentication required.' }, 401);
  }

  if (input.action === 'create') {
    if (!['ai_engineer', 'head_of_technical'].includes(requester.role)) {
      return response({ error: 'Only AI Engineer or Head of Technical may create a test identity.' }, 403);
    }
    if (!redirectUrl) return response({ error: 'Test identity redirect URL is not configured.' }, 503);

    const targetRole = (input.targetRole || '').trim();
    if (!targetRole) return response({ error: 'targetRole is required.' }, 400);

    // Optional — test_sessions.description stays NOT NULL (no migration needed for this), so an
    // omitted/blank description is replaced with an auto-generated placeholder rather than
    // relaxing the column. The field is for the audit log only, never read by any guard/check.
    const trimmedDescription = (input.description || '').trim().slice(0, 500);
    const description = trimmedDescription || `Test session — ${targetRole} — ${new Date().toISOString()}`;

    // 'client' is not a public.users role at all — it is the Client Portal, which (since
    // 20270214000000_client_portal_slug_access.sql) needs no Supabase Auth account to test: a
    // synthetic clients row with a portal_slug set IS a working test session, same bearer-token
    // model as the real "Portal Link" feature uses. No Auth account, no magic link.
    //
    // Unlike the staff-role branch below, this also seeds enough sample data (daily work across
    // three departments/days, one performance comparison, one filed report) that the portal
    // isn't just empty states — otherwise there is nothing to actually look at. One synthetic
    // staff row is still created (no auth_id — it never signs in, it only exists to satisfy
    // daily_logs/tasks/reports' NOT NULL author columns); everything it authors is cleaned up by
    // the exact same cleanup_test_identity_session() call every other role already uses, which
    // deletes by client_id/user_id ownership, not by an is_test flag — client_comparisons has no
    // is_test column at all, and is still caught this way.
    if (targetRole === 'client') {
      const shortId = crypto.randomUUID().replace(/-/g, '');
      const syntheticClientId = `test-clt-${shortId}`;
      const syntheticUserId = `test-usr-${shortId}`;
      // Same 32-hex-char shape portal_rotate_slug() generates — this writes the column directly
      // (via the service-role client, which bypasses RLS) rather than calling that RPC, since
      // portal_rotate_slug() is granted to `authenticated` only and checks app_user_role() off
      // auth.uid() — neither of which a service-role call from here has.
      const slug = crypto.randomUUID().replace(/-/g, '');
      const today = new Date().toISOString().slice(0, 10);
      const label = `Test Identity — client (${today})`;

      const { error: clientInsertError } = await admin.from('clients').insert({
        id: syntheticClientId,
        name: label,
        status: 'active',
        is_test: true,
        portal_slug: slug,
        services: ['seo', 'social_media', 'media_buying'],
      });
      if (clientInsertError) {
        return response({ error: `Could not create synthetic test data: ${clientInsertError.message}` }, 500);
      }

      // No auth_id — same "pending employee" shape public.users already allows — this row is
      // only ever referenced by foreign keys below, never signed in.
      const { error: userInsertError } = await admin.from('users').insert({
        id: syntheticUserId,
        name: label,
        role: 'am_agent',
        team: 'Account Management',
        is_test_identity: true,
      });
      if (userInsertError) {
        await admin.from('clients').delete().eq('id', syntheticClientId);
        return response({ error: `Could not create synthetic test data: ${userInsertError.message}` }, 500);
      }

      // Three sample tasks, one per department actually shown in the portal's Daily Work feed —
      // task.team (not the single synthetic user's team) is what portal_get_daily_work_by_slug
      // resolves the department from, so this is what makes the feed show three departments
      // instead of one.
      const taskSpecs = [
        { team: 'SEO', title: 'Monthly SEO content batch' },
        { team: 'Social Media', title: 'Weekly content calendar execution' },
        { team: 'Media Buying', title: 'Campaign optimization pass' },
      ];
      const taskIds: string[] = [];
      for (const [index, spec] of taskSpecs.entries()) {
        const taskId = `test-tsk-${shortId}-${index}`;
        const { error: taskInsertError } = await admin.from('tasks').insert({
          id: taskId,
          client_id: syntheticClientId,
          title: spec.title,
          description: `${spec.title} — sample data for a Testing Portal Client Portal session.`,
          assigned_to: syntheticUserId,
          created_by: syntheticUserId,
          team: spec.team,
          status: 'completed',
          due_date: today,
          priority: 'medium',
          is_test: true,
        });
        if (taskInsertError) {
          await admin.from('clients').delete().eq('id', syntheticClientId);
          await admin.from('users').delete().eq('id', syntheticUserId);
          return response({ error: `Could not create synthetic test data: ${taskInsertError.message}` }, 500);
        }
        taskIds.push(taskId);
      }

      // Three daily_logs entries, one per task/department, on three different days — this is
      // what the "Your Daily Work" feed actually reads (see portal_get_daily_work_by_slug).
      // is_test set explicitly: the force_is_test_from_caller trigger only stamps it for a real
      // authenticated session (auth.uid() is not null) — a service-role insert like this one is
      // deliberately left alone by that trigger, so it must be set here.
      const logSummaries = [
        'Published this month\'s SEO content batch and submitted the on-page checklist for review.',
        'Executed the week\'s social media calendar across all channels and tracked engagement.',
        'Reviewed campaign performance and adjusted targeting for the next optimization cycle.',
      ];
      for (const [index, taskId] of taskIds.entries()) {
        const logDate = new Date(Date.now() - index * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const { error: logInsertError } = await admin.from('daily_logs').insert({
          id: `test-log-${shortId}-${index}`,
          user_id: syntheticUserId,
          date: logDate,
          summary_text: logSummaries[index],
          linked_task_ids: [taskId],
          client_id: syntheticClientId,
          is_test: true,
        });
        if (logInsertError) {
          await admin.from('clients').delete().eq('id', syntheticClientId);
          await admin.from('users').delete().eq('id', syntheticUserId);
          return response({ error: `Could not create synthetic test data: ${logInsertError.message}` }, 500);
        }
      }

      // One performance comparison (current vs. previous month) across the three services, so
      // "Performance & Comparisons" has something to render instead of its empty state.
      const now = new Date();
      const periodCurrent = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const periodPrevious = `${prevMonthDate.getUTCFullYear()}-${String(prevMonthDate.getUTCMonth() + 1).padStart(2, '0')}`;
      const comparisonId = `test-cmp-${shortId}`;
      const { error: comparisonInsertError } = await admin.from('client_comparisons').insert({
        id: comparisonId,
        client_id: syntheticClientId,
        row_kind: 'comparison',
        period_current: periodCurrent,
        period_previous: periodPrevious,
        metrics_current: {
          media_buying: { spend: 15000, roas: 3.8, conversions: 210, cpa: 71.4 },
          social_media: { reach: 125000, engagement_rate: 4.2, follower_growth: 860 },
          seo: { completed_tasks: 18, on_time_rate: 92, organic_traffic: 9400, keywords_top10_count: 27, backlinks_acquired: 14 },
        },
        metrics_previous: {
          media_buying: { spend: 13200, roas: 3.3, conversions: 180, cpa: 73.3 },
          social_media: { reach: 108000, engagement_rate: 3.7, follower_growth: 640 },
          seo: { completed_tasks: 15, on_time_rate: 87, organic_traffic: 8200, keywords_top10_count: 22, backlinks_acquired: 9 },
        },
        ai_recommendations_text: 'Sample AI recommendation text for a Testing Portal Client Portal session — illustrates where a real comparison\'s recommendations would appear.',
      });
      if (comparisonInsertError) {
        await admin.from('clients').delete().eq('id', syntheticClientId);
        await admin.from('users').delete().eq('id', syntheticUserId);
        return response({ error: `Could not create synthetic test data: ${comparisonInsertError.message}` }, 500);
      }

      // One filed report tied to that comparison, so "Reports" has something to list too.
      const periodStart = `${periodCurrent}-01`;
      const nextMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
      const periodEndExclusive = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, '0')}-01`;
      const { error: reportInsertError } = await admin.from('reports').insert({
        id: `test-rpt-${shortId}`,
        client_id: syntheticClientId,
        type: 'client',
        period: periodCurrent,
        period_start: periodStart,
        period_end_exclusive: periodEndExclusive,
        generated_by: syntheticUserId,
        comparison_id: comparisonId,
        status: 'final',
        is_test: true,
      });
      if (reportInsertError) {
        await admin.from('clients').delete().eq('id', syntheticClientId);
        await admin.from('users').delete().eq('id', syntheticUserId);
        return response({ error: `Could not create synthetic test data: ${reportInsertError.message}` }, 500);
      }

      const { data: session, error: sessionInsertError } = await admin.from('test_sessions').insert({
        requested_by: requester.id,
        synthetic_user_id: syntheticUserId,
        synthetic_client_id: syntheticClientId,
        synthetic_task_id: taskIds[0],
        target_role: 'client',
        description,
      }).select('id, expires_at').single();
      if (sessionInsertError || !session) {
        await admin.from('clients').delete().eq('id', syntheticClientId);
        await admin.from('users').delete().eq('id', syntheticUserId);
        return response({ error: 'Could not log the test session; nothing was created.' }, 500);
      }

      return response({
        sessionId: session.id,
        testLink: `${redirectUrl}/#/client-portal/${slug}`,
        expiresAt: session.expires_at,
      });
    }

    if (!BUILT_IN_ROLES.has(targetRole)) {
      return response({ error: 'That role is not supported yet. Only built-in roles (or "client") can be test-identity targets for now (custom roles are not covered by this pass).' }, 400);
    }

    const shortId = crypto.randomUUID().replace(/-/g, '');
    const syntheticUserId = `test-usr-${shortId}`;
    const syntheticClientId = `test-clt-${shortId}`;
    const syntheticTaskId = `test-tsk-${shortId}`;
    const syntheticEmail = `test.${shortId}@test.kesraa.internal`;
    const label = `Test Identity — ${targetRole} (${new Date().toISOString().slice(0, 10)})`;

    const { data: createdAuth, error: createAuthError } = await admin.auth.admin.createUser({
      email: syntheticEmail,
      password: randomDiscardedPassword(),
      email_confirm: true,
      user_metadata: { is_test_identity: true, requested_by: requester.id },
    });
    if (createAuthError || !createdAuth?.user) {
      return response({ error: 'Could not create the synthetic Auth account.' }, 500);
    }

    const { error: userInsertError } = await admin.from('users').insert({
      id: syntheticUserId,
      name: label,
      email: syntheticEmail,
      role: targetRole,
      team: ROLE_TEAM[targetRole] ?? null,
      auth_id: createdAuth.user.id,
      is_test_identity: true,
    });
    if (userInsertError) {
      await admin.auth.admin.deleteUser(createdAuth.user.id);
      return response({ error: `Could not create the synthetic identity: ${userInsertError.message}` }, 500);
    }

    const { error: clientInsertError } = await admin.from('clients').insert({
      id: syntheticClientId,
      name: label,
      status: 'active',
      is_test: true,
      am_agent_id: targetRole === 'am_agent' ? syntheticUserId : null,
      am_team_lead_id: targetRole === 'am_team_lead' ? syntheticUserId : null,
    });
    if (clientInsertError) {
      await admin.from('users').delete().eq('id', syntheticUserId);
      await admin.auth.admin.deleteUser(createdAuth.user.id);
      return response({ error: `Could not create synthetic test data: ${clientInsertError.message}` }, 500);
    }

    const dueDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const { error: taskInsertError } = await admin.from('tasks').insert({
      id: syntheticTaskId,
      client_id: syntheticClientId,
      title: label,
      description,
      assigned_to: syntheticUserId,
      created_by: syntheticUserId,
      team: ROLE_TEAM[targetRole] ?? null,
      status: 'todo',
      due_date: dueDate,
      priority: 'medium',
      is_test: true,
    });
    if (taskInsertError) {
      await admin.from('clients').delete().eq('id', syntheticClientId);
      await admin.from('users').delete().eq('id', syntheticUserId);
      await admin.auth.admin.deleteUser(createdAuth.user.id);
      return response({ error: `Could not create synthetic test data: ${taskInsertError.message}` }, 500);
    }

    const { data: session, error: sessionInsertError } = await admin.from('test_sessions').insert({
      requested_by: requester.id,
      synthetic_user_id: syntheticUserId,
      synthetic_client_id: syntheticClientId,
      synthetic_task_id: syntheticTaskId,
      target_role: targetRole,
      description,
    }).select('id, expires_at').single();
    if (sessionInsertError || !session) {
      await admin.from('tasks').delete().eq('id', syntheticTaskId);
      await admin.from('clients').delete().eq('id', syntheticClientId);
      await admin.from('users').delete().eq('id', syntheticUserId);
      await admin.auth.admin.deleteUser(createdAuth.user.id);
      return response({ error: 'Could not log the test session; nothing was created.' }, 500);
    }

    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: syntheticEmail,
      options: { redirectTo: redirectUrl },
    });
    if (linkError || !link?.properties?.action_link) {
      await closeSession(admin, session.id);
      return response({ error: 'Could not generate the test sign-in link; the test identity was rolled back.' }, 500);
    }

    return response({
      sessionId: session.id,
      testLink: link.properties.action_link,
      expiresAt: session.expires_at,
    });
  }

  if (input.action === 'close') {
    const sessionId = (input.sessionId || '').trim();
    if (!sessionId) return response({ error: 'sessionId is required.' }, 400);

    const { data: session, error: sessionError } = await admin.from('test_sessions')
      .select('id, requested_by, closed_at').eq('id', sessionId).maybeSingle();
    if (sessionError || !session) return response({ error: 'Test session not found.' }, 404);

    const canClose = session.requested_by === requester.id
      || ['executive', 'head_of_technical', 'ai_engineer'].includes(requester.role);
    if (!canClose) return response({ error: 'You do not have permission to close this test session.' }, 403);

    if (session.closed_at) return response({ ok: true, alreadyClosed: true });

    const ok = await closeSession(admin, sessionId);
    if (!ok) return response({ error: 'Could not fully close the test session. Please retry.' }, 500);
    return response({ ok: true });
  }

  return response({ error: 'Unknown action.' }, 400);
});

// Deletes everything a session's synthetic identity touched -- the task(s), client, any
// daily_logs/extra_notes/reports/briefs/notifications/etc. it created, the public.users row, and
// the Auth account -- then marks the test_sessions row closed. Never deletes the test_sessions row
// itself -- that's the audit trail. Best-effort and idempotent: a row already gone (e.g. a
// previous partial close) is not an error.
//
// IMPORTANT (fixed 2026-11-28, found via manual verification of a real session): this function
// must clear test_sessions' own synthetic_user_id/synthetic_client_id/synthetic_task_id columns
// *before* deleting the rows they point to. Those columns are themselves foreign keys back into
// users/clients/tasks -- as long as they still point at a row, Postgres refuses to delete that
// row (foreign-key violation). The previous version deleted in the other order and never checked
// each delete's result, so every delete below was silently failing on this exact constraint: the
// session ended up marked closed_at with its synthetic user/client/task still fully intact.
//
// IMPORTANT (fixed 2026-11-29, reported by the user as Daily Log / Extra Effort rows still
// showing after closing a session): the previous version of this function only ever deleted
// tasks/clients/users/the Auth account -- it never touched daily_logs or extra_notes (or reports,
// briefs, notifications, ...) created by the synthetic identity during the session, so those rows
// leaked forever. The actual delete work is now done by one call to the
// cleanup_test_identity_session() Postgres function (20270203000000_test_identity_full_cleanup.sql),
// which walks the schema's own foreign keys to find and delete every row referencing the synthetic
// user/client/task, instead of a hand-maintained table list that can (and did) miss tables.
async function closeSession(admin: ReturnType<typeof createClient>, sessionId: string): Promise<boolean> {
  const { data: session, error: sessionError } = await admin.from('test_sessions')
    .select('synthetic_user_id, synthetic_client_id, synthetic_task_id').eq('id', sessionId).maybeSingle();
  if (sessionError || !session) return false;

  let authIdToDelete: string | null = null;
  if (session.synthetic_user_id) {
    const { data: syntheticUser } = await admin.from('users')
      .select('auth_id').eq('id', session.synthetic_user_id).maybeSingle();
    authIdToDelete = syntheticUser?.auth_id ?? null;
  }

  // Clear this audit row's own references first -- see the note above for why this order matters.
  const { error: clearError } = await admin.from('test_sessions')
    .update({ synthetic_user_id: null, synthetic_client_id: null, synthetic_task_id: null })
    .eq('id', sessionId);
  if (clearError) {
    console.error(`closeSession(${sessionId}): failed to clear synthetic_*_id references:`, clearError.message);
    return false;
  }

  let hadError = false;
  if (session.synthetic_user_id || session.synthetic_client_id || session.synthetic_task_id) {
    const { data: cleanupResult, error } = await admin.rpc('cleanup_test_identity_session', {
      p_user_id: session.synthetic_user_id,
      p_client_id: session.synthetic_client_id,
      p_task_id: session.synthetic_task_id,
    });
    if (error) {
      console.error(`closeSession(${sessionId}): cleanup_test_identity_session failed:`, error.message);
      hadError = true;
    } else {
      console.log(`closeSession(${sessionId}): cleanup_test_identity_session deleted:`, JSON.stringify(cleanupResult));
    }
  }
  if (authIdToDelete) {
    const { error } = await admin.auth.admin.deleteUser(authIdToDelete);
    if (error) {
      console.error(`closeSession(${sessionId}): failed to delete auth user ${authIdToDelete}:`, error.message);
      hadError = true;
    }
  }

  const { error: closeError } = await admin.from('test_sessions')
    .update({ closed_at: new Date().toISOString() }).eq('id', sessionId);
  if (closeError) {
    console.error(`closeSession(${sessionId}): failed to set closed_at:`, closeError.message);
    return false;
  }
  return !hadError;
}
