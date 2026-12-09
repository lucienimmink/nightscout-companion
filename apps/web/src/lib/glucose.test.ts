import { describe, expect, it } from 'vitest';
import {
  classify,
  describeTreatment,
  documentTitle,
  formatAge,
  isStale,
  windowSubtitle,
} from './glucose.ts';

const T = { urgentLow: 54, low: 70, high: 180, urgentHigh: 250 };

describe('classify', () => {
  it.each([
    [40, 'urgent-low'],
    [54, 'low'],
    [69, 'low'],
    [70, 'in-range'],
    [180, 'in-range'],
    [181, 'high'],
    [250, 'high'],
    [251, 'urgent-high'],
  ])('%i mg/dL → %s', (v, expected) => {
    expect(classify(v, T)).toBe(expected);
  });
});

describe('isStale', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  it('treats missing data as stale', () => {
    expect(isStale(null, 900, now)).toBe(true);
  });
  it('uses the threshold', () => {
    expect(isStale('2026-01-01T11:50:00Z', 900, now)).toBe(false);
    expect(isStale('2026-01-01T11:44:00Z', 900, now)).toBe(true);
  });
});

describe('formatAge', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  it('formats relative ages', () => {
    expect(formatAge('2026-01-01T11:59:30Z', now)).toBe('just now');
    expect(formatAge('2026-01-01T11:53:00Z', now)).toBe('7 min ago');
    expect(formatAge('2026-01-01T09:30:00Z', now)).toBe('2 h 30 min ago');
    expect(formatAge(null, now)).toBe('never');
  });
});

describe('documentTitle', () => {
  const now = Date.parse('2026-01-01T12:00:00Z');
  const snap = (minutesAgo: number, direction?: 'FortyFiveUp') => ({
    current: {
      id: 'a',
      timestamp: new Date(now - minutesAgo * 60_000).toISOString(),
      valueMgDl: 120,
      ...(direction ? { direction } : {}),
    },
    history: [],
    treatments: [],
    fetchedAt: null,
    latestReadingAt: new Date(now - minutesAgo * 60_000).toISOString(),
    connectionStatus: 'connected' as const,
    stale: false,
    staleAfterSeconds: 900,
  });

  it('shows value and trend', () => {
    expect(documentTitle(snap(2, 'FortyFiveUp'), 'mmol/L', now)).toBe(
      '6.7 ↗ · Nightscout Companion',
    );
    expect(documentTitle(snap(2, 'FortyFiveUp'), 'mg/dL', now)).toBe(
      '120 ↗ · Nightscout Companion',
    );
  });
  it('omits the arrow without a validated direction', () => {
    expect(documentTitle(snap(2), 'mg/dL', now)).toBe('120 · Nightscout Companion');
  });
  it('marks stale data and drops the trend', () => {
    expect(documentTitle(snap(30, 'FortyFiveUp'), 'mmol/L', now)).toBe(
      '⚠ 6.7 (30 min ago) · Nightscout Companion',
    );
  });
  it('names the page after the value', () => {
    expect(documentTitle(snap(2, 'FortyFiveUp'), 'mg/dL', now, 'History')).toBe(
      '120 ↗ · History · Nightscout Companion',
    );
    expect(documentTitle(null, 'mg/dL', now, 'Sign in')).toBe('Sign in · Nightscout Companion');
  });
  it('falls back to the app title without data', () => {
    expect(documentTitle(null, 'mmol/L', now)).toBe('Nightscout Companion');
  });
  it('gives the same text without the app name for application-title', () => {
    expect(windowSubtitle(snap(2, 'FortyFiveUp'), 'mmol/L', now)).toBe('6.7 ↗');
    expect(windowSubtitle(snap(2, 'FortyFiveUp'), 'mg/dL', now, 'History')).toBe('120 ↗ · History');
    expect(windowSubtitle(snap(30), 'mmol/L', now)).toBe('⚠ 6.7 (30 min ago)');
    expect(windowSubtitle(null, 'mmol/L', now, 'Sign in')).toBe('Sign in');
    expect(windowSubtitle(null, 'mmol/L', now)).toBe('');
  });
});

describe('describeTreatment', () => {
  const base = { id: 'x', timestamp: '2026-01-01T00:00:00.000Z' };
  it('combines type, amounts and notes', () => {
    expect(
      describeTreatment({
        ...base,
        eventType: 'Meal Bolus',
        carbsGrams: 45,
        insulinUnits: 4.5,
        notes: 'pasta',
      }),
    ).toBe('Meal Bolus: 45 g carbs, 4.5 U insulin (pasta)');
  });
  it('handles partial entries', () => {
    expect(describeTreatment({ ...base, carbsGrams: 12 })).toBe('12 g carbs');
    expect(describeTreatment({ ...base, notes: 'walk' })).toBe('walk');
    expect(describeTreatment({ ...base, eventType: 'Site Change' })).toBe('Site Change');
  });
});
