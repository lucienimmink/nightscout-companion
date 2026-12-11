import { describe, expect, it } from 'vitest';
import { coneWidth, predict } from './prediction.ts';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const reading = (minutesAgo: number, valueMgDl: number) => ({
  id: String(minutesAgo),
  timestamp: new Date(NOW - minutesAgo * 60_000).toISOString(),
  valueMgDl,
});
const MAX_AGE = 15 * 60_000;

describe('predict', () => {
  it('extrapolates a steady value as nearly steady, in 5-minute steps', () => {
    const p = predict([reading(6, 140), reading(1, 140)], 30, NOW, MAX_AGE)!;
    expect(p).toHaveLength(6);
    expect(p[0]!.t).toBe(NOW - 60_000 + 5 * 60_000);
    for (const pt of p) expect(pt.valueMgDl).toBeCloseTo(140, 5);
    // The band widens with time and surrounds the value.
    expect(p[5]!.highMgDl - p[5]!.lowMgDl).toBeGreaterThan(p[0]!.highMgDl - p[0]!.lowMgDl);
    expect(p[0]!.lowMgDl).toBeLessThan(140);
  });

  it('follows a rise, slowing down, as Nightscout AR2 does', () => {
    const p = predict([reading(6, 150), reading(1, 160)], 120, NOW, MAX_AGE)!;
    expect(p).toHaveLength(24);
    // First step by hand: ln(150/140) and ln(160/140) through the AR2 coefficients.
    const first = 140 * Math.exp(-0.723 * Math.log(150 / 140) + 1.716 * Math.log(160 / 140));
    expect(p[0]!.valueMgDl).toBeCloseTo(first, 6);
    expect(p[0]!.valueMgDl).toBeGreaterThan(160);
    const steps = p.map((x, i) => x.valueMgDl - (i ? p[i - 1]!.valueMgDl : 160));
    expect(steps[10]!).toBeLessThan(steps[0]!);
  });

  it('never goes beyond what a CGM reports', () => {
    const p = predict([reading(6, 300), reading(1, 390)], 120, NOW, MAX_AGE)!;
    expect(Math.max(...p.map((x) => x.highMgDl))).toBeLessThanOrEqual(400);
    const q = predict([reading(6, 60), reading(1, 42)], 120, NOW, MAX_AGE)!;
    expect(Math.min(...q.map((x) => x.lowMgDl))).toBeGreaterThanOrEqual(39);
  });

  it('caps the window at two hours', () => {
    expect(predict([reading(6, 120), reading(1, 120)], 600, NOW, MAX_AGE)).toHaveLength(24);
  });

  it('gives no prediction without a recent basis', () => {
    expect(predict([], 60, NOW, MAX_AGE)).toBeNull();
    expect(predict([reading(25, 120), reading(20, 120)], 60, NOW, MAX_AGE)).toBeNull(); // too old
    expect(predict([reading(16, 120), reading(1, 120)], 60, NOW, MAX_AGE)).toBeNull(); // gap
    expect(predict([reading(3, 120), reading(1, 120)], 60, NOW, MAX_AGE)).toBeNull(); // too close
    // 1-minute readings: the one about 5 minutes earlier is used.
    const oneMinute = [5, 4, 3, 2, 1, 0].map((m) => reading(m + 1, 120 + (5 - m)));
    expect(predict(oneMinute, 30, NOW, MAX_AGE)).not.toBeNull();
  });
});

describe('coneWidth', () => {
  it("follows Nightscout's AR2 cone at its ends", () => {
    expect(coneWidth(1)).toBeCloseTo(0.02, 3);
    expect(coneWidth(13)).toBeCloseTo(0.201, 2);
    expect(coneWidth(24)).toBeGreaterThan(coneWidth(13));
  });
});
