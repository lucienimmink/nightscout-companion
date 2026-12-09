import {
  formatGlucose,
  type GlucoseReading,
  type GlucoseUnit,
  type TrendDirection,
} from '@nsc/contracts/client';
import type { Thresholds } from '../state/preferences.ts';

export type RangeClass = 'urgent-low' | 'low' | 'in-range' | 'high' | 'urgent-high';

export function classify(valueMgDl: number, t: Thresholds): RangeClass {
  if (valueMgDl < t.urgentLow) return 'urgent-low';
  if (valueMgDl < t.low) return 'low';
  if (valueMgDl > t.urgentHigh) return 'urgent-high';
  if (valueMgDl > t.high) return 'high';
  return 'in-range';
}

/** Text + symbol for each range: status is never conveyed by color alone. */
export const RANGE_LABEL: Record<RangeClass, { text: string; symbol: string }> = {
  'urgent-low': { text: 'Urgent low', symbol: '▼▼' },
  low: { text: 'Low', symbol: '▼' },
  'in-range': { text: 'In range', symbol: '●' },
  high: { text: 'High', symbol: '▲' },
  'urgent-high': { text: 'Urgent high', symbol: '▲▲' },
};

export const TREND: Record<TrendDirection, { arrow: string; label: string }> = {
  DoubleUp: { arrow: '⇈', label: 'rising quickly' },
  SingleUp: { arrow: '↑', label: 'rising' },
  FortyFiveUp: { arrow: '↗', label: 'rising slowly' },
  Flat: { arrow: '→', label: 'steady' },
  FortyFiveDown: { arrow: '↘', label: 'falling slowly' },
  SingleDown: { arrow: '↓', label: 'falling' },
  DoubleDown: { arrow: '⇊', label: 'falling quickly' },
};

export function isStale(
  latestReadingAt: string | null,
  staleAfterSeconds: number,
  now = Date.now(),
): boolean {
  if (!latestReadingAt) return true;
  return now - Date.parse(latestReadingAt) > staleAfterSeconds * 1000;
}

export function formatAge(iso: string | null, now = Date.now()): string {
  if (!iso) return 'never';
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < -60) return 'in the future';
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min ago`;
  return `${Math.floor(hours / 24)} days ago`;
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString([], {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function describeReading(r: GlucoseReading, unit: GlucoseUnit, t: Thresholds): string {
  const range = RANGE_LABEL[classify(r.valueMgDl, t)].text;
  const trend = r.direction ? `, ${TREND[r.direction].label}` : '';
  return `${formatGlucose(r.valueMgDl, unit)} ${unit} at ${formatDateTime(r.timestamp)}, ${range.toLowerCase()}${trend}`;
}
