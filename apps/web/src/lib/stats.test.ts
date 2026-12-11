import { describe, expect, it } from 'vitest';
import {
  computeStats,
  gmiMmolMol,
  gmiPercent,
  roundedPercentages,
  treatmentTotals,
} from './stats.ts';

const T = { urgentLow: 54, low: 70, high: 180, urgentHigh: 250 };
const START = Date.parse('2026-01-01T00:00:00Z');
const series = (values: number[], stepMin = 5) =>
  values.map((v, i) => ({
    id: String(i),
    timestamp: new Date(START + i * stepMin * 60_000).toISOString(),
    valueMgDl: v,
  }));

describe('computeStats', () => {
  it('computes mean, sample SD, CV and range shares', () => {
    const s = computeStats(series([100, 120, 140, 160]), T, START, START + 20 * 60_000)!;
    expect(s.meanMgDl).toBe(130);
    expect(s.sdMgDl).toBeCloseTo(25.82, 2);
    expect(s.cvPercent).toBeCloseTo(19.86, 2);
    expect(s.ranges['in-range']).toBe(1);
    expect(s.minMgDl).toBe(100);
    expect(s.maxMgDl).toBe(160);
  });

  it('splits readings over the ranges', () => {
    const s = computeStats(series([50, 60, 100, 200, 300]), T, START, START + 25 * 60_000)!;
    expect(s.ranges).toEqual({
      'urgent-low': 0.2,
      low: 0.2,
      'in-range': 0.2,
      high: 0.2,
      'urgent-high': 0.2,
    });
  });

  it('derives coverage from the typical interval and flags insufficient data', () => {
    const full = computeStats(series(Array(288).fill(110)), T, START, START + 24 * 3600_000)!;
    expect(full.intervalMinutes).toBe(5);
    expect(full.coverage).toBe(1);
    expect(full.sufficient).toBe(true);

    const half = computeStats(series(Array(144).fill(110)), T, START, START + 24 * 3600_000)!;
    expect(half.coverage).toBe(0.5);
    expect(half.sufficient).toBe(false);

    const libre = computeStats(series(Array(60).fill(110), 1), T, START, START + 3600_000)!;
    expect(libre.intervalMinutes).toBe(1);
    expect(libre.coverage).toBe(1);
  });

  it('needs at least two readings in the period', () => {
    expect(computeStats(series([100]), T, START, START + 3600_000)).toBeNull();
    expect(computeStats(series([100, 110]), T, START + 3600_000, START + 7200_000)).toBeNull();
  });
});

describe('roundedPercentages', () => {
  it('always sums to 100', () => {
    const p = roundedPercentages({
      'urgent-low': 1 / 3,
      low: 1 / 3,
      'in-range': 1 / 3,
      high: 0,
      'urgent-high': 0,
    });
    expect(Object.values(p).reduce((a, b) => a + b, 0)).toBe(100);
    expect(p.high).toBe(0);
  });
});

describe('GMI', () => {
  it('follows the published formula, in % and mmol/mol', () => {
    // Bergenstal et al. 2018, table 1: mean 150 mg/dL gives a GMI of 6.9 %.
    expect(gmiPercent(150)).toBeCloseTo(6.898, 3);
    expect(gmiPercent(100)).toBeCloseTo(5.702, 3);
    // IFCC: 6.9 % is about 52 mmol/mol.
    expect(gmiMmolMol(150)).toBeCloseTo(51.87, 1);
    const s = computeStats(series([140, 160]), T, START, START + 10 * 60_000)!;
    expect(s.gmiPercent).toBeCloseTo(gmiPercent(150), 10);
  });
});

describe('treatmentTotals', () => {
  const at = (h: number) => new Date(START + h * 3600_000).toISOString();
  it('adds up carbs and insulin in the period and divides by its length in days', () => {
    const t = treatmentTotals(
      [
        { id: 'a', timestamp: at(8), carbsGrams: 45, insulinUnits: 4.5 },
        { id: 'b', timestamp: at(13), carbsGrams: 60 },
        { id: 'c', timestamp: at(30), insulinUnits: 1.5, eventType: 'Correction Bolus' },
        { id: 'd', timestamp: at(-1), carbsGrams: 500 }, // before the period
        { id: 'e', timestamp: at(20), eventType: 'Note' },
      ],
      START,
      START + 2 * 86_400_000,
    );
    expect(t).toMatchObject({ days: 2, carbsGrams: 105, insulinUnits: 6, carbEntries: 2 });
    expect(t.carbsPerDay).toBe(52.5);
    expect(t.insulinPerDay).toBe(3);
    expect(t.insulinEntries).toBe(2);
  });

  it('counts a period that ends now by the part that has passed', () => {
    const t = treatmentTotals(
      [{ id: 'a', timestamp: at(1), carbsGrams: 30 }],
      START,
      START + 12 * 3600_000,
    );
    expect(t.carbsPerDay).toBe(60);
  });
});
