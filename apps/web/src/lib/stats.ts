import type { GlucoseReading, Treatment } from '@nsc/contracts/client';
import type { Thresholds } from '../state/preferences.ts';
import { classify, type RangeClass } from './glucose.ts';

export const RANGE_ORDER: RangeClass[] = ['urgent-high', 'high', 'in-range', 'low', 'urgent-low'];

/** Consensus guidance: at least 70 % of expected CGM readings for representative statistics. */
export const MIN_COVERAGE = 0.7;

export interface GlucoseStats {
  count: number;
  meanMgDl: number;
  /** Sample standard deviation (n − 1). */
  sdMgDl: number;
  /** Coefficient of variation: SD ÷ mean × 100. */
  cvPercent: number;
  minMgDl: number;
  maxMgDl: number;
  /** Share of readings per range, 0..1. Sums to 1. */
  ranges: Record<RangeClass, number>;
  /** Typical interval between readings, from the median gap (minutes). */
  intervalMinutes: number;
  /** Readings received ÷ readings expected for the period at that interval, 0..1. */
  coverage: number;
  sufficient: boolean;
  /** Glucose Management Indicator, % (NGSP): 3.31 + 0.02392 × mean mg/dL. */
  gmiPercent: number;
  /** The same in mmol/mol (IFCC): (GMI % − 2.152) × 10.929. */
  gmiMmolMol: number;
}

/** Consensus: GMI needs at least 14 days of CGM data (Bergenstal et al., Diabetes Care 2018). */
export const GMI_MIN_DAYS = 14;

export function gmiPercent(meanMgDl: number): number {
  return 3.31 + 0.02392 * meanMgDl;
}

export function gmiMmolMol(meanMgDl: number): number {
  return (gmiPercent(meanMgDl) - 2.152) * 10.929;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Transparent statistics over the readings in [fromMs, toMs]. Time in range is the share of
 * readings per range (not time-weighted); with regular CGM intervals both are equivalent.
 * Returns null with fewer than 2 readings.
 */
export function computeStats(
  readings: GlucoseReading[],
  thresholds: Thresholds,
  fromMs: number,
  toMs: number,
): GlucoseStats | null {
  const inPeriod = readings.filter((r) => {
    const t = Date.parse(r.timestamp);
    return t >= fromMs && t <= toMs;
  });
  const n = inPeriod.length;
  if (n < 2) return null;

  const values = inPeriod.map((r) => r.valueMgDl);
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1));

  const ranges: Record<RangeClass, number> = {
    'urgent-low': 0,
    low: 0,
    'in-range': 0,
    high: 0,
    'urgent-high': 0,
  };
  for (const v of values) ranges[classify(v, thresholds)] += 1;
  for (const k of Object.keys(ranges) as RangeClass[]) ranges[k] /= n;

  const times = inPeriod.map((r) => Date.parse(r.timestamp)).sort((a, b) => a - b);
  const gaps = times
    .slice(1)
    .map((t, i) => (t - times[i]!) / 60_000)
    .filter((g) => g > 0);
  const intervalMinutes = Math.min(15, Math.max(1, gaps.length ? Math.round(median(gaps)) : 5));
  const expected = Math.max(1, Math.floor((toMs - fromMs) / (intervalMinutes * 60_000)));
  const coverage = Math.min(1, n / expected);

  return {
    count: n,
    meanMgDl: mean,
    sdMgDl: sd,
    cvPercent: (sd / mean) * 100,
    minMgDl: Math.min(...values),
    maxMgDl: Math.max(...values),
    ranges,
    intervalMinutes,
    coverage,
    sufficient: coverage >= MIN_COVERAGE,
    gmiPercent: gmiPercent(mean),
    gmiMmolMol: gmiMmolMol(mean),
  };
}

/** Percentages that add up to exactly 100 (largest remainder), for display. */
export function roundedPercentages(shares: Record<RangeClass, number>): Record<RangeClass, number> {
  const keys = RANGE_ORDER;
  const raw = keys.map((k) => shares[k] * 100);
  const floored = raw.map(Math.floor);
  let rest = 100 - floored.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    if (raw[i]! > 0) {
      floored[i]! += 1;
      rest -= 1;
    }
  }
  return Object.fromEntries(keys.map((k, i) => [k, floored[i]!])) as Record<RangeClass, number>;
}

export interface TreatmentTotals {
  /** Length of the period in days (fractional when it ends now). */
  days: number;
  carbsGrams: number;
  insulinUnits: number;
  carbsPerDay: number;
  insulinPerDay: number;
  /** Treatments with an amount of carbs or insulin in the period. */
  carbEntries: number;
  insulinEntries: number;
}

/**
 * Carbs and insulin recorded as treatments in [fromMs, toMs], in total and per day. Per day is
 * the total divided by the length of the period, so a day without entries counts as zero.
 */
export function treatmentTotals(
  treatments: Treatment[],
  fromMs: number,
  toMs: number,
): TreatmentTotals {
  let carbsGrams = 0;
  let insulinUnits = 0;
  let carbEntries = 0;
  let insulinEntries = 0;
  for (const t of treatments) {
    const ms = Date.parse(t.timestamp);
    if (ms < fromMs || ms > toMs) continue;
    if (t.carbsGrams !== undefined) {
      carbsGrams += t.carbsGrams;
      carbEntries++;
    }
    if (t.insulinUnits !== undefined) {
      insulinUnits += t.insulinUnits;
      insulinEntries++;
    }
  }
  const days = Math.max(0, toMs - fromMs) / 86_400_000;
  return {
    days,
    carbsGrams,
    insulinUnits,
    carbsPerDay: days > 0 ? carbsGrams / days : 0,
    insulinPerDay: days > 0 ? insulinUnits / days : 0,
    carbEntries,
    insulinEntries,
  };
}
