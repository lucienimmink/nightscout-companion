import {
  formatGlucose,
  TREND_ARROWS,
  type GlucoseReading,
  type GlucoseSnapshot,
  type GlucoseUnit,
  type Treatment,
  type TrendDirection,
} from '@nsc/contracts/client';
import type { Thresholds } from '../state/preferences.ts';
import { LOCALES } from './locale.ts';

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
  DoubleUp: { arrow: TREND_ARROWS.DoubleUp, label: 'rising quickly' },
  SingleUp: { arrow: TREND_ARROWS.SingleUp, label: 'rising' },
  FortyFiveUp: { arrow: TREND_ARROWS.FortyFiveUp, label: 'rising slowly' },
  Flat: { arrow: TREND_ARROWS.Flat, label: 'steady' },
  FortyFiveDown: { arrow: TREND_ARROWS.FortyFiveDown, label: 'falling slowly' },
  SingleDown: { arrow: TREND_ARROWS.SingleDown, label: 'falling' },
  DoubleDown: { arrow: TREND_ARROWS.DoubleDown, label: 'falling quickly' },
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
  return new Date(iso).toLocaleTimeString(LOCALES, { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(LOCALES, {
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

const AMOUNT = new Intl.NumberFormat(LOCALES, { maximumFractionDigits: 2 });

/** "Meal Bolus: 45 g carbs, 4.5 U insulin (note)", for tooltips, tables and SVG titles. */
export function describeTreatment(t: Treatment): string {
  const amounts = [
    t.carbsGrams !== undefined ? `${AMOUNT.format(t.carbsGrams)} g carbs` : null,
    t.insulinUnits !== undefined ? `${AMOUNT.format(t.insulinUnits)} U insulin` : null,
  ].filter(Boolean);
  const head = [t.eventType, amounts.join(', ')].filter(Boolean).join(': ');
  return t.notes ? (head ? `${head} (${t.notes})` : t.notes) : head;
}

export const APP_TITLE = 'Nightscout Companion';

/**
 * The title without the app name, e.g. "6.7 ↗" or "6.7 ↗ · History"; empty on the dashboard
 * without data. Stale data is marked as such and never gets a trend arrow.
 *
 * Installed apps in Chromium show this through `<meta name="application-title">`: their
 * window and taskbar title is the app name plus that text, and ignores `document.title`.
 */
export function windowSubtitle(
  snapshot: GlucoseSnapshot | null | undefined,
  unit: GlucoseUnit,
  now = Date.now(),
  page?: string,
): string {
  const current = snapshot?.current;
  let reading: string | undefined;
  if (snapshot && current) {
    const value = formatGlucose(current.valueMgDl, unit);
    if (snapshot.stale || isStale(snapshot.latestReadingAt, snapshot.staleAfterSeconds, now)) {
      reading = `⚠ ${value} (${formatAge(current.timestamp, now)})`;
    } else {
      const arrow = current.direction ? ` ${TREND[current.direction].arrow}` : '';
      reading = `${value}${arrow}`;
    }
  }
  return [reading, page].filter(Boolean).join(' · ');
}

/** Window title with the current value and trend, e.g. "6.7 ↗ · Nightscout Companion". */
export function documentTitle(
  snapshot: GlucoseSnapshot | null | undefined,
  unit: GlucoseUnit,
  now = Date.now(),
  page?: string,
): string {
  const subtitle = windowSubtitle(snapshot, unit, now, page);
  return subtitle ? `${subtitle} · ${APP_TITLE}` : APP_TITLE;
}
