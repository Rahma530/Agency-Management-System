import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { PortalClientRecord, ClientPortalUserRecord } from './types/database';
import { ClientPortalLogin } from './components/clientPortal/ClientPortalLogin';
import { ClientPortalView } from './components/clientPortal/ClientPortalView';

// A slug in the URL used to be cosmetic-only (see the removed comment this replaces) — it now
// doubles as a real, no-login access path (20270214000000_client_portal_slug_access.sql):
// opening #/client-portal/<slug> directly grants read access to that client's portal with no
// Supabase Auth account at all, when the slug resolves. "login" is reserved even though nothing
// currently routes there, purely so a future literal sub-route under /client-portal/ can never
// collide with a real (randomly-generated hex) slug.
function getSlugFromHash(): string | null {
  const match = window.location.hash.match(/^#\/client-portal\/([^/?]+)/);
  const token = match?.[1] ? decodeURIComponent(match[1]) : null;
  return token && token !== 'login' ? token : null;
}

// Top-level tree for #/client-portal/* URLs, mounted by main.tsx instead of (never alongside)
// <App/>. Deliberately a separate root, not a branch inside App.tsx: App's own session-
// restoration effect looks up public.users unconditionally for any authenticated session, which
// would silently fail for a client-portal session (no matching row) and leave it stuck on
// nothing. Keeping this as its own tree means that code path never runs for a client at all.
export default function ClientPortalApp() {
  const [portalUser, setPortalUser] = useState<ClientPortalUserRecord | null>(null);
  const [client, setClient] = useState<PortalClientRecord | null>(null);
  const [loading, setLoading] = useState(true);
  // Slug-link mode: set once a URL slug has successfully resolved to a client via
  // portal_get_client_by_slug(). Takes priority over the email/password flow below — a link
  // visitor never sees (or needs) a login screen at all. null slugInvalid means "haven't checked
  // yet or there's no slug in the URL"; true means a slug was present but didn't resolve to any
  // client (revoked/rotated/mistyped), which gets its own message rather than silently falling
  // through to a login screen a link-only visitor was never given credentials for.
  const [slug] = useState<string | null>(() => getSlugFromHash());
  const [slugInvalid, setSlugInvalid] = useState(false);

  // Slug-link mode: no session, no Auth account, nothing to look up except the one RPC — see
  // 20270214000000_client_portal_slug_access.sql. portal_get_client_by_slug() is the slug-link
  // analog of portal_get_client() below: same fixed, safe column list, resolved by portal_slug
  // instead of auth.uid().
  const loadSlugSession = useCallback(async (s: string) => {
    try {
      const { data: c } = await supabase.rpc('portal_get_client_by_slug', { p_slug: s }).maybeSingle();
      if (c) {
        setClient(c as PortalClientRecord);
        setSlugInvalid(false);
      } else {
        setClient(null);
        setSlugInvalid(true);
      }
    } catch (err) {
      console.warn('Client portal slug session check warning:', err);
      setClient(null);
      setSlugInvalid(true);
    } finally {
      setLoading(false);
    }
  }, []);

  // 2026-11-26 security fix: a client-portal session can no longer read `public.clients` directly
  // at all (clients_select_portal_rls was dropped — see the migration + types/database.ts's note
  // on PortalClientRecord). It now goes through portal_get_client(), a SECURITY DEFINER RPC whose
  // return type is hard-coded to a safe column list, so no amount of frontend bypassing can ever
  // widen what a client session can read off its own row.
  const loadPortalSession = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user) {
        setPortalUser(null);
        setClient(null);
        return;
      }

      const { data: pu } = await supabase
        .from('client_portal_users')
        .select('*')
        .eq('auth_id', session.user.id)
        .maybeSingle();

      if (!pu) {
        setPortalUser(null);
        setClient(null);
        return;
      }

      setPortalUser(pu as ClientPortalUserRecord);

      const { data: c } = await supabase.rpc('portal_get_client').single();
      setClient((c as PortalClientRecord) || null);
    } catch (err) {
      console.warn('Client portal session check warning:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // A link-only visit needs exactly one RPC and nothing else: no auth.getSession() call, no
    // auth-state subscription — there is no session to subscribe to in the first place.
    if (slug) {
      loadSlugSession(slug);
      return;
    }

    loadPortalSession();

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setPortalUser(null);
        setClient(null);
      } else if (event === 'SIGNED_IN') {
        loadPortalSession();
      }
    });
    return () => authListener?.subscription?.unsubscribe();
  }, [slug, loadSlugSession, loadPortalSession]);

  // Cosmetic/bookmarking only, and only for the authenticated (email/password) path — keeps the
  // URL in sync with whichever client that session belongs to. Never runs in slug-link mode: the
  // slug already IS the URL that got us here, and this visitor has no session to begin with.
  useEffect(() => {
    if (!slug && client) {
      window.location.hash = `#/client-portal/${client.portal_slug || client.id}`;
    }
  }, [slug, client]);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setPortalUser(null);
    setClient(null);
    window.location.hash = '#/client-portal';
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--gradient-page)' }}>
        <div className="w-8 h-8 border-2 border-purple-400 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (slug) {
    if (!client || slugInvalid) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--gradient-page)' }}>
          <div className="w-full max-w-sm rounded-2xl border border-red-900/40 bg-[#1b1428] p-6 text-center">
            <p className="text-sm font-bold text-white">This link is no longer valid</p>
            <p className="mt-2 text-xs text-stone-400">
              It may have been rotated or revoked. Please contact your Account Manager for a current link.
            </p>
            <button
              onClick={() => {
                window.location.hash = '#/client-portal';
                window.location.reload();
              }}
              className="mt-4 text-xs font-bold text-purple-300 hover:text-purple-200 underline underline-offset-2"
            >
              Go to portal login instead
            </button>
          </div>
        </div>
      );
    }
    return <ClientPortalView client={client} slug={slug} />;
  }

  if (!client || !portalUser) {
    return <ClientPortalLogin onLoggedIn={loadPortalSession} />;
  }

  return <ClientPortalView client={client} onSignOut={handleSignOut} />;
}
