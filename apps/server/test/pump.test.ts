import { describe, expect, it } from 'vitest';
import { latestEvent, parseDeviceStatus, withoutExpired } from '../src/nightscout/pump.ts';

const NOW = Date.parse('2026-06-01T12:00:00.000Z');
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const parse = (...docs: unknown[]) => parseDeviceStatus(docs, undefined, NOW);

describe('parseDeviceStatus', () => {
  it('reads the OpenAPS shape (AAPS, Trio)', () => {
    expect(
      parse({
        created_at: ago(1),
        openaps: {
          iob: { iob: -0.35, basaliob: -0.5, time: ago(2) },
          suggested: { COB: 12, timestamp: ago(2) },
          enacted: { COB: 20, timestamp: ago(7) },
        },
        pump: {
          clock: ago(3),
          reservoir: 88.4,
          battery: { percent: 60 },
          status: { status: 'normal', timestamp: ago(3) },
        },
      }),
    ).toEqual({
      pump: { at: ago(3), suspended: false, reservoirUnits: 88.4, batteryPercent: 60 },
      iob: { units: -0.35, at: ago(2) },
      cob: { grams: 12, at: ago(2) },
    });
  });

  it('reads the Loop shape, with an Omnipod that only says 50+', () => {
    expect(
      parse({
        created_at: ago(1),
        loop: {
          iob: { iob: 2.1, timestamp: ago(4) },
          cob: { cob: 0, timestamp: ago(2) },
          timestamp: ago(1),
        },
        pump: {
          clock: ago(1),
          suspended: true,
          reservoir: null,
          reservoir_display_override: '50+U',
        },
      }),
    ).toEqual({
      pump: { at: ago(1), suspended: true, reservoirUnits: 50, reservoirAtLeast: true },
      iob: { units: 2.1, at: ago(4) },
      cob: { grams: 0, at: ago(2) },
    });
  });

  it('reads a pump without a loop: bolus IOB and battery voltage', () => {
    expect(
      parse({
        created_at: ago(1),
        pump: { battery: { voltage: 1.41 }, reservoir: '12', iob: { bolusiob: 1.2 } },
      }),
    ).toEqual({
      pump: { at: ago(1), suspended: false, reservoirUnits: 12, batteryVolts: 1.41 },
      iob: { units: 1.2, at: ago(1) },
      cob: null,
    });
  });

  it('takes each part from the newest document that has it, or what was known', () => {
    const known = parse({ created_at: ago(20), openaps: { suggested: { COB: 30 } } });
    const next = parseDeviceStatus(
      [
        { created_at: ago(1), uploaderBattery: 50 },
        { created_at: ago(2), pump: { reservoir: 50 } },
        { created_at: ago(5), pump: { reservoir: 60 }, openaps: { iob: [{ iob: 1 }] } },
      ],
      known,
      NOW,
    );
    expect(next.pump).toMatchObject({ reservoirUnits: 50, at: ago(2) });
    expect(next.iob).toEqual({ units: 1, at: ago(5) });
    expect(next.cob).toEqual({ grams: 30, at: ago(20) });
  });

  it('drops implausible values and documents, and never invents zeros', () => {
    const none = { pump: null, iob: null, cob: null };
    expect(parse(null, 'x', [], {}, { created_at: 'nonsense', pump: { reservoir: 5 } })).toEqual(
      none,
    );
    expect(parse({ created_at: ago(49 * 60), pump: { reservoir: 5 } })).toEqual(none);
    expect(parse({ created_at: ago(-60), pump: { reservoir: 5 } })).toEqual(none);
    expect(
      parse({
        created_at: ago(1),
        pump: { reservoir: '', battery: { percent: -1 } },
        openaps: { iob: { iob: null }, suggested: { COB: 'NaN' } },
      }),
    ).toEqual(none);
  });

  it('ignores pump clocks without a UTC offset or in the future', () => {
    for (const clock of ['2026-06-01T09:00:00', ago(-60)]) {
      expect(parse({ created_at: ago(4), pump: { clock, reservoir: 5 } }).pump?.at).toBe(ago(4));
    }
  });
});

it('withoutExpired drops parts that are too old', () => {
  const s = parse({ created_at: ago(60), pump: { reservoir: 5 } });
  expect(withoutExpired(s, NOW).pump).not.toBeNull();
  expect(withoutExpired(s, NOW + 48 * 3600_000).pump).toBeNull();
});

it('latestEvent finds the newest change and ignores future ones', () => {
  expect(
    latestEvent([{ created_at: ago(500) }, { created_at: ago(90) }, { created_at: ago(-90) }], NOW),
  ).toBe(ago(90));
  expect(latestEvent([], NOW)).toBeNull();
});
