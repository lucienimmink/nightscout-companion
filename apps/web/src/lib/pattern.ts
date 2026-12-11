/** Minutes per time-of-day bin of the daily pattern. */
export const PATTERN_BIN_MINUTES = 30;
/** Fewer readings than this in a bin: no percentiles for it (shown as a gap). */
export const PATTERN_MIN_PER_BIN = 5;
/** The daily pattern needs readings from at least this many different days. */
export const PATTERN_MIN_DAYS = 5;

export interface PatternBin {
  /** Minutes after local midnight where the bin starts. */
  startMinute: number;
  count: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface DailyPattern {
  /** One entry per bin, from 00:00; null where there are too few readings. */
  bins: (PatternBin | null)[];
  binMinutes: number;
  /** Distinct local days that have readings. */
  days: number;
  count: number;
}

/** Percentile of sorted values with linear interpolation between ranks (Excel PERCENTILE.INC). */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const rank = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

/**
 * The readings of a period folded onto one day (local time), as an ambulatory glucose
 * profile: per time-of-day bin the median, the middle 50 % (25th–75th percentile) and the
 * middle 90 % (5th–95th). No smoothing: each bin shows only its own readings.
 */
export function dailyPattern(
  readings: { timestamp: string; valueMgDl: number }[],
  fromMs: number,
  toMs: number,
  binMinutes = PATTERN_BIN_MINUTES,
): DailyPattern {
  const binCount = Math.round((24 * 60) / binMinutes);
  const values: number[][] = Array.from({ length: binCount }, () => []);
  const days = new Set<string>();
  let count = 0;
  for (const r of readings) {
    const ms = Date.parse(r.timestamp);
    if (ms < fromMs || ms > toMs) continue;
    const d = new Date(ms);
    const minute = d.getHours() * 60 + d.getMinutes();
    values[Math.min(binCount - 1, Math.floor(minute / binMinutes))]!.push(r.valueMgDl);
    days.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
    count++;
  }
  const bins = values.map((v, i) => {
    if (v.length < PATTERN_MIN_PER_BIN) return null;
    const sorted = v.sort((a, b) => a - b);
    return {
      startMinute: i * binMinutes,
      count: v.length,
      p5: percentile(sorted, 5),
      p25: percentile(sorted, 25),
      p50: percentile(sorted, 50),
      p75: percentile(sorted, 75),
      p95: percentile(sorted, 95),
    };
  });
  return { bins, binMinutes, days: days.size, count };
}
