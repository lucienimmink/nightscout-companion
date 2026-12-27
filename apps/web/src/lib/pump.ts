import type { PumpStatus } from '@nsc/contracts/client';

/** From this age on, a value from the pump is shown with its age. */
const AGING_MS = 15 * 60_000;
/** Insulin and carbs on board change by the minute: older than this, they are not shown. */
const ON_BOARD_MAX_MS = 30 * 60_000;

const age = (at: string, now: number) => now - Date.parse(at);

export function isAging(at: string, now: number): boolean {
  return age(at, now) > AGING_MS;
}

/** The status without values that are too old to say anything about this moment. */
export function currentPump(status: PumpStatus, now: number): PumpStatus {
  const recent = <T extends { at: string }>(v: T | null) =>
    v && age(v.at, now) <= ON_BOARD_MAX_MS ? v : null;
  const { pump } = status;
  return {
    ...status,
    iob: recent(status.iob),
    cob: recent(status.cob),
    pump: pump && { ...pump, suspended: pump.suspended && recent(pump) !== null },
  };
}

/** When the newest data from the pump is from: its status, or an uploaded event. */
export function latestPumpData({ pump, pumpDataAt }: PumpStatus): string | null {
  const status = pump?.at ?? null;
  if (!pumpDataAt || !status) return pumpDataAt ?? status;
  return Date.parse(pumpDataAt) > Date.parse(status) ? pumpDataAt : status;
}

/** Whether there is anything to show in the pump card. */
export function hasPumpInfo(status: PumpStatus | null, now: number): boolean {
  return status !== null && Object.values(currentPump(status, now)).some((v) => v != null);
}

/** Estimated time until the pump battery is empty, or null when unknown or already past. */
export function batteryLeft(
  { pump }: PumpStatus,
  now: number,
): { days: number; hours: number } | null {
  if (!pump?.batteryEmptyAt) return null;
  const hours = Math.floor(-age(pump.batteryEmptyAt, now) / 3600_000);
  return hours >= 1 ? { days: Math.floor(hours / 24), hours: hours % 24 } : null;
}

/** Whole days and hours since a change (of the infusion set or sensor). */
export function daysAndHours(at: string, now: number): { days: number; hours: number } {
  const total = Math.max(0, Math.floor(age(at, now) / 3600_000));
  return { days: Math.floor(total / 24), hours: total % 24 };
}
