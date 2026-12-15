/** Hours per time-of-day slot of the low-event and average charts. */
export const SLOT_HOURS = 3;
export const SLOT_COUNT = 24 / SLOT_HOURS;
/** Fewer readings than this in a slot: no average for it (shown as a gap). */
export const SLOT_MIN_READINGS = 5;
/**
 * A low event (international consensus, Battelino et al., Diabetes Care 2023): glucose below the
 * low limit for at least 15 minutes. It ends once glucose has been at or above the limit for at
 * least 15 minutes; a shorter recovery is part of the same event.
 */
export const LOW_EVENT_MIN_MINUTES = 15;
/** Readings further apart than this are a gap in the data: an event never spans it. */
const MAX_GAP_MS = 15 * 60_000;

interface Reading {
  timestamp: string;
  valueMgDl: number;
}

export interface LowEvent {
  startMs: number;
  /** The first reading back at or above the limit, or the last low reading before a gap. */
  endMs: number;
  minMgDl: number;
}

/** The local time-of-day slot (0 = 00:00–03:00) of an instant. */
export function slotOf(ms: number): number {
  return Math.floor(new Date(ms).getHours() / SLOT_HOURS);
}

/** Readings in [fromMs, toMs] as ascending [time, value] pairs. */
function inPeriod(readings: Reading[], fromMs: number, toMs: number): [number, number][] {
  return readings
    .map((r) => [Date.parse(r.timestamp), r.valueMgDl] as [number, number])
    .filter(([ms]) => ms >= fromMs && ms <= toMs)
    .sort((a, b) => a[0] - b[0]);
}

/**
 * Low events in [fromMs, toMs]: runs of readings below `lowMgDl`, merged when the recovery between
 * them is shorter than 15 minutes, kept when they last at least 15 minutes.
 */
export function lowEvents(
  readings: Reading[],
  lowMgDl: number,
  fromMs: number,
  toMs: number,
): LowEvent[] {
  const points = inPeriod(readings, fromMs, toMs);
  // Runs of consecutive low readings without a gap in the data.
  const runs: LowEvent[] = [];
  let run: LowEvent | null = null;
  let prevMs = -Infinity;
  for (const [ms, v] of points) {
    const gap = ms - prevMs > MAX_GAP_MS;
    if (run && gap) {
      runs.push(run);
      run = null;
    }
    if (v < lowMgDl) {
      if (run) {
        run.endMs = ms;
        run.minMgDl = Math.min(run.minMgDl, v);
      } else run = { startMs: ms, endMs: ms, minMgDl: v };
    } else if (run) {
      run.endMs = ms; // the first reading back in range ends the time spent low
      runs.push(run);
      run = null;
    }
    prevMs = ms;
  }
  if (run) runs.push(run);

  const merged: LowEvent[] = [];
  for (const r of runs) {
    const last = merged.at(-1);
    if (last && r.startMs - last.endMs < LOW_EVENT_MIN_MINUTES * 60_000) {
      last.endMs = Math.max(last.endMs, r.endMs);
      last.minMgDl = Math.min(last.minMgDl, r.minMgDl);
    } else merged.push({ ...r });
  }
  return merged.filter((e) => e.endMs - e.startMs >= LOW_EVENT_MIN_MINUTES * 60_000);
}

export interface LowSlot {
  /** Events that started in this slot. */
  events: number;
  /** Of those, the ones that went below the urgent-low limit. */
  urgent: number;
}

/** Low events per local time-of-day slot, by the time they started. */
export function lowEventsBySlot(events: LowEvent[], urgentLowMgDl: number): LowSlot[] {
  const slots = Array.from({ length: SLOT_COUNT }, () => ({ events: 0, urgent: 0 }));
  for (const e of events) {
    const s = slots[slotOf(e.startMs)]!;
    s.events++;
    if (e.minMgDl < urgentLowMgDl) s.urgent++;
  }
  return slots;
}

/** Mean of all readings in [fromMs, toMs] (the "Average" of the statistics); null without any. */
export function periodMean(readings: Reading[], fromMs: number, toMs: number): number | null {
  const values = inPeriod(readings, fromMs, toMs);
  return values.length ? values.reduce((a, [, v]) => a + v, 0) / values.length : null;
}

export interface AverageSlot {
  meanMgDl: number;
  count: number;
}

/** Mean glucose per local time-of-day slot; null where there are too few readings. */
export function averageBySlot(
  readings: Reading[],
  fromMs: number,
  toMs: number,
): (AverageSlot | null)[] {
  const sums = Array.from({ length: SLOT_COUNT }, () => ({ sum: 0, count: 0 }));
  for (const [ms, v] of inPeriod(readings, fromMs, toMs)) {
    const s = sums[slotOf(ms)]!;
    s.sum += v;
    s.count++;
  }
  return sums.map((s) =>
    s.count < SLOT_MIN_READINGS ? null : { meanMgDl: s.sum / s.count, count: s.count },
  );
}
