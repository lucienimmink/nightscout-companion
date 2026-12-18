import type { GlucoseReading } from '@nsc/contracts/client';

/**
 * A short-term glucose estimate with the AR2 model that Nightscout uses for its forecast
 * (cgm-remote-monitor, lib/plugins/ar2.js): a second-order autoregression on ln(BG / 140)
 * in 5-minute steps. Nightscout starts it from the last two readings; here it starts from a
 * weighted straight-line fit through the readings of the last 20 minutes, so one noisy reading
 * does not swing the whole forecast. It knows nothing about food, insulin or activity, so it is
 * never for treatment decisions.
 */
const BG_REF = 140;
const AR = [-0.723, 1.716] as const;
const STEP_MS = 5 * 60_000;
/** Values are kept in the range a CGM reports. */
const MIN_MGDL = 39;
const MAX_MGDL = 400;
/** Readings up to this long before the latest are fitted (5 at a 5-minute interval). */
const FIT_WINDOW_MS = 20 * 60_000;
/** A fit needs at least this many readings, the oldest at least FIT_MIN_SPAN_MS before the latest. */
const FIT_MIN_READINGS = 3;
const FIT_MIN_SPAN_MS = 9 * 60_000;
/** In the fit, a reading's weight halves for every this much it is older than the latest. */
const FIT_HALF_LIFE_MS = 10 * 60_000;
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
 * Weighted least-squares line through ln(BG / 140) of the readings in the fit window, as its
 * level at the latest reading and at one step before it. Null without enough readings.
 */
function fitStart(readings: GlucoseReading[], latestMs: number): [number, number] | null {
  let sw = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let count = 0;
  let span = 0;
  for (let i = readings.length - 1; i >= 0; i--) {
    const r = readings[i]!;
    const age = latestMs - Date.parse(r.timestamp);
    if (age > FIT_WINDOW_MS) break;
    if (age < 0 || !(r.valueMgDl > 0)) continue;
    // x in steps before the latest (0 at the latest, positive going back).
    const x = age / STEP_MS;
    const y = Math.log(r.valueMgDl / BG_REF);
    const w = 0.5 ** (age / FIT_HALF_LIFE_MS);
    sw += w;
    sx += w * x;
    sy += w * y;
    sxx += w * x * x;
    sxy += w * x * y;
    count++;
    span = Math.max(span, age);
  }
  if (count < FIT_MIN_READINGS || span < FIT_MIN_SPAN_MS) return null;
  const mx = sx / sw;
  const my = sy / sw;
  const varX = sxx / sw - mx * mx;
  // Change in ln per step back in time: the opposite of the trend.
  const back = (sxy / sw - mx * my) / varX;
  const curr = my - back * mx;
  return [curr + back, curr];
}

/**
 * Predicted values every 5 minutes after the latest reading, for `minutes` (at most 120).
 * Null when there is no basis for one: the latest reading is older than `maxAgeMs`, or the
 * last 20 minutes hold fewer than 3 readings spanning at least 9 minutes.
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
  const start = fitStart(readings, latestMs);
  if (!start) return null;

  const steps = Math.round(Math.min(minutes, MAX_PREDICTION_MINUTES) / 5);
  let [prev, curr] = start;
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
