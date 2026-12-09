import { describe, expect, it } from 'vitest';
import { getRenewalTeamSize } from './renewalTeamSizes';

// Baseline coverage for the Team Size formula (see renewalTeamSizes.ts's own header comment for
// the full business-rule history). Locks in today's documented behavior so a future change to
// this formula fails a test instead of silently shipping — this is exactly the kind of pure,
// no-database logic this project's existing scripts/check*.ts convention does NOT individually
// cover with assertions this targeted, and the first module ported to a real test runner
// (vitest) as a starting point for the project's "no automated test suite" gap.

describe('getRenewalTeamSize', () => {
  it('returns exactly the base headcount for a client with no services at all', () => {
    expect(getRenewalTeamSize({ services: [] })).toBe(4);
    expect(getRenewalTeamSize({})).toBe(4);
  });

  it('adds a single service weight on top of the base', () => {
    expect(getRenewalTeamSize({ services: ['seo'] })).toBe(4 + 5);
    expect(getRenewalTeamSize({ services: ['media_buying'] })).toBe(4 + 4);
  });

  it('sums multiple services on top of the same single base', () => {
    expect(getRenewalTeamSize({ services: ['seo', 'media_buying'] })).toBe(4 + 5 + 4);
  });

  it('treats branding, graphic_design, and moderation as +0 add-ons', () => {
    expect(getRenewalTeamSize({ services: ['branding'] })).toBe(4);
    expect(getRenewalTeamSize({ services: ['graphic_design'] })).toBe(4);
    expect(getRenewalTeamSize({ services: ['moderation'] })).toBe(4);
    expect(getRenewalTeamSize({ services: ['moderation', 'seo'] })).toBe(4 + 5);
  });

  it('uses the live headcountByService map when provided, ignoring the hardcoded defaults', () => {
    const liveMap = { seo: 9, media_buying: 1 };
    expect(getRenewalTeamSize({ services: ['seo'] }, liveMap)).toBe(4 + 9);
    expect(getRenewalTeamSize({ services: ['seo', 'media_buying'] }, liveMap)).toBe(4 + 9 + 1);
  });

  it('falls back to 0 for a service missing from a provided live map, not the hardcoded default', () => {
    // A live map that simply has no row yet for a given service (e.g. a brand-new ServiceType
    // added to the enum before service_team_sizes catches up) must not silently resurrect the
    // old hardcoded number — it should add nothing, same as an explicitly-zero service.
    const partialLiveMap = { seo: 9 };
    expect(getRenewalTeamSize({ services: ['seo', 'media_buying'] }, partialLiveMap)).toBe(4 + 9 + 0);
  });

  it('reads both services and other_services, deduplicated, via getClientServices', () => {
    expect(getRenewalTeamSize({ services: ['seo'], other_services: ['seo', 'media_buying'] })).toBe(
      4 + 5 + 4
    );
  });
});
