// AM Renewal page (reworked 2026-11-19 — see PR #327 and this follow-up).
//
// Purpose (owner's own words): track which clients each AM personally brought in and renewed —
// NOT clients Sales registered, even if assigned to the same AM. A client only counts here when
// it carries am_renewal_registered_by (set exclusively by this page's own "New Client" event,
// never inferred from role/sales_owner_id — see 20270115000000_am_renewal_scope.sql).
//
// Visibility: an am_agent sees only clients they personally registered here. An am_team_lead sees
// their own plus every client registered here by an agent who reports to them (users.manager_id).
// executive/head_of_technical see everyone, with an "Agent" filter to narrow by one AM.
//
// Structure: a single "Register Event" button opens one of three flows (owner's own naming):
//   Event 1 — Renewal: search ANY of the AM's own clients (not just what's currently listed —
//     a renewal can be early or late) and log a payment against the client's current cycle.
//   Event 2 — New Client: the ordinary, full client-registration form, tagged so the result shows
//     up here from now on.
//   Event 3 — Upsell: search a client and add a service to their package, optionally raising
//     renewal_value — not a payment, so it never touches client_renewal_payments.
//
// Tabs (2026-11-19 rework): "Achievements" comes first — every client with a payment logged for
// the open cycle, full or partial, the completed side of the page. "Due" comes second — clients
// not yet renewed this cycle, filtered by a manually-picked date range rather than a hardcoded
// "this calendar month" window, since the AM (not a fixed rule) decides the period they're
// working. "Team Performance" is its own third tab.
//
// Light/dark theme: this file intentionally uses only the Tailwind classes the app's light-mode
// compatibility layer (src/index.css, the `[data-theme='light']` block) already knows how to
// re-theme — bg-stone-900/800 family, border-stone-700/800 family, text-stone-200..500, and solid
// bg-purple-600/700 + text-white for buttons/badges — rather than one-off hex literals, so this
// page needs no page-specific CSS to look right in both themes.

import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, Clock, FileSignature, Pencil, Search, Trash2, Upload, Users as UsersIcon, X } from 'lucide-react';
import {
  ClientContractRecord,
  ClientRecord,
  ClientRenewalEventRecord,
  ClientRenewalPaymentRecord,
  ClientUpsellEventRecord,
  RenewalEmployeeTargetRecord,
  RenewalOverallTargetRecord,
  RenewalPaymentChannel,
  ServiceTeamSizeRecord,
  ServiceType,
  UpsellServiceOption,
  UserRecord,
} from '../types/database';
import { PAYMENT_CHANNEL_LABELS, PAYMENT_CHANNEL_OPTIONS } from '../lib/paymentChannels';
import { getClientServices, getClientCustomServices, SERVICE_LABELS, CLIENT_SERVICE_OPTIONS } from '../lib/clientServices';
import { splitClientServices } from '../lib/clientServices';
import { supabase } from '../lib/supabase';
import { getClientCompanyLabel, CLIENT_COMPANY_OPTIONS, ClientCompanyId } from '../lib/clientCompany';
import { getRenewalTeamSize as getRenewalTeamSizeSafe } from '../lib/renewalTeamSizes';
// 2026-12-12 fix: err instanceof Error is false for a raw PostgrestError (what supabase.rpc/
// .from() calls actually throw), so every catch block in this file was discarding the real
// server-side error message and showing only its generic fallback instead. See errorMessage.ts.
import { getErrorMessage } from '../lib/errorMessage';

// Every ServiceType that participates in the Team Size formula at all (i.e. every one of them —
// a service missing a row just means +0, same as branding/graphic_design/moderation today).
// Drives the fixed row order of the new "Team Size per Service" editor below, independent of
// whatever order service_team_sizes rows happen to come back from the DB in.
const TEAM_SIZE_EDITABLE_SERVICES: ServiceType[] = [
  'seo',
  'social_media',
  'media_buying',
  'creation',
  'interface',
  'branding',
  'graphic_design',
  'moderation',
];

// Same private-bucket + signed-URL pattern as ClientContractsPanel.tsx/TaskAttachmentList.tsx —
// short-lived (5 min) signed URLs, never a permanent public link, fetched client-side for
// whichever storage paths are currently on screen. Shared here by the Record Payment form's own
// existing-contract preview and Payment History's screenshot/contract previews, rather than
// copy-pasting the same useEffect three times.
const SIGNED_URL_TTL_SECONDS = 300;
// Owner's 2026-12-05 report: clicking "Retry" on a broken preview still doesn't load the image OR
// the contract — because the Retry button (added 2026-12-03) only ever appended a cache-busting
// query param to the SAME already-signed URL. That's the wrong fix for the actual failure mode:
// these are Supabase Storage signed URLs with a short TTL (SIGNED_URL_TTL_SECONDS, 5 minutes) that
// are fetched ONCE when the popover/row first mounts and never refreshed — so once the AM has had
// the page open longer than 5 minutes (extremely common for a dashboard), the signed token itself
// has expired, and no amount of appending "&retry=1" to that same expired token fixes it; Storage
// rejects the request the same way every time. The real fix is to call createSignedUrl AGAIN to
// mint a genuinely fresh, valid URL — which is what actually changes on Retry now. Returns a
// refresh(path) alongside the urls map so each InlineFilePreview's Retry button can re-sign just
// its own path.
function useSignedUrls(bucket: string, paths: (string | null | undefined)[]): [Record<string, string>, (path: string) => Promise<void>] {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = paths.filter(Boolean).join(',');
  useEffect(() => {
    let cancelled = false;
    const real = paths.filter((p): p is string => !!p);
    if (real.length === 0) {
      setUrls({});
      return;
    }
    (async () => {
      const entries = await Promise.all(
        real.map(async (p) => {
          const { data } = await supabase.storage.from(bucket).createSignedUrl(p, SIGNED_URL_TTL_SECONDS);
          return [p, data?.signedUrl || ''] as const;
        })
      );
      if (!cancelled) setUrls((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bucket, key]);
  const refresh = async (path: string) => {
    const { data } = await supabase.storage.from(bucket).createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    setUrls((prev) => ({ ...prev, [path]: data?.signedUrl || '' }));
  };
  return [urls, refresh];
}

// Owner's 2026-12-05 report (still broken after the signed-URL re-sign fix above): several of
// this file's InlineFilePreview call sites — every one showing an ALREADY-UPLOADED screenshot or
// contract from Storage (existingScreenshotUrls, previewUrls, screenshotUrls, perEntryContractUrls)
// — pass no `mimeType` at all, because neither client_renewal_payments nor the local list entries
// ever stored the file's mime type for these. The "Transfer Screenshot" file input's `accept`
// attribute is `"image/*,application/pdf"`, so a screenshot CAN genuinely be a PDF (a bank's
// payment-confirmation receipt, for instance) — and so can a contract. With no mimeType,
// `looksLikeImage` used to default to `true`, so a PDF got rendered inside an `<img>` tag, which
// fails to load NO MATTER how fresh the signed URL is — re-signing (Retry) fixes an expired token,
// not a PDF being asked to render as an image. That's exactly why Retry "didn't fix it": it was
// re-signing a URL that was never the problem. Fixed by guessing from the file extension in the
// URL/path itself (still present ahead of the signed URL's `?token=...`) whenever mimeType is
// unknown, instead of defaulting to "assume image".
const NON_IMAGE_EXTENSIONS = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.zip', '.rar', '.txt', '.csv'];
function looksLikeImageFile(mimeType: string | undefined, urlOrPath: string): boolean {
  if (mimeType) return mimeType.startsWith('image/');
  const clean = urlOrPath.split('?')[0].toLowerCase();
  if (NON_IMAGE_EXTENSIONS.some((ext) => clean.endsWith(ext))) return false;
  // Still unknown (no recognizable extension either) — keep the old, safe default.
  return true;
}

// A real inline preview, not just a "click to open elsewhere" link (owner's 2026-12-02 request
// for the transfer screenshot specifically: "تظهر كصورة مش ملف لازم يتفتح"). Renders as an <img>
// whenever the signed URL is ready and the file is (or might be — mimeType unknown yet, e.g. a
// freshly-picked local File) an image; otherwise falls back to a plain download link, since a
// contract is often a PDF/Word file this can't meaningfully preview inline.
const InlineFilePreview: React.FC<{
  url: string;
  mimeType?: string;
  alt: string;
  size?: number;
  // Owner's 2026-12-05 fix: Retry now re-signs the URL (see useSignedUrls above) instead of just
  // cache-busting the same expired one — this is what actually does that re-signing, for whichever
  // storage path this preview is showing. Omitted for a local (not-yet-uploaded) file preview,
  // which has nothing to re-sign.
  onRetry?: () => Promise<void>;
}> = ({ url, mimeType, alt, size = 64, onRetry }) => {
  const [expanded, setExpanded] = useState(false);
  // Owner report (2026-12-03, recurring 2026-12-05): transfer-screenshot/contract previews show
  // broken — the browser's native broken-image icon, meaning the <img> DID get a non-empty signed
  // URL but the actual GET failed. A failed <img> load flips to this state, showing a clear
  // message plus "Retry", which calls onRetry (mint a genuinely fresh signed URL) rather than just
  // re-requesting the same expired one.
  const [loadFailed, setLoadFailed] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const looksLikeImage = looksLikeImageFile(mimeType, url);
  const handleRetry = async () => {
    if (onRetry) {
      setIsRetrying(true);
      try {
        await onRetry();
      } finally {
        setIsRetrying(false);
      }
    }
    setLoadFailed(false);
    setRetryToken((t) => t + 1);
  };
  if (!url) {
    return <div className="w-full h-16 rounded-lg bg-stone-900/60 border border-stone-800 animate-pulse" />;
  }
  if (!looksLikeImage) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <a href={url} target="_blank" rel="noreferrer" className="text-[11px] text-purple-300 underline hover:text-purple-200">
          {alt} (open file)
        </a>
        {/* The link itself can't report a failed load the way <img onError> can — it opens in a
            new tab, so a stale signed URL just shows an error there. This lets the AM mint a
            fresh link in place without guessing whether the one above has expired. */}
        {onRetry && (
          <button
            type="button"
            disabled={isRetrying}
            onClick={handleRetry}
            title="Get a fresh link (in case this one has expired)"
            className="text-[10px] text-stone-500 hover:text-purple-300 disabled:opacity-40"
          >
            {isRetrying ? '...' : '↻'}
          </button>
        )}
      </span>
    );
  }
  if (loadFailed) {
    return (
      <div
        className="flex flex-col items-center justify-center gap-1 rounded-lg border border-red-900/50 bg-red-950/20 text-center"
        style={{ width: size, height: size }}
      >
        <AlertTriangle className="w-3.5 h-3.5 text-red-400/80" />
        <button
          type="button"
          disabled={isRetrying}
          onClick={handleRetry}
          className="text-[9px] text-red-300 underline hover:text-red-200 leading-none disabled:opacity-50"
        >
          {isRetrying ? '...' : 'Retry'}
        </button>
      </div>
    );
  }
  return (
    <>
      <img
        key={retryToken}
        src={url}
        alt={alt}
        onClick={() => setExpanded(true)}
        onError={() => setLoadFailed(true)}
        className="rounded-lg border border-stone-700/50 object-cover cursor-zoom-in hover:border-purple-500/60"
        style={{ width: size, height: size }}
      />
      {expanded && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          onClick={() => setExpanded(false)}
        >
          <img src={url} alt={alt} className="max-w-full max-h-full rounded-lg shadow-2xl" />
        </div>
      )}
    </>
  );
};

// PAYMENT_CHANNEL_LABELS moved to ../lib/paymentChannels.ts (2026-12-05) so
// ClientRegistrationModal's new "New Client" payment-channel field and the Upsell popover's own
// new one can share the exact same labels/order instead of duplicating this map.

const DURATION_OPTIONS: { value: 1 | 3 | 6 | 12; label: string }[] = [
  { value: 1, label: '1 month' },
  { value: 3, label: '3 months' },
  { value: 6, label: '6 months' },
  { value: 12, label: '1 year' },
];

const CORE_SERVICE_FILTERS: ServiceType[] = ['seo', 'social_media', 'media_buying', 'interface', 'creation'];

interface ClientRenewalsPageProps {
  clients: ClientRecord[];
  // Every client's real contract(s) from Client Dashboard (client_contracts table) — same array
  // App.tsx already keeps in state and passes to ClientContractsPanel elsewhere. Owner's
  // 2026-12-02 request: the AM Renewal screen's "Record Payment" contract field must be the SAME
  // real contract, not a renewal-only copy — so this page reads from here to show it, and any
  // fresh upload during Record Payment is written back here too (via onUploadClientContract)
  // rather than only into client_renewal_payments.new_contract_path.
  clientContracts: ClientContractRecord[];
  onUploadClientContract: (clientId: string, file: File) => Promise<void>;
  clientRenewalPayments: ClientRenewalPaymentRecord[];
  // Every past confirmed renewal (confirm_client_renewal RPC), keyed by client_id — same map
  // App.tsx already builds and passes to ServiceBriefsRoutingView/ClientDashboard. Each client's
  // own array arrives pre-sorted renewal_sequence ascending (see App.tsx's
  // refreshClientRenewalEvents, which orders it server-side).
  clientRenewalEventsByClientId: Record<string, ClientRenewalEventRecord[]>;
  // The "Upsell" tab's own history (2026-12-03) — distinct from the renewal timeline above; see
  // 20270229000000_client_upsell_events.sql. Unsorted; this page sorts/filters it per-client/tab
  // itself, same as clientRenewalPayments.
  clientUpsellEvents: ClientUpsellEventRecord[];
  renewalEmployeeTargets: RenewalEmployeeTargetRecord[];
  // Owner's 2026-12-02 request: one team-wide target per month, shown/edited next to "Achieved"
  // on this page's Due/Achievements header bar — separate from the per-employee breakdown above.
  renewalOverallTargets: RenewalOverallTargetRecord[];
  users: UserRecord[];
  currentUser: UserRecord;
  canManageTargets: boolean;
  onRecordRenewalPayment: (
    clientId: string,
    input: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
      transferScreenshot: File;
      nextRenewalDate: string;
      newContract?: File | null;
    }
  ) => Promise<void>;
  // Owner's 2026-12-02 request: a further installment toward a renewal that's ALREADY been
  // confirmed (via onRecordRenewalPayment's first call) must not register as its own brand-new
  // renewal — it just adds to the amount paid on the current cycle. Deliberately narrower than
  // onRecordRenewalPayment: no renewal value/duration/next-date/contract fields, since none of
  // those change on an installment.
  onAddRenewalInstallment: (
    clientId: string,
    input: { amountPaid: number; paymentChannel: RenewalPaymentChannel; transferScreenshot: File }
  ) => Promise<void>;
  onSetEmployeeTarget: (employeeId: string, month: string, targetValue: number) => Promise<void>;
  onSetOverallTarget: (month: string, targetValue: number) => Promise<void>;
  onRecordUpsell: (
    clientId: string,
    patch: {
      services: ServiceType[];
      other_services: string[];
      // 2026-12-12: this is the amount being ADDED by this Upsell, not the client's new total —
      // record_client_upsell computes the running total itself from the previous value + this.
      added_value: number;
      added_service: ServiceType | null;
      added_other_service: string | null;
    }
  ) => Promise<void>;
  // Edit/undo for Upsell and New Client — owner's 2026-12-05 request, open to any role that can
  // reach this page (no ownership check; see 20270232000000_upsell_edit_delete_and_new_client_undo.sql
  // for the server-side reasoning and its "still the client's current state" safety check).
  onUpdateUpsellEvent: (
    eventId: string,
    patch: {
      services: ServiceType[];
      other_services: string[];
      added_value: number;
      added_service: ServiceType | null;
      added_other_service: string | null;
    }
  ) => Promise<void>;
  onDeleteUpsellEvent: (eventId: string) => Promise<void>;
  // Clears am_renewal_registered_by only — does not delete the client. See the migration's header
  // comment for why a New Client "Undo" can't safely mean deleting the whole client record.
  onUndoClientRenewalRegistration: (clientId: string) => Promise<void>;
  onOpenNewClientEvent?: () => void;
  // Edit/delete for the two row types this page itself creates. Renewal events can only be
  // deleted as "undo the latest one" (see 20270213000000_am_renewal_crud.sql) — the RPC itself
  // enforces that and rejects anything else, this is just so the UI can grey out Delete on every
  // row except the latest.
  onUpdateRenewalEvent: (
    eventId: string,
    patch: {
      completed_target_date: string;
      actual_renewal_date: string;
      transferScreenshot?: File | null;
      newContract?: File | null;
    }
  ) => Promise<void>;
  onDeleteRenewalEvent: (eventId: string) => Promise<void>;
  onUpdateRenewalPayment: (
    paymentId: string,
    patch: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
      transferScreenshot?: File | null;
      newContract?: File | null;
    }
  ) => Promise<void>;
  onDeleteRenewalPayment: (paymentId: string) => Promise<void>;
  // upsell_service_options (2026-12-03) — a small admin-managed catalog of extra Upsell labels
  // beyond the closed ServiceType enum (e.g. "Moderation"); see
  // 20270217000000_upsell_service_catalog.sql. Adding one is open to every role that can reach
  // the Upsell popover (am_agent included — they register most Upsells day to day); removing
  // one is restricted server-side to executive/head_of_technical/am_team_lead.
  upsellServiceOptions: UpsellServiceOption[];
  onAddUpsellServiceOption: (label: string) => Promise<void>;
  onDeleteUpsellServiceOption: (optionId: string) => Promise<void>;
  // service_team_sizes (2026-12-03) — each ServiceType's Team Size weight (renewalTeamSizes.ts),
  // now editable from this page's Team Performance tab instead of hardcoded. Visible to everyone
  // who sees the Team Size column (am_agent included, read-only for them); editing is gated here
  // the same as Team Performance's own targets (isManagement || isTeamLead) and enforced again
  // server-side by set_service_team_size's own role check.
  serviceTeamSizes: ServiceTeamSizeRecord[];
  onSetServiceTeamSize: (serviceType: ServiceType, headcount: number) => Promise<void>;
  // Owner's 2026-12-05 request: a client registered via "New Client" before
  // am_renewal_registration_payment_channel existed (or where it was skipped/mis-picked) needs a
  // way to go back and set/correct it. Reuses the same general "Edit Client" RPC/permission model
  // EditClientModal already uses (App.tsx's handleUpdateClientDetails →
  // update_client_details(), whose allow-list now includes this field — see
  // 20270243000000_update_client_details_add_payment_channel.sql) rather than a new dedicated
  // RPC. Optional only so existing call sites/tests that don't pass it still compile; the New
  // Client tab's Edit control simply doesn't render without it.
  onUpdateClientDetails?: (clientId: string, patch: Record<string, unknown>) => Promise<void>;
}

// Owner's 2026-12-05 clarification: the company's actual "month", for renewal targets, is a fixed,
// recurring billing cycle running from the 24th of one calendar month to the 23rd of the next —
// NOT the calendar month itself — and is named after the month the cycle ENDS in (24 Nov–23 Dec
// is "December", so a target row's month='2026-12-01' means that cycle, not calendar December).
// Any place that needs "which target-month row does this date belong to" must go through this,
// not a bare .slice(0, 7) — a date from the 24th through the end of a calendar month belongs to
// NEXT month's row, not that calendar month's own.
const businessMonthKeyFor = (iso: string): string => {
  const date = new Date(`${iso}T00:00:00Z`);
  const bumped = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + (date.getUTCDate() >= 24 ? 1 : 0), 1));
  return bumped.toISOString().slice(0, 7);
};
const cycleSequence = (client: ClientRecord) => (client.renewal_history_count ?? 0) + 1;

// Owner's 2026-12-05 final word: Delete is open on every Upsell, unconditionally — no "later
// Upsell in the same cycle" restriction any more either. That restriction only ever protected an
// automatic chain-consistency guarantee (a later Upsell's previous_renewal_value staying anchored
// to a real earlier record), and the owner has since ruled out maintaining any such chain
// automatically at all (20270238000000: any correction a later Upsell needs is a separate,
// deliberate, human-made edit on that record directly). With nothing automatic left to protect,
// nothing is left restricting Delete — see 20270239000000_upsell_delete_no_restriction.sql.

// First/last day of the current month, in the same yyyy-mm-dd shape as client.renewal_date — only
// the STARTING values for the manual date-range pickers below, never recomputed after that; the
// AM can move them to any period they're actually working.
const firstDayOfThisMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10);
};
const lastDayOfThisMonth = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).toISOString().slice(0, 10);
};

