import type { PumpStatus } from '@nsc/contracts';
import { MAX_FUTURE_SKEW_MS } from './normalize.ts';

/**
 * Device status older than this is no longer shown at all. Two days, because tconnectsync
 * reports the battery of a Tandem pump hours late.
 */
export const PUMP_MAX_AGE_MS = 48 * 3600_000;

/** The parts of the pump status that come from `devicestatus`, each with its own time. */
export type DeviceStatus = Pick<PumpStatus, 'pump' | 'iob' | 'cob'>;
export const NO_DEVICE_STATUS: DeviceStatus = { pump: null, iob: null, cob: null };

type Obj = Record<string, unknown>;

export function obj(v: unknown): Obj | undefined {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined;
}

/** A finite number within [min, max]; null, '' and implausible values are dropped. */
function num(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : undefined;
}

/**
 * The time a device reported, never later than its document. Times without a UTC offset are
 * ignored: some rigs send the pump's local time, which cannot be placed reliably.
 */
function reportedAt(docMs: number, ...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c !== 'string' || !/(Z|[+-]\d{2}:?\d{2})$/i.test(c)) continue;
    const ms = Date.parse(c);
    if (Number.isFinite(ms) && ms > 946_684_800_000 && ms <= docMs + MAX_FUTURE_SKEW_MS) {
      return new Date(Math.min(ms, docMs)).toISOString();
    }
  }
  return new Date(docMs).toISOString();
}

export function docTime(d: Obj): number {
  if (typeof d.created_at === 'string') return Date.parse(d.created_at);
  return typeof d.mills === 'number' ? d.mills : NaN;
}

export function parsePump(p: Obj, docMs: number): PumpStatus['pump'] {
  const status = obj(p.status);
  // Omnipods only say "50+" until less is left; the plain number, if any, is a placeholder.
  const atLeast =
    typeof p.reservoir_display_override === 'string'
      ? /^\s*(\d+)\s*\+/.exec(p.reservoir_display_override)?.[1]
      : undefined;
  const reservoirUnits = num(atLeast ?? p.reservoir, 0, 1000);
  const battery = obj(p.battery);
  const batteryPercent = num(battery?.percent, 0, 100);
  const batteryVolts = num(battery?.voltage, 0.1, 20);
  const suspended =
    [p.suspended, status?.suspended].includes(true) || status?.status === 'suspended';
  const known =
    reservoirUnits !== undefined ||
    batteryPercent !== undefined ||
    batteryVolts !== undefined ||
    status !== undefined ||
    typeof p.suspended === 'boolean' ||
    typeof p.clock === 'string';
  if (!known) return null;
  return {
    at: reportedAt(docMs, p.clock, status?.timestamp),
    suspended,
    ...(reservoirUnits !== undefined ? { reservoirUnits } : {}),
    ...(reservoirUnits !== undefined && atLeast !== undefined ? { reservoirAtLeast: true } : {}),
    ...(batteryPercent !== undefined ? { batteryPercent } : {}),
    ...(batteryVolts !== undefined ? { batteryVolts } : {}),
  };
}

/** One `devicestatus` document: Loop, OpenAPS/AAPS/Trio, or a plain pump uploader. */
function parseDocument(d: Obj, docMs: number): DeviceStatus[] {
  const out: DeviceStatus[] = [];
  const addIob = (value: unknown, ...times: unknown[]) => {
    const units = num(value, -100, 100); // negative while the basal is held back
    if (units !== undefined)
      out.push({ ...NO_DEVICE_STATUS, iob: { units, at: reportedAt(docMs, ...times) } });
  };
  const addCob = (value: unknown, ...times: unknown[]) => {
    const grams = num(value, 0, 1000);
    if (grams !== undefined)
      out.push({ ...NO_DEVICE_STATUS, cob: { grams, at: reportedAt(docMs, ...times) } });
  };

  const pump = obj(d.pump);
  if (pump) out.push({ ...NO_DEVICE_STATUS, pump: parsePump(pump, docMs) });

  const loop = obj(d.loop);
  const loopIob = obj(loop?.iob);
  const loopCob = obj(loop?.cob);
  addIob(loopIob?.iob, loopIob?.timestamp, loop?.timestamp);
  addCob(loopCob?.cob, loopCob?.timestamp, loop?.timestamp);

  const aps = obj(d.openaps);
  const apsIob = obj(Array.isArray(aps?.iob) ? aps.iob[0] : aps?.iob);
  addIob(apsIob?.iob, apsIob?.timestamp, apsIob?.time);
  for (const run of [obj(aps?.suggested), obj(aps?.enacted)]) {
    addCob(run?.COB, run?.timestamp, run?.deliverAt);
  }

  // Only without a loop: a pump knows its boluses, not the temp basals.
  if (!loopIob && !apsIob) {
    const pumpIob = obj(pump?.iob);
    addIob(pumpIob?.iob ?? pumpIob?.bolusiob, pumpIob?.timestamp);
  }
  return out;
}

const newest = <T extends { at: string }>(a: T | null, b: T | null): T | null =>
  !a || (b && Date.parse(b.at) > Date.parse(a.at)) ? b : a;

/**
 * The newest pump state, insulin on board and carbs on board. They can come from different
 * documents (several uploaders may write to one site), so each keeps its own time. `previous`
 * is used for what the new documents do not mention.
 */
export function parseDeviceStatus(
  raw: unknown[],
  previous: DeviceStatus = NO_DEVICE_STATUS,
  now = Date.now(),
): DeviceStatus {
  let result = previous;
  for (const item of raw) {
    const d = obj(item);
    if (!d) continue;
    const ms = docTime(d);
    if (!(ms >= now - PUMP_MAX_AGE_MS && ms <= now + MAX_FUTURE_SKEW_MS)) continue;
    for (const part of parseDocument(d, ms)) {
      result = {
        pump: newest(result.pump, part.pump),
        iob: newest(result.iob, part.iob),
        cob: newest(result.cob, part.cob),
      };
    }
  }
  return result;
}

/** Drops the parts that have become too old to show. */
export function withoutExpired(s: DeviceStatus, now: number): DeviceStatus {
  const keep = <T extends { at: string }>(v: T | null) =>
    v && now - Date.parse(v.at) <= PUMP_MAX_AGE_MS ? v : null;
  return { pump: keep(s.pump), iob: keep(s.iob), cob: keep(s.cob) };
}

/** The time of the newest of these treatments, or null. */
export function latestEvent(raw: unknown[], now: number): string | null {
  const times = raw
    .map((t) => docTime(obj(t) ?? {}))
    .filter((ms) => Number.isFinite(ms) && ms <= now + MAX_FUTURE_SKEW_MS);
  return times.length > 0 ? new Date(Math.min(Math.max(...times), now)).toISOString() : null;
}
