import {
  TREND_DIRECTIONS,
  type GlucoseReading,
  type Treatment,
  type TrendDirection,
} from '@nsc/contracts';

/** Nightscout sgv values below 39 are sensor error codes, not glucose values. */
export const MIN_VALID_MGDL = 39;
export const MAX_VALID_MGDL = 600;
/** Readings further in the future than this are treated as invalid (clock skew tolerance). */
export const MAX_FUTURE_SKEW_MS = 5 * 60_000;

const DIRECTIONS = new Set<string>(TREND_DIRECTIONS);

/**
 * Maps one Nightscout v1 entry to our DTO, or returns null when the entry is not a usable
 * glucose reading. Never invents values: unknown fields are dropped, not guessed.
 */
export function normalizeEntry(raw: unknown, now = Date.now()): GlucoseReading | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  if (e.type !== undefined && e.type !== 'sgv') return null;

  const sgv = typeof e.sgv === 'string' ? Number(e.sgv) : e.sgv;
  if (typeof sgv !== 'number' || !Number.isFinite(sgv)) return null;
  if (sgv < MIN_VALID_MGDL || sgv > MAX_VALID_MGDL) return null;

  const ms = entryTime(e);
  if (ms === null || ms > now + MAX_FUTURE_SKEW_MS) return null;

  const direction =
    typeof e.direction === 'string' && DIRECTIONS.has(e.direction)
      ? (e.direction as TrendDirection)
      : undefined;
  const id =
    typeof e._id === 'string' && /^[\w-]{1,64}$/.test(e._id) ? e._id : `t${Math.trunc(ms)}`;
  const source =
    typeof e.device === 'string' && e.device.trim() ? e.device.trim().slice(0, 200) : undefined;

  return {
    id,
    timestamp: new Date(ms).toISOString(),
    valueMgDl: sgv,
    ...(direction ? { direction } : {}),
    ...(source ? { source } : {}),
  };
}

function entryTime(e: Record<string, unknown>): number | null {
  for (const candidate of [e.date, e.mills]) {
    const n = typeof candidate === 'string' ? Number(candidate) : candidate;
    // Plausible epoch-ms range: 2000-01-01 .. 2100-01-01
    if (
      typeof n === 'number' &&
      Number.isFinite(n) &&
      n > 946_684_800_000 &&
      n < 4_102_444_800_000
    ) {
      return n;
    }
  }
  if (typeof e.dateString === 'string') {
    const parsed = Date.parse(e.dateString);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Sorts ascending by time and removes duplicates (same id, or same timestamp which happens
 * when several uploaders post the same reading). The first occurrence wins.
 */
export function sortAndDedupe(readings: GlucoseReading[]): GlucoseReading[] {
  const byTime = new Map<string, GlucoseReading>();
  const ids = new Set<string>();
  for (const r of readings) {
    if (ids.has(r.id) || byTime.has(r.timestamp)) continue;
    ids.add(r.id);
    byTime.set(r.timestamp, r);
  }
  return [...byTime.values()].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

const DELTA_TARGET_MS = 5 * 60_000;
const DELTA_TOLERANCE_MS = 60_000;

/**
 * Adds a 5-minute delta only when there is an earlier reading 4–6 minutes before. With gaps
 * or irregular data no delta is shown, rather than a misleading one. Input must be sorted.
 */
export function withDeltas(sorted: GlucoseReading[]): GlucoseReading[] {
  const times = sorted.map((r) => Date.parse(r.timestamp));
  return sorted.map((reading, i) => {
    const t = times[i]!;
    let best: number | undefined;
    for (let j = i - 1; j >= 0; j--) {
      const diff = t - times[j]!;
      if (diff > DELTA_TARGET_MS + DELTA_TOLERANCE_MS) break;
      if (diff >= DELTA_TARGET_MS - DELTA_TOLERANCE_MS) {
        if (
          best === undefined ||
          Math.abs(diff - DELTA_TARGET_MS) < Math.abs(t - times[best]! - DELTA_TARGET_MS)
        ) {
          best = j;
        }
      }
    }
    const { deltaMgDl: _drop, ...rest } = reading;
    if (best === undefined) return rest;
    return { ...rest, deltaMgDl: reading.valueMgDl - sorted[best]!.valueMgDl };
  });
}

export function normalizeEntries(
  raw: unknown,
  now = Date.now(),
): { readings: GlucoseReading[]; rawCount: number } {
  if (!Array.isArray(raw)) throw new TypeError('Expected an array of entries');
  const readings: GlucoseReading[] = [];
  for (const item of raw) {
    const r = normalizeEntry(item, now);
    if (r) readings.push(r);
  }
  return { readings: sortAndDedupe(readings), rawCount: raw.length };
}

// --- Treatments --------------------------------------------------------------

const MAX_CARBS_G = 500;
const MAX_INSULIN_U = 100;

function positiveNumber(v: unknown, max: number): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= max ? n : undefined;
}

function shortText(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, max) : undefined;
}

/**
 * Maps one Nightscout treatment (created_at is a UTC ISO string, possibly de-normalised to a
 * local offset) to our DTO. Implausible amounts are dropped, never corrected.
 */
export function normalizeTreatment(raw: unknown, now = Date.now()): Treatment | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const ms =
    typeof t.created_at === 'string'
      ? Date.parse(t.created_at)
      : typeof t.mills === 'number'
        ? t.mills
        : NaN;
  if (!Number.isFinite(ms) || ms > now + MAX_FUTURE_SKEW_MS || ms < 946_684_800_000) return null;

  const carbsGrams = positiveNumber(t.carbs, MAX_CARBS_G);
  const insulinUnits = positiveNumber(t.insulin, MAX_INSULIN_U);
  const eventType = shortText(t.eventType, 60);
  const notes = shortText(t.notes, 280);
  // Only carbs and insulin are shown; temp basals, notes-only entries, site changes etc. are not.
  if (carbsGrams === undefined && insulinUnits === undefined) return null;
  const id =
    typeof t._id === 'string' && /^[\w-]{1,64}$/.test(t._id) ? t._id : `tr${Math.trunc(ms)}`;

  return {
    id,
    timestamp: new Date(ms).toISOString(),
    ...(eventType ? { eventType } : {}),
    ...(carbsGrams !== undefined ? { carbsGrams } : {}),
    ...(insulinUnits !== undefined ? { insulinUnits } : {}),
    ...(notes ? { notes } : {}),
  };
}

export function normalizeTreatments(raw: unknown, now = Date.now()): Treatment[] {
  if (!Array.isArray(raw)) throw new TypeError('Expected an array of treatments');
  const seen = new Set<string>();
  const out: Treatment[] = [];
  for (const item of raw) {
    const t = normalizeTreatment(item, now);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  return out.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}
