import type { GlucoseReading } from '@nsc/contracts/client';

/**
 * A short-term glucose estimate with the AR2 model that Nightscout uses for its forecast
 * (cgm-remote-monitor, lib/plugins/ar2.js): a second-order autoregression on ln(BG / 140)
 * in 5-minute steps. It only extrapolates the last two readings: it knows nothing about food,
 * insulin or activity, so it is never for treatment decisions.
 */
const BG_REF = 140;
const AR = [-0.723, 1.716] as const;
const STEP_MS = 5 * 60_000;
/** Values are kept in the range a CGM reports. */
const MIN_MGDL = 39;
const MAX_MGDL = 400;
/** The reading before the latest must be about one step earlier. */
const PREVIOUS_MIN_MS = 4 * 60_000;
const PREVIOUS_MAX_MS = 6 * 60_000;
/** Longest prediction offered (see PREDICTION_MINUTES). */
export const MAX_PREDICTION_MINUTES = 120;

export interface PredictionPoint {
  /** Epoch ms. */
  t: number;
  valueMgDl: number;
  /** Uncertainty band, widening with time. */
  lowMgDl: number;
  highMgDl: number;
}

/**
 * Half-width of the band in ln space after `step` steps. Nightscout's AR2 cone covers 13 steps
 * (0.020 … 0.201); this curve follows it (0.020 at 1, 0.20 at 13) and keeps flattening up to
 * 24 steps (0.31), so the band keeps growing for two hours.
 */
export function coneWidth(step: number): number {
  return (0.0205 * step) / (1 + 0.02507 * step);
}

const clamp = (v: number) => Math.min(MAX_MGDL, Math.max(MIN_MGDL, v));

/**
 * Predicted values every 5 minutes after the latest reading, for `minutes` (at most 120).
 * Null when there is no basis for one: the latest reading is older than `maxAgeMs`, or there
 * is no reading 4–6 minutes before it.
 */
export function predict(
  readings: GlucoseReading[],
  minutes: number,
  now: number,
  maxAgeMs: number,
): PredictionPoint[] | null {
  const latest = readings.at(-1);
  if (!latest) return null;
  const latestMs = Date.parse(latest.timestamp);
  if (now - latestMs > maxAgeMs) return null;
  let previous: GlucoseReading | undefined;
  for (let i = readings.length - 2; i >= 0; i--) {
    const gap = latestMs - Date.parse(readings[i]!.timestamp);
    if (gap > PREVIOUS_MAX_MS) break;
    if (gap >= PREVIOUS_MIN_MS) {
      previous = readings[i];
      break;
    }
  }
  if (!previous) return null;

  const steps = Math.round(Math.min(minutes, MAX_PREDICTION_MINUTES) / 5);
  let prev = Math.log(previous.valueMgDl / BG_REF);
  let curr = Math.log(latest.valueMgDl / BG_REF);
  const points: PredictionPoint[] = [];
  for (let step = 1; step <= steps; step++) {
    [prev, curr] = [curr, AR[0] * prev + AR[1] * curr];
    const c = coneWidth(step);
    points.push({
      t: latestMs + step * STEP_MS,
      valueMgDl: clamp(BG_REF * Math.exp(curr)),
      lowMgDl: clamp(BG_REF * Math.exp(curr - c)),
      highMgDl: clamp(BG_REF * Math.exp(curr + c)),
    });
  }
  return points;
}
