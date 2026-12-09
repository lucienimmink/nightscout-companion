export type GlucoseUnit = 'mg/dL' | 'mmol/L';

/**
 * Conversion factor used by Nightscout itself (consts.MMOL_TO_MGDL = 18).
 * We use the same factor so values match the Nightscout UI exactly.
 */
export const MGDL_PER_MMOL = 18;

/** mg/dL values are shown as whole numbers. */
export function formatMgDl(value: number): string {
  return String(Math.round(value));
}

/** mmol/L values are rounded half away from zero to one decimal, like Nightscout. */
export function mgDlToMmol(value: number): number {
  return Math.round((value / MGDL_PER_MMOL) * 10) / 10;
}

export function mmolToMgDl(value: number): number {
  return Math.round(value * MGDL_PER_MMOL);
}

export function formatGlucose(valueMgDl: number, unit: GlucoseUnit): string {
  return unit === 'mg/dL' ? formatMgDl(valueMgDl) : mgDlToMmol(valueMgDl).toFixed(1);
}

export function formatDelta(deltaMgDl: number, unit: GlucoseUnit): string {
  const sign = deltaMgDl > 0 ? '+' : deltaMgDl < 0 ? '−' : '±';
  const abs = Math.abs(deltaMgDl);
  const text =
    unit === 'mg/dL'
      ? String(Math.round(abs))
      : (Math.round((abs / MGDL_PER_MMOL) * 10) / 10).toFixed(1);
  return `${sign}${text}`;
}
