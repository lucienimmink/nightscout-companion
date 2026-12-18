import { describe, expect, it } from 'vitest';
import { coneWidth, predict } from './prediction.ts';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const reading = (minutesAgo: number, valueMgDl: number) => ({
  id: String(minutesAgo),
  timestamp: new Date(NOW - minutesAgo * 60_000).toISOString(),
  valueMgDl,
});
const MAX_AGE = 15 * 60_000;
/** Readings every 5 minutes, the last one a minute ago, oldest value first. */
const series = (...values: number[]) =>
  values.map((v, i) => reading(1 + 5 * (values.length - 1 - i), v));

describe('predict', () => {
  it('extrapolates a steady value as nearly steady, in 5-minute steps', () => {
    const p = predict(series(140, 140, 140, 140), 30, NOW, MAX_AGE)!;
    expect(p).toHaveLength(6);
    expect(p[0]!.t).toBe(NOW - 60_000 + 5 * 60_000);
    for (const pt of p) expect(pt.valueMgDl).toBeCloseTo(140, 5);
    // The band widens with time and surrounds the value.
    expect(p[5]!.highMgDl - p[5]!.lowMgDl).toBeGreaterThan(p[0]!.highMgDl - p[0]!.lowMgDl);
    expect(p[0]!.lowMgDl).toBeLessThan(140);
  });

  it('follows a rise, slowing down, as Nightscout AR2 does', () => {
    // A steady rise in ln space: the fit goes through every reading.
    const values = [0, 1, 2, 3, 4].map((i) => 140 * 1.04 ** i);
    const p = predict(series(...values), 120, NOW, MAX_AGE)!;
    expect(p).toHaveLength(24);
    // First step by hand: the last two values through the AR2 coefficients.
    const first =
      140 * Math.exp(-0.723 * Math.log(values[3]! / 140) + 1.716 * Math.log(values[4]! / 140));
    expect(p[0]!.valueMgDl).toBeCloseTo(first, 6);
    expect(p[0]!.valueMgDl).toBeGreaterThan(160);
    const steps = p.map((x, i) => x.valueMgDl - (i ? p[i - 1]!.valueMgDl : values[4]!));
    expect(steps[10]!).toBeLessThan(steps[0]!);
  });

  it('never goes beyond what a CGM reports', () => {
    const p = predict(series(240, 300, 390), 120, NOW, MAX_AGE)!;
    expect(Math.max(...p.map((x) => x.highMgDl))).toBeLessThanOrEqual(400);
    const q = predict(series(80, 60, 42), 120, NOW, MAX_AGE)!;
    expect(Math.min(...q.map((x) => x.lowMgDl))).toBeGreaterThanOrEqual(39);
  });

  it('caps the window at two hours', () => {
    expect(predict(series(120, 120, 120), 600, NOW, MAX_AGE)).toHaveLength(24);
  });

  it('gives no prediction without a recent basis', () => {
    expect(predict([], 60, NOW, MAX_AGE)).toBeNull();
    const old = [30, 25, 20].map((m) => reading(m, 120));
    expect(predict(old, 60, NOW, MAX_AGE)).toBeNull(); // too old
    expect(predict(series(120, 120), 60, NOW, MAX_AGE)).toBeNull(); // only two readings
    const gap = [reading(26, 120), reading(21, 120), reading(1, 120)];
    expect(predict(gap, 60, NOW, MAX_AGE)).toBeNull(); // only one in the last 20 minutes
    const close = [reading(5, 120), reading(3, 120), reading(1, 120)];
    expect(predict(close, 60, NOW, MAX_AGE)).toBeNull(); // too short a span
    // 1-minute readings: 10 minutes of them are enough.
    const oneMinute = Array.from({ length: 11 }, (_, m) => reading(m + 1, 120 + m));
    expect(predict(oneMinute.reverse(), 30, NOW, MAX_AGE)).not.toBeNull();
  });

  it('uses more than the last two readings', () => {
    // Same last two readings; the earlier ones decide whether this is a rise or a blip.
    const blip = predict(series(140, 140, 140, 140, 150), 60, NOW, MAX_AGE)!;
    const rise = predict(series(110, 120, 130, 140, 150), 60, NOW, MAX_AGE)!;
    expect(rise.at(-1)!.valueMgDl).toBeGreaterThan(blip.at(-1)!.valueMgDl + 20);
    // A single noisy reading moves the forecast less than it would with two readings only.
    const twoOnly = 140 * Math.exp(-0.723 * 0 + 1.716 * Math.log(150 / 140));
    expect(blip[0]!.valueMgDl).toBeLessThan(twoOnly);
  });

  it('weighs recent readings more than older ones', () => {
    // Unweighted, both have the same slope; the one rising now should be forecast steeper.
    const roseEarlier = predict(series(120, 130, 140, 140, 140), 30, NOW, MAX_AGE)!;
    const risingNow = predict(series(120, 120, 120, 130, 140), 30, NOW, MAX_AGE)!;
    const rise = (p: typeof roseEarlier) => p.at(-1)!.valueMgDl - p[0]!.valueMgDl;
    expect(rise(risingNow)).toBeGreaterThan(rise(roseEarlier));
  });

  it('ignores readings older than 20 minutes', () => {
    const recent = series(120, 125, 130, 135);
    const withOld = [reading(40, 300), reading(30, 40), ...recent];
    expect(predict(withOld, 60, NOW, MAX_AGE)).toEqual(predict(recent, 60, NOW, MAX_AGE));
  });
});

describe('coneWidth', () => {
  it("follows Nightscout's AR2 cone at its ends", () => {
    expect(coneWidth(1)).toBeCloseTo(0.02, 3);
    expect(coneWidth(13)).toBeCloseTo(0.201, 2);
    expect(coneWidth(24)).toBeGreaterThan(coneWidth(13));
  });
});
