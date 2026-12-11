/**
 * Basal insulin delivered in a period, worked out the way Nightscout's own basal display does
 * (lib/profilefunctions.js): the scheduled rate from the active profile, replaced by a temp
 * basal while one runs. Pure functions; history/basal-loader.ts fetches the data.
 *
 * - Profile documents (api/v1/profile.json): a `store` of named profiles, each with a basal
 *   schedule ({time "HH:MM" | timeAsSeconds, value U/h}) in the profile's IANA timezone. The
 *   document with the latest `startDate` at a time applies, with its `defaultProfile`.
 * - Profile switches (AAPS, eventType "Profile Switch"): another profile of the store, or one
 *   carried in `profileJson`, with a `percentage` and a `timeshift` (hours); `duration` 0 means
 *   until the next switch. An expired switch falls back to the one before it.
 * - Temp basals (eventType "Temp Basal"): `absolute` U/h, or `percent` as a change of the
 *   scheduled rate (-50 = half), for `durationInMilliseconds` or `duration` minutes. A newer
 *   temp basal ends the one before; duration 0 cancels.
 *
 * Amounts are integrated per minute at the middle of each minute: exact enough (well under a
 * percent) without working out every schedule boundary in local time.
 */

export interface BasalSegment {
  /** Seconds after local midnight. */
  sec: number;
  /** U/h. */
  rate: number;
}
export interface ProfileEntry {
  basal: BasalSegment[];
  timezone: string | null;
}
export interface ProfileDoc {
  startMs: number;
  defaultName: string;
  store: Map<string, ProfileEntry>;
}
export interface TempBasal {
  startMs: number;
  endMs: number;
  absolute: number | null;
  percent: number | null;
}
export interface ProfileSwitch {
  startMs: number;
  /** null: until the next switch. */
  endMs: number | null;
  name: string;
  percentage: number;
  timeshiftHours: number;
  entry: ProfileEntry | null;
}

/** No pump delivers more; higher values are taken as bad data and ignored. */
const MAX_RATE_U_H = 40;
/** Longest temp basal or profile switch taken at face value. */
const MAX_DURATION_MS = 7 * 24 * 3600_000;
const MINUTE_MS = 60_000;
const EARLIEST_MS = 946_684_800_000; // 2000-01-01

function finite(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

function validTimezone(tz: unknown): string | null {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

function parseSchedule(raw: unknown): BasalSegment[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<number, number>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    let sec = finite(r.timeAsSeconds);
    if (sec === null && typeof r.time === 'string') {
      const m = /^(\d{1,2}):(\d{2})/.exec(r.time);
      if (m) sec = Number(m[1]) * 3600 + Number(m[2]) * 60;
    }
    const rate = finite(r.value);
    if (sec === null || sec < 0 || sec >= 86_400 || rate === null) continue;
    if (rate < 0 || rate > MAX_RATE_U_H) continue;
    out.set(Math.floor(sec), rate);
  }
  return [...out].map(([sec, rate]) => ({ sec, rate })).sort((a, b) => a.sec - b.sec);
}

export function parseProfileEntry(raw: unknown): ProfileEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const basal = parseSchedule(r.basal);
  return basal.length > 0 ? { basal, timezone: validTimezone(r.timezone) } : null;
}

function timeOf(r: Record<string, unknown>): number | null {
  for (const v of [r.startDate, r.created_at]) {
    if (typeof v === 'string') {
      const ms = Date.parse(v);
      if (Number.isFinite(ms) && ms >= EARLIEST_MS) return ms;
    }
  }
  const mills = finite(r.mills);
  return mills !== null && mills >= EARLIEST_MS ? mills : null;
}

function durationMs(r: Record<string, unknown>): number {
  const ms = finite(r.durationInMilliseconds) ?? (finite(r.duration) ?? 0) * MINUTE_MS;
  return Math.min(Math.max(ms, 0), MAX_DURATION_MS);
}

