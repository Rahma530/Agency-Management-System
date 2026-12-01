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
// 'interface' (واجهة), 'branding' (الهوية البصرية) and 'graphic_design' (always-on baseline —
// see getClientServices's own note) were NOT given a figure in the owner's 2026-12-01 brief, so
// they add nothing here (same as omitting them from the sum) rather than guessing a number —
// flagged back to her; confirm if any of the three should add headcount too.
//
// Unlike the superseded table, this never returns null: a brand-new client with no services at
// all is still exactly 4 (the base), not "—".

import type { ServiceType } from '../types/database';
import { getClientServices } from './clientServices';

const SERVICE_HEADCOUNT: Partial<Record<ServiceType, number>> = {
  media_buying: 4,
  seo: 5,
  social_media: 4,
  creation: 2,
};

const BASE_HEADCOUNT = 4;

export function getRenewalTeamSize(client: {
  services?: string[] | null;
  other_services?: string[] | null;
}): number {
  const resolved = getClientServices(client) as ServiceType[];
  return resolved.reduce((total, service) => total + (SERVICE_HEADCOUNT[service] ?? 0), BASE_HEADCOUNT);
}
