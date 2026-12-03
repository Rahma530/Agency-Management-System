// Client Renewals page: "number of employees handling this client" column.
//
// Owner-replaced formula (2026-12-01, supersedes the 2026-11-18 fixed-combination table this
// file used to have): every client carries 4 "أساسيين" (base) headcount unconditionally — even
// one with zero services registered yet — and each registered service then ADDS its own
// headcount on top, summed when a client has more than one service (owner's own wording: "مع
// الجمع في حالة تعدد الخدمات"):
//   أساسي (base, always):              4
//   + إعلانات (media_buying):          4
//   + سيو (seo):                       5
//   + سوشيال ميديا (social_media):     4
//   + إنشاء (creation):                2
//   + واجهة (interface):               2
// 'interface' wasn't named in the 2026-12-01 brief itself, but the owner confirmed (same day,
// follow-up) to reuse the number implied by the superseded table's own two "شاملة" buckets —
// شاملة+واجهة (16) minus شاملة alone (14) — i.e. +2, same role interface always played before.
// 'graphic_design' stays at +0: it's injected as an always-on baseline for every client
// regardless of selection (see getClientServices's own note), so it was never one of the table's
// countable services either, in both the old and new formula.
// 'branding' (الهوية البصرية) — owner confirmed 2026-12-02: adds NOTHING on top of the base 4,
// same as 'graphic_design'. A client with only branding (no other service) stays at exactly 4.
// 'moderation' — owner confirmed 2026-12-03 (same day it was promoted to a real ServiceType):
// same treatment as 'branding' — adds +0. A client with only Moderation stays at exactly 4.
//
// Unlike the superseded table, this never returns null: a brand-new client with no services at
// all is still exactly 4 (the base), not "—".
//
// 2026-12-03 — owner request: make each service's weight editable from the System UI (same
// motive as the Upsell catalog's "add from the UI, no code change" change earlier the same day)
// instead of only this hardcoded table. DEFAULT_SERVICE_HEADCOUNT below is now only the fallback
// used before App.tsx's live service_team_sizes fetch resolves (or if a brand-new ServiceType is
// ever added to the enum without a matching DB row yet) — the real, current numbers live in the
// service_team_sizes table and are passed in by the caller as headcountByService. BASE_HEADCOUNT
// (4) was NOT asked to be editable and stays a plain constant.
import type { ServiceType } from '../types/database';
import { getClientServices } from './clientServices';

const DEFAULT_SERVICE_HEADCOUNT: Partial<Record<ServiceType, number>> = {
  media_buying: 4,
  seo: 5,
  social_media: 4,
  creation: 2,
  interface: 2,
};

const BASE_HEADCOUNT = 4;

export function getRenewalTeamSize(
  client: {
    services?: string[] | null;
    other_services?: string[] | null;
  },
  headcountByService?: Partial<Record<ServiceType, number>>
): number {
  const resolved = getClientServices(client) as ServiceType[];
  const map = headcountByService ?? DEFAULT_SERVICE_HEADCOUNT;
  return resolved.reduce((total, service) => total + (map[service] ?? 0), BASE_HEADCOUNT);
}