export const ClientRenewalsPage: React.FC<ClientRenewalsPageProps> = ({
  clients,
  clientContracts,
  onUploadClientContract,
  clientRenewalPayments,
  clientUpsellEvents,
  clientRenewalEventsByClientId,
  renewalEmployeeTargets,
  renewalOverallTargets,
  users,
  currentUser,
  canManageTargets,
  onRecordRenewalPayment,
  onAddRenewalInstallment,
  onSetEmployeeTarget,
  onSetOverallTarget,
  onRecordUpsell,
  onUpdateUpsellEvent,
  onDeleteUpsellEvent,
  onUndoClientRenewalRegistration,
  onOpenNewClientEvent,
  onUpdateRenewalEvent,
  onDeleteRenewalEvent,
  onUpdateRenewalPayment,
  onDeleteRenewalPayment,
  upsellServiceOptions,
  onAddUpsellServiceOption,
  onDeleteUpsellServiceOption,
  serviceTeamSizes,
  onSetServiceTeamSize,
  onUpdateClientDetails,
}) => {
  const isManagement = currentUser.role === 'executive' || currentUser.role === 'head_of_technical';
  const isTeamLead = currentUser.role === 'am_team_lead';

  // service_team_sizes rows as a lookup map for getRenewalTeamSizeSafe. Before the fetch resolves
  // (serviceTeamSizes still empty on first render), pass undefined instead of an empty map so
  // getRenewalTeamSize falls back to its own hardcoded DEFAULT_SERVICE_HEADCOUNT for that brief
  // window — otherwise every row would flash "4" (every service momentarily reading as +0) until
  // the fetch lands. Once rows exist, a ServiceType genuinely missing a row (e.g. a brand-new one
  // added before its migration ran) does fall back to +0 for that one key only — every other,
  // already-fetched number is unaffected.
  const serviceTeamSizeMap = useMemo(() => {
    if (serviceTeamSizes.length === 0) return undefined;
    const map: Partial<Record<ServiceType, number>> = {};
    for (const row of serviceTeamSizes) map[row.service_type] = row.headcount;
    return map;
  }, [serviceTeamSizes]);

  const [agentFilter, setAgentFilter] = useState<string>('');
  const [serviceFilter, setServiceFilter] = useState<ServiceType | ''>('');
  const [durationFilter, setDurationFilter] = useState<1 | 3 | 6 | 12 | ''>('');
  // Owner's 2026-12-03 request: filter the Due/Achievements list by which sibling company
  // (Kesra/Fast Growth/Top Rate — clients.company, see lib/clientCompany.ts) the client belongs
  // to — same pattern as the existing Service/Duration filters.
  const [companyFilter, setCompanyFilter] = useState<ClientCompanyId | ''>('');
  // "Due" no longer means "this calendar month" — the AM picks the period by hand (owner's
  // 2026-11-19 request: "we're the ones who decide the period"). Starts pre-filled to the current
  // month purely as a convenient default, never re-derived after that.
  const [dueDateFrom, setDueDateFrom] = useState(firstDayOfThisMonth());
  const [dueDateTo, setDueDateTo] = useState(lastDayOfThisMonth());
  // Owner's 2026-12-05 request: split what used to be one "Achievements" tab into two. The tab
  // button labeled "Renewal" below still uses the 'achievements' state value internally (zero
  // changes to achievedClients/pagedAchievedClients/paidForCycle/pagination — all of that logic
  // keyed off this exact string and is left completely alone) — it's just the pure cycle-renewal
  // confirmation list the old "Achievements" tab always was. 'all_achievements' is a NEW tab: a
  // combined feed merging Renewal + Upsell + New Client events together, each tagged by type and
  // showing who performed it, per her explicit request that Achievements become comprehensive
  // rather than renewal-only.
  const [activeSubTab, setActiveSubTab] = useState<
    'achievements' | 'all_achievements' | 'due' | 'new_client' | 'upsell' | 'performance'
  >('due');
  // Owner's 2026-12-04 report: Achievements got noticeably slower than every other tab, to the
  // point of out-loading even the historically-heaviest Task Board page. Root cause: unlike Due
  // (naturally bounded by renewal_date) or Upsell/New Client (their own event logs), Achievements
  // by design (2026-12-02 decision, see achievedClients above) shows the client's ENTIRE renewal
  // history with no date restriction — so it only ever grows, and every row pays for
  // paidForCycle/latestDuration/latestPaymentChannel/renderRenewalHistoryCell/renderRowActions on
  // top of that. Paginating the RENDERED rows (not the underlying data — "Achievements" still
  // means every confirmed renewal ever, nothing is hidden, just not all computed/rendered at once)
  // keeps per-render cost flat regardless of how large the company's history gets, same "build for
  // scale from the start" standing instruction as the paymentsByClientId/contractsByClientId
  // indexing above.
  const ACHIEVEMENTS_PAGE_SIZE = 50;
  const [achievementsPage, setAchievementsPage] = useState(1);
  const [isEventMenuOpen, setIsEventMenuOpen] = useState(false);
  const [renewalSearchOpen, setRenewalSearchOpen] = useState(false);
  const [upsellSearchOpen, setUpsellSearchOpen] = useState(false);
  const [paymentClientId, setPaymentClientId] = useState<string | null>(null);
  // Separate from paymentClientId — "Add Payment" (an installment toward an already-confirmed
  // renewal) opens a much smaller popover than "Record Payment" (starting/confirming a renewal),
  // see onAddRenewalInstallment's own note on why these are two different actions.
  const [installmentClientId, setInstallmentClientId] = useState<string | null>(null);
  const [upsellClientId, setUpsellClientId] = useState<string | null>(null);
  const [historyClientId, setHistoryClientId] = useState<string | null>(null);
  // Owner's 2026-12-03 request: a NEW, separate view opened by clicking the client's name —
  // every past renewal (merged from both client_renewal_events and client_renewal_payments) with
  // its contract, transfer screenshot ("invoice"), duration, date and payment method, plus which
  // sibling company (Kesra/Fast Growth/Top Rate) the client belongs to. Deliberately independent
  // of historyClientId/paymentHistoryClientId above — those stay reachable from their own
  // existing badge/button, unchanged.
  const [detailsClientId, setDetailsClientId] = useState<string | null>(null);
  const [paymentHistoryClientId, setPaymentHistoryClientId] = useState<string | null>(null);
  // Owner's 2026-12-05 request: inline Edit/Delete directly on the Upsell tab's own rows — only
  // the New Renewal Value is editable here (which service was added/removed stays as recorded);
  // editingUpsellId/upsellValueInput drive the inline edit row, upsellBusyId/upsellRowError track
  // the in-flight save/delete per row, same pattern as PaymentHistoryPopover above.
  const [editingUpsellId, setEditingUpsellId] = useState<string | null>(null);
  const [upsellValueInput, setUpsellValueInput] = useState('');
  // Owner's 2026-12-05 request: the Upsell's own "جهة الدفع" (Paid To) is now editable here too,
  // same as the New Renewal Value already is. See 20270240000000_upsell_new_client_payment_channel.sql.
  const [upsellPaymentChannelInput, setUpsellPaymentChannelInput] = useState<RenewalPaymentChannel | ''>('');
  const [upsellBusyId, setUpsellBusyId] = useState<string | null>(null);
  const [upsellRowError, setUpsellRowError] = useState<{ id: string; message: string } | null>(null);
  const [newClientUndoError, setNewClientUndoError] = useState<{ id: string; message: string } | null>(null);
  // Owner's 2026-12-05 request: a client registered via "New Client" before
  // am_renewal_registration_payment_channel existed (or where it was skipped/mis-picked) needs a
  // way to go back and set/correct it — inline Edit on this tab, same shape as Upsell's own
  // Paid-To inline edit above, but saved via onUpdateClientDetails (the general Edit-Client RPC)
  // rather than a dedicated RPC, since this is just one ordinary field on `clients`.
  const [editingNewClientPaymentChannelId, setEditingNewClientPaymentChannelId] = useState<string | null>(null);
  const [newClientPaymentChannelInput, setNewClientPaymentChannelInput] = useState<RenewalPaymentChannel | ''>('');
  const [newClientPaymentChannelBusyId, setNewClientPaymentChannelBusyId] = useState<string | null>(null);
  const [newClientPaymentChannelError, setNewClientPaymentChannelError] = useState<{ id: string; message: string } | null>(null);
  // Set alongside paymentHistoryClientId only when the row's own Edit button (not the Paid-column
  // link) opened the popover — owner's 2026-12-01 request: fix a wrongly-recorded renewal payment
  // (e.g. a wrong date/value) directly from the row's ACTIONS column, next to Record Payment,
  // without an extra click into Payment History first. This targets client_renewal_payments (the
  // row actually driving the RENEWAL VALUE/DURATION/PAID columns and the "Record Payment" form) —
  // NOT client_renewal_events (confirm_client_renewal's own, separate "confirm a renewal" flow,
  // which most clients never go through and which still has its own edit/delete inside the
  // Renewal History popover, untouched by this). Read once by PaymentHistoryPopover's
  // initialEditPaymentId prop, then irrelevant (the popover's own Edit buttons take over).
  const [pendingEditPaymentId, setPendingEditPaymentId] = useState<string | null>(null);
  // Row-level delete (ACTIONS column) has no popover of its own to show a failure in — unlike
  // every other onDelete call in this file, which is inside a popover with its own `error` state.
  // Without this, a permission/RPC error here would be a silently-swallowed unhandled promise
  // rejection: the button would just look like it did nothing, with no way to tell why.
  const [deletingPaymentId, setDeletingPaymentId] = useState<string | null>(null);
  const [rowDeleteError, setRowDeleteError] = useState<{ clientId: string; message: string } | null>(null);
  // Anchor point for the Record Payment / Upsell popovers — set to the triggering button's
  // position so the popover opens right where the AM clicked, in place of a centered modal
  // (owner's 2026-11-19 request: "no need for a form in the middle of the screen, let me record
  // it right where the cell is"). Falls back to a fixed point for the search-first Renewal/Upsell
  // Events, which have no specific row to anchor to.
  const [popoverAnchor, setPopoverAnchor] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Agents this viewer may act on behalf of / see: themselves, or (team lead) their direct
  // reports, or (management) everyone.
  //
  // Owner's 2026-12-03 report: an AM Team Lead only saw ONE of her agents here. Root cause:
  // manager_id was only ever reliably populated for a single agent — the rest of the "Account
  // Management" team had it left null — so the strict `manager_id === currentUser.id` check quietly
  // excluded everyone else. Elsewhere in the app (DailyOperationsModule's own team-lead scoping)
  // the same case is handled by ALSO matching on the shared team name, not manager_id alone, so
  // this now does the same: manager_id stays the primary signal (future-proofing sub-team leads who
  // should NOT see the whole department), with team equality as a fallback that covers every agent
  // sharing this team lead's own team, whether or not manager_id was ever set for them.
  const visibleAgentIds = useMemo(() => {
    if (isManagement) return null; // null = no restriction
    if (isTeamLead) {
      const reportIds = users
        .filter((u) => u.role === 'am_agent' && (u.manager_id === currentUser.id || u.team === currentUser.team))
        .map((u) => u.id);
      return new Set([currentUser.id, ...reportIds]);
    }
    return new Set([currentUser.id]);
  }, [isManagement, isTeamLead, users, currentUser.id, currentUser.team]);

  const agentOptions = useMemo(() => {
    if (isManagement) return users.filter((u) => u.role === 'am_agent' || u.role === 'am_team_lead');
    if (isTeamLead) {
      return users.filter((u) => u.role === 'am_agent' && (u.manager_id === currentUser.id || u.team === currentUser.team));
    }
    return [];
  }, [isManagement, isTeamLead, users, currentUser.id, currentUser.team]);

  // The AM Renewal client pool: every client this AM is responsible for right now (am_agent_id —
  // same scoping used everywhere else in the app, e.g. AMQueue/MyWorkHub), not only the ones they
  // personally registered through this page's own "New Client" event. am_renewal_registered_by
  // still tags which of those were self-added (shown as a badge below) rather than restricting
  // the list — owner's 2026-11-19 clarification: renewal tracking covers everyone assigned to the
  // AM, including clients Sales originally registered and simply assigned to them.
  const amRenewalClients = useMemo(() => {
    return clients.filter((c) => {
      if (!c.am_agent_id) return false;
      if (visibleAgentIds && !visibleAgentIds.has(c.am_agent_id)) return false;
      if (agentFilter && c.am_agent_id !== agentFilter) return false;
      return true;
    });
  }, [clients, visibleAgentIds, agentFilter]);

  // Upsell tab (2026-12-03) — same visibility scope as amRenewalClients above, filtered down to
  // this viewer's own clients' Upsell history, newest first. Owner's 2026-12-04 request: respects
  // the same shared From/To range as every other tab, matched against each event's own created_at
  // (same field employeeStats already uses for Upsell's date range).
  const amRenewalUpsellEvents = useMemo(() => {
    const visibleClientIds = new Set(amRenewalClients.map((c) => c.id));
    return clientUpsellEvents
      .filter(
        (e) =>
          visibleClientIds.has(e.client_id) &&
          (!dueDateFrom || e.created_at.slice(0, 10) >= dueDateFrom) &&
          (!dueDateTo || e.created_at.slice(0, 10) <= dueDateTo)
      )
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }, [clientUpsellEvents, amRenewalClients, dueDateFrom, dueDateTo]);

  // New Client tab (2026-12-03 owner request): each of the 3 "Register Event" actions gets its
  // own tab showing only the events it created — Renewal → Achievements/Due, Upsell → Upsell
  // above, and this one for "New Client" — clients whose am_renewal_registered_by was actually
  // set by that event (never inferred from am_agent_id alone, same scoping rule the file's top
  // comment already documents for amRenewalClients), newest-registered first. Owner's 2026-12-04
  // request: respects the same shared From/To range too, matched against the client's own
  // created_at (its registration date).
  const amRenewalNewClientEvents = useMemo(() => {
    return amRenewalClients
      .filter(
        (c) =>
          !!c.am_renewal_registered_by &&
          (!dueDateFrom || (c.created_at || '').slice(0, 10) >= dueDateFrom) &&
          (!dueDateTo || (c.created_at || '').slice(0, 10) <= dueDateTo)
      )
      .slice()
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
  }, [amRenewalClients, dueDateFrom, dueDateTo]);

  // Owner's 2026-12-03 report: this page felt slow to load even with a small visible client
  // count. The cause: paidForCycle/hasCyclePayment/latestDuration (called once per ROW, on every
  // render) were each re-scanning clientRenewalPayments — company-wide, not just this AM's
  // clients — from scratch with .filter()/.some(). That cost scales with the TOTAL number of
  // payments across the whole system, not with how many rows are actually on screen, which is
  // exactly why it stayed slow even though "the count isn't big" from this AM's own point of
  // view. Indexed once here instead (grouped by client_id), so every row's lookup is O(1) against
  // this map rather than O(total payments) against the raw array. Same fix applied to
  // clientContracts below (contractsByClientId) for the same reason.
  const paymentsByClientId = useMemo(() => {
    const map = new Map<string, ClientRenewalPaymentRecord[]>();
    for (const p of clientRenewalPayments) {
      const list = map.get(p.client_id);
      if (list) list.push(p);
      else map.set(p.client_id, [p]);
    }
    return map;
  }, [clientRenewalPayments]);

  const contractsByClientId = useMemo(() => {
    const map = new Map<string, ClientContractRecord[]>();
    for (const c of clientContracts) {
      const list = map.get(c.client_id);
      if (list) list.push(c);
      else map.set(c.client_id, [c]);
    }
    return map;
  }, [clientContracts]);

  // Same indexing reasoning as paymentsByClientId/contractsByClientId above — the "full details"
  // popover (ClientRenewalDetailsPopover) now also needs a client's Upsells, and re-scanning the
  // whole clientUpsellEvents array with .filter() on every open would have the same unnecessary
  // "scales with the total, not with what's on screen" cost those two were fixed for.
  const clientUpsellEventsByClientId = useMemo(() => {
    const map = new Map<string, ClientUpsellEventRecord[]>();
    for (const u of clientUpsellEvents) {
      const list = map.get(u.client_id);
      if (list) list.push(u);
      else map.set(u.client_id, [u]);
    }
    return map;
  }, [clientUpsellEvents]);

  // Bug found 2026-12-03 (owner report: a renewal an AM confirmed and got paid for never showed
  // in Achievements, even though its amount correctly counted toward Team Performance). Root
  // cause: record_client_renewal_payment/confirm_client_renewal (the Supabase RPCs) always set
  // clients.renewal_history_count to the SAME sequence number as the renewal/payment they just
  // confirmed — renewal_history_count is "the latest CONFIRMED sequence", not "one behind it".
  // cycleSequence above (count + 1) is the NEXT, not-yet-confirmed sequence — correct for the
  // "Renewal #N (not yet confirmed)" badge, but a payment can never match count+1: the instant one
  // is recorded, the RPC bumps count to equal THAT payment's own sequence in the same transaction,
  // so by the time this page reads it back, cycleSequence has already moved one further ahead
  // again. paidForCycle/hasCyclePayment using cycleSequence were therefore structurally unable to
  // ever match an existing payment — confirmed against this client's real data (renewal_history_
  // count = 5, one payment on file with renewal_sequence = 5; cycleSequence computed 6, which
  // nothing will ever match). That silently kept Achievements empty of every renewal ever
  // confirmed, and made "Paid"/"Remaining" read 0/full value on every row regardless of what was
  // actually paid.
  const latestConfirmedSequence = (client: ClientRecord) => client.renewal_history_count ?? 0;

  const paidForCycle = (client: ClientRecord) => {
    // Due rows represent the UPCOMING, not-yet-confirmed cycle — which, per the comment above, can
    // never have a payment on file yet (paying it immediately confirms it, moving it out of "due").
    // Only the Achievements tab needs a real figure here: how much was actually paid toward the
    // client's latest CONFIRMED cycle.
    if (activeSubTab !== 'achievements') return 0;
    const seq = latestConfirmedSequence(client);
    if (seq === 0) return 0;
    return (paymentsByClientId.get(client.id) || [])
      .filter((p) => p.renewal_sequence === seq)
      .reduce((sum, p) => sum + p.amount_paid, 0);
  };

  // Used only to decide Achievements membership now (see dueClients below for why Due no longer
  // gates on this at all) — true once the client's latest confirmed cycle has its payment on file,
  // which, per the RPCs' own invariant, is always the case once renewal_history_count > 0.
  const hasCyclePayment = (client: ClientRecord) => {
    const seq = latestConfirmedSequence(client);
    if (seq === 0) return false;
    return (paymentsByClientId.get(client.id) || []).some((p) => p.renewal_sequence === seq);
  };

  const latestDuration = (client: ClientRecord): 1 | 3 | 6 | 12 | null => {
    const payments = (paymentsByClientId.get(client.id) || [])
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return payments[0]?.renewal_duration_months ?? null;
  };

  // Owner's 2026-12-03 request: "Paid To" (the payment method/channel) must be visible on the
  // main table too, not only inside Payment History — same "most recent payment wins" convention
  // latestDuration already uses.
  const latestPaymentChannel = (client: ClientRecord): RenewalPaymentChannel | null => {
    const payments = (paymentsByClientId.get(client.id) || [])
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return payments[0]?.payment_channel ?? null;
  };

  // Owner's 2026-12-05 request: every tab should show who actually performed the event — Upsell
  // and New Client already show this (recorded_by / am_renewal_registered_by); the shared
  // Due/Achievements table had no equivalent column at all. Prefer the latest PAYMENT's
  // recorded_by (same ledger the Paid/Remaining columns already read from this table), falling
  // back to the latest EVENT's recorded_by for a pre-ledger renewal that has no payment row yet.
  const latestRecordedByUserId = (client: ClientRecord): string | null => {
    const latestPayment = (paymentsByClientId.get(client.id) || [])
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (latestPayment) return latestPayment.recorded_by;
    const latestEvent = (clientRenewalEventsByClientId[client.id] || [])
      .slice()
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return latestEvent?.recorded_by ?? null;
  };

  const recordedByLabel = (client: ClientRecord): string => {
    const id = latestRecordedByUserId(client);
    if (!id) return '—';
    return users.find((u) => u.id === id)?.name || id;
  };

  // Owner's 2026-12-05 correction: an Upsell and a renewal are unrelated business events — they
  // only ever shared clients.renewal_value as a technical coincidence. Edit is therefore always
  // available on every Upsell now; update_client_upsell_event (20270235000000) scopes its own
  // recompute to exactly this Upsell's cycle (up to the next renewal, if any) and only touches
  // the client's live current value when this cycle is still the current one — so there's no
  // case left where editing a value is actually unsafe or needs to be blocked in the UI.

  // Shared Save/Delete handlers for the Upsell tab's inline Edit/Delete — used by both the
  // desktop table and the phone card layout below, so the two can never drift apart.
  const saveUpsellEdit = async (event: ClientUpsellEventRecord, client: ClientRecord | undefined) => {
    const valueNum = Number(upsellValueInput);
    if (!upsellValueInput || Number.isNaN(valueNum) || valueNum <= 0) {
      setUpsellRowError({ id: event.id, message: 'Enter a positive added value.' });
      return;
    }
    setUpsellBusyId(event.id);
    setUpsellRowError(null);
    try {
      await onUpdateUpsellEvent(event.id, {
        services: client ? getClientServices(client) : [],
        other_services: client ? getClientCustomServices(client) : [],
        added_value: valueNum,
        added_service: (event.services_added[0] as ServiceType) ?? null,
        added_other_service: event.other_services_added[0] ?? null,
        payment_channel: upsellPaymentChannelInput || null,
      });
      setEditingUpsellId(null);
    } catch (err) {
      setUpsellRowError({ id: event.id, message: getErrorMessage(err, 'Could not save this Upsell.') });
    } finally {
      setUpsellBusyId(null);
    }
  };

  const saveNewClientPaymentChannel = async (client: ClientRecord) => {
    if (!onUpdateClientDetails) return;
    if (!newClientPaymentChannelInput) {
      setNewClientPaymentChannelError({ id: client.id, message: 'Pick a payment channel.' });
      return;
    }
    setNewClientPaymentChannelBusyId(client.id);
    setNewClientPaymentChannelError(null);
    try {
      await onUpdateClientDetails(client.id, {
        am_renewal_registration_payment_channel: newClientPaymentChannelInput,
      });
      setEditingNewClientPaymentChannelId(null);
    } catch (err) {
      setNewClientPaymentChannelError({
        id: client.id,
        message: getErrorMessage(err, 'Could not save the payment channel.'),
      });
    } finally {
      setNewClientPaymentChannelBusyId(null);
    }
  };

  const deleteUpsellEvent = async (event: ClientUpsellEventRecord, clientName: string) => {
    if (!window.confirm(`Delete this Upsell (+${event.added_value.toLocaleString()}) for "${clientName}"? This cannot be undone.`)) return;
    setUpsellBusyId(event.id);
    setUpsellRowError(null);
    try {
      await onDeleteUpsellEvent(event.id);
    } catch (err) {
      setUpsellRowError({ id: event.id, message: getErrorMessage(err, 'Could not delete this Upsell.') });
    } finally {
      setUpsellBusyId(null);
    }
  };

  // Most clients have no client_renewal_payments row yet (renewal_value/duration only get set
  // once a payment is logged through this page), so fall back to the client's existing contract
  // fields — the real figures already on record for them — instead of showing a blank dash for
  // every client who hasn't been through a Renewal event here yet.
  const effectiveRenewalValue = (client: ClientRecord): number | null =>
    client.renewal_value ?? client.contract_value ?? null;

  const effectiveDurationMonths = (client: ClientRecord): number | null =>
    latestDuration(client) ?? client.contract_duration_months ?? null;

  const formatDuration = (months: number | null): string => {
    if (months == null) return '—';
    const standard = DURATION_OPTIONS.find((d) => d.value === months);
    if (standard) return standard.label;
    return months === 1 ? '1 month' : `${months} months`;
  };

  const remainingForCycle = (client: ClientRecord) => {
    const value = effectiveRenewalValue(client);
    if (value == null) return null;
    return Math.max(0, value - paidForCycle(client));
  };

  const matchesServiceFilter = (client: ClientRecord) =>
    !serviceFilter || getClientServices(client).includes(serviceFilter);

  const matchesDurationFilter = (client: ClientRecord) =>
    !durationFilter || effectiveDurationMonths(client) === durationFilter;

  const matchesCompanyFilter = (client: ClientRecord) =>
    !companyFilter || client.company === companyFilter;

  // "Due": has an upcoming renewal_date, and (when the AM has set one) within the manually-picked
  // date range — an empty bound means that side is unrestricted. No longer gated on
  // hasCyclePayment (fixed above, 2026-12-03): a client's UPCOMING cycle can never already have a
  // payment on file — the moment one is recorded it becomes their latest CONFIRMED cycle, not the
  // pending one — so this check was always a no-op here before the fix, and would have started
  // wrongly hiding every client who's ever renewed at all now that hasCyclePayment means something
  // real. Removing it changes nothing about which clients show up here; it only removes dead code
  // that the fix above would otherwise have turned into a genuine regression.
  const dueClients = useMemo(() => {
    return amRenewalClients.filter((c) => {
      if (!c.renewal_date) return false;
      if (dueDateFrom && c.renewal_date < dueDateFrom) return false;
      if (dueDateTo && c.renewal_date > dueDateTo) return false;
      return matchesServiceFilter(c) && matchesDurationFilter(c) && matchesCompanyFilter(c);
    });
  }, [amRenewalClients, serviceFilter, durationFilter, companyFilter, dueDateFrom, dueDateTo]);

  // Owner's 2026-12-04 request: Achievements now respects the same shared From/To range as every
  // other tab (previously deliberately unrestricted — see history below) — matches by the latest
  // CONFIRMED cycle's own payment date(s), same field/convention employeeStats already uses for
  // its own date range, so "Achieved" everywhere on this page stays consistent with what's
  // actually shown here.
  const matchesAchievedDateFilter = (client: ClientRecord) => {
    if (!dueDateFrom && !dueDateTo) return true;
    const seq = latestConfirmedSequence(client);
    if (seq === 0) return false;
    return (paymentsByClientId.get(client.id) || []).some(
      (p) =>
        p.renewal_sequence === seq &&
        (!dueDateFrom || p.payment_date >= dueDateFrom) &&
        (!dueDateTo || p.payment_date <= dueDateTo)
    );
  };

  // "Achievements": everything already renewed this cycle — full or partial payment, owner's own
  // rule — within the shared From/To range (2026-12-04; was unrestricted before that).
  const achievedClients = useMemo(() => {
    return amRenewalClients.filter(
      (c) =>
        hasCyclePayment(c) &&
        matchesAchievedDateFilter(c) &&
        matchesServiceFilter(c) &&
        matchesDurationFilter(c) &&
        matchesCompanyFilter(c)
    );
  }, [amRenewalClients, clientRenewalPayments, serviceFilter, durationFilter, companyFilter, dueDateFrom, dueDateTo]);

  const achievementsPageCount = Math.max(1, Math.ceil(achievedClients.length / ACHIEVEMENTS_PAGE_SIZE));
  // Clamp rather than reset-on-every-filter-change: a filter narrowing the list past the current
  // page just lands you on the new last page instead of silently jumping back to page 1 under you.
  const clampedAchievementsPage = Math.min(achievementsPage, achievementsPageCount);
  const pagedAchievedClients = useMemo(
    () =>
      achievedClients.slice(
        (clampedAchievementsPage - 1) * ACHIEVEMENTS_PAGE_SIZE,
        clampedAchievementsPage * ACHIEVEMENTS_PAGE_SIZE
      ),
    [achievedClients, clampedAchievementsPage]
  );
  const rows = activeSubTab === 'due' ? dueClients : activeSubTab === 'achievements' ? pagedAchievedClients : [];

  // Owner's 2026-12-05 request: "Achievements" (the new combined feed, distinct from the pure
  // "Renewal" tab above) merges Renewal + Upsell + New Client into ONE list, each row tagged by
  // type, newest first, each showing who did it — same recordedByLabel/registeredByUser pattern
  // every other tab already uses. achievedClients (unpaged) is used here, not pagedAchievedClients
  // — this feed has its own date, newest-first ordering across all three types, not the
  // Achievements-tab-specific pagination.
  type CombinedAchievementRow = {
    key: string;
    type: 'Renewal' | 'Upsell' | 'New Client';
    date: string;
    client: ClientRecord;
    detail: string;
    value: number | null;
    recordedByUserId: string | null;
  };
  const combinedAchievementRows = useMemo((): CombinedAchievementRow[] => {
    const renewalRows: CombinedAchievementRow[] = achievedClients.map((client) => {
      const seq = latestConfirmedSequence(client);
      const payments = (paymentsByClientId.get(client.id) || []).filter((p) => p.renewal_sequence === seq);
      const latestPayment = payments.slice().sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const latestEvent = (clientRenewalEventsByClientId[client.id] || [])
        .filter((e) => e.renewal_sequence === seq)
        .slice()
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return {
        key: `renewal-${client.id}-${seq}`,
        type: 'Renewal',
        date: (latestPayment?.payment_date || latestEvent?.actual_renewal_date || client.renewal_date || '').slice(0, 10),
        client,
        detail: `Renewal #${seq}`,
        value: effectiveRenewalValue(client),
        recordedByUserId: latestPayment?.recorded_by ?? latestEvent?.recorded_by ?? null,
      };
    });
    const upsellRows: CombinedAchievementRow[] = amRenewalUpsellEvents.map((event) => {
      const client = clients.find((c) => c.id === event.client_id);
      const addedLabel =
        [...event.services_added.map((s) => SERVICE_LABELS[s] || s), ...event.other_services_added].join(', ') || '—';
      return {
        key: `upsell-${event.id}`,
        type: 'Upsell',
        date: event.created_at.slice(0, 10),
        client: client || ({ id: event.client_id, name: event.client_id } as ClientRecord),
        detail: addedLabel,
        value: event.added_value,
        recordedByUserId: event.recorded_by,
      };
    });
    const newClientRows: CombinedAchievementRow[] = amRenewalNewClientEvents.map((client) => ({
      key: `new_client-${client.id}`,
      type: 'New Client',
      date: (client.created_at || '').slice(0, 10),
      client,
      detail: getClientServices(client).map((s) => SERVICE_LABELS[s] || s).join(', ') || '—',
      value: client.contract_value ?? null,
      recordedByUserId: client.am_renewal_registered_by ?? null,
    }));
    return [...renewalRows, ...upsellRows, ...newClientRows].sort((a, b) => b.date.localeCompare(a.date));
  }, [achievedClients, amRenewalUpsellEvents, amRenewalNewClientEvents, clients, paymentsByClientId, clientRenewalEventsByClientId]);

  // Service filter stats: of every AM-Renewal client this viewer can see, how many currently
  // carry the selected service (whether they started with it or an Upsell event added it) —
  // getClientServices already reflects any Upsell merge, so this needs no separate tracking.
  const serviceStats = useMemo(() => {
    if (!serviceFilter) return null;
    const total = amRenewalClients.length;
    const count = amRenewalClients.filter((c) => getClientServices(c).includes(serviceFilter)).length;
    return { count, total, pct: total === 0 ? 0 : Math.round((count / total) * 100) };
  }, [amRenewalClients, serviceFilter]);

  // Owner's 2026-12-05 request: Target must move with the same From/To range Achieved already
  // follows (see employeeStats' 2026-12-02 note below), not stay pinned to today's real calendar
  // month regardless of what period the AM is looking at — viewing a past month's Achieved used to
  // get compared against the CURRENT month's Target, producing a meaningless percentage.
  //
  // Owner's follow-up clarification (same day): the company's own "month" is the fixed 24th-to-23rd
  // billing cycle businessMonthKeyFor implements above, not the calendar month — so dueDateFrom=
  // 2026-11-24 must map to the SAME target row as dueDateFrom=2026-12-01 (both fall in the cycle
  // named "December"), not to November's row. A bare .slice(0, 7) here would have silently split
  // one real business month's range across two different (and likely both-wrong) target rows.
  //
  // Two different things share this range now:
  //  - DISPLAY: every target below is summed across every business-cycle month the selected range
  //    touches (same empty-bound-means-unrestricted convention as every other tab) — so a range
  //    spanning several cycles adds up each of their targets, same as Achieved already adds up
  //    every payment in that span regardless of how many months it covers.
  //  - EDIT: renewal_employee_targets/renewal_overall_targets are still one row per single
  //    business-cycle month, so Save still needs exactly one month to write to — the cycle the
  //    selected range's own start (dueDateFrom) falls in, falling back to today's own cycle only
  //    when no range is set at all.
  const targetRangeStartMonth = dueDateFrom ? businessMonthKeyFor(dueDateFrom) : null;
  const targetRangeEndMonth = dueDateTo ? businessMonthKeyFor(dueDateTo) : null;
  const month = targetRangeStartMonth || businessMonthKeyFor(new Date().toISOString().slice(0, 10));
  const targetMonthInRange = (targetMonth: string) =>
    (!targetRangeStartMonth || targetMonth.slice(0, 7) >= targetRangeStartMonth) &&
    (!targetRangeEndMonth || targetMonth.slice(0, 7) <= targetRangeEndMonth);
  const employeeStats = useMemo(() => {
    const scopedIds = visibleAgentIds ? Array.from(visibleAgentIds) : agentOptions.map((u) => u.id);
    const achievedByEmployee = new Map<string, number>();
    // Owner's 2026-12-02 fix: "Achieved" here used to be pinned to the current CALENDAR month
    // (payment_date.slice(0,7) === month), while Due/Achievements already let the AM pick any
    // date range (dueDateFrom/dueDateTo, owner's 2026-11-19 request). That mismatch meant every
    // renewal from a previous month vanished from Team Performance/the quick Achieved summary
    // the moment the calendar rolled over — even though it was still sitting right there in the
    // Achievements tab. Now both use the exact same range (same empty-bound-means-unrestricted
    // convention as dueClients below), so widening the date filter reveals the same renewals
    // everywhere on this page, consistently.
    clientRenewalPayments
      .filter(
        (p) =>
          (!dueDateFrom || p.payment_date >= dueDateFrom) &&
          (!dueDateTo || p.payment_date <= dueDateTo) &&
          (!visibleAgentIds || visibleAgentIds.has(p.recorded_by))
      )
      .forEach((p) => {
        achievedByEmployee.set(p.recorded_by, (achievedByEmployee.get(p.recorded_by) || 0) + p.amount_paid);
      });

    // Owner's 2026-12-03 request: an Upsell counts toward the same AM's "Achieved" figure here,
    // same date range as renewal payments above — added_value is the delta it added, never the
    // client's whole new total (which would double-count whatever was already credited earlier).
    clientUpsellEvents
      .filter(
        (e) =>
          (!dueDateFrom || e.created_at.slice(0, 10) >= dueDateFrom) &&
          (!dueDateTo || e.created_at.slice(0, 10) <= dueDateTo) &&
          (!visibleAgentIds || visibleAgentIds.has(e.recorded_by))
      )
      .forEach((e) => {
        achievedByEmployee.set(e.recorded_by, (achievedByEmployee.get(e.recorded_by) || 0) + e.added_value);
      });

    // Owner's 2026-12-05 request: a brand-new client's FULL value counts toward the registering
    // AM's "Achieved" figure here too — renewal payments, Upsells and New Client registrations are
    // all a financial result the same way, so all three get summed into the same total per AM.
    // Unlike the Upsell case above (added_value — a delta on top of an existing base), a New
    // Client has no earlier base to avoid double-counting against, so its own full contract/
    // renewal value is what's credited, same date range (matched against the client's own
    // created_at/registration date, same field amRenewalNewClientEvents already uses) and the
    // same visibility scoping (against am_renewal_registered_by, the actual registering AM, not
    // am_agent_id, which can differ when a client was later reassigned).
    clients
      .filter(
        (c) =>
          !!c.am_renewal_registered_by &&
          (!dueDateFrom || (c.created_at || '').slice(0, 10) >= dueDateFrom) &&
          (!dueDateTo || (c.created_at || '').slice(0, 10) <= dueDateTo) &&
          (!visibleAgentIds || visibleAgentIds.has(c.am_renewal_registered_by))
      )
      .forEach((c) => {
        const registeredBy = c.am_renewal_registered_by as string;
        const value = Number(c.contract_value ?? c.renewal_value ?? 0);
        if (!Number.isNaN(value) && value > 0) {
          achievedByEmployee.set(registeredBy, (achievedByEmployee.get(registeredBy) || 0) + value);
        }
      });

    // When an Agent filter is set, show ONLY that agent — not that agent plus every other
    // employee who happens to have a target set for this month (the earlier bug: Farah kept
    // showing up alongside Malak because the target-holder list was merged in unconditionally,
    // regardless of the filter).
    const ids = agentFilter
      ? new Set([agentFilter])
      : new Set([
          ...scopedIds,
          ...renewalEmployeeTargets
            .filter((t) => targetMonthInRange(t.month) && (!visibleAgentIds || visibleAgentIds.has(t.employee_id)))
            .map((t) => t.employee_id),
        ]);

    const rows = Array.from(ids).map((employeeId) => {
      const user = users.find((u) => u.id === employeeId);
      // Summed, not a single find() — a range spanning several months adds up each of their
      // targets (see this block's own 2026-12-05 note above), same as achievedByEmployee above
      // already sums every payment/upsell across however many months the range covers.
      const matchingTargets = renewalEmployeeTargets.filter(
        (t) => t.employee_id === employeeId && targetMonthInRange(t.month)
      );
      const target = matchingTargets.length > 0
        ? matchingTargets.reduce((sum, t) => sum + t.target_value, 0)
        : null;
      return {
        employeeId,
        name: user?.name || employeeId,
        isTeamLead: user?.role === 'am_team_lead',
        achieved: achievedByEmployee.get(employeeId) || 0,
        target,
      };
    });

    // Team Leads listed first (owner's request — e.g. Shahd, as team lead, should appear at the
    // top with a "(TL)" tag), everyone else keeps their existing relative order after that.
    return rows.sort((a, b) => Number(b.isTeamLead) - Number(a.isTeamLead));
  }, [clientRenewalPayments, clientUpsellEvents, clients, renewalEmployeeTargets, users, targetRangeStartMonth, targetRangeEndMonth, dueDateFrom, dueDateTo, visibleAgentIds, agentOptions, agentFilter]);

  // Quick Target/Achieved summary shown on the Due and Achievements tabs (not just buried inside
  // the separate Team Performance tab) — owner's 2026-11-19 request, then 2026-12-02 request to
  // make "Target" here its own single team-wide editable number (renewal_overall_targets) instead
  // of a sum of the per-employee targets below — those two are now independent on purpose: this
  // one answers "what's the team's overall goal", the Team Performance tab still answers "how is
  // each person doing against their own number". "Achieved" stays exactly what it was: a live sum
  // of real client_renewal_payments rows, never itself editable.
  // Summed across every month the selected range touches, same reasoning as employeeStats'
  // per-employee target above (2026-12-05).
  const overallTarget = renewalOverallTargets
    .filter((t) => targetMonthInRange(t.month))
    .reduce((sum, t) => sum + t.target_value, 0);
  const targetAchievedSummary = useMemo(() => {
    const totalAchieved = employeeStats.reduce((sum, row) => sum + row.achieved, 0);
    const pct = overallTarget > 0 ? Math.round((totalAchieved / overallTarget) * 100) : null;
    return { totalAchieved, totalTarget: overallTarget, pct };
  }, [employeeStats, overallTarget]);

  const paymentClient = paymentClientId ? clients.find((c) => c.id === paymentClientId) : null;
  const installmentClient = installmentClientId ? clients.find((c) => c.id === installmentClientId) : null;
  const upsellClient = upsellClientId ? clients.find((c) => c.id === upsellClientId) : null;
  const historyClient = historyClientId ? clients.find((c) => c.id === historyClientId) : null;
  const paymentHistoryClient = paymentHistoryClientId ? clients.find((c) => c.id === paymentHistoryClientId) : null;
  const detailsClient = detailsClientId ? clients.find((c) => c.id === detailsClientId) : null;

  // Default anchor for popovers triggered from the search-first flows (Renewal/Upsell Events),
  // which have no specific row to anchor to — placed just under the top bar, roughly centered.
  const defaultPopoverAnchor = () => ({
    x: typeof window !== 'undefined' ? Math.max(16, window.innerWidth / 2 - 170) : 0,
    y: 180,
  });

  // Shared between the desktop table row and the mobile card below (owner's 2026-12-01 request:
  // the Renewals page needs to work as well on a phone as on a laptop) so the two layouts never
  // drift out of sync with each other.
  const renderRenewalHistoryCell = (client: ClientRecord) => {
    const events = clientRenewalEventsByClientId[client.id] || [];
    if (events.length === 0) {
      // Owner's 2026-12-01 request: show which renewal cycle this will be (1st, 2nd, ...) for
      // every client, per-row — not hidden until a renewal is actually confirmed. cycleSequence
      // is the same "next sequence number" Register Event/Record Payment already use when
      // confirming one. Not yet clickable (nothing to view/edit/delete until it exists).
      return (
        <span className="text-stone-500">
          Renewal #{cycleSequence(client)} <span className="text-stone-600">(not yet confirmed)</span>
        </span>
      );
    }
    const last = events[events.length - 1];
    return (
      <button
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
          setHistoryClientId(client.id);
        }}
        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-stone-800/50 hover:bg-stone-700/60 border border-stone-700/40 transition-colors"
        title="View this client's full renewal history"
      >
        <Clock className="w-3 h-3 text-stone-400" />
        <span className="font-mono">#{last.renewal_sequence}</span>
        <span className="text-stone-400">· {last.actual_renewal_date}</span>
      </button>
    );
  };

  const renderRowActions = (client: ClientRecord) => {
    const clientPayments = paymentsByClientId.get(client.id) || [];
    const lastPayment =
      clientPayments.length > 0
        ? clientPayments.slice().sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
        : undefined;
    return (
      <div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
              setPaymentClientId(client.id);
            }}
            className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-purple-600 hover:bg-purple-500 transition-colors whitespace-nowrap"
          >
            Record Payment
          </button>
          {/* Owner's 2026-12-02 request: a client paying in installments already has a confirmed
              renewal (the first Record Payment call did that) — a second/third installment
              toward that SAME deal belongs here, not as another "Record Payment" (which would
              wrongly start a brand new renewal). Only offered once there's an existing payment to
              add on top of. */}
          {lastPayment && (
            <button
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                setInstallmentClientId(client.id);
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-stone-200 bg-stone-800/60 hover:bg-stone-700/60 transition-colors whitespace-nowrap"
            >
              Add Payment
            </button>
          )}
          {/* Owner's 2026-12-01 request: edit/delete the latest logged payment directly from the
              row, instead of needing to open "Payment History" (via the Paid column) first. Only
              shown once a payment has actually been logged for this client — nothing to
              edit/delete before then. */}
          {lastPayment && (
            <>
              <button
                title={`Edit Renewal #${lastPayment.renewal_sequence} payment`}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                  setPendingEditPaymentId(lastPayment.id);
                  setPaymentHistoryClientId(client.id);
                }}
                className="p-1.5 rounded-lg text-stone-300 bg-stone-800/60 hover:bg-stone-700/60 transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                disabled={deletingPaymentId === lastPayment.id}
                title={`Delete Renewal #${lastPayment.renewal_sequence} payment`}
                onClick={async () => {
                  if (
                    !window.confirm(
                      `Delete this payment (${lastPayment.amount_paid.toLocaleString()}) for "${client.name}"? This also removes its uploaded files. This cannot be undone.`
                    )
                  ) {
                    return;
                  }
                  setRowDeleteError(null);
                  setDeletingPaymentId(lastPayment.id);
                  try {
                    await onDeleteRenewalPayment(lastPayment.id);
                  } catch (err) {
                    setRowDeleteError({
                      clientId: client.id,
                      message: getErrorMessage(err, 'Could not delete this payment.'),
                    });
                  } finally {
                    setDeletingPaymentId(null);
                  }
                }}
                className="p-1.5 rounded-lg text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
        {rowDeleteError?.clientId === client.id && (
          <p className="text-[11px] text-rose-400 mt-1 max-w-[220px]">{rowDeleteError.message}</p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Top bar: filters + Register Event */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg">
        <div className="flex flex-wrap items-end gap-2.5">
          {(isManagement || isTeamLead) && (
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
            >
              <option value="">All Agents</option>
              {agentOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={serviceFilter}
            onChange={(e) => setServiceFilter(e.target.value as ServiceType | '')}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
          >
            <option value="">All Services</option>
            {CORE_SERVICE_FILTERS.map((s) => (
              <option key={s} value={s}>
                {SERVICE_LABELS[s]}
              </option>
            ))}
          </select>
          <select
            value={durationFilter}
            onChange={(e) => setDurationFilter((e.target.value ? Number(e.target.value) : '') as 1 | 3 | 6 | 12 | '')}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
          >
            <option value="">All Durations</option>
            {DURATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            value={companyFilter}
            onChange={(e) => setCompanyFilter(e.target.value as ClientCompanyId | '')}
            className="px-2.5 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200 focus:outline-none focus:ring-1 focus:ring-purple-500/50"
          >
            <option value="">All Companies</option>
            {CLIENT_COMPANY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {/* Owner's 2026-12-04 request: every tab on this page (not just Due) should have this
              same date-range filter, and they should all "listen to each other" — i.e. one shared
              range, not a separate one per tab. Reusing dueDateFrom/dueDateTo as-is (rather than
              adding per-tab state) is what makes that sharing automatic: moving the range from any
              tab changes what the others show too. Each tab applies it to whichever date field
              actually means something for that tab's own rows (see achievedClients/
              amRenewalUpsellEvents/amRenewalNewClientEvents below) — only the label here is
              generic now instead of "Due from/to", since the same control means something
              different depending on which tab is open. */}
          {(activeSubTab === 'due' ||
            activeSubTab === 'achievements' ||
            activeSubTab === 'new_client' ||
            activeSubTab === 'upsell') && (
            <>
              <label className="flex flex-col text-[10px] text-stone-500">
                From
                <input
                  type="date"
                  value={dueDateFrom}
                  onChange={(e) => setDueDateFrom(e.target.value)}
                  className="mt-0.5 px-2 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200"
                />
              </label>
              <label className="flex flex-col text-[10px] text-stone-500">
                To
                <input
                  type="date"
                  value={dueDateTo}
                  onChange={(e) => setDueDateTo(e.target.value)}
                  className="mt-0.5 px-2 py-1.5 rounded-lg text-xs bg-stone-900/50 border border-stone-700/50 text-stone-200"
                />
              </label>
            </>
          )}
          {serviceStats && (
            <span className="text-[11px] px-2 py-1.5 rounded-full bg-purple-700 text-white">
              {SERVICE_LABELS[serviceFilter as ServiceType]}: {serviceStats.count}/{serviceStats.total} ({serviceStats.pct}%)
            </span>
          )}
        </div>

        <div className="relative">
          <button
            onClick={() => setIsEventMenuOpen((v) => !v)}
            className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 shadow-sm hover:shadow-md transition-all flex items-center gap-1.5"
          >
            Register Event <ChevronDown className="w-3.5 h-3.5" />
          </button>
          {isEventMenuOpen && (
            // Anchored to the right edge of the button (not the left) and capped to the viewport
            // width, so it never runs off-screen when the button sits near the right edge of a
            // narrow or zoomed-in layout — the earlier left-0/w-56 version did exactly that.
            <div className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-stone-700/50 bg-stone-900 shadow-2xl z-20 overflow-hidden">
              <button
                onClick={() => {
                  setIsEventMenuOpen(false);
                  setRenewalSearchOpen(true);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-purple-900/20 transition-colors"
              >
                <span className="block text-xs font-bold text-stone-100">Renewal</span>
                <span className="block text-[11px] text-stone-400">Log a payment for an existing client</span>
              </button>
              <button
                onClick={() => {
                  setIsEventMenuOpen(false);
                  onOpenNewClientEvent?.();
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-purple-900/20 transition-colors"
              >
                <span className="block text-xs font-bold text-stone-100">New Client</span>
                <span className="block text-[11px] text-stone-400">Register a client you brought in</span>
              </button>
              <button
                onClick={() => {
                  setIsEventMenuOpen(false);
                  setUpsellSearchOpen(true);
                }}
                className="w-full text-left px-3.5 py-2.5 hover:bg-purple-900/20 transition-colors"
              >
                <span className="block text-xs font-bold text-stone-100">Upsell</span>
                <span className="block text-[11px] text-stone-400">Add a service to a client's package</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sub-tabs — segmented control. Owner's 2026-12-05 ordering request: Achievements first,
          then Due, then Renewal, then New Client/Upsell/Team Performance (unchanged). */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-stone-900/40 border border-stone-800/60">
          <button
            onClick={() => setActiveSubTab('all_achievements')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'all_achievements' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
            title="Every event together: renewals, Upsells and new clients registered here"
          >
            Achievements ({achievedClients.length + amRenewalUpsellEvents.length + amRenewalNewClientEvents.length})
          </button>
          <button
            onClick={() => setActiveSubTab('due')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'due' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Due ({dueClients.length})
          </button>
          <button
            onClick={() => setActiveSubTab('achievements')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'achievements' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
            title="Confirmed renewal cycles only — same list the old Achievements tab showed"
          >
            Renewal ({achievedClients.length})
          </button>
          <button
            onClick={() => setActiveSubTab('new_client')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'new_client' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            New Client ({amRenewalNewClientEvents.length})
          </button>
          <button
            onClick={() => setActiveSubTab('upsell')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              activeSubTab === 'upsell' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
            }`}
          >
            Upsell ({amRenewalUpsellEvents.length})
          </button>
          {(isManagement || isTeamLead) && (
            <button
              onClick={() => setActiveSubTab('performance')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                activeSubTab === 'performance' ? 'bg-purple-600 text-white shadow-sm' : 'text-stone-400 hover:text-stone-200'
              }`}
            >
              Team Performance
            </button>
          )}
        </div>

        {/* Owner's 2026-12-05 request: Target/Achieved now show on every sub-tab, not just
            Due/Achievements — the condition that used to gate this is gone. */}
        <div className="flex items-center gap-2 text-[11px]">
          <OverallTargetBadge
            target={targetAchievedSummary.totalTarget}
            month={month}
            canEdit={canManageTargets}
            onSave={onSetOverallTarget}
          />
          <span className="px-2.5 py-1 rounded-full bg-stone-900/50 border border-stone-700/50 text-emerald-400">
            Achieved: <span className="font-bold">{targetAchievedSummary.totalAchieved.toLocaleString()}</span>
          </span>
          {targetAchievedSummary.pct != null && (
            <span
              className={`px-2.5 py-1 rounded-full border font-bold ${
                targetAchievedSummary.pct >= 100
                  ? 'bg-emerald-900/30 border-emerald-700/50 text-emerald-300'
                  : 'bg-stone-900/50 border-stone-700/50 text-stone-300'
              }`}
            >
              {targetAchievedSummary.pct}%
            </span>
          )}
        </div>
      </div>

      {/* Client list — Due / Achievements. Table for md+ (tablet/laptop/desktop); below it, a
          stacked card layout takes over under md (phones) — owner's 2026-12-01 request: this
          page should work as well on a phone as on a PC, not just be technically reachable via
          sideways scrolling. The two layouts read the same computed values per row and share
          renderRenewalHistoryCell/renderRowActions above, so they can't drift apart. */}
      {(activeSubTab === 'due' || activeSubTab === 'achievements') && (
        <div className="hidden md:block rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60 bg-stone-900/40">
                <th className="p-3.5">Client</th>
                <th className="p-3.5">Renewal Date</th>
                <th className="p-3.5">Renewal History</th>
                <th className="p-3.5">Duration</th>
                <th className="p-3.5">Paid To</th>
                <th className="p-3.5">Renewal Value</th>
                <th className="p-3.5">Paid</th>
                <th className="p-3.5">Remaining</th>
                <th className="p-3.5">Team Size</th>
                <th className="p-3.5">Recorded By</th>
                <th className="p-3.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((client) => {
                const remaining = remainingForCycle(client);
                const hasRemaining = remaining != null && remaining > 0;
                const renewalValue = effectiveRenewalValue(client);
                return (
                  <tr
                    key={client.id}
                    className={`border-b border-stone-800/40 hover:bg-stone-800/20 transition-colors ${
                      hasRemaining ? 'bg-amber-500/[0.08]' : ''
                    }`}
                  >
                    <td className="p-3.5 font-bold text-stone-200">
                      {/* Owner's 2026-12-03 request: clicking the client's name opens a new,
                          separate "full details" view — every past renewal with its contract,
                          invoice (transfer screenshot), duration, date and payment method, plus
                          the sibling company — instead of needing to find the separate Renewal
                          History / Payment History badges/buttons. */}
                      <button
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                          setDetailsClientId(client.id);
                        }}
                        className="underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                        title="View this client's full renewal details: contract, invoices, duration, dates and payment method"
                      >
                        {client.name}
                      </button>
                      {hasRemaining && <AlertTriangle className="inline-block w-3.5 h-3.5 text-amber-400 ml-1.5" />}
                      {client.am_renewal_registered_by && (
                        <span className="ml-1.5 align-middle px-1.5 py-0.5 rounded-full text-[10px] font-normal bg-purple-700 text-white">
                          Self-added
                        </span>
                      )}
                    </td>
                    <td className="p-3.5 text-stone-300 font-mono text-xs">{client.renewal_date || '—'}</td>
                    <td className="p-3.5 text-stone-300 text-xs">{renderRenewalHistoryCell(client)}</td>
                    <td className="p-3.5 text-stone-300 text-xs">{formatDuration(effectiveDurationMonths(client))}</td>
                    <td className="p-3.5 text-stone-300 text-xs">
                      {(() => {
                        const channel = latestPaymentChannel(client);
                        return channel ? PAYMENT_CHANNEL_LABELS[channel] : '—';
                      })()}
                    </td>
                    <td className="p-3.5 text-stone-200 font-mono">
                      {renewalValue != null ? renewalValue.toLocaleString() : '—'}
                    </td>
                    <td className="p-3.5 text-emerald-400 font-mono">
                      {(paymentsByClientId.get(client.id)?.length ?? 0) > 0 ? (
                        <button
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                            setPaymentHistoryClientId(client.id);
                          }}
                          className="underline decoration-dotted underline-offset-2 hover:text-emerald-300"
                          title="View, edit or delete this client's logged payments"
                        >
                          {paidForCycle(client).toLocaleString()}
                        </button>
                      ) : (
                        paidForCycle(client).toLocaleString()
                      )}
                    </td>
                    <td className={`p-3.5 font-mono ${hasRemaining ? 'text-amber-400 font-bold' : 'text-stone-400'}`}>
                      {remaining != null ? remaining.toLocaleString() : '—'}
                    </td>
                    <td className="p-3.5 text-stone-300">
                      <span className="inline-flex items-center gap-1 text-xs">
                        <UsersIcon className="w-3 h-3" /> {getRenewalTeamSizeSafe(client, serviceTeamSizeMap)}
                      </span>
                    </td>
                    <td className="p-3.5 text-stone-300 text-xs">{recordedByLabel(client)}</td>
                    <td className="p-3.5">{renderRowActions(client)}</td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="p-6 text-center text-stone-500 text-xs">
                    No clients in this view.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Phone layout for the same Due/Achievements list — stacked cards instead of a 9-column
          table. Shown only under md (the table above takes over from md and up). */}
      {(activeSubTab === 'due' || activeSubTab === 'achievements') && (
        <div className="md:hidden space-y-2.5">
          {rows.map((client) => {
            const remaining = remainingForCycle(client);
            const hasRemaining = remaining != null && remaining > 0;
            const renewalValue = effectiveRenewalValue(client);
            return (
              <div
                key={client.id}
                className={`rounded-2xl border border-stone-800/60 shadow-lg p-3.5 space-y-2.5 ${
                  hasRemaining ? 'bg-amber-500/[0.08]' : 'bg-stone-900/60'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-stone-200 text-sm">
                    <button
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                        setDetailsClientId(client.id);
                      }}
                      className="underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                      title="View this client's full renewal details: contract, invoices, duration, dates and payment method"
                    >
                      {client.name}
                    </button>
                    {hasRemaining && <AlertTriangle className="inline-block w-3.5 h-3.5 text-amber-400 ml-1.5" />}
                    {client.am_renewal_registered_by && (
                      <span className="block mt-1 w-fit px-1.5 py-0.5 rounded-full text-[10px] font-normal bg-purple-700 text-white">
                        Self-added
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-stone-400 shrink-0">
                    <UsersIcon className="w-3 h-3" /> {getRenewalTeamSizeSafe(client, serviceTeamSizeMap)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Renewal Date</div>
                    <div className="text-stone-300 font-mono">{client.renewal_date || '—'}</div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Duration</div>
                    <div className="text-stone-300">{formatDuration(effectiveDurationMonths(client))}</div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Paid To</div>
                    <div className="text-stone-300">
                      {(() => {
                        const channel = latestPaymentChannel(client);
                        return channel ? PAYMENT_CHANNEL_LABELS[channel] : '—';
                      })()}
                    </div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Renewal Value</div>
                    <div className="text-stone-200 font-mono">
                      {renewalValue != null ? renewalValue.toLocaleString() : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Paid</div>
                    <div className="text-emerald-400 font-mono">
                      {(paymentsByClientId.get(client.id)?.length ?? 0) > 0 ? (
                        <button
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                            setPaymentHistoryClientId(client.id);
                          }}
                          className="underline decoration-dotted underline-offset-2"
                          title="View, edit or delete this client's logged payments"
                        >
                          {paidForCycle(client).toLocaleString()}
                        </button>
                      ) : (
                        paidForCycle(client).toLocaleString()
                      )}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Remaining</div>
                    <div className={`font-mono ${hasRemaining ? 'text-amber-400 font-bold' : 'text-stone-400'}`}>
                      {remaining != null ? remaining.toLocaleString() : '—'}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Recorded By</div>
                    <div className="text-stone-300">{recordedByLabel(client)}</div>
                  </div>
                </div>

                <div className="text-xs pt-1 border-t border-stone-800/50">{renderRenewalHistoryCell(client)}</div>

                <div className="pt-1 border-t border-stone-800/50">{renderRowActions(client)}</div>
              </div>
            );
          })}
          {rows.length === 0 && (
            <p className="p-6 text-center text-stone-500 text-xs rounded-2xl border border-stone-800/60 bg-stone-900/60">
              No clients in this view.
            </p>
          )}
        </div>
      )}

      {/* Achievements pagination (2026-12-04): shared by both the desktop table and the mobile
          card list above (both render off the same paged `rows`) — keeps every historical renewal
          reachable (nothing is hidden, just not all rendered/computed at once) while keeping
          render cost flat as the company's history grows. Due doesn't need this: it's already
          naturally bounded by renewal_date. */}
      {activeSubTab === 'achievements' && achievedClients.length > ACHIEVEMENTS_PAGE_SIZE && (
        <div className="flex items-center justify-center gap-3 text-xs text-stone-400">
          <button
            onClick={() => setAchievementsPage((p) => Math.max(1, p - 1))}
            disabled={clampedAchievementsPage <= 1}
            className="px-3 py-1.5 rounded-lg bg-stone-900/60 border border-stone-800/60 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-stone-800/60 transition-colors"
          >
            Previous
          </button>
          <span>
            Page {clampedAchievementsPage} of {achievementsPageCount} ({achievedClients.length} total)
          </span>
          <button
            onClick={() => setAchievementsPage((p) => Math.min(achievementsPageCount, p + 1))}
            disabled={clampedAchievementsPage >= achievementsPageCount}
            className="px-3 py-1.5 rounded-lg bg-stone-900/60 border border-stone-800/60 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-stone-800/60 transition-colors"
          >
            Next
          </button>
        </div>
      )}

      {/* New Client — its own tab (2026-12-03 owner request): every client this viewer registered
          here via Register Event → New Client, distinct from Renewal (Achievements/Due) and
          Upsell below. Doesn't feed Team Performance on its own — only a client's later renewal
          payments/Upsells do — this is purely a log of who brought the client in and when. */}
      {activeSubTab === 'new_client' && (
        <div className="hidden md:block rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60 bg-stone-900/40">
                <th className="p-3.5">Client</th>
                <th className="p-3.5">Date Registered</th>
                <th className="p-3.5">Services</th>
                <th className="p-3.5">Contract Value</th>
                <th className="p-3.5">Paid To</th>
                <th className="p-3.5">Registered By</th>
                <th className="p-3.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {amRenewalNewClientEvents.map((client) => {
                const registeredByUser = users.find((u) => u.id === client.am_renewal_registered_by);
                const servicesLabel = getClientServices(client).map((s) => SERVICE_LABELS[s] || s).join(', ') || '—';
                const isEditingPaymentChannel = editingNewClientPaymentChannelId === client.id;
                return (
                  <tr key={client.id} className="border-b border-stone-800/40 hover:bg-stone-800/20 transition-colors">
                    <td className="p-3.5 font-bold text-stone-200">
                      {/* Owner's 2026-12-05 request: same "full details" popover as every other
                          tab, opened by clicking the client's name here too. */}
                      <button
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                          setDetailsClientId(client.id);
                        }}
                        className="underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                        title="View this client's full renewal details: contract, invoices, duration, dates and payment method"
                      >
                        {client.name}
                      </button>
                    </td>
                    <td className="p-3.5 text-stone-300 font-mono text-xs">{(client.created_at || '').slice(0, 10)}</td>
                    <td className="p-3.5 text-stone-300 text-xs">{servicesLabel}</td>
                    <td className="p-3.5 text-stone-200 font-mono">{(client.contract_value ?? 0).toLocaleString()}</td>
                    <td className="p-3.5 text-stone-300 text-xs">
                      {isEditingPaymentChannel ? (
                        <div className="flex flex-col gap-1">
                          <select
                            value={newClientPaymentChannelInput}
                            onChange={(e) => setNewClientPaymentChannelInput(e.target.value as RenewalPaymentChannel | '')}
                            className="bg-stone-800 border border-stone-700 rounded-lg px-2 py-1 text-xs text-stone-200"
                          >
                            <option value="">Select...</option>
                            {PAYMENT_CHANNEL_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>{PAYMENT_CHANNEL_LABELS[opt]}</option>
                            ))}
                          </select>
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => saveNewClientPaymentChannel(client)}
                              disabled={newClientPaymentChannelBusyId === client.id}
                              className="px-2 py-1 rounded-lg text-xs text-emerald-300 bg-emerald-950/40 hover:bg-emerald-900/50 disabled:opacity-50"
                            >
                              Save
                            </button>
                            <button
                              onClick={() => {
                                setEditingNewClientPaymentChannelId(null);
                                setNewClientPaymentChannelError(null);
                              }}
                              className="px-2 py-1 rounded-lg text-xs text-stone-400 bg-stone-800/60 hover:bg-stone-700/60"
                            >
                              Cancel
                            </button>
                          </div>
                          {newClientPaymentChannelError?.id === client.id && (
                            <p className="text-[11px] text-rose-400">{newClientPaymentChannelError.message}</p>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span>
                            {client.am_renewal_registration_payment_channel
                              ? PAYMENT_CHANNEL_LABELS[client.am_renewal_registration_payment_channel]
                              : 'Not recorded'}
                          </span>
                          {onUpdateClientDetails && (
                            <button
                              onClick={() => {
                                setEditingNewClientPaymentChannelId(client.id);
                                setNewClientPaymentChannelInput(client.am_renewal_registration_payment_channel ?? '');
                                setNewClientPaymentChannelError(null);
                              }}
                              className="text-[11px] text-purple-300 hover:text-purple-200 underline decoration-dotted underline-offset-2"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="p-3.5 text-stone-300 text-xs">{registeredByUser?.name || client.am_renewal_registered_by}</td>
                    <td className="p-3.5">
                      <button
                        onClick={async () => {
                          if (!window.confirm(`Remove "${client.name}" from the New Client log? This only clears the "registered here" flag — it does NOT delete the client itself.`)) return;
                          setNewClientUndoError(null);
                          try {
                            await onUndoClientRenewalRegistration(client.id);
                          } catch (err) {
                            setNewClientUndoError({
                              id: client.id,
                              message: getErrorMessage(err, 'Could not undo this registration.'),
                            });
                          }
                        }}
                        className="px-2 py-1 rounded-lg text-xs text-rose-300 bg-rose-950/40 hover:bg-rose-900/50"
                        title="Clears this client's 'registered via AM Renewal' flag only — does not delete the client"
                      >
                        Undo
                      </button>
                      {newClientUndoError?.id === client.id && (
                        <p className="text-[11px] text-rose-400 mt-1">{newClientUndoError.message}</p>
                      )}
                    </td>
                  </tr>
                );
              })}
              {amRenewalNewClientEvents.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-stone-500 text-xs">
                    No clients registered here yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Phone layout for New Client — stacked cards, same pattern as Due/Renewal's own mobile
          layout above. Shown only under md. */}
      {activeSubTab === 'new_client' && (
        <div className="md:hidden space-y-2.5">
          {amRenewalNewClientEvents.map((client) => {
            const registeredByUser = users.find((u) => u.id === client.am_renewal_registered_by);
            const servicesLabel = getClientServices(client).map((s) => SERVICE_LABELS[s] || s).join(', ') || '—';
            const isEditingPaymentChannel = editingNewClientPaymentChannelId === client.id;
            return (
              <div key={client.id} className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg p-3.5 space-y-2.5">
                <button
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                    setDetailsClientId(client.id);
                  }}
                  className="font-bold text-stone-200 text-sm underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                >
                  {client.name}
                </button>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Date Registered</div>
                    <div className="text-stone-300 font-mono">{(client.created_at || '').slice(0, 10)}</div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Contract Value</div>
                    <div className="text-stone-200 font-mono">{(client.contract_value ?? 0).toLocaleString()}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Services</div>
                    <div className="text-stone-300">{servicesLabel}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Paid To</div>
                    {isEditingPaymentChannel ? (
                      <div className="flex flex-col gap-1 mt-1">
                        <select
                          value={newClientPaymentChannelInput}
                          onChange={(e) => setNewClientPaymentChannelInput(e.target.value as RenewalPaymentChannel | '')}
                          className="bg-stone-800 border border-stone-700 rounded-lg px-2 py-1 text-xs text-stone-200"
                        >
                          <option value="">Select...</option>
                          {PAYMENT_CHANNEL_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>{PAYMENT_CHANNEL_LABELS[opt]}</option>
                          ))}
                        </select>
                        <div className="flex gap-1.5">
                          <button
                            onClick={() => saveNewClientPaymentChannel(client)}
                            disabled={newClientPaymentChannelBusyId === client.id}
                            className="px-2.5 py-1 rounded-lg text-xs text-emerald-300 bg-emerald-950/40 hover:bg-emerald-900/50 disabled:opacity-50"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => {
                              setEditingNewClientPaymentChannelId(null);
                              setNewClientPaymentChannelError(null);
                            }}
                            className="px-2.5 py-1 rounded-lg text-xs text-stone-400 bg-stone-800/60 hover:bg-stone-700/60"
                          >
                            Cancel
                          </button>
                        </div>
                        {newClientPaymentChannelError?.id === client.id && (
                          <p className="text-[11px] text-rose-400">{newClientPaymentChannelError.message}</p>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-stone-300">
                          {client.am_renewal_registration_payment_channel
                            ? PAYMENT_CHANNEL_LABELS[client.am_renewal_registration_payment_channel]
                            : 'Not recorded'}
                        </span>
                        {onUpdateClientDetails && (
                          <button
                            onClick={() => {
                              setEditingNewClientPaymentChannelId(client.id);
                              setNewClientPaymentChannelInput(client.am_renewal_registration_payment_channel ?? '');
                              setNewClientPaymentChannelError(null);
                            }}
                            className="text-[11px] text-purple-300 hover:text-purple-200 underline decoration-dotted underline-offset-2"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Registered By</div>
                    <div className="text-stone-300">{registeredByUser?.name || client.am_renewal_registered_by}</div>
                  </div>
                </div>
                <div className="pt-1 border-t border-stone-800/50">
                  <button
                    onClick={async () => {
                      if (!window.confirm(`Remove "${client.name}" from the New Client log? This only clears the "registered here" flag — it does NOT delete the client itself.`)) return;
                      setNewClientUndoError(null);
                      try {
                        await onUndoClientRenewalRegistration(client.id);
                      } catch (err) {
                        setNewClientUndoError({
                          id: client.id,
                          message: getErrorMessage(err, 'Could not undo this registration.'),
                        });
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg text-xs text-rose-300 bg-rose-950/40 hover:bg-rose-900/50"
                    title="Clears this client's 'registered via AM Renewal' flag only — does not delete the client"
                  >
                    Undo
                  </button>
                  {newClientUndoError?.id === client.id && (
                    <p className="text-[11px] text-rose-400 mt-1">{newClientUndoError.message}</p>
                  )}
                </div>
              </div>
            );
          })}
          {amRenewalNewClientEvents.length === 0 && (
            <p className="text-center text-stone-500 text-xs py-6">No clients registered here yet.</p>
          )}
        </div>
      )}

      {/* Upsell — its own tab (2026-12-03): a history of every Upsell logged for this viewer's
          clients, distinct from the Due/Achievements renewal timeline above. Added_value — the
          delta an Upsell added, not the client's whole new total — is what also counts toward
          this same AM's Team Performance "Achieved" figure. */}
      {activeSubTab === 'upsell' && (
        <div className="hidden md:block rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60 bg-stone-900/40">
                <th className="p-3.5">Client</th>
                <th className="p-3.5">Date</th>
                <th className="p-3.5">Service Added</th>
                <th className="p-3.5">New Renewal Value</th>
                <th className="p-3.5">Added Value</th>
                <th className="p-3.5">Paid To</th>
                <th className="p-3.5">Recorded By</th>
                <th className="p-3.5">Actions</th>
              </tr>
            </thead>
            <tbody>
              {amRenewalUpsellEvents.map((event) => {
                const client = clients.find((c) => c.id === event.client_id);
                const recordedByUser = users.find((u) => u.id === event.recorded_by);
                const addedLabel =
                  [
                    ...event.services_added.map((s) => SERVICE_LABELS[s] || s),
                    ...event.other_services_added,
                  ].join(', ') || '—';
                const rowError = upsellRowError?.id === event.id ? upsellRowError.message : null;
                if (editingUpsellId === event.id) {
                  return (
                    <tr key={event.id} className="border-b border-stone-800/40 bg-black/20">
                      <td className="p-3.5 font-bold text-stone-200">
                        {client ? (
                          <button
                            onClick={(e) => {
                              const rect = e.currentTarget.getBoundingClientRect();
                              setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                              setDetailsClientId(client.id);
                            }}
                            className="underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                            title="View this client's full renewal details: contract, invoices, duration, dates and payment method"
                          >
                            {client.name}
                          </button>
                        ) : (
                          event.client_id
                        )}
                      </td>
                      <td className="p-3.5 text-stone-300 font-mono text-xs">{event.created_at.slice(0, 10)}</td>
                      <td className="p-3.5 text-stone-300 text-xs">{addedLabel}</td>
                      {/* 2026-12-12: editing now asks for the ADDED value, not the new total — the
                          total (left) is a live computed preview (previous + what's typed on the
                          right), not itself editable. */}
                      <td className="p-3.5 text-stone-400 font-mono text-xs">
                        {((event.previous_renewal_value ?? 0) + (Number(upsellValueInput) || 0)).toLocaleString()}
                      </td>
                      <td className="p-3.5">
                        <input
                          type="number"
                          value={upsellValueInput}
                          onChange={(e) => setUpsellValueInput(e.target.value)}
                          className="w-28 px-2 py-1 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
                        />
                      </td>
                      <td className="p-3.5">
                        <select
                          value={upsellPaymentChannelInput}
                          onChange={(e) => setUpsellPaymentChannelInput(e.target.value as RenewalPaymentChannel)}
                          className="px-2 py-1 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
                        >
                          <option value="">Not recorded</option>
                          {PAYMENT_CHANNEL_OPTIONS.map((c) => (
                            <option key={c} value={c}>
                              {PAYMENT_CHANNEL_LABELS[c]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-3.5 text-stone-300 text-xs">{recordedByUser?.name || event.recorded_by}</td>
                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => {
                              setEditingUpsellId(null);
                              setUpsellRowError(null);
                            }}
                            className="px-2 py-1 rounded-lg text-xs text-stone-300 bg-stone-800/60"
                          >
                            Cancel
                          </button>
                          <button
                            disabled={upsellBusyId === event.id}
                            onClick={() => saveUpsellEdit(event, client)}
                            className="px-2 py-1 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                          >
                            Save
                          </button>
                        </div>
                        {rowError && <p className="text-[11px] text-rose-400 mt-1">{rowError}</p>}
                      </td>
                    </tr>
                  );
                }
                return (
                  <tr key={event.id} className="border-b border-stone-800/40 hover:bg-stone-800/20 transition-colors">
                    <td className="p-3.5 font-bold text-stone-200">
                      {client ? (
                        <button
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                            setDetailsClientId(client.id);
                          }}
                          className="underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                          title="View this client's full renewal details: contract, invoices, duration, dates and payment method"
                        >
                          {client.name}
                        </button>
                      ) : (
                        event.client_id
                      )}
                    </td>
                    <td className="p-3.5 text-stone-300 font-mono text-xs">{event.created_at.slice(0, 10)}</td>
                    <td className="p-3.5 text-stone-300 text-xs">{addedLabel}</td>
                    <td className="p-3.5 text-stone-200 font-mono">{event.new_renewal_value.toLocaleString()}</td>
                    <td className="p-3.5 text-emerald-400 font-mono">+{event.added_value.toLocaleString()}</td>
                    <td className="p-3.5 text-stone-200 whitespace-nowrap">
                      {event.payment_channel ? PAYMENT_CHANNEL_LABELS[event.payment_channel] : 'Not recorded'}
                    </td>
                    <td className="p-3.5 text-stone-300 text-xs">{recordedByUser?.name || event.recorded_by}</td>
                    <td className="p-3.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            setEditingUpsellId(event.id);
                            setUpsellValueInput(String(event.added_value));
                            setUpsellPaymentChannelInput(event.payment_channel ?? '');
                            setUpsellRowError(null);
                          }}
                          className="px-2 py-1 rounded-lg text-xs text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                        >
                          Edit
                        </button>
                        <button
                          disabled={upsellBusyId === event.id}
                          onClick={() => deleteUpsellEvent(event, client?.name || event.client_id)}
                          className="px-2 py-1 rounded-lg text-xs text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                        >
                          Delete
                        </button>
                      </div>
                      {rowError && <p className="text-[11px] text-rose-400 mt-1">{rowError}</p>}
                    </td>
                  </tr>
                );
              })}
              {amRenewalUpsellEvents.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6 text-center text-stone-500 text-xs">
                    No Upsells recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Phone layout for Upsell — stacked cards, same Edit/Delete logic as the desktop table
          above (via saveUpsellEdit/deleteUpsellEvent), so the two can't drift apart. */}
      {activeSubTab === 'upsell' && (
        <div className="md:hidden space-y-2.5">
          {amRenewalUpsellEvents.map((event) => {
            const client = clients.find((c) => c.id === event.client_id);
            const recordedByUser = users.find((u) => u.id === event.recorded_by);
            const addedLabel =
              [...event.services_added.map((s) => SERVICE_LABELS[s] || s), ...event.other_services_added].join(', ') ||
              '—';
            const rowError = upsellRowError?.id === event.id ? upsellRowError.message : null;
            const isEditing = editingUpsellId === event.id;
            return (
              <div key={event.id} className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg p-3.5 space-y-2.5">
                {client ? (
                  <button
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                      setDetailsClientId(client.id);
                    }}
                    className="font-bold text-stone-200 text-sm underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                  >
                    {client.name}
                  </button>
                ) : (
                  <div className="font-bold text-stone-200 text-sm">{event.client_id}</div>
                )}
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Date</div>
                    <div className="text-stone-300 font-mono">{event.created_at.slice(0, 10)}</div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Added Value</div>
                    {isEditing ? (
                      <input
                        type="number"
                        value={upsellValueInput}
                        onChange={(e) => setUpsellValueInput(e.target.value)}
                        className="w-full mt-1 px-2 py-1 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
                      />
                    ) : (
                      <div className="text-emerald-400 font-mono">+{event.added_value.toLocaleString()}</div>
                    )}
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Service Added</div>
                    <div className="text-stone-300">{addedLabel}</div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">New Renewal Value</div>
                    {/* 2026-12-12: no longer editable here — it's a computed preview (previous +
                        Added Value above) while editing, same as the desktop table. */}
                    {isEditing ? (
                      <div className="text-stone-400 font-mono">
                        {((event.previous_renewal_value ?? 0) + (Number(upsellValueInput) || 0)).toLocaleString()}
                      </div>
                    ) : (
                      <div className="text-stone-200 font-mono">{event.new_renewal_value.toLocaleString()}</div>
                    )}
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Paid To</div>
                    {isEditing ? (
                      <select
                        value={upsellPaymentChannelInput}
                        onChange={(e) => setUpsellPaymentChannelInput(e.target.value as RenewalPaymentChannel)}
                        className="w-full mt-1 px-2 py-1 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
                      >
                        <option value="">Not recorded</option>
                        {PAYMENT_CHANNEL_OPTIONS.map((c) => (
                          <option key={c} value={c}>
                            {PAYMENT_CHANNEL_LABELS[c]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-stone-300">
                        {event.payment_channel ? PAYMENT_CHANNEL_LABELS[event.payment_channel] : 'Not recorded'}
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Recorded By</div>
                    <div className="text-stone-300">{recordedByUser?.name || event.recorded_by}</div>
                  </div>
                </div>
                <div className="pt-1 border-t border-stone-800/50">
                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setEditingUpsellId(null);
                          setUpsellRowError(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60"
                      >
                        Cancel
                      </button>
                      <button
                        disabled={upsellBusyId === event.id}
                        onClick={() => saveUpsellEdit(event, client)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setEditingUpsellId(event.id);
                          setUpsellValueInput(String(event.added_value));
                          setUpsellPaymentChannelInput(event.payment_channel ?? '');
                          setUpsellRowError(null);
                        }}
                        className="px-2.5 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                      >
                        Edit
                      </button>
                      <button
                        disabled={upsellBusyId === event.id}
                        onClick={() => deleteUpsellEvent(event, client?.name || event.client_id)}
                        className="px-2.5 py-1.5 rounded-lg text-xs text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                      >
                        Delete
                      </button>
                    </div>
                  )}
                  {rowError && <p className="text-[11px] text-rose-400 mt-1">{rowError}</p>}
                </div>
              </div>
            );
          })}
          {amRenewalUpsellEvents.length === 0 && (
            <p className="text-center text-stone-500 text-xs py-6">No Upsells recorded yet.</p>
          )}
        </div>
      )}

      {/* Achievements — the NEW combined feed (owner's 2026-12-05 request): Renewal + Upsell +
          New Client together, each row tagged by type and showing who did it. The pure
          cycle-renewal list (the old "Achievements" tab) lives on under the "Renewal" button
          above, completely unchanged — this is purely additive. */}
      {activeSubTab === 'all_achievements' && (
        <div className="hidden md:block rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60 bg-stone-900/40">
                <th className="p-3.5">Type</th>
                <th className="p-3.5">Client</th>
                <th className="p-3.5">Date</th>
                <th className="p-3.5">Detail</th>
                <th className="p-3.5">Value</th>
                <th className="p-3.5">Recorded By</th>
              </tr>
            </thead>
            <tbody>
              {combinedAchievementRows.map((row) => {
                const recordedByUser = row.recordedByUserId ? users.find((u) => u.id === row.recordedByUserId) : null;
                const typeBadgeClass =
                  row.type === 'Renewal'
                    ? 'bg-emerald-700/60 text-emerald-200'
                    : row.type === 'Upsell'
                      ? 'bg-amber-700/60 text-amber-200'
                      : 'bg-purple-700/60 text-purple-200';
                return (
                  <tr key={row.key} className="border-b border-stone-800/40 hover:bg-stone-800/20 transition-colors">
                    <td className="p-3.5">
                      <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${typeBadgeClass}`}>{row.type}</span>
                    </td>
                    <td className="p-3.5 font-bold text-stone-200">
                      {/* Owner's 2026-12-05 request: same "full details" view as the Due tab's
                          client-name click (every past renewal, contract, invoice, duration,
                          date and payment method) — this feed just never had it wired up. */}
                      <button
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                          setDetailsClientId(row.client.id);
                        }}
                        className="underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                        title="View this client's full renewal details: contract, invoices, duration, dates and payment method"
                      >
                        {row.client.name}
                      </button>
                    </td>
                    <td className="p-3.5 text-stone-300 font-mono text-xs">{row.date || '—'}</td>
                    <td className="p-3.5 text-stone-300 text-xs">{row.detail}</td>
                    <td className="p-3.5 text-stone-200 font-mono">{row.value != null ? row.value.toLocaleString() : '—'}</td>
                    <td className="p-3.5 text-stone-300 text-xs">{recordedByUser?.name || row.recordedByUserId || '—'}</td>
                  </tr>
                );
              })}
              {combinedAchievementRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-stone-500 text-xs">
                    No events in this range yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Phone layout for the combined Achievements feed — stacked cards, same type badge/colors
          as the desktop table above. */}
      {activeSubTab === 'all_achievements' && (
        <div className="md:hidden space-y-2.5">
          {combinedAchievementRows.map((row) => {
            const recordedByUser = row.recordedByUserId ? users.find((u) => u.id === row.recordedByUserId) : null;
            const typeBadgeClass =
              row.type === 'Renewal'
                ? 'bg-emerald-700/60 text-emerald-200'
                : row.type === 'Upsell'
                  ? 'bg-amber-700/60 text-amber-200'
                  : 'bg-purple-700/60 text-purple-200';
            return (
              <div key={row.key} className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg p-3.5 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <button
                    onClick={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setPopoverAnchor({ x: rect.left, y: rect.bottom + 6 });
                      setDetailsClientId(row.client.id);
                    }}
                    className="font-bold text-stone-200 text-sm underline decoration-dotted underline-offset-2 hover:text-purple-300 text-left"
                  >
                    {row.client.name}
                  </button>
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${typeBadgeClass}`}>{row.type}</span>
                </div>
                <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Date</div>
                    <div className="text-stone-300 font-mono">{row.date || '—'}</div>
                  </div>
                  <div>
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Value</div>
                    <div className="text-stone-200 font-mono">{row.value != null ? row.value.toLocaleString() : '—'}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Detail</div>
                    <div className="text-stone-300">{row.detail}</div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-stone-500 text-[10px] uppercase tracking-wide">Recorded By</div>
                    <div className="text-stone-300">{recordedByUser?.name || row.recordedByUserId || '—'}</div>
                  </div>
                </div>
              </div>
            );
          })}
          {combinedAchievementRows.length === 0 && (
            <p className="text-center text-stone-500 text-xs py-6">No events in this range yet.</p>
          )}
        </div>
      )}

      {/* Team Performance — its own tab, not shown alongside the client list, and visible only to
          management/Team Lead (an am_agent never sees or can land on this tab). */}
      {activeSubTab === 'performance' && (isManagement || isTeamLead) && (
        <div className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg p-4 overflow-x-auto">
          <h3 className="text-sm font-bold text-stone-200">Team Performance</h3>
          {/* Both Achieved and Target below follow the same AM-adjustable Due date range as the
              Achievements/Due tabs — Achieved since 2026-12-02 (see employeeStats' own note),
              Target since 2026-12-05 (see the targetRangeStartMonth/targetMonthInRange note
              above) — so this line always says exactly which period both numbers are comparing,
              and the two can never drift onto different months again. */}
          <p className="text-[11px] text-stone-500 mb-3">
            Achieved and Target for: {dueDateFrom || '…'} → {dueDateTo || '…'}
          </p>
          <table className="w-full text-sm min-w-[480px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60">
                <th className="p-2.5">Employee</th>
                <th className="p-2.5">Achieved</th>
                <th className="p-2.5">Target</th>
                {canManageTargets && <th className="p-2.5">Edit Target</th>}
              </tr>
            </thead>
            <tbody>
              {employeeStats.map((row) => (
                <EmployeeTargetRow
                  key={row.employeeId}
                  row={row}
                  month={month}
                  canManageTargets={canManageTargets}
                  onSetEmployeeTarget={onSetEmployeeTarget}
                />
              ))}
              {employeeStats.length === 0 && (
                <tr>
                  <td colSpan={canManageTargets ? 4 : 3} className="p-4 text-center text-stone-500 text-xs">
                    No data for this period yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Team Size per Service (2026-12-03) — the weight each ServiceType adds to the "number of
          employees handling this client" column, now editable from here instead of only in
          renewalTeamSizes.ts. Same visibility/edit gating as Team Performance above
          (isManagement || isTeamLead); set_service_team_size enforces the same server-side. */}
      {activeSubTab === 'performance' && (isManagement || isTeamLead) && (
        <div className="rounded-2xl border border-stone-800/60 bg-stone-900/60 shadow-lg p-4 overflow-x-auto mt-4">
          <h3 className="text-sm font-bold text-stone-200">Team Size per Service</h3>
          <p className="text-[11px] text-stone-500 mb-3">
            How many extra employees each service adds, on top of the fixed base of 4 ("أساسيين") every client carries
            regardless of their services.
          </p>
          <table className="w-full text-sm min-w-[360px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-stone-400 border-b border-stone-800/60">
                <th className="p-2.5">Service</th>
                <th className="p-2.5">Added Team Size</th>
                <th className="p-2.5">Edit</th>
              </tr>
            </thead>
            <tbody>
              {TEAM_SIZE_EDITABLE_SERVICES.map((serviceType) => (
                <ServiceTeamSizeRow
                  key={serviceType}
                  serviceType={serviceType}
                  headcount={serviceTeamSizeMap?.[serviceType]}
                  onSetServiceTeamSize={onSetServiceTeamSize}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {renewalSearchOpen && (
        <ClientSearchModal
          title="Select a client to log a renewal for"
          clients={amRenewalClients}
          onClose={() => setRenewalSearchOpen(false)}
          onSelect={(id) => {
            setRenewalSearchOpen(false);
            setPopoverAnchor(defaultPopoverAnchor());
            setPaymentClientId(id);
          }}
        />
      )}

      {upsellSearchOpen && (
        <ClientSearchModal
          title="Select a client to upsell"
          clients={amRenewalClients}
          onClose={() => setUpsellSearchOpen(false)}
          onSelect={(id) => {
            setUpsellSearchOpen(false);
            setPopoverAnchor(defaultPopoverAnchor());
            setUpsellClientId(id);
          }}
        />
      )}

      {paymentClient && (
        <RecordPaymentPopover
          client={paymentClient}
          existingContracts={contractsByClientId.get(paymentClient.id) || []}
          anchor={popoverAnchor}
          onClose={() => setPaymentClientId(null)}
          onSubmit={async (input) => {
            // Owner's 2026-12-02 request: a freshly-uploaded contract during Record Payment must
            // also land on Client Dashboard (client_contracts), not only inside this payment's own
            // new_contract_path — dual-write so the "real contract" stays the single source of
            // truth regardless of which screen it was uploaded from.
            if (input.newContract) {
              await onUploadClientContract(paymentClient.id, input.newContract);
            }
            await onRecordRenewalPayment(paymentClient.id, input);
            setPaymentClientId(null);
          }}
        />
      )}

      {installmentClient && (
        <AddInstallmentPopover
          client={installmentClient}
          anchor={popoverAnchor}
          onClose={() => setInstallmentClientId(null)}
          onSubmit={async (input) => {
            await onAddRenewalInstallment(installmentClient.id, input);
            setInstallmentClientId(null);
          }}
        />
      )}

      {historyClient && (
        <RenewalHistoryPopover
          client={historyClient}
          events={clientRenewalEventsByClientId[historyClient.id] || []}
          existingContracts={contractsByClientId.get(historyClient.id) || []}
          anchor={popoverAnchor}
          onClose={() => setHistoryClientId(null)}
          onUpdate={async (eventId, patch) => {
            // Owner's 2026-12-03 request: uploading a different contract while editing an old
            // renewal must also land on Client Dashboard (client_contracts) — same dual-write
            // RecordPaymentPopover's block above already does for newContract.
            if (patch.newContract) {
              await onUploadClientContract(historyClient.id, patch.newContract);
            }
            await onUpdateRenewalEvent(eventId, patch);
          }}
          onDelete={onDeleteRenewalEvent}
        />
      )}

      {paymentHistoryClient && (
        <PaymentHistoryPopover
          client={paymentHistoryClient}
          payments={paymentsByClientId.get(paymentHistoryClient.id) || []}
          existingContracts={contractsByClientId.get(paymentHistoryClient.id) || []}
          anchor={popoverAnchor}
          initialEditPaymentId={pendingEditPaymentId}
          onClose={() => {
            setPaymentHistoryClientId(null);
            setPendingEditPaymentId(null);
          }}
          onUpdate={async (paymentId, patch) => {
            // Owner's 2026-12-03 request: replacing a payment's contract while editing it must
            // also land on Client Dashboard (client_contracts) — same dual-write pattern as
            // Record Payment and the Renewal History edit above.
            if (patch.newContract) {
              await onUploadClientContract(paymentHistoryClient.id, patch.newContract);
            }
            await onUpdateRenewalPayment(paymentId, patch);
          }}
          onDelete={onDeleteRenewalPayment}
        />
      )}

      {detailsClient && (
        <ClientRenewalDetailsPopover
          client={detailsClient}
          events={clientRenewalEventsByClientId[detailsClient.id] || []}
          payments={paymentsByClientId.get(detailsClient.id) || []}
          upsellEvents={clientUpsellEventsByClientId.get(detailsClient.id) || []}
          existingContracts={contractsByClientId.get(detailsClient.id) || []}
          anchor={popoverAnchor}
          onClose={() => setDetailsClientId(null)}
        />
      )}

      {upsellClient && (
        <UpsellPopover
          client={upsellClient}
          anchor={popoverAnchor}
          onClose={() => setUpsellClientId(null)}
          onSubmit={async (patch) => {
            await onRecordUpsell(upsellClient.id, patch);
            setUpsellClientId(null);
          }}
          catalogOptions={upsellServiceOptions}
          canDeleteCatalogOption={isManagement || isTeamLead}
          onAddCatalogOption={onAddUpsellServiceOption}
          onDeleteCatalogOption={onDeleteUpsellServiceOption}
        />
      )}
    </div>
  );
};

const ClientSearchModal: React.FC<{
  title: string;
  clients: ClientRecord[];
  onClose: () => void;
  onSelect: (clientId: string) => void;
}> = ({ title, clients, onClose, onSelect }) => {
  const [query, setQuery] = useState('');
  const filtered = clients.filter((c) => c.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-700/50 bg-stone-900 shadow-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-stone-200">{title}</h3>
        <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-stone-900/50 border border-stone-700/50">
          <Search className="w-3.5 h-3.5 text-stone-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search your clients..."
            className="flex-1 bg-transparent text-sm text-stone-200 outline-none"
          />
        </div>
        <div className="max-h-64 overflow-y-auto divide-y divide-stone-800/60">
          {filtered.map((c) => (
            <button
              key={c.id}
              onClick={() => onSelect(c.id)}
              className="w-full text-left px-2 py-2 text-sm text-stone-200 hover:bg-purple-900/20 rounded-lg"
            >
              {c.name}
            </button>
          ))}
          {filtered.length === 0 && <p className="text-xs text-stone-500 py-3 text-center">No clients found.</p>}
        </div>
        <div className="flex justify-end">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

const EmployeeTargetRow: React.FC<{
  row: { employeeId: string; name: string; isTeamLead: boolean; achieved: number; target: number | null };
  month: string;
  canManageTargets: boolean;
  onSetEmployeeTarget: (employeeId: string, month: string, targetValue: number) => Promise<void>;
}> = ({ row, month, canManageTargets, onSetEmployeeTarget }) => {
  const [draft, setDraft] = useState(row.target != null ? String(row.target) : '');
  const [isSaving, setIsSaving] = useState(false);
  // Owner's 2026-12-01 report: clicking Save "did nothing" — onSetEmployeeTarget's RPC
  // (upsert_renewal_employee_target) enforces its own permission check server-side and throws on
  // failure, but this call site never caught that, so a rejected RPC was a silent unhandled
  // promise rejection: the button re-enabled with no visible error, indistinguishable from
  // nothing having happened at all. error/justSaved below make both outcomes visible.
  const [error, setError] = useState('');
  const [justSaved, setJustSaved] = useState(false);

  const handleSave = async () => {
    setJustSaved(false);
    const value = Number(draft);
    if (!draft || Number.isNaN(value) || value < 0) {
      setError('Enter a target of 0 or more.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSetEmployeeTarget(row.employeeId, `${month}-01`, value);
      setJustSaved(true);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save this target.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <tr className="border-b border-stone-800/40">
      <td className="p-2 text-stone-200">
        {row.name}
        {row.isTeamLead && <span className="ml-1.5 text-[10px] font-bold text-purple-400">(TL)</span>}
      </td>
      <td className="p-2 text-emerald-400 font-mono">{row.achieved.toLocaleString()}</td>
      <td className="p-2 text-stone-300 font-mono">{row.target != null ? row.target.toLocaleString() : '—'}</td>
      {canManageTargets && (
        <td className="p-2">
          <div className="flex items-center gap-2">
            <input
              type="number"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setJustSaved(false);
              }}
              className="w-24 px-2 py-1 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
            />
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="px-2 py-1 rounded-lg text-[11px] font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-50"
            >
              {isSaving ? '...' : 'Save'}
            </button>
            {justSaved && !error && <span className="text-[11px] text-emerald-400">Saved ✓</span>}
          </div>
          {error && <p className="text-[11px] text-rose-400 mt-1 max-w-[200px]">{error}</p>}
        </td>
      )}
    </tr>
  );
};

// service_team_sizes (2026-12-03) — same inline-save pattern as EmployeeTargetRow above, for the
// Team Size per Service editor. headcount arrives as undefined for one brief render (before
// App.tsx's service_team_sizes fetch resolves) — the `touched` guard below means that later
// arrival overwrites the draft exactly once, on first load, and never again after the person
// starts typing (same non-goal as EmployeeTargetRow: a concurrent edit by someone else mid-type
// is not handled, consistent with the rest of this page).
const ServiceTeamSizeRow: React.FC<{
  serviceType: ServiceType;
  headcount: number | undefined;
  onSetServiceTeamSize: (serviceType: ServiceType, headcount: number) => Promise<void>;
}> = ({ serviceType, headcount, onSetServiceTeamSize }) => {
  const [draft, setDraft] = useState(headcount != null ? String(headcount) : '');
  const [touched, setTouched] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const [justSaved, setJustSaved] = useState(false);

  useEffect(() => {
    if (!touched && headcount != null) setDraft(String(headcount));
  }, [touched, headcount]);

  const handleSave = async () => {
    setJustSaved(false);
    const value = Number(draft);
    if (draft === '' || Number.isNaN(value) || value < 0) {
      setError('Enter 0 or more.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSetServiceTeamSize(serviceType, value);
      setJustSaved(true);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save this value.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <tr className="border-b border-stone-800/40">
      <td className="p-2 text-stone-200">{SERVICE_LABELS[serviceType]}</td>
      <td className="p-2 text-stone-300 font-mono">{headcount != null ? `+${headcount}` : '…'}</td>
      <td className="p-2">
        <div className="flex items-center gap-2">
          <input
            type="number"
            value={draft}
            onChange={(e) => {
              setTouched(true);
              setDraft(e.target.value);
              setJustSaved(false);
            }}
            className="w-20 px-2 py-1 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
          <button
            onClick={handleSave}
            disabled={isSaving}
            className="px-2 py-1 rounded-lg text-[11px] font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-50"
          >
            {isSaving ? '...' : 'Save'}
          </button>
          {justSaved && !error && <span className="text-[11px] text-emerald-400">Saved ✓</span>}
        </div>
        {error && <p className="text-[11px] text-rose-400 mt-1 max-w-[180px]">{error}</p>}
      </td>
    </tr>
  );
};

// Owner's 2026-12-02 request: a single team-wide target, editable right from the Due/Achievements
// header bar (not buried inside the Team Performance tab like the per-employee targets). Click the
// number to edit it in place — same inline-save pattern as EmployeeTargetRow above, just rendered
// as a pill instead of a table cell. A non-management/non-team-lead viewer (canEdit false) only
// ever sees the plain read-only badge.
const OverallTargetBadge: React.FC<{
  target: number;
  month: string;
  canEdit: boolean;
  onSave: (month: string, targetValue: number) => Promise<void>;
}> = ({ target, month, canEdit, onSave }) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(String(target));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  if (!canEdit) {
    return (
      <span className="px-2.5 py-1 rounded-full bg-stone-900/50 border border-stone-700/50 text-stone-300">
        Target: <span className="font-bold text-stone-100">{target.toLocaleString()}</span>
      </span>
    );
  }

  if (!isEditing) {
    return (
      <button
        onClick={() => {
          setDraft(String(target));
          setError('');
          setIsEditing(true);
        }}
        title="Click to edit this month's overall target"
        className="px-2.5 py-1 rounded-full bg-stone-900/50 border border-stone-700/50 text-stone-300 hover:border-purple-500/50 transition-colors"
      >
        Target: <span className="font-bold text-stone-100">{target.toLocaleString()}</span>
      </button>
    );
  }

  const handleSave = async () => {
    const value = Number(draft);
    if (!draft || Number.isNaN(value) || value < 0) {
      setError('Enter a target of 0 or more.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSave(`${month}-01`, value);
      setIsEditing(false);
    } catch (err) {
      setError(getErrorMessage(err, 'Could not save this target.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-stone-900/50 border border-purple-500/50">
      <span className="text-stone-400">Target:</span>
      <input
        type="number"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') handleSave();
          if (e.key === 'Escape') setIsEditing(false);
        }}
        className="w-20 px-1.5 py-0.5 rounded-md text-[11px] bg-stone-800/80 border border-stone-700/50 text-stone-100"
      />
      <button
        onClick={handleSave}
        disabled={isSaving}
        className="px-2 py-0.5 rounded-md text-[11px] font-bold text-emerald-200 bg-emerald-900/40 hover:bg-emerald-800/60 disabled:opacity-50"
      >
        {isSaving ? '...' : 'Save'}
      </button>
      <button onClick={() => setIsEditing(false)} className="px-1.5 py-0.5 rounded-md text-stone-400 hover:text-stone-200">
        <X className="w-3 h-3" />
      </button>
      {error && <span className="text-[11px] text-rose-400 ml-1">{error}</span>}
    </span>
  );
};

// Small floating panel anchored near wherever it was triggered from (a row's button, or a fixed
// point for the search-first flows) instead of a centered modal with a dark full-screen overlay —
// owner's 2026-11-19 request: record it right in place, not in a form in the middle of the
// screen. The backdrop stays transparent so the rest of the table is still visible and clicking
// outside the panel closes it.
// Centered modal, NOT anchored to the triggering button — the old anchor-near-click-position
// version clipped off-screen on short/low browser windows (the popover's own height was never
// accounted for, only a fixed -120px fudge), forcing the AM to zoom out just to reach the submit
// button. anchor is kept as a prop only so call sites don't all need touching, but it's unused for
// placement now: every popover opens centered, capped to the viewport, with its OWN scrollbar —
// the outer flex wrapper never scrolls, so the header/title stays pinned and only the body/fields
// scroll underneath it.
const AnchoredPopover: React.FC<{
  anchor: { x: number; y: number };
  width?: number;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}> = ({ width = 340, title, onClose, children }) => {
  // Owner's 2026-12-03 request: this modal needs to read cleanly on every device, not just
  // desktop. Two fixes: (1) a dim backdrop, so the table behind it isn't still fully visible and
  // visually competing with the modal's own content — that's what made it look cluttered/
  // unpolished before; (2) an explicit close button, since "tap anywhere outside" isn't always
  // obvious or easy to reach on a touch screen. w-full + p-4 outer padding + maxWidth together
  // already make this shrink to fit small screens rather than overflowing them.
  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="rounded-2xl border border-stone-700/50 bg-stone-900 shadow-2xl flex flex-col max-h-[90vh] w-full"
        style={{ maxWidth: width }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2 shrink-0">
          <h3 className="text-sm font-bold text-stone-200">{title}</h3>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded-lg text-stone-400 hover:text-stone-200 hover:bg-stone-800/60 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-4 pb-4 space-y-3 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
};

// Mirrors the "Renewal History" list already shown on the Client Dashboard (Client Dates card),
// just surfaced here too so the AM doesn't have to leave this screen to see past renewal dates.
// Every row is originally written by confirm_client_renewal (Client Dashboard's "Confirm
// Renewal" form), but — owner's 2026-12-01 request — a wrong date entered there (or anywhere
// else) needs to be fixable here: each event below has its own Edit/Delete, wired to
// onUpdate/onDelete.
const RenewalHistoryPopover: React.FC<{
  client: ClientRecord;
  events: ClientRenewalEventRecord[];
  // Owner's 2026-12-03 request: the contract shown here is the client's REAL one from Client
  // Dashboard, read-only, auto-linked — same client_contracts array/pattern RecordPaymentPopover
  // already uses, never a separate copy stored per renewal event.
  existingContracts: ClientContractRecord[];
  anchor: { x: number; y: number };
  // Set only when this popover was opened via the main table row's own Edit button (ACTIONS
  // column) rather than the "Renewal History" badge — jumps straight into editing that one event
  // instead of making the AM find it in the list and click Edit again.
  initialEditEventId?: string | null;
  onClose: () => void;
  onUpdate: (
    eventId: string,
    patch: {
      completed_target_date: string;
      actual_renewal_date: string;
      transferScreenshot?: File | null;
      newContract?: File | null;
    }
  ) => Promise<void>;
  onDelete: (eventId: string) => Promise<void>;
}> = ({ client, events, existingContracts, anchor, initialEditEventId, onClose, onUpdate, onDelete }) => {
  const initialEvent = initialEditEventId ? events.find((e) => e.id === initialEditEventId) : undefined;
  const [editingId, setEditingId] = useState<string | null>(initialEvent ? initialEvent.id : null);
  const [targetInput, setTargetInput] = useState(initialEvent?.completed_target_date || '');
  const [confirmedInput, setConfirmedInput] = useState(initialEvent?.actual_renewal_date || '');
  // Owner's 2026-12-03 request: a renewal that happened before client_renewal_payments existed
  // has no payment row to carry proof — so the transfer screenshot is attached directly here,
  // onto the renewal record it's actually about. Optional: leaving it empty on Save keeps
  // whatever screenshot (if any) is already attached, same as leaving the dates editable doesn't
  // require re-picking them either.
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const screenshotPreviewUrl = useMemo(() => (screenshot ? URL.createObjectURL(screenshot) : ''), [screenshot]);
  useEffect(() => {
    return () => {
      if (screenshotPreviewUrl) URL.revokeObjectURL(screenshotPreviewUrl);
    };
  }, [screenshotPreviewUrl]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const latestContract = useMemo(
    () => existingContracts.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] ?? null,
    [existingContracts]
  );
  const hasExistingContract = !!latestContract;
  // Owner's 2026-12-03 request: the contract shown on an old renewal is no longer read-only —
  // she can keep the real one linked from Client Dashboard, or upload a different one here
  // instead, same "keep existing / upload new" choice RecordPaymentPopover already uses. And,
  // same request: BOTH the contract and the transfer screenshot are now mandatory before Save —
  // "already on file" counts as satisfying that, a fresh upload also counts, but leaving both
  // empty does not.
  const [contractChoice, setContractChoice] = useState<'keep' | 'new'>(hasExistingContract ? 'keep' : 'new');
  const [newContract, setNewContract] = useState<File | null>(null);
  const [contractUrls, refreshContractUrl] = useSignedUrls('client-contracts', [latestContract?.storage_path]);
  // Every event's already-attached screenshot (not just the one being edited) — so the plain,
  // non-editing row below can show it too, not only after clicking Edit.
  const [existingScreenshotUrls, refreshExistingScreenshotUrl] = useSignedUrls(
    'client-renewal-payments',
    events.map((e) => e.transfer_screenshot_path)
  );

  return (
    <AnchoredPopover anchor={anchor} width={380} title={`Renewal History — ${client.name}`} onClose={onClose}>
      {/* Owner's 2026-12-03 request: the contract should show plainly as soon as this opens —
          not only after clicking Edit on a specific renewal. One contract per client (from
          Client Dashboard), shown once here regardless of which renewal row it belongs to. */}
      <div className="flex items-center justify-between gap-2 text-xs bg-black/20 rounded-lg px-2.5 py-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileSignature className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          {latestContract ? (
            <>
              <InlineFilePreview url={contractUrls[latestContract.storage_path] || ''} mimeType={latestContract.mime_type} alt={latestContract.filename} size={40} onRetry={() => refreshContractUrl(latestContract.storage_path)} />
              <span className="text-stone-300 truncate">{latestContract.filename}</span>
            </>
          ) : (
            <span className="text-amber-400/90">No contract on file for this client</span>
          )}
        </div>
      </div>
      {events.length === 0 ? (
        <p className="text-xs text-stone-500">No renewals confirmed yet for this client.</p>
      ) : (
        <div className="space-y-1.5">
          {events.map((event) =>
            editingId === event.id ? (
              <div key={event.id} className="bg-black/30 rounded-lg px-2.5 py-2 space-y-2 text-xs">
                <span className="text-stone-300 font-semibold block">Renewal #{event.renewal_sequence}</span>
                <label className="block text-stone-400">
                  Target date
                  <input
                    type="date"
                    value={targetInput}
                    onChange={(e) => setTargetInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Confirmed date
                  <input
                    type="date"
                    value={confirmedInput}
                    onChange={(e) => setConfirmedInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>

                <div>
                  <p className="text-stone-400 mb-1">
                    Transfer Screenshot {event.transfer_screenshot_path ? '(already attached — pick a file to replace it)' : '(none on file yet)'}
                  </p>
                  {event.transfer_screenshot_path && !screenshot && (
                    <InlineFilePreview
                      url={existingScreenshotUrls[event.transfer_screenshot_path] || ''}
                      alt="Transfer screenshot"
                      size={64}
                      onRetry={() => refreshExistingScreenshotUrl(event.transfer_screenshot_path as string)}
                    />
                  )}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => setScreenshot(e.target.files?.[0] || null)}
                    className="w-full mt-1 text-stone-300"
                  />
                  {screenshot && (
                    <div className="mt-1">
                      <InlineFilePreview url={screenshotPreviewUrl} mimeType={screenshot.type} alt="New transfer screenshot preview" size={64} />
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-stone-400 mb-1 flex items-center gap-1">
                    <FileSignature className="w-3.5 h-3.5" /> Contract (required)
                  </p>
                  {hasExistingContract ? (
                    <div className="flex items-center gap-4 text-stone-300">
                      <label className="flex items-center gap-1.5">
                        <input type="radio" checked={contractChoice === 'keep'} onChange={() => setContractChoice('keep')} />
                        Keep existing contract
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input type="radio" checked={contractChoice === 'new'} onChange={() => setContractChoice('new')} />
                        Upload a new contract
                      </label>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-400/90">
                      No contract is on file for this client on Client Dashboard — upload one below; it will be saved there too.
                    </p>
                  )}
                  {contractChoice === 'keep' && latestContract && (
                    <div className="mt-2 flex items-center gap-2">
                      <InlineFilePreview url={contractUrls[latestContract.storage_path] || ''} mimeType={latestContract.mime_type} alt={latestContract.filename} size={48} onRetry={() => refreshContractUrl(latestContract.storage_path)} />
                      <span className="text-[11px] text-stone-400">{latestContract.filename}</span>
                    </div>
                  )}
                  {contractChoice === 'new' && (
                    <input
                      type="file"
                      accept="image/*,application/pdf,.doc,.docx"
                      onChange={(e) => setNewContract(e.target.files?.[0] || null)}
                      className="w-full mt-2 text-stone-300"
                    />
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    onClick={() => {
                      setEditingId(null);
                      setScreenshot(null);
                      setContractChoice(hasExistingContract ? 'keep' : 'new');
                      setNewContract(null);
                    }}
                    className="px-2.5 py-1 rounded-lg text-stone-300 bg-stone-800/60"
                  >
                    Cancel
                  </button>
                  <button
                    disabled={busyId === event.id}
                    onClick={async () => {
                      if (!targetInput || !confirmedInput) {
                        setError('Both dates are required.');
                        return;
                      }
                      // Owner's 2026-12-03 request: both the contract and the transfer screenshot
                      // are now mandatory before Save — an already-attached one counts, a freshly
                      // picked one counts, but neither is not acceptable.
                      if (!event.transfer_screenshot_path && !screenshot) {
                        setError('A transfer screenshot is required.');
                        return;
                      }
                      if (contractChoice === 'keep' && !hasExistingContract) {
                        setError('This client has no contract on file — please upload one.');
                        return;
                      }
                      if (contractChoice === 'new' && !newContract) {
                        setError(hasExistingContract ? 'Please choose a new contract file, or switch back to "Keep existing contract".' : 'A contract file is required — this client has none on file yet.');
                        return;
                      }
                      setError('');
                      setBusyId(event.id);
                      try {
                        await onUpdate(event.id, {
                          completed_target_date: targetInput,
                          actual_renewal_date: confirmedInput,
                          transferScreenshot: screenshot,
                          newContract: contractChoice === 'new' ? newContract : null,
                        });
                        setEditingId(null);
                        setScreenshot(null);
                        setNewContract(null);
                      } catch (err) {
                        setError(getErrorMessage(err, 'Could not save this renewal record.'));
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={event.id}
                className="flex items-center justify-between gap-2 text-xs bg-black/20 rounded-lg px-2.5 py-1.5"
              >
                <div>
                  <span className="text-stone-300 font-semibold block">Renewal #{event.renewal_sequence}</span>
                  <span className="text-stone-400 font-mono">
                    Target {event.completed_target_date} · Confirmed {event.actual_renewal_date}
                  </span>
                  {/* Owner's 2026-12-03 request: a renewal older than client_renewal_payments has
                      no payment row of its own, so this is the only place proof of it shows at
                      all — flag plainly when none has been attached yet. */}
                  {event.transfer_screenshot_path ? (
                    <span className="text-[10px] text-emerald-400/80 flex items-center gap-1 mt-0.5">
                      <Upload className="w-2.5 h-2.5" /> Screenshot attached
                    </span>
                  ) : (
                    <span className="text-[10px] text-amber-400/80">No screenshot attached</span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => {
                      setEditingId(event.id);
                      setTargetInput(event.completed_target_date);
                      setConfirmedInput(event.actual_renewal_date);
                      setScreenshot(null);
                      setContractChoice(hasExistingContract ? 'keep' : 'new');
                      setNewContract(null);
                      setError('');
                    }}
                    className="px-2 py-1 rounded-lg text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                  >
                    Edit
                  </button>
                  <button
                    disabled={busyId === event.id}
                    title="Delete this renewal record"
                    onClick={async () => {
                      if (!window.confirm(`Delete Renewal #${event.renewal_sequence} for "${client.name}"? This cannot be undone.`)) return;
                      setBusyId(event.id);
                      setError('');
                      try {
                        await onDelete(event.id);
                      } catch (err) {
                        setError(getErrorMessage(err, 'Could not delete this renewal record.'));
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2 py-1 rounded-lg text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </AnchoredPopover>
  );
};

// Edits the ledger fields only — never the uploaded screenshot/contract, client_id, recorded_by
// or created_at (see update_client_renewal_payment in 20270213000000_am_renewal_crud.sql, which
// whitelists exactly these four columns). Deleting a payment removes its Storage files first
// (same order as the existing contract-delete flow), then the metadata row — if the Storage
// removal fails, the row is deliberately left in place rather than deleting a row whose files
// are now orphaned.
const PaymentHistoryPopover: React.FC<{
  client: ClientRecord;
  payments: ClientRenewalPaymentRecord[];
  // Owner's 2026-12-03 request: editing an already-logged payment must also let the AM replace
  // its contract, same "keep existing / upload new" choice used elsewhere — needs the client's
  // real contracts from Client Dashboard, same as RecordPaymentPopover/RenewalHistoryPopover.
  existingContracts: ClientContractRecord[];
  anchor: { x: number; y: number };
  // Set only when the Renewals table row's own Edit button (ACTIONS column) opened this popover,
  // to pre-focus editing on that specific payment instead of landing on the plain list — owner's
  // 2026-12-01 request: edit a wrongly-recorded payment without an extra click once this is open.
  initialEditPaymentId?: string | null;
  onClose: () => void;
  onUpdate: (
    paymentId: string,
    patch: {
      renewalValue: number;
      amountPaid: number;
      paymentChannel: RenewalPaymentChannel;
      renewalDurationMonths: 1 | 3 | 6 | 12;
      transferScreenshot?: File | null;
      newContract?: File | null;
    }
  ) => Promise<void>;
  onDelete: (paymentId: string) => Promise<void>;
}> = ({ client, payments, existingContracts, anchor, initialEditPaymentId, onClose, onUpdate, onDelete }) => {
  const initialPayment = initialEditPaymentId ? payments.find((p) => p.id === initialEditPaymentId) : undefined;
  const [editingId, setEditingId] = useState<string | null>(initialPayment ? initialPayment.id : null);
  const [valueInput, setValueInput] = useState(initialPayment ? String(initialPayment.renewal_value) : '');
  const [paidInput, setPaidInput] = useState(initialPayment ? String(initialPayment.amount_paid) : '');
  // Owner's 2026-12-05 request: default "Paid To" is Mahdy, not Kesra, wherever nothing's
  // recorded yet to prefill from.
  const [channelInput, setChannelInput] = useState<RenewalPaymentChannel>(initialPayment?.payment_channel ?? 'mahdy');
  const [durationInput, setDurationInput] = useState<1 | 3 | 6 | 12>(initialPayment?.renewal_duration_months ?? 1);
  // Owner's 2026-12-03 request: Edit here must also let the AM replace a wrong/missing transfer
  // screenshot or contract — both optional (leaving them blank on Save keeps whatever is already
  // attached, same coalesce pattern as the Renewal History edit).
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const screenshotPreviewUrl = useMemo(() => (screenshot ? URL.createObjectURL(screenshot) : ''), [screenshot]);
  useEffect(() => {
    return () => {
      if (screenshotPreviewUrl) URL.revokeObjectURL(screenshotPreviewUrl);
    };
  }, [screenshotPreviewUrl]);
  const latestContract = useMemo(
    () => existingContracts.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] ?? null,
    [existingContracts]
  );
  const hasExistingContract = !!latestContract;
  const [contractChoice, setContractChoice] = useState<'keep' | 'new'>(hasExistingContract ? 'keep' : 'new');
  const [newContract, setNewContract] = useState<File | null>(null);
  const [contractUrls, refreshContractUrl] = useSignedUrls('client-contracts', [latestContract?.storage_path]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const sorted = payments.slice().sort((a, b) => b.created_at.localeCompare(a.created_at));

  // Owner's 2026-12-02 request: the transfer screenshot (and any contract re-uploaded through a
  // payment) must show as an actual picture here, not just a filename/"open" link — same signed-
  // URL bucket (client-renewal-payments) handleRecordRenewalPayment already uploads both into.
  const previewPaths = sorted.flatMap((p) => [p.transfer_screenshot_path, p.new_contract_path].filter(Boolean) as string[]);
  const [previewUrls, refreshPreviewUrl] = useSignedUrls('client-renewal-payments', previewPaths);

  return (
    <AnchoredPopover anchor={anchor} width={380} title={`Payment History — ${client.name}`} onClose={onClose}>
      {sorted.length === 0 ? (
        <p className="text-xs text-stone-500">No payments logged yet for this client.</p>
      ) : (
        <div className="space-y-1.5">
          {sorted.map((payment) =>
            editingId === payment.id ? (
              <div key={payment.id} className="bg-black/30 rounded-lg px-2.5 py-2 space-y-2 text-xs">
                <span className="text-stone-300 font-semibold block">Renewal #{payment.renewal_sequence} · {payment.payment_date}</span>
                <label className="block text-stone-400">
                  Renewal value
                  <input
                    type="number"
                    value={valueInput}
                    onChange={(e) => setValueInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Amount paid
                  <input
                    type="number"
                    value={paidInput}
                    onChange={(e) => setPaidInput(e.target.value)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  />
                </label>
                <label className="block text-stone-400">
                  Paid to
                  <select
                    value={channelInput}
                    onChange={(e) => setChannelInput(e.target.value as RenewalPaymentChannel)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  >
                    {(Object.keys(PAYMENT_CHANNEL_LABELS) as RenewalPaymentChannel[]).map((c) => (
                      <option key={c} value={c}>
                        {PAYMENT_CHANNEL_LABELS[c]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-stone-400">
                  Renewal duration
                  <select
                    value={durationInput}
                    onChange={(e) => setDurationInput(Number(e.target.value) as 1 | 3 | 6 | 12)}
                    className="w-full mt-1 px-2 py-1 rounded-lg bg-stone-900/60 border border-stone-700/50 text-stone-200"
                  >
                    {DURATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div>
                  <p className="text-stone-400 mb-1">
                    Transfer Screenshot {payment.transfer_screenshot_path ? '(already attached — pick a file to replace it)' : '(none on file yet)'}
                  </p>
                  {payment.transfer_screenshot_path && !screenshot && (
                    <InlineFilePreview url={previewUrls[payment.transfer_screenshot_path] || ''} alt="Transfer screenshot" size={64} onRetry={() => refreshPreviewUrl(payment.transfer_screenshot_path as string)} />
                  )}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => setScreenshot(e.target.files?.[0] || null)}
                    className="w-full mt-1 text-stone-300"
                  />
                  {screenshot && (
                    <div className="mt-1">
                      <InlineFilePreview url={screenshotPreviewUrl} mimeType={screenshot.type} alt="New transfer screenshot preview" size={64} />
                    </div>
                  )}
                </div>

                <div>
                  <p className="text-stone-400 mb-1 flex items-center gap-1">
                    <FileSignature className="w-3.5 h-3.5" /> Contract
                  </p>
                  {hasExistingContract ? (
                    <div className="flex items-center gap-4 text-stone-300">
                      <label className="flex items-center gap-1.5">
                        <input type="radio" checked={contractChoice === 'keep'} onChange={() => setContractChoice('keep')} />
                        Keep existing contract
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input type="radio" checked={contractChoice === 'new'} onChange={() => setContractChoice('new')} />
                        Upload a new contract
                      </label>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-400/90">No contract on file for this client on Client Dashboard — upload one below; it will be saved there too.</p>
                  )}
                  {contractChoice === 'keep' && latestContract && (
                    <div className="mt-2 flex items-center gap-2">
                      <InlineFilePreview url={contractUrls[latestContract.storage_path] || ''} mimeType={latestContract.mime_type} alt={latestContract.filename} size={48} onRetry={() => refreshContractUrl(latestContract.storage_path)} />
                      <span className="text-[11px] text-stone-400">{latestContract.filename}</span>
                    </div>
                  )}
                  {contractChoice === 'new' && (
                    <input
                      type="file"
                      accept="image/*,application/pdf,.doc,.docx"
                      onChange={(e) => setNewContract(e.target.files?.[0] || null)}
                      className="w-full mt-2 text-stone-300"
                    />
                  )}
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    onClick={() => {
                      setEditingId(null);
                      setScreenshot(null);
                      setContractChoice(hasExistingContract ? 'keep' : 'new');
                      setNewContract(null);
                    }}
                    className="px-2.5 py-1 rounded-lg text-stone-300 bg-stone-800/60"
                  >
                    Cancel
                  </button>
                  <button
                    disabled={busyId === payment.id}
                    onClick={async () => {
                      const valueNum = Number(valueInput);
                      const paidNum = Number(paidInput);
                      if (!valueInput || Number.isNaN(valueNum) || valueNum <= 0) {
                        setError('Renewal value must be a positive amount.');
                        return;
                      }
                      if (!paidInput || Number.isNaN(paidNum) || paidNum <= 0) {
                        setError('Amount paid must be a positive amount.');
                        return;
                      }
                      if (contractChoice === 'new' && !newContract) {
                        setError(hasExistingContract ? 'Please choose a new contract file, or switch back to "Keep existing contract".' : 'A contract file is required — this client has none on file yet.');
                        return;
                      }
                      setError('');
                      setBusyId(payment.id);
                      try {
                        await onUpdate(payment.id, {
                          renewalValue: valueNum,
                          amountPaid: paidNum,
                          paymentChannel: channelInput,
                          renewalDurationMonths: durationInput,
                          transferScreenshot: screenshot,
                          newContract: contractChoice === 'new' ? newContract : null,
                        });
                        setEditingId(null);
                        setScreenshot(null);
                        setNewContract(null);
                      } catch (err) {
                        setError(getErrorMessage(err, 'Could not save this payment record.'));
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
                  >
                    Save
                  </button>
                </div>
              </div>
            ) : (
              <div
                key={payment.id}
                className="flex items-center justify-between gap-2 text-xs bg-black/20 rounded-lg px-2.5 py-1.5"
              >
                <div>
                  <span className="text-stone-300 font-semibold block">
                    Renewal #{payment.renewal_sequence} · {payment.payment_date}
                  </span>
                  <span className="text-stone-400 font-mono">
                    {payment.amount_paid.toLocaleString()} / {payment.renewal_value.toLocaleString()} ·{' '}
                    {PAYMENT_CHANNEL_LABELS[payment.payment_channel]}
                  </span>
                  <div className="flex items-center gap-2 mt-1.5">
                    <div className="flex flex-col items-center gap-0.5">
                      <InlineFilePreview url={previewUrls[payment.transfer_screenshot_path] || ''} alt="Transfer screenshot" size={56} onRetry={() => refreshPreviewUrl(payment.transfer_screenshot_path as string)} />
                      <span className="text-[9px] text-stone-500">Transfer</span>
                    </div>
                    {payment.new_contract_path && (
                      <div className="flex flex-col items-center gap-0.5">
                        <InlineFilePreview url={previewUrls[payment.new_contract_path] || ''} alt="Contract" size={56} onRetry={() => refreshPreviewUrl(payment.new_contract_path as string)} />
                        <span className="text-[9px] text-stone-500">Contract</span>
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => {
                      setEditingId(payment.id);
                      setValueInput(String(payment.renewal_value));
                      setPaidInput(String(payment.amount_paid));
                      setChannelInput(payment.payment_channel);
                      setDurationInput(payment.renewal_duration_months);
                      setScreenshot(null);
                      setContractChoice(hasExistingContract ? 'keep' : 'new');
                      setNewContract(null);
                      setError('');
                    }}
                    className="px-2 py-1 rounded-lg text-stone-300 bg-stone-800/60 hover:bg-stone-700/60"
                  >
                    Edit
                  </button>
                  <button
                    disabled={busyId === payment.id}
                    onClick={async () => {
                      if (!window.confirm(`Delete this payment (${payment.amount_paid.toLocaleString()}) for "${client.name}"? This also removes its uploaded files. This cannot be undone.`)) return;
                      setBusyId(payment.id);
                      setError('');
                      try {
                        await onDelete(payment.id);
                      } catch (err) {
                        setError(getErrorMessage(err, 'Could not delete this payment.'));
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-2 py-1 rounded-lg text-rose-300 bg-rose-950/40 hover:bg-rose-900/50 disabled:opacity-30"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )
          )}
        </div>
      )}
      {error && <p className="text-xs text-rose-400">{error}</p>}
    </AnchoredPopover>
  );
};

// Owner's 2026-12-03 request: a NEW, separate "full details" view, opened by clicking the
// client's name — every past renewal merged from BOTH client_renewal_events (dates, and for old
// pre-ledger renewals, their own screenshot) and client_renewal_payments (duration, payment
// method, amounts, and that specific renewal's own screenshot/contract if one was uploaded with
// it), plus the client's real contract and which sibling company (Kesra/Fast Growth/Top Rate)
// they belong to. Deliberately separate from RenewalHistoryPopover/PaymentHistoryPopover above —
// those stay reachable from their own existing badge/button, unchanged, as the owner asked.
const ClientRenewalDetailsPopover: React.FC<{
  client: ClientRecord;
  events: ClientRenewalEventRecord[];
  payments: ClientRenewalPaymentRecord[];
  // Owner's 2026-12-05 request: this same "full details" popover, opened by clicking a client's
  // name from ANY tab (Due/Renewal/Achievements/New Client/Upsell, not just Due/Renewal as
  // before), must also show that client's Upsells and their own "New Client" registration event
  // (if any) in the SAME merged timeline — each with its own payment channel ("جهة الدفع"), not
  // just a renewal payment's. See 20270240000000_upsell_new_client_payment_channel.sql, which
  // added payment_channel to client_upsell_events and
  // am_renewal_registration_payment_channel to clients for exactly this.
  upsellEvents: ClientUpsellEventRecord[];
  existingContracts: ClientContractRecord[];
  anchor: { x: number; y: number };
  onClose: () => void;
}> = ({ client, events, payments, upsellEvents, existingContracts, anchor, onClose }) => {
  const latestContract = useMemo(
    () => existingContracts.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] ?? null,
    [existingContracts]
  );
  const [contractUrls, refreshContractUrl] = useSignedUrls('client-contracts', [latestContract?.storage_path]);

  type MergedTimelineEntry = {
    key: string;
    type: 'Renewal' | 'Upsell' | 'New Client';
    typeLabel: string;
    date: string | null;
    details: string;
    paymentChannel: RenewalPaymentChannel | null;
    screenshotPath: string | null;
    newContractPath: string | null;
  };

  // Merge by renewal_sequence: an event row supplies the confirmed date (and, for an old
  // pre-ledger renewal, its own screenshot); a payment row (or the latest of several, for an
  // installment plan sharing one sequence) supplies duration/payment method/amount and that
  // renewal's own screenshot/contract if one was uploaded specifically with it. Upsells and the
  // client's own "New Client" registration (if any) are merged into the SAME timeline, sorted by
  // date, rather than kept in a separate table — each tagged by Type so they're still easy to
  // tell apart.
  const merged = useMemo(() => {
    type RenewalEntry = {
      sequence: number;
      date: string | null;
      durationMonths: 1 | 3 | 6 | 12 | null;
      paymentChannel: RenewalPaymentChannel | null;
      screenshotPath: string | null;
      newContractPath: string | null;
    };
    const bySequence = new Map<number, RenewalEntry>();
    for (const e of events) {
      bySequence.set(e.renewal_sequence, {
        sequence: e.renewal_sequence,
        date: e.actual_renewal_date || e.completed_target_date || null,
        durationMonths: null,
        paymentChannel: null,
        screenshotPath: e.transfer_screenshot_path || null,
        newContractPath: null,
      });
    }
    const paymentsBySequence = new Map<number, ClientRenewalPaymentRecord[]>();
    for (const p of payments) {
      const list = paymentsBySequence.get(p.renewal_sequence);
      if (list) list.push(p);
      else paymentsBySequence.set(p.renewal_sequence, [p]);
    }
    for (const [seq, list] of paymentsBySequence) {
      const latest = list.slice().sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      const existing = bySequence.get(seq);
      bySequence.set(seq, {
        sequence: seq,
        date: existing?.date || latest.payment_date || null,
        durationMonths: latest.renewal_duration_months,
        paymentChannel: latest.payment_channel,
        screenshotPath: existing?.screenshotPath || latest.transfer_screenshot_path || null,
        newContractPath: latest.new_contract_path || null,
      });
    }

    const renewalRows: MergedTimelineEntry[] = Array.from(bySequence.values()).map((entry) => ({
      key: `renewal-${entry.sequence}`,
      type: 'Renewal' as const,
      typeLabel: `Renewal #${entry.sequence}`,
      date: entry.date,
      details: entry.durationMonths
        ? DURATION_OPTIONS.find((d) => d.value === entry.durationMonths)?.label || `${entry.durationMonths} months`
        : 'Not recorded',
      paymentChannel: entry.paymentChannel,
      screenshotPath: entry.screenshotPath,
      newContractPath: entry.newContractPath,
    }));

    const upsellRows: MergedTimelineEntry[] = upsellEvents.map((u) => ({
      key: `upsell-${u.id}`,
      type: 'Upsell' as const,
      typeLabel: 'Upsell',
      date: u.created_at.slice(0, 10),
      details:
        [...u.services_added.map((s) => SERVICE_LABELS[s] || s), ...u.other_services_added].join(', ') || '—',
      paymentChannel: u.payment_channel,
      screenshotPath: null,
      newContractPath: null,
    }));

    // Only a client actually registered through the AM Renewal page's own "New Client" event has
    // one of these — every other client (ordinary Client Onboarding) has no such row at all.
    const newClientRows: MergedTimelineEntry[] = client.am_renewal_registered_by
      ? [
          {
            key: 'new-client',
            type: 'New Client' as const,
            typeLabel: 'New Client',
            date: (client.created_at || '').slice(0, 10) || null,
            details: 'Registered',
            paymentChannel: client.am_renewal_registration_payment_channel ?? null,
            screenshotPath: null,
            newContractPath: null,
          },
        ]
      : [];

    return [...renewalRows, ...upsellRows, ...newClientRows].sort((a, b) =>
      (b.date || '').localeCompare(a.date || '')
    );
  }, [events, payments, upsellEvents, client.am_renewal_registered_by, client.created_at, client.am_renewal_registration_payment_channel]);

  const [screenshotUrls, refreshScreenshotUrl] = useSignedUrls(
    'client-renewal-payments',
    merged.map((m) => m.screenshotPath)
  );
  const [perEntryContractUrls, refreshPerEntryContractUrl] = useSignedUrls(
    'client-renewal-payments',
    merged.map((m) => m.newContractPath)
  );

  return (
    <AnchoredPopover anchor={anchor} width={560} title={`${client.name} — Full Details`} onClose={onClose}>
      {/* Client-level summary: a clean two-column label/value table. Company and the one real
          contract stay the same across every renewal below, so they're shown once here instead
          of repeated per row. */}
      <table className="w-full text-xs border-collapse">
        <tbody>
          <tr className="border-b border-stone-800/60">
            <td className="py-2 pr-3 text-stone-500 text-[10px] uppercase tracking-wide align-middle w-24">Company</td>
            <td className="py-2 align-middle">
              <span className="px-2 py-0.5 rounded-full bg-purple-700/20 text-purple-300 font-semibold text-[11px]">
                {getClientCompanyLabel(client.company)}
              </span>
            </td>
          </tr>
          <tr>
            <td className="py-2 pr-3 text-stone-500 text-[10px] uppercase tracking-wide align-middle w-24">Contract</td>
            <td className="py-2 align-middle">
              {latestContract ? (
                <div className="flex items-center gap-2 min-w-0">
                  <InlineFilePreview url={contractUrls[latestContract.storage_path] || ''} mimeType={latestContract.mime_type} alt={latestContract.filename} size={32} onRetry={() => refreshContractUrl(latestContract.storage_path)} />
                  <span className="text-stone-300 truncate min-w-0">{latestContract.filename}</span>
                </div>
              ) : (
                <span className="text-amber-400/90 flex items-center gap-1.5">
                  <FileSignature className="w-3.5 h-3.5 shrink-0" /> No contract on file for this client
                </span>
              )}
            </td>
          </tr>
        </tbody>
      </table>

      {merged.length === 0 ? (
        <p className="text-xs text-stone-500 mt-3">No renewals, Upsells or New Client registration recorded yet for this client.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-lg border border-stone-800/60">
          <table className="w-full text-xs border-collapse min-w-[520px]">
            <thead>
              <tr className="bg-stone-800/50 text-stone-500 text-[10px] uppercase tracking-wide">
                <th className="py-2 px-2.5 text-left font-medium">Event</th>
                <th className="py-2 px-2.5 text-left font-medium">Date</th>
                <th className="py-2 px-2.5 text-left font-medium">Details</th>
                <th className="py-2 px-2.5 text-left font-medium">Paid To</th>
                <th className="py-2 px-2.5 text-left font-medium">Invoice</th>
                <th className="py-2 px-2.5 text-left font-medium">Contract</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/60">
              {merged.map((entry) => (
                <tr key={entry.key} className="bg-black/20 align-middle">
                  <td className="py-2 px-2.5">
                    <span
                      className={`px-1.5 py-0.5 rounded-md font-semibold text-[11px] whitespace-nowrap ${
                        entry.type === 'Upsell'
                          ? 'bg-purple-900/40 text-purple-300'
                          : entry.type === 'New Client'
                            ? 'bg-emerald-900/30 text-emerald-300'
                            : 'bg-stone-800 text-stone-200'
                      }`}
                    >
                      {entry.typeLabel}
                    </span>
                  </td>
                  <td className="py-2 px-2.5 text-stone-300 font-mono text-[11px] whitespace-nowrap">{entry.date || '—'}</td>
                  <td className="py-2 px-2.5 text-stone-200 whitespace-nowrap">{entry.details}</td>
                  <td className="py-2 px-2.5 text-stone-200 whitespace-nowrap">
                    {entry.paymentChannel ? PAYMENT_CHANNEL_LABELS[entry.paymentChannel] : 'Not recorded'}
                  </td>
                  <td className="py-2 px-2.5">
                    {entry.screenshotPath ? (
                      <InlineFilePreview url={screenshotUrls[entry.screenshotPath] || ''} alt="Transfer screenshot" size={36} onRetry={() => refreshScreenshotUrl(entry.screenshotPath as string)} />
                    ) : entry.type === 'Renewal' ? (
                      <span className="text-amber-400/80 text-[10px]">—</span>
                    ) : (
                      <span className="text-stone-600 text-[10px]">—</span>
                    )}
                  </td>
                  <td className="py-2 px-2.5">
                    {entry.newContractPath ? (
                      <InlineFilePreview url={perEntryContractUrls[entry.newContractPath] || ''} alt="Contract uploaded with this renewal" size={36} onRetry={() => refreshPerEntryContractUrl(entry.newContractPath as string)} />
                    ) : (
                      <span className="text-stone-600 text-[10px]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AnchoredPopover>
  );
};

const RecordPaymentPopover: React.FC<{
  client: ClientRecord;
  // The client's real contract(s), straight from Client Dashboard (client_contracts) — owner's
  // 2026-12-02 request: Record Payment's "Contract" field is no longer a cosmetic radio label,
  // it is tied to whatever genuinely exists there, newest first.
  existingContracts: ClientContractRecord[];
  anchor: { x: number; y: number };
  onClose: () => void;
  onSubmit: (input: {
    renewalValue: number;
    amountPaid: number;
    paymentChannel: RenewalPaymentChannel;
    renewalDurationMonths: 1 | 3 | 6 | 12;
    transferScreenshot: File;
    nextRenewalDate: string;
    newContract?: File | null;
  }) => Promise<void>;
}> = ({ client, existingContracts, anchor, onClose, onSubmit }) => {
  const latestContract = useMemo(
    () => existingContracts.slice().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] ?? null,
    [existingContracts]
  );
  const hasExistingContract = !!latestContract;
  const [contractUrls, refreshContractUrl] = useSignedUrls('client-contracts', [latestContract?.storage_path]);
  // Pre-fill from the client's own contract_value first (the figure kept accurate via Edit
  // Client, not touched by this flow) rather than the last renewal_value — owner's 2026-12-01
  // request: renewal_value gets overwritten with whatever an AM typed at the last renewal, so
  // defaulting to IT risked carrying forward a past mistake into every renewal after it.
  // contract_value is still only a starting SUGGESTION, not a lock: the AM can change it before
  // submitting, and whatever they submit is what gets recorded (see RecordPaymentPopover's Save).
  const [renewalValue, setRenewalValue] = useState(
    client.contract_value != null ? String(client.contract_value) : client.renewal_value != null ? String(client.renewal_value) : ''
  );
  const [amountPaid, setAmountPaid] = useState('');
  // Owner's 2026-12-05 request: default "Paid To" is Mahdy, not Kesra.
  const [paymentChannel, setPaymentChannel] = useState<RenewalPaymentChannel>('mahdy');
  const [duration, setDuration] = useState<1 | 3 | 6 | 12>(1);
  // Next renewal date is deliberately left blank — never pre-filled/auto-calculated (owner's
  // explicit decision: the real date can slip from what duration-math would predict).
  const [nextRenewalDate, setNextRenewalDate] = useState('');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  // Local blob preview URL for the screenshot the AM just picked — nothing's uploaded yet, so no
  // signed URL exists; revoked whenever a different file is picked or the popover unmounts, to
  // avoid leaking object URLs.
  const screenshotPreviewUrl = useMemo(() => (screenshot ? URL.createObjectURL(screenshot) : ''), [screenshot]);
  useEffect(() => {
    return () => {
      if (screenshotPreviewUrl) URL.revokeObjectURL(screenshotPreviewUrl);
    };
  }, [screenshotPreviewUrl]);
  // Owner's 2026-12-02 request: the contract is now mandatory, not just an optional "keep vs
  // new" cosmetic choice — "Keep existing" is only a legitimate option when one genuinely
  // exists; a client with no contract at all on file is forced into "new" with no way around it.
  const [contractChoice, setContractChoice] = useState<'keep' | 'new'>(hasExistingContract ? 'keep' : 'new');
  const [newContract, setNewContract] = useState<File | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    const valueNum = Number(renewalValue);
    const paidNum = Number(amountPaid);
    if (!renewalValue || Number.isNaN(valueNum) || valueNum <= 0) {
      setError('Renewal value is required.');
      return;
    }
    if (!amountPaid || Number.isNaN(paidNum) || paidNum <= 0) {
      setError('Amount paid is required.');
      return;
    }
    if (!screenshot) {
      setError('A transfer screenshot is required.');
      return;
    }
    if (!nextRenewalDate) {
      setError('The next renewal date is required.');
      return;
    }
    if (contractChoice === 'keep' && !hasExistingContract) {
      setError('This client has no contract on file yet — please upload one.');
      return;
    }
    if (contractChoice === 'new' && !newContract) {
      setError(hasExistingContract ? 'Please choose a new contract file, or switch back to "Keep existing contract".' : 'A contract file is required — this client has none on file yet.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSubmit({
        renewalValue: valueNum,
        amountPaid: paidNum,
        paymentChannel,
        renewalDurationMonths: duration,
        transferScreenshot: screenshot,
        nextRenewalDate,
        newContract: contractChoice === 'new' ? newContract : null,
      });
    } catch (err) {
      setError(getErrorMessage(err, 'Something went wrong while recording this payment.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnchoredPopover anchor={anchor} width={360} title={`Record Payment — ${client.name}`} onClose={onClose}>
        <label className="block text-xs text-stone-400">
          Renewal Value
          <input
            type="number"
            value={renewalValue}
            onChange={(e) => setRenewalValue(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Amount Paid Now
          <input
            type="number"
            value={amountPaid}
            onChange={(e) => setAmountPaid(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Paid To
          <select
            value={paymentChannel}
            onChange={(e) => setPaymentChannel(e.target.value as RenewalPaymentChannel)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            {(Object.keys(PAYMENT_CHANNEL_LABELS) as RenewalPaymentChannel[]).map((c) => (
              <option key={c} value={c}>
                {PAYMENT_CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-stone-400">
          Renewal Duration
          <select
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value) as 1 | 3 | 6 | 12)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            {DURATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs text-stone-400">
          Next Renewal Date (type the actual date — never auto-filled)
          <input
            type="date"
            value={nextRenewalDate}
            onChange={(e) => setNextRenewalDate(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Transfer Screenshot (required)
          <input
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => setScreenshot(e.target.files?.[0] || null)}
            className="w-full mt-1 text-xs text-stone-300"
          />
        </label>
        {screenshot && (
          <InlineFilePreview url={screenshotPreviewUrl} mimeType={screenshot.type} alt="Transfer screenshot preview" size={72} />
        )}

        <div>
          <p className="text-xs text-stone-400 mb-1 flex items-center gap-1">
            <FileSignature className="w-3.5 h-3.5" /> Contract (required)
          </p>
          {hasExistingContract ? (
            <div className="flex items-center gap-4 text-xs text-stone-300">
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={contractChoice === 'keep'} onChange={() => setContractChoice('keep')} />
                Keep existing contract
              </label>
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={contractChoice === 'new'} onChange={() => setContractChoice('new')} />
                Upload a new contract
              </label>
            </div>
          ) : (
            <p className="text-[11px] text-amber-400/90">
              No contract is on file for this client yet on Client Dashboard — upload one below; it will be saved there too.
            </p>
          )}
          {contractChoice === 'keep' && latestContract && (
            <div className="mt-2 flex items-center gap-2">
              <InlineFilePreview url={contractUrls[latestContract.storage_path] || ''} mimeType={latestContract.mime_type} alt={latestContract.filename} size={56} onRetry={() => refreshContractUrl(latestContract.storage_path)} />
              <span className="text-[11px] text-stone-400">{latestContract.filename}</span>
            </div>
          )}
          {contractChoice === 'new' && (
            <input
              type="file"
              accept="image/*,application/pdf,.doc,.docx"
              onChange={(e) => setNewContract(e.target.files?.[0] || null)}
              className="w-full mt-2 text-xs text-stone-300"
            />
          )}
        </div>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50 flex items-center gap-1.5"
          >
            {isSaving ? '...' : <><Upload className="w-3.5 h-3.5" /> Record Payment</>}
          </button>
        </div>
    </AnchoredPopover>
  );
};

// Owner's 2026-12-02 request: a much smaller form than RecordPaymentPopover — just the money and
// proof of transfer, since an installment toward an ALREADY-confirmed renewal changes none of the
// renewal value, duration, next renewal date, or contract (those were all set when the first
// payment confirmed the cycle). record_renewal_installment (App.tsx's onAddRenewalInstallment)
// enforces server-side that this only ever adds to the client's CURRENT confirmed cycle.
const AddInstallmentPopover: React.FC<{
  client: ClientRecord;
  anchor: { x: number; y: number };
  onClose: () => void;
  onSubmit: (input: { amountPaid: number; paymentChannel: RenewalPaymentChannel; transferScreenshot: File }) => Promise<void>;
}> = ({ client, anchor, onClose, onSubmit }) => {
  const [amountPaid, setAmountPaid] = useState('');
  // Owner's 2026-12-05 request: default "Paid To" is Mahdy everywhere, for consistency.
  const [paymentChannel, setPaymentChannel] = useState<RenewalPaymentChannel>('mahdy');
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const screenshotPreviewUrl = useMemo(() => (screenshot ? URL.createObjectURL(screenshot) : ''), [screenshot]);
  useEffect(() => {
    return () => {
      if (screenshotPreviewUrl) URL.revokeObjectURL(screenshotPreviewUrl);
    };
  }, [screenshotPreviewUrl]);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    const paidNum = Number(amountPaid);
    if (!amountPaid || Number.isNaN(paidNum) || paidNum <= 0) {
      setError('Amount paid is required.');
      return;
    }
    if (!screenshot) {
      setError('A transfer screenshot is required.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      await onSubmit({ amountPaid: paidNum, paymentChannel, transferScreenshot: screenshot });
    } catch (err) {
      setError(getErrorMessage(err, 'Something went wrong while adding this installment.'));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnchoredPopover anchor={anchor} width={320} title={`Add Payment — ${client.name}`} onClose={onClose}>
      <p className="text-[11px] text-stone-500 -mt-1">
        For an agreed installment toward the renewal already confirmed for this client — adds to "Remaining", doesn't start a new renewal.
      </p>
      <label className="block text-xs text-stone-400">
        Amount Paid Now
        <input
          type="number"
          value={amountPaid}
          onChange={(e) => setAmountPaid(e.target.value)}
          className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
        />
      </label>
      <label className="block text-xs text-stone-400">
        Paid To
        <select
          value={paymentChannel}
          onChange={(e) => setPaymentChannel(e.target.value as RenewalPaymentChannel)}
          className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
        >
          {(Object.keys(PAYMENT_CHANNEL_LABELS) as RenewalPaymentChannel[]).map((c) => (
            <option key={c} value={c}>
              {PAYMENT_CHANNEL_LABELS[c]}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs text-stone-400">
        Transfer Screenshot (required)
        <input
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => setScreenshot(e.target.files?.[0] || null)}
          className="w-full mt-1 text-xs text-stone-300"
        />
      </label>
      {screenshot && <InlineFilePreview url={screenshotPreviewUrl} mimeType={screenshot.type} alt="Transfer screenshot preview" size={72} />}
      {error && <p className="text-xs text-rose-400">{error}</p>}
      <div className="flex items-center justify-end gap-2 pt-2">
        <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
          Cancel
        </button>
        <button
          onClick={handleSubmit}
          disabled={isSaving}
          className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50 flex items-center gap-1.5"
        >
          {isSaving ? '...' : <><Upload className="w-3.5 h-3.5" /> Add Payment</>}
        </button>
      </div>
    </AnchoredPopover>
  );
};

// Value prefix used ONLY inside this popover's own <select> to tell a catalog entry
// (upsell_service_options — free-text label, e.g. "Moderation") apart from a real ServiceType
// value in the same dropdown; stripped back off before it ever reaches splitClientServices. A
// catalog label can never collide with this since ServiceType values never contain ':'.
const CUSTOM_OPTION_PREFIX = 'custom:';

const UpsellPopover: React.FC<{
  client: ClientRecord;
  anchor: { x: number; y: number };
  onClose: () => void;
  onSubmit: (patch: {
    services: ServiceType[];
    other_services: string[];
    // 2026-12-12 owner decision: this field is the amount being ADDED by this Upsell, not the
    // client's new total value — record_client_upsell computes the running total itself.
    added_value: number;
    added_service: ServiceType | null;
    added_other_service: string | null;
    // Owner's 2026-12-05 request: "جهة الدفع" (Paid To) for an Upsell too, same as a renewal
    // payment already has.
    payment_channel: RenewalPaymentChannel | null;
  }) => Promise<void>;
  // upsell_service_options (2026-12-03) — see the prop comment on ClientRenewalsPageProps.
  // Adding is open to everyone who can reach this popover; only removing is restricted.
  catalogOptions: UpsellServiceOption[];
  canDeleteCatalogOption: boolean;
  onAddCatalogOption: (label: string) => Promise<void>;
  onDeleteCatalogOption: (optionId: string) => Promise<void>;
}> = ({ client, anchor, onClose, onSubmit, catalogOptions, canDeleteCatalogOption, onAddCatalogOption, onDeleteCatalogOption }) => {
  const existingServices = getClientServices(client);
  const existingCustom = getClientCustomServices(client);
  const existingCustomLower = existingCustom.map((s) => s.toLowerCase());
  const [serviceToAdd, setServiceToAdd] = useState<string>('');
  // 2026-12-12: starts EMPTY now — this is the amount being added, not a pre-filled total the AM
  // used to have to edit upward (that pre-fill from the client's current value is exactly what
  // caused the "must type the new total, not the add-on" confusion this redesign fixes).
  const [addedValue, setAddedValue] = useState('');
  // Owner's 2026-12-05 request: default "Paid To" is Mahdy everywhere, for consistency.
  const [paymentChannel, setPaymentChannel] = useState<RenewalPaymentChannel>('mahdy');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  // Add-new-catalog-option mini-form — open to every role that reaches this popover (am_agent
  // included). Only the per-option "×" remove button below is gated by canDeleteCatalogOption.
  const [newOptionLabel, setNewOptionLabel] = useState('');
  const [isAddingOption, setIsAddingOption] = useState(false);
  const [optionError, setOptionError] = useState('');

  const availableCatalogOptions = catalogOptions.filter(
    (opt) => !existingCustomLower.includes(opt.label.trim().toLowerCase())
  );

  const handleSubmit = async () => {
    if (!serviceToAdd) {
      setError('Select a service to add.');
      return;
    }
    // record_client_upsell requires a positive added value unconditionally (2026-12-03) — an
    // Upsell is logged history now, not just an optional patch field, so this can no longer be
    // silently skipped the way it could when this went through update_client_details.
    const addedValueNum = Number(addedValue);
    if (!addedValue || Number.isNaN(addedValueNum) || addedValueNum <= 0) {
      setError('Enter the value this Upsell is adding.');
      return;
    }
    setError('');
    setIsSaving(true);
    try {
      const isCatalogChoice = serviceToAdd.startsWith(CUSTOM_OPTION_PREFIX);
      const valueToAdd = isCatalogChoice ? serviceToAdd.slice(CUSTOM_OPTION_PREFIX.length) : serviceToAdd;
      const { services: servicesBefore, other_services: otherBefore } = splitClientServices([
        ...existingServices,
        ...existingCustom,
      ]);
      const { services, other_services } = splitClientServices([
        ...existingServices,
        ...existingCustom,
        valueToAdd,
      ]);
      // Which bucket the added value actually landed in, not whether it came from the free-text
      // catalog — a catalog-promoted value like 'moderation' (2026-12-03 owner decision) now
      // resolves through splitClientServices into other_services, not the catalogOptions bucket,
      // so isCatalogChoice alone would mislabel it as a core "added_service". Diffing before/after
      // is correct regardless of where the picked value came from.
      const newCoreService = services.find((s) => !servicesBefore.includes(s)) ?? null;
      const newOtherService = other_services.find((s) => !otherBefore.includes(s)) ?? null;
      await onSubmit({
        services,
        other_services,
        added_value: addedValueNum,
        added_service: newCoreService,
        added_other_service: newOtherService,
        payment_channel: paymentChannel,
      });
    } catch (err) {
      setError(getErrorMessage(err, 'Something went wrong while recording this upsell.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddOption = async () => {
    const label = newOptionLabel.trim();
    if (!label) {
      setOptionError('Type a service name first.');
      return;
    }
    setOptionError('');
    setIsAddingOption(true);
    try {
      await onAddCatalogOption(label);
      setNewOptionLabel('');
    } catch (err) {
      setOptionError(getErrorMessage(err, 'Could not add this service option.'));
    } finally {
      setIsAddingOption(false);
    }
  };

  return (
    <AnchoredPopover anchor={anchor} width={340} title={`Upsell — ${client.name}`} onClose={onClose}>
        {/* Owner's 2026-12-05 decision: recording an Upsell here NEVER changes the client's actual
            services or contract/renewal value — it only logs a financial-credit entry for Team
            Performance. The AM or Management must separately apply it via Edit Client. */}
        <p className="text-[11px] text-amber-400/90 bg-amber-950/20 border border-amber-900/40 rounded-lg px-2.5 py-1.5">
          This only logs the Upsell for Team Performance credit — it does not change the client's
          actual services or contract value. Update those separately via Edit Client.
        </p>
        <label className="block text-xs text-stone-400">
          Add Service
          <select
            value={serviceToAdd}
            onChange={(e) => setServiceToAdd(e.target.value)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            <option value="">Select a service...</option>
            {CLIENT_SERVICE_OPTIONS.filter(
              (opt) => opt.value !== 'comprehensive' && !existingServices.includes(opt.value as ServiceType)
            ).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
            {availableCatalogOptions.map((opt) => (
              <option key={opt.id} value={`${CUSTOM_OPTION_PREFIX}${opt.label}`}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        {/* upsell_service_options catalog management — add a new Upsell-only service label (like
            "Moderation") right here, so this never needs a code change/deploy again. Adding is
            open to every role that can open this popover (am_agent included — they're the one
            registering most Upsells day to day); only REMOVING an option is kept to
            executive/head_of_technical/am_team_lead, both here and server-side. */}
        <div className="pt-1 space-y-1.5 border-t border-stone-800/60">
          <span className="text-[11px] text-stone-500">Add a new service option (appears for everyone above)</span>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newOptionLabel}
              onChange={(e) => setNewOptionLabel(e.target.value)}
              placeholder="e.g. Moderation"
              className="flex-1 px-2 py-1 rounded-lg text-xs bg-stone-900/60 border border-stone-700/50 text-stone-200"
            />
            <button
              onClick={handleAddOption}
              disabled={isAddingOption}
              className="px-2.5 py-1 rounded-lg text-xs font-bold text-white bg-stone-700 hover:bg-stone-600 disabled:opacity-50 shrink-0"
            >
              {isAddingOption ? '...' : 'Add'}
            </button>
          </div>
          {catalogOptions.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {catalogOptions.map((opt) => (
                <span
                  key={opt.id}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] bg-stone-800/70 text-stone-400"
                >
                  {opt.label}
                  {canDeleteCatalogOption && (
                    <button
                      onClick={() => onDeleteCatalogOption(opt.id)}
                      title={`Remove "${opt.label}" from the catalog`}
                      className="hover:text-rose-400"
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
          {optionError && <p className="text-xs text-rose-400">{optionError}</p>}
        </div>

        <label className="block text-xs text-stone-400">
          Added Value (for Team Performance credit only — does not update the client's contract)
          <input
            type="number"
            value={addedValue}
            onChange={(e) => setAddedValue(e.target.value)}
            placeholder="e.g. 1000"
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          />
        </label>

        <label className="block text-xs text-stone-400">
          Paid To
          <select
            value={paymentChannel}
            onChange={(e) => setPaymentChannel(e.target.value as RenewalPaymentChannel)}
            className="w-full mt-1 px-2 py-1.5 rounded-lg text-sm bg-stone-900/60 border border-stone-700/50 text-stone-200"
          >
            {PAYMENT_CHANNEL_OPTIONS.map((c) => (
              <option key={c} value={c}>
                {PAYMENT_CHANNEL_LABELS[c]}
              </option>
            ))}
          </select>
        </label>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button onClick={onClose} className="px-3 py-1.5 rounded-lg text-xs text-stone-300 bg-stone-800/60">
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-purple-700 hover:bg-purple-600 disabled:opacity-50"
          >
            {isSaving ? '...' : 'Add Upsell'}
          </button>
        </div>
    </AnchoredPopover>
  );
};