/** Profile documents, oldest first; documents without any basal schedule are left out. */
export function parseProfiles(raw: unknown[]): ProfileDoc[] {
  const out: ProfileDoc[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const startMs = timeOf(r);
    if (startMs === null || !r.store || typeof r.store !== 'object') continue;
    const store = new Map<string, ProfileEntry>();
    for (const [name, value] of Object.entries(r.store as Record<string, unknown>)) {
      const entry = parseProfileEntry(value);
      if (entry) store.set(name, entry);
    }
    if (store.size === 0) continue;
    const defaultName =
      typeof r.defaultProfile === 'string' && store.has(r.defaultProfile)
        ? r.defaultProfile
        : store.keys().next().value!;
    out.push({ startMs, defaultName, store });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** Temp basals, oldest first. */
export function parseTempBasals(raw: unknown[]): TempBasal[] {
  const byStart = new Map<number, TempBasal>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const startMs = timeOf(r);
    if (startMs === null) continue;
    let absolute = finite(r.absolute);
    const percent = absolute === null ? finite(r.percent) : null;
    if (absolute === null && percent === null) absolute = finite(r.rate);
    if (absolute !== null && (absolute < 0 || absolute > MAX_RATE_U_H)) continue;
    if (percent !== null && (percent < -100 || percent > 1000)) continue;
    byStart.set(startMs, { startMs, endMs: startMs + durationMs(r), absolute, percent });
  }
  return [...byStart.values()].sort((a, b) => a.startMs - b.startMs);
}

/** Profile switches, oldest first. */
export function parseProfileSwitches(raw: unknown[]): ProfileSwitch[] {
  const out: ProfileSwitch[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const startMs = timeOf(r);
    if (startMs === null) continue;
    let entry: ProfileEntry | null = null;
    if (typeof r.profileJson === 'string' && r.profileJson.length < 100_000) {
      try {
        entry = parseProfileEntry(JSON.parse(r.profileJson));
      } catch {
        entry = null;
      }
    }
    const percentage = finite(r.percentage) ?? 100;
    const duration = durationMs(r);
    out.push({
      startMs,
      endMs: duration > 0 ? startMs + duration : null,
      name: typeof r.profile === 'string' ? r.profile : '',
      percentage: percentage > 0 && percentage <= 1000 ? percentage : 100,
      timeshiftHours: (finite(r.timeshift) ?? 0) % 24,
      entry,
    });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** Seconds after local midnight in a timezone; offsets are cached per quarter hour. */
class LocalClock {
  private readonly formats = new Map<string, Intl.DateTimeFormat>();
  private readonly offsets = new Map<string, number>();

  secondsOfDay(ms: number, tz: string): number {
    const bucket = Math.floor(ms / (15 * MINUTE_MS));
    const key = `${tz}:${bucket}`;
    let offset = this.offsets.get(key);
    if (offset === undefined) {
      offset = this.offset(bucket * 15 * MINUTE_MS, tz);
      this.offsets.set(key, offset);
    }
    const local = (ms + offset) % 86_400_000;
    return Math.floor((local < 0 ? local + 86_400_000 : local) / 1000);
  }

  private offset(ms: number, tz: string): number {
    let f = this.formats.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      });
      this.formats.set(tz, f);
    }
    const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
    return asUtc - (ms - (ms % 1000));
  }
}

function rateAt(schedule: BasalSegment[], sec: number): number {
  let rate = schedule.at(-1)!.rate; // before the first entry: the day's last rate wraps around
  for (const s of schedule) {
    if (s.sec > sec) break;
    rate = s.rate;
  }
  return rate;
}

export interface BasalInput {
  profiles: ProfileDoc[];
  switches: ProfileSwitch[];
  temps: TempBasal[];
  fromMs: number;
  toMs: number;
}

export interface BasalResult {
  /** Total basal insulin in the period, U; null when there is no basal to speak of. */
  units: number | null;
  /** Minutes for which no rate was known (no profile and no temp basal). */
  unknownMinutes: number;
}

/**
 * Basal delivered from `fromMs` to `toMs`. `units` is null when nothing points to a pump basal:
 * no temp basal in or overlapping the period and a scheduled rate of zero (or no profile) all
 * the time, as with injections, whose long-acting insulin is logged as a treatment instead.
 */
export function basalUnits(input: BasalInput): BasalResult {
  const { profiles, switches, temps, fromMs, toMs } = input;
  const clock = new LocalClock();
  let units = 0;
  let unknownMinutes = 0;
  let anyTemp = false;
  let anyScheduled = false;
  let docIdx = -1;
  let switchIdx = -1;
  let tempIdx = -1;

  for (let start = fromMs; start < toMs; start += MINUTE_MS) {
    const end = Math.min(start + MINUTE_MS, toMs);
    const t = (start + end) / 2;

    while (docIdx + 1 < profiles.length && profiles[docIdx + 1]!.startMs <= t) docIdx++;
    while (switchIdx + 1 < switches.length && switches[switchIdx + 1]!.startMs <= t) switchIdx++;
    while (tempIdx + 1 < temps.length && temps[tempIdx + 1]!.startMs <= t) tempIdx++;

    // Scheduled rate: the profile document of the time (else the oldest known), with the latest
    // switch that still applies.
    let scheduled: number | null = null;
    const doc = profiles[Math.max(docIdx, 0)];
    let sw: ProfileSwitch | undefined;
    for (let i = switchIdx; i >= 0; i--) {
      const s = switches[i]!;
      if (s.endMs === null || t < s.endMs) {
        sw = s;
        break;
      }
    }
    const entry =
      sw?.entry ??
      (sw && doc?.store.get(sw.name)) ??
      (doc ? doc.store.get(doc.defaultName) : undefined);
    if (entry) {
      const tz = entry.timezone ?? (doc ? doc.store.get(doc.defaultName)?.timezone : null) ?? 'UTC';
      const shifted = t + (sw?.timeshiftHours ?? 0) * 3600_000;
      scheduled =
        (rateAt(entry.basal, clock.secondsOfDay(shifted, tz)) * (sw?.percentage ?? 100)) / 100;
      if (scheduled > 0) anyScheduled = true;
    }

    let rate = scheduled;
    const temp = tempIdx >= 0 ? temps[tempIdx]! : undefined;
    if (temp && t < temp.endMs) {
      anyTemp = true;
      if (temp.absolute !== null) rate = temp.absolute;
      else if (temp.percent !== null && scheduled !== null)
        rate = (scheduled * (100 + temp.percent)) / 100;
    }

    if (rate === null) unknownMinutes++;
    else units += (rate * (end - start)) / 3600_000;
  }
  return { units: anyTemp || anyScheduled ? units : null, unknownMinutes };
}
