import { describe, expect, it } from 'vitest';
import { classify, formatAge, isStale } from './glucose.ts';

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
