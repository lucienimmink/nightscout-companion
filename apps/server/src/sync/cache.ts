import type { GlucoseReading } from '@nsc/contracts';
import { sortAndDedupe, withDeltas } from '../nightscout/normalize.ts';

/** The last 24 hours of the active connection in memory (sorted ascending), for the dashboard. */
export class ReadingCache {
  private readings: GlucoseReading[] = [];

  private readonly retentionMs: number;
  private readonly maxItems: number;

  constructor(retentionMs: number, maxItems: number) {
    this.retentionMs = retentionMs;
    this.maxItems = maxItems;
  }

  get all(): readonly GlucoseReading[] {
    return this.readings;
  }

  get latest(): GlucoseReading | undefined {
    return this.readings.at(-1);
  }

  /** Merges readings and returns the ones that were not in the cache before. */
  merge(incoming: GlucoseReading[], now = Date.now()): GlucoseReading[] {
    const knownIds = new Set(this.readings.map((r) => r.id));
    const knownTimes = new Set(this.readings.map((r) => r.timestamp));
    const merged = withDeltas(sortAndDedupe([...this.readings, ...incoming]));
    const cutoff = now - this.retentionMs;
    const pruned = merged.filter((r) => Date.parse(r.timestamp) >= cutoff).slice(-this.maxItems);
    this.readings = pruned;
    return pruned.filter((r) => !knownIds.has(r.id) && !knownTimes.has(r.timestamp));
  }

  range(fromMs: number, toMs: number): GlucoseReading[] {
    return this.readings.filter((r) => {
      const t = Date.parse(r.timestamp);
      return t >= fromMs && t <= toMs;
    });
  }

  clear(): void {
    this.readings = [];
  }
}
