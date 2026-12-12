import { useState } from 'react';
import { Copy, Check, X } from 'lucide-react';
import { getErrorMessage } from '../lib/errorMessage';

// Testing Portal (simplified flow) — see supabase/functions/test-identity-service/index.ts and
// supabase/migrations/20270201000000_test_identity_foundation.sql for the full picture. This is
// just the UI trigger: pick a role, describe what's being tested, get back one direct sign-in
// link to a synthetic identity that can only ever touch synthetic (is_test) data — never real
// clients or tasks, however elevated the chosen role is. Close the session the moment testing is
// done; the synthetic identity and its data are deleted immediately, not just marked inactive.
//
// Scoped to the 19 built-in roles (matches users_role_valid_guard() in
// supabase/migrations/20261101500000_users_role_validation_trigger.sql) plus 'client' (the
// Client Portal — not a public.users role at all, handled as a special case by
// test-identity-service's 'create' action: no Auth account, just a synthetic client with a
// portal_slug, same bearer-token model as the real "Portal Link" feature). A custom
// (department-system) role is not yet supported here, same deferred scope as the migration
// itself.
const TESTABLE_ROLES: { value: string; label: string }[] = [
  { value: 'client', label: 'Client (Client Portal — no login needed)' },
  { value: 'executive', label: 'Executive Management (C-Level)' },
  { value: 'head_of_technical', label: 'Head of Technical' },
  { value: 'sales', label: 'Sales' },
  { value: 'am_team_lead', label: 'AM Team Lead' },
  { value: 'am_agent', label: 'AM Agent' },
  { value: 'media_buying_team_lead', label: 'Media Buying Team Lead' },
  { value: 'media_buying_agent', label: 'Media Buying Agent' },
  { value: 'seo_team_lead', label: 'SEO Team Lead' },
  { value: 'seo_agent', label: 'SEO Agent' },
  { value: 'store_manager', label: 'Store Manager' },
  { value: 'seo_content_agent', label: 'SEO Content Specialist' },
  { value: 'seo_backlink_agent', label: 'SEO Backlink Specialist' },
  { value: 'programming_agent', label: 'Programming Agent' },
  { value: 'social_media_team_lead', label: 'Social Media Team Lead' },
  { value: 'social_media_agent', label: 'Social Media Agent' },
  { value: 'graphic_designer', label: 'Graphic Designer' },
  { value: 'video_editor', label: 'Video Editor' },
  { value: 'ai_engineer', label: 'AI Engineer' },
  { value: 'marketing_manager', label: 'Marketing Manager' },
];

interface CreatedSession {
  sessionId: string;
  testLink: string;
  expiresAt: string;
}

interface Props {
  onClose: () => void;
  onCreate: (targetRole: string) => Promise<CreatedSession>;
  onCloseSession: (sessionId: string) => Promise<void>;
}

export function TestIdentityLauncher({ onClose, onCreate, onCloseSession }: Props) {
  const [targetRole, setTargetRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [session, setSession] = useState<CreatedSession | null>(null);
  const [copied, setCopied] = useState(false);

  const create = async () => {
    if (!targetRole || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await onCreate(targetRole);
      setSession(result);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not create the test identity.'));
    } finally {
      setBusy(false);
    }
  };

  const closeSession = async () => {
    if (!session || busy) return;
    setBusy(true);
    setError('');
    try {
      await onCloseSession(session.sessionId);
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, 'Could not close the test session.'));
      setBusy(false);
    }
  };

  const copyLink = async () => {
    if (!session) return;
    try {
      await navigator.clipboard.writeText(session.testLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard API unavailable — the link is still selectable text below. */ }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4" role="dialog" aria-modal="true" aria-label="Test Identity">
      <div className="w-full max-w-lg rounded-2xl border border-purple-600/50 bg-[#1b1428] p-6 text-white shadow-2xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Testing Portal — New Test Identity</h2>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-1 text-stone-300 hover:text-white disabled:opacity-50"><X size={18} /></button>
        </div>

        {!session ? (
          <>
            <div className="mt-3 rounded-lg border border-purple-600/60 bg-purple-950/40 p-3 text-xs text-purple-200">
              <p>
                {targetRole === 'client'
                  ? 'Creates one synthetic test client with its own Portal Link — never any real data, no login needed at all. Opening the link goes straight to that test client\'s portal, exactly like the real "Portal Link" feature.'
                  : 'Creates a synthetic identity with the role below, plus one synthetic test client and task — never any real data. Opening the link signs in as that identity.'}
                {' '}Click "Close Session Now" the moment you're done to delete it immediately.
              </p>
            </div>
            <label htmlFor="test-identity-role" className="mt-5 block text-sm font-medium">Role to test</label>
            <select id="test-identity-role" value={targetRole} disabled={busy}
              onChange={(event) => { setTargetRole(event.target.value); setError(''); }}
              className="mt-2 w-full rounded-lg border border-purple-700 bg-[#110d19] p-3 text-sm text-white">
              <option value="">Select a role</option>
              {TESTABLE_ROLES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
            <div className="mt-5 flex items-center justify-end gap-3">
              <button onClick={onClose} disabled={busy} className="rounded-lg px-4 py-2 text-sm text-stone-300 disabled:opacity-50">Cancel</button>
              <button onClick={() => void create()} disabled={busy || !targetRole}
                className="rounded-lg bg-purple-500 px-4 py-2 text-sm font-bold text-black disabled:opacity-50">
                {busy ? 'Creating...' : 'Create Test Link'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="mt-4 rounded-lg border border-emerald-600/60 bg-emerald-950/30 p-3 text-xs text-emerald-200">
              Ready. Open the link below (ideally in a private/incognito tab) {targetRole === 'client'
                ? 'to view the test client\'s portal — no sign-in step, the link itself is the access'
                : 'to sign in as the test identity'}. Expires automatically {new Date(session.expiresAt).toLocaleString()} if not
              closed sooner.
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-lg border border-purple-700 bg-[#110d19] p-3">
              <input readOnly value={session.testLink} className="flex-1 bg-transparent text-xs text-white outline-none" onFocus={(event) => event.currentTarget.select()} />
              <button onClick={() => void copyLink()} aria-label="Copy link" className="shrink-0 rounded-lg p-2 text-stone-300 hover:text-white">
                {copied ? <Check size={16} /> : <Copy size={16} />}
              </button>
            </div>
            {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
            <div className="mt-5 flex items-center justify-end gap-3">
              <button onClick={onClose} disabled={busy} className="rounded-lg px-4 py-2 text-sm text-stone-300 disabled:opacity-50">Keep Open / Minimize</button>
              <button onClick={() => void closeSession()} disabled={busy}
                className="rounded-lg bg-red-500 px-4 py-2 text-sm font-bold text-black disabled:opacity-50">
                {busy ? 'Closing...' : 'Close Session Now'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
