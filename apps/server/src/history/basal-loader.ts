import type { NightscoutClient } from '../nightscout/client.ts';
import { UpstreamError } from '../nightscout/http.ts';
import {
  basalUnits,
  parseProfiles,
  parseProfileSwitches,
  parseTempBasals,
  type ProfileDoc,
  type ProfileSwitch,
  type TempBasal,
} from './basal.ts';

const DAY_MS = 24 * 3600_000;
/** Temp basals are fetched in blocks of a week (a looping pump sets one every 5 minutes). */
const TEMP_CHUNK_MS = 7 * DAY_MS;
const TEMP_CHUNK_MAX_COUNT = 10_000;
/** A temp basal that started this long before the period can still run into it. */
const LOOKBACK_MS = DAY_MS;
/** Blocks that ended more than an hour ago rarely change: kept for an hour, recent ones a minute. */
const SETTLED_AFTER_MS = 3600_000;
const SETTLED_TTL_MS = 3600_000;
const RECENT_TTL_MS = 60_000;
const MAX_CHUNKS = 40;
const PROFILE_TTL_MS = 10 * 60_000;
const SWITCHES_MAX_COUNT = 1000;
const RESULT_TTL_MS = 60_000;
const MAX_RESULTS = 20;
const CONCURRENCY = 3;

export interface BasalSummary {
  /** Basal insulin in the period up to now, U; null when unavailable or not applicable. */
  basalUnits: number | null;
  /** Why the basal could not be worked out, or null. */
  basalError: string | null;
}

class TooManyTempBasals extends Error {}

/**
 * Basal totals for periods, for one connection (a new loader per connection, so caches never
 * mix). Profiles, temp basals and profile switches come from Nightscout; they are not stored.
 * A result is cached for a minute, so the history page's refreshes during an import do not
 * fetch again.
 */
export class BasalLoader {
  private readonly client: NightscoutClient;
  private readonly now: () => number;
  private profiles: { at: number; value: ProfileDoc[] } | null = null;
  private readonly chunks = new Map<number, { at: number; ttl: number; value: TempBasal[] }>();
  private readonly results = new Map<string, { at: number; value: BasalSummary }>();

  constructor(client: NightscoutClient, now: () => number) {
    this.client = client;
    this.now = now;
  }

  async summary(fromMs: number, toMs: number): Promise<BasalSummary> {
    const end = Math.min(toMs, this.now());
    if (end <= fromMs) return { basalUnits: null, basalError: null };
    const key = `${Math.floor(fromMs / 60_000)}:${Math.floor(end / 60_000)}`;
    const hit = this.results.get(key);
    if (hit && this.now() - hit.at < RESULT_TTL_MS) return hit.value;

    let value: BasalSummary;
    try {
      const [profiles, temps, switches] = await Promise.all([
        this.loadProfiles(),
        this.loadTemps(fromMs - LOOKBACK_MS, end),
        this.loadSwitches(fromMs, end),
      ]);
      const { units } = basalUnits({ profiles, switches, temps, fromMs, toMs: end });
      value = {
        basalUnits: units === null ? null : Math.round(units * 100) / 100,
        basalError: null,
      };
    } catch (err) {
      value = { basalUnits: null, basalError: describe(err) };
    }
    this.results.set(key, { at: this.now(), value });
    while (this.results.size > MAX_RESULTS) {
      this.results.delete(this.results.keys().next().value!);
    }
    return value;
  }

  private async loadProfiles(): Promise<ProfileDoc[]> {
    if (this.profiles && this.now() - this.profiles.at < PROFILE_TTL_MS) return this.profiles.value;
    const value = parseProfiles(await this.client.fetchProfiles());
    this.profiles = { at: this.now(), value };
    return value;
  }

  private async loadTemps(fromMs: number, toMs: number): Promise<TempBasal[]> {
    const starts: number[] = [];
    for (
      let s = Math.floor(fromMs / TEMP_CHUNK_MS) * TEMP_CHUNK_MS;
      s <= toMs;
      s += TEMP_CHUNK_MS
    ) {
      starts.push(s);
    }
    const blocks: TempBasal[][] = Array.from({ length: starts.length }, () => []);
    let next = 0;
    const worker = async () => {
      while (next < starts.length) {
        const i = next++;
        blocks[i] = await this.loadChunk(starts[i]!);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, starts.length) }, worker));
    return blocks.flat().filter((t) => t.endMs > fromMs && t.startMs < toMs);
  }

  private async loadChunk(start: number): Promise<TempBasal[]> {
    const hit = this.chunks.get(start);
    const now = this.now();
    if (hit && now - hit.at < hit.ttl) return hit.value;
    const { items, truncated } = await this.client.fetchTreatmentsOfType({
      eventType: 'Temp Basal',
      count: TEMP_CHUNK_MAX_COUNT,
      fromMs: start,
      toMs: start + TEMP_CHUNK_MS - 1,
    });
    if (truncated) throw new TooManyTempBasals();
    const value = parseTempBasals(items);
    const settled = start + TEMP_CHUNK_MS < now - SETTLED_AFTER_MS;
    this.chunks.delete(start);
    this.chunks.set(start, { at: now, ttl: settled ? SETTLED_TTL_MS : RECENT_TTL_MS, value });
    while (this.chunks.size > MAX_CHUNKS) this.chunks.delete(this.chunks.keys().next().value!);
    return value;
  }

  /** The switches in the period and a few before it (an expired one falls back to those). */
  private async loadSwitches(fromMs: number, toMs: number): Promise<ProfileSwitch[]> {
    const [inRange, before] = await Promise.all([
      this.client.fetchTreatmentsOfType({
        eventType: 'Profile Switch',
        count: SWITCHES_MAX_COUNT,
        fromMs,
        toMs,
      }),
      this.client.fetchTreatmentsOfType({
        eventType: 'Profile Switch',
        count: 10,
        beforeMs: fromMs,
      }),
    ]);
    return parseProfileSwitches([...before.items, ...inRange.items]);
  }
}

function describe(err: unknown): string {
  if (err instanceof TooManyTempBasals) {
    return 'There are too many temp basals in this period to add them up.';
  }
  if (err instanceof UpstreamError && err.kind === 'http_status') {
    if (err.status === 401 || err.status === 403) return 'No permission to read the basal data.';
  }
  return 'The basal could not be worked out.';
}
