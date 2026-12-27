import { MAX_FUTURE_SKEW_MS } from './normalize.ts';
import { docTime, obj, parsePump } from './pump.ts';

const HOUR_MS = 3600_000;
/** The use of the battery is worked out over this period. */
export const BATTERY_WINDOW_MS = 7 * 24 * HOUR_MS;
/** One earlier value is looked up per slot. */
const SLOT_MS = 6 * HOUR_MS;
const SLOTS_PER_STEP = 4;
/** A larger rise than this is charging or a new battery; a smaller one is measuring noise. */
const NOISE_PERCENT = 2;
/** The battery may have been charged unnoticed in a longer gap, so that is not counted. */
const MAX_GAP_MS = 12 * HOUR_MS;
/** With less use than this, an estimate would be a guess. */
const MIN_HOURS = 12;
const MIN_DROP_PERCENT = 5;

interface Sample {
  ms: number;
  percent: number;
}

/**
 * Recent battery percentages of the pump, to estimate when it is empty. In memory only: after a
 * restart, earlier values are looked up again, a few at a time.
 */
export class BatteryHistory {
  /** The uploader (`device`) the samples are from; null when there is none yet. */
  private source: { device: string | undefined } | null = null;
  /** The newest sample of each hour, which evens out noise and slow charging. */
  private samples = new Map<number, Sample>();
  private newest: Sample | null = null;
  private nextSlotMs = 0;
  private oldestSlotMs = 0;

  add(raw: unknown[], now: number): void {
    const found: (Sample & { device: string | undefined })[] = [];
    for (const item of raw) {
      const d = obj(item);
      const p = obj(d?.pump);
      if (!d || !p) continue;
      const docMs = docTime(d);
      if (!(docMs >= now - BATTERY_WINDOW_MS && docMs <= now + MAX_FUTURE_SKEW_MS)) continue;
      const pump = parsePump(p, docMs);
      if (pump?.batteryPercent === undefined) continue;
      const device = typeof d.device === 'string' ? d.device : undefined;
      found.push({ ms: Date.parse(pump.at), percent: pump.batteryPercent, device });
    }
    found.sort((a, b) => a.ms - b.ms);

    // Values of different pumps or uploaders are never mixed. Another one takes over once the
    // current one has been silent for a while.
    const last = found.at(-1);
    if (last && (!this.source || (this.newest && last.ms > this.newest.ms + HOUR_MS))) {
      if (!this.source || !found.some((s) => s.device === this.source?.device)) {
        this.source = { device: last.device };
        this.samples.clear();
        this.newest = null;
        this.nextSlotMs = now;
        this.oldestSlotMs = now - BATTERY_WINDOW_MS;
      }
    }
    for (const { ms, percent, device } of found) {
      if (device !== this.source?.device) continue;
      const hour = Math.floor(ms / HOUR_MS);
      const known = this.samples.get(hour);
      if (!known || ms >= known.ms) this.samples.set(hour, { ms, percent });
      if (!this.newest || ms >= this.newest.ms) this.newest = { ms, percent };
    }
    for (const [hour, s] of this.samples) {
      if (s.ms < now - BATTERY_WINDOW_MS) this.samples.delete(hour);
    }
  }

  /** The next periods to look up the last value of, newest first; none when done. */
  missingSlots(): { fromMs: number; toMs: number; device?: string }[] {
    if (!this.source) return [];
    const { device } = this.source;
    const slots = [];
    for (let i = 0; i < SLOTS_PER_STEP; i++) {
      const toMs = this.nextSlotMs - i * SLOT_MS;
      if (toMs <= this.oldestSlotMs) break;
      slots.push({ fromMs: toMs - SLOT_MS, toMs, ...(device !== undefined ? { device } : {}) });
    }
    return slots;
  }

  /** Marks the periods of `missingSlots` as looked up. */
  slotsDone(): void {
    this.nextSlotMs -= SLOTS_PER_STEP * SLOT_MS;
  }

  /**
   * When the battery is empty if it is used as in the past days, or null when too little is
   * known. Time in which it was charged is left out.
   */
  emptyAt(): string | null {
    if (!this.newest) return null;
    const samples = [...this.samples.values()].sort((a, b) => a.ms - b.ms);
    let hours = 0;
    let drop = 0;
    for (const [i, s] of samples.entries()) {
      const before = samples[i - 1];
      if (!before) continue;
      if (s.ms - before.ms > MAX_GAP_MS || s.percent - before.percent > NOISE_PERCENT) continue;
      hours += (s.ms - before.ms) / HOUR_MS;
      drop += before.percent - s.percent;
    }
    if (hours < MIN_HOURS || drop < MIN_DROP_PERCENT) return null;
    const hoursLeft = this.newest.percent / (drop / hours);
    return new Date(this.newest.ms + hoursLeft * HOUR_MS).toISOString();
  }
}
