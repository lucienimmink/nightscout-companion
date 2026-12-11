import { describe, expect, it } from 'vitest';
import { dailyPattern, percentile } from './pattern.ts';

/** Local midnight, so bins line up with the readings whatever the test machine's time zone. */
const MIDNIGHT = new Date(2026, 0, 5, 0, 0, 0, 0).getTime();
const at = (day: number, minute: number, valueMgDl: number) => ({
  timestamp: new Date(MIDNIGHT + day * 86_400_000 + minute * 60_000).toISOString(),
  valueMgDl,
});

describe('percentile', () => {
  it('interpolates between ranks', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([10, 20, 30, 40, 50], 25)).toBe(20);
    expect(percentile([10, 20, 30, 40, 50], 95)).toBeCloseTo(48);
    expect(percentile([7], 5)).toBe(7);
  });
});

describe('dailyPattern', () => {
  it('folds days onto local time of day, per 30-minute bin', () => {
    // Ten days, each with one reading at 08:10 (value 100 + day) and one at 20:40 (200).
    const readings = Array.from({ length: 10 }, (_, d) => [
      at(d, 8 * 60 + 10, 100 + d),
      at(d, 20 * 60 + 40, 200),
    ]).flat();
    const p = dailyPattern(readings, MIDNIGHT, MIDNIGHT + 10 * 86_400_000);
    expect(p.bins).toHaveLength(48);
    expect(p.days).toBe(10);
    expect(p.count).toBe(20);
    const morning = p.bins[16]!; // 08:00–08:30
    expect(morning).toMatchObject({ startMinute: 480, count: 10, p50: 104.5 });
    expect(morning.p5).toBeLessThan(morning.p25);
    expect(morning.p95).toBeGreaterThan(morning.p75);
    expect(p.bins[41]).toMatchObject({ startMinute: 1230, p5: 200, p50: 200, p95: 200 });
  });

  it('leaves bins with too few readings empty, and ignores readings outside the period', () => {
    const readings = [0, 1, 2, 3].map((d) => at(d, 60, 120));
    expect(dailyPattern(readings, MIDNIGHT, MIDNIGHT + 4 * 86_400_000).bins[2]).toBeNull();
    const p = dailyPattern(readings, MIDNIGHT + 86_400_000, MIDNIGHT + 4 * 86_400_000);
    expect(p.count).toBe(3);
  });
});
