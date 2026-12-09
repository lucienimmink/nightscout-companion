import { describe, expect, it } from 'vitest';
import {
  normalizeEntries,
  normalizeEntry,
  normalizeTreatment,
  normalizeTreatments,
  sortAndDedupe,
  withDeltas,
} from '../src/nightscout/normalize.ts';

const NOW = Date.parse('2026-06-01T12:00:00Z');
const at = (min: number) => NOW - min * 60_000;

describe('normalizeEntry', () => {
  it('maps a Nightscout sgv entry to a reading', () => {
    expect(
      normalizeEntry(
        {
          _id: 'abc123',
          type: 'sgv',
          sgv: 123,
          date: at(1),
          direction: 'FortyFiveUp',
          device: 'xDrip-DexcomG6',
        },
        NOW,
      ),
    ).toEqual({
      id: 'abc123',
      timestamp: new Date(at(1)).toISOString(),
      valueMgDl: 123,
      direction: 'FortyFiveUp',
      source: 'xDrip-DexcomG6',
    });
  });

  it('falls back to dateString and drops unknown directions', () => {
    const r = normalizeEntry(
      { sgv: '98', dateString: '2026-06-01T11:55:00.000Z', direction: 'NOT COMPUTABLE' },
      NOW,
    );
    expect(r?.valueMgDl).toBe(98);
    expect(r?.timestamp).toBe('2026-06-01T11:55:00.000Z');
    expect(r?.direction).toBeUndefined();
    expect(r?.id).toMatch(/^t\d+$/);
  });

  it.each([
    ['non-sgv type', { type: 'mbg', mbg: 100, date: at(1) }],
    ['sensor error code', { type: 'sgv', sgv: 5, date: at(1) }],
    ['absurd value', { type: 'sgv', sgv: 2000, date: at(1) }],
    ['NaN', { type: 'sgv', sgv: 'abc', date: at(1) }],
    ['missing time', { type: 'sgv', sgv: 100 }],
    ['future timestamp', { type: 'sgv', sgv: 100, date: NOW + 60 * 60_000 }],
    ['seconds instead of ms', { type: 'sgv', sgv: 100, date: Math.floor(at(1) / 1000) }],
    ['null', null],
  ])('rejects %s', (_name, entry) => {
    expect(normalizeEntry(entry, NOW)).toBeNull();
  });

  it('accepts small clock skew into the future', () => {
    expect(normalizeEntry({ sgv: 100, date: NOW + 2 * 60_000 }, NOW)).not.toBeNull();
  });
});

describe('sortAndDedupe', () => {
  it('sorts ascending and removes duplicate ids and timestamps', () => {
    const raw = [
      { _id: 'b', sgv: 110, date: at(5) },
      { _id: 'a', sgv: 100, date: at(10) },
      { _id: 'b', sgv: 110, date: at(5) },
      { _id: 'c', sgv: 111, date: at(5) }, // other uploader, same moment
      { _id: 'd', sgv: 120, date: at(0) },
    ];
    const { readings } = normalizeEntries(raw, NOW);
    expect(readings.map((r) => r.id)).toEqual(['a', 'b', 'd']);
  });

  it('throws on non-array payloads', () => {
    expect(() => normalizeEntries({ not: 'an array' }, NOW)).toThrow();
  });
});

describe('withDeltas', () => {
  const r = (id: string, min: number, v: number) => ({
    id,
    timestamp: new Date(at(min)).toISOString(),
    valueMgDl: v,
  });

  it('computes a 5-minute delta when a reading 4–6 minutes earlier exists', () => {
    const out = withDeltas(sortAndDedupe([r('a', 10, 100), r('b', 5, 108), r('c', 0, 104)]));
    expect(out.map((x) => x.deltaMgDl)).toEqual([undefined, 8, -4]);
  });

  it('omits the delta across gaps', () => {
    const out = withDeltas(sortAndDedupe([r('a', 30, 100), r('b', 0, 150)]));
    expect(out[1]?.deltaMgDl).toBeUndefined();
  });

  it('uses the reading closest to 5 minutes for 1-minute data', () => {
    const data = [6, 5, 4, 3, 2, 1, 0].map((m, i) => r(`m${m}`, m, 100 + i));
    const out = withDeltas(sortAndDedupe(data));
    expect(out.at(-1)?.deltaMgDl).toBe(5);
  });
});

