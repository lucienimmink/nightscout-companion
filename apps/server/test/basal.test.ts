import { describe, expect, it } from 'vitest';
import {
  basalUnits,
  parseProfiles,
  parseProfileSwitches,
  parseTempBasals,
} from '../src/history/basal.ts';

const H = 3600_000;
const DAY = 24 * H;
const T0 = Date.parse('2026-01-01T00:00:00Z');

function profile(basal: unknown[], timezone = 'UTC', extra: Record<string, unknown> = {}) {
  return parseProfiles([
    {
      startDate: '2025-01-01T00:00:00Z',
      defaultProfile: 'Default',
      store: { Default: { basal, timezone }, ...extra },
    },
  ]);
}
const flat = (rate: number) => profile([{ time: '00:00', value: rate }]);

describe('basal', () => {
  it('adds up the scheduled rate', () => {
    const r = basalUnits({
      profiles: flat(1),
      switches: [],
      temps: [],
      fromMs: T0,
      toMs: T0 + DAY,
    });
    expect(r.units).toBeCloseTo(24, 6);
    expect(r.unknownMinutes).toBe(0);
  });

  it('follows the schedule in the profile timezone', () => {
    const profiles = profile(
      [
        { time: '00:00', value: 0.5 },
        { time: '06:00', timeAsSeconds: 21_600, value: '1.0' },
      ],
      'Europe/Amsterdam',
    );
    // A local day in winter (UTC+1): 23:00 UTC to 23:00 UTC.
    const from = Date.parse('2025-12-31T23:00:00Z');
    const r = basalUnits({ profiles, switches: [], temps: [], fromMs: from, toMs: from + DAY });
    expect(r.units).toBeCloseTo(6 * 0.5 + 18 * 1, 6);
  });

  it('counts a daylight saving day of 23 hours', () => {
    const profiles = profile(
      [
        { time: '00:00', value: 1 },
        { time: '12:00', value: 2 },
      ],
      'Europe/Amsterdam',
    );
    // 29 March 2026: clocks go from 02:00 to 03:00, so the morning has 11 hours.
    const from = Date.parse('2026-03-28T23:00:00Z');
    const to = Date.parse('2026-03-29T22:00:00Z');
    const r = basalUnits({ profiles, switches: [], temps: [], fromMs: from, toMs: to });
    expect(r.units).toBeCloseTo(11 * 1 + 12 * 2, 6);
  });

  it('replaces the schedule with temp basals; a newer one ends the one before', () => {
    const temps = parseTempBasals([
      // Suspended 2 h.
      { created_at: '2026-01-01T02:00:00Z', absolute: 0, duration: 120 },
      // Half the scheduled rate for 2 h (AAPS style).
      { created_at: '2026-01-01T06:00:00Z', percent: -50, durationInMilliseconds: 2 * H },
      // 3 U/h for 2 h, cancelled after 1 h.
      { created_at: '2026-01-01T10:00:00Z', rate: '3', absolute: '3', duration: 120 },
      { created_at: '2026-01-01T11:00:00Z', duration: 0 },
    ]);
    const r = basalUnits({ profiles: flat(1), switches: [], temps, fromMs: T0, toMs: T0 + DAY });
    expect(r.units).toBeCloseTo(24 - 2 - 1 + 2, 6);
  });

  it('counts a temp basal that started before the period only from its start', () => {
    const temps = parseTempBasals([{ mills: T0 - H, absolute: 2, duration: 120 }]);
    const r = basalUnits({ profiles: flat(1), switches: [], temps, fromMs: T0, toMs: T0 + 2 * H });
    expect(r.units).toBeCloseTo(2 + 1, 6);
  });

  it('applies profile switches: other profile, percentage, timeshift and expiry', () => {
    const profiles = profile([{ time: '00:00', value: 1 }], 'UTC', {
      Sport: { basal: [{ time: '00:00', value: 0.5 }], timezone: 'UTC' },
    });
    const switches = parseProfileSwitches([
      // 1 h of the Sport profile at 150 %: 0.75 U instead of 1.
      { created_at: '2026-01-01T04:00:00Z', profile: 'Sport', percentage: 150, duration: 60 },
      // From 12:00 on, until the next switch: a profile in profileJson, shifted by 2 hours.
      {
        created_at: '2026-01-01T12:00:00Z',
        profile: 'Shifted',
        duration: 0,
        timeshift: 2,
        profileJson: JSON.stringify({
          basal: [
            { time: '00:00', value: 1 },
            { time: '16:00', value: 2 },
          ],
          timezone: 'UTC',
        }),
      },
    ]);
    const r = basalUnits({ profiles, switches, temps: [], fromMs: T0, toMs: T0 + DAY });
    // 0–12: 11 h × 1 + 0.75. Then shifted by 2 h: 12–14 reads 14–16 (1), 14–22 reads 16–24
    // (2), 22–24 reads 00–02 (1).
    expect(r.units).toBeCloseTo(11 + 0.75 + 2 * 1 + 8 * 2 + 2 * 1, 6);
  });

  it('reports no basal for injections: a zero schedule and no temp basals', () => {
    const r = basalUnits({
      profiles: flat(0),
      switches: [],
      temps: [],
      fromMs: T0,
      toMs: T0 + DAY,
    });
    expect(r.units).toBeNull();
    const none = basalUnits({ profiles: [], switches: [], temps: [], fromMs: T0, toMs: T0 + H });
    expect(none.units).toBeNull();
    expect(none.unknownMinutes).toBe(60);
  });

  it('ignores implausible data', () => {
    expect(
      parseTempBasals([{ created_at: '2026-01-01T00:00:00Z', absolute: 99, duration: 30 }]),
    ).toEqual([]);
    expect(profile([{ time: '00:00', value: -1 }])).toEqual([]);
    expect(parseProfiles([{ startDate: 'x', store: {} }, null, 'text'])).toEqual([]);
    expect(
      parseProfileSwitches([{ created_at: '2026-01-01T00:00:00Z', profileJson: '{' }])[0]!.entry,
    ).toBeNull();
  });
});