describe('time zones', () => {
  it('normalises dateString with an offset to UTC', () => {
    const r = normalizeEntry({ sgv: 100, dateString: '2026-06-01T13:55:00+02:00' }, NOW);
    expect(r?.timestamp).toBe('2026-06-01T11:55:00.000Z');
  });
  it('prefers epoch date over a conflicting dateString', () => {
    const r = normalizeEntry({ sgv: 100, date: at(3), dateString: '2020-01-01T00:00:00Z' }, NOW);
    expect(r?.timestamp).toBe(new Date(at(3)).toISOString());
  });
});

describe('normalizeTreatment', () => {
  it('maps carbs, insulin, event type and notes', () => {
    expect(
      normalizeTreatment(
        {
          _id: 'tr1',
          created_at: '2026-06-01T11:30:00.000Z',
          eventType: 'Meal Bolus',
          carbs: 45,
          insulin: '4.5',
          notes: '  pasta \n night ',
          enteredBy: 'someone',
        },
        NOW,
      ),
    ).toEqual({
      id: 'tr1',
      timestamp: '2026-06-01T11:30:00.000Z',
      eventType: 'Meal Bolus',
      carbsGrams: 45,
      insulinUnits: 4.5,
      notes: 'pasta night',
    });
  });

  it('handles de-normalised local offsets', () => {
    expect(
      normalizeTreatment({ created_at: '2026-06-01T13:30:00.000+02:00', carbs: 10 }, NOW)
        ?.timestamp,
    ).toBe('2026-06-01T11:30:00.000Z');
  });

  it.each([
    ['no time', { carbs: 10 }],
    ['future', { created_at: '2026-06-01T14:00:00Z', carbs: 10 }],
    ['nothing to show', { created_at: '2026-06-01T11:00:00Z' }],
    [
      'a temp basal',
      { created_at: '2026-06-01T11:00:00Z', eventType: 'Temp Basal', duration: 30, absolute: 0.4 },
    ],
    ['a note without amounts', { created_at: '2026-06-01T11:00:00Z', notes: 'walk' }],
  ])('rejects %s', (_n, t) => {
    expect(normalizeTreatment(t, NOW)).toBeNull();
  });

  it('drops implausible amounts instead of correcting them', () => {
    const t = normalizeTreatment(
      {
        created_at: '2026-06-01T11:00:00Z',
        eventType: 'Correction Bolus',
        carbs: -5,
        insulin: 400,
      },
      NOW,
    );
    // Nothing plausible left to show, so the entry is dropped.
    expect(t).toBeNull();
    expect(
      normalizeTreatment(
        { created_at: '2026-06-01T11:00:00Z', eventType: 'Meal Bolus', carbs: 20, insulin: 400 },
        NOW,
      ),
    ).toEqual({
      id: expect.any(String),
      timestamp: '2026-06-01T11:00:00.000Z',
      eventType: 'Meal Bolus',
      carbsGrams: 20,
    });
  });

  it('sorts and dedupes', () => {
    const list = normalizeTreatments(
      [
        { _id: 'b', created_at: '2026-06-01T11:00:00Z', carbs: 5 },
        { _id: 'a', created_at: '2026-06-01T10:00:00Z', carbs: 5 },
        { _id: 'b', created_at: '2026-06-01T11:00:00Z', carbs: 5 },
      ],
      NOW,
    );
    expect(list.map((t) => t.id)).toEqual(['a', 'b']);
  });
});
