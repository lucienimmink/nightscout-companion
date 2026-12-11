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
import { locales, numberFormat } from './locale.ts';
import { t as tt, type MessageKey } from '../i18n/index.ts';

export type RangeClass = 'urgent-low' | 'low' | 'in-range' | 'high' | 'urgent-high';

export function classify(valueMgDl: number, t: Thresholds): RangeClass {
  if (valueMgDl < t.urgentLow) return 'urgent-low';
  if (valueMgDl < t.low) return 'low';
  if (valueMgDl > t.urgentHigh) return 'urgent-high';
  if (valueMgDl > t.high) return 'high';
  return 'in-range';
}

/** A label in the current language, read when used (so it follows a language change). */
const label = <T extends object>(base: T, key: MessageKey) =>
  Object.defineProperty(base, 'text', { get: () => tt(key), enumerable: true }) as T & {
    readonly text: string;
  };

/** Text + symbol for each range: status is never conveyed by color alone. */
export const RANGE_LABEL: Record<RangeClass, { readonly text: string; symbol: string }> = {
  'urgent-low': label({ symbol: '▼▼' }, 'range.urgentLow'),
  low: label({ symbol: '▼' }, 'range.low'),
  'in-range': label({ symbol: '●' }, 'range.inRange'),
  high: label({ symbol: '▲' }, 'range.high'),
  'urgent-high': label({ symbol: '▲▲' }, 'range.urgentHigh'),
};

const trend = (arrow: string, key: MessageKey) =>
  Object.defineProperty({ arrow }, 'label', { get: () => tt(key), enumerable: true }) as {
    arrow: string;
    readonly label: string;
  };

export const TREND: Record<TrendDirection, { arrow: string; readonly label: string }> = {
  DoubleUp: trend(TREND_ARROWS.DoubleUp, 'trend.doubleUp'),
  SingleUp: trend(TREND_ARROWS.SingleUp, 'trend.singleUp'),
  FortyFiveUp: trend(TREND_ARROWS.FortyFiveUp, 'trend.fortyFiveUp'),
  Flat: trend(TREND_ARROWS.Flat, 'trend.flat'),
  FortyFiveDown: trend(TREND_ARROWS.FortyFiveDown, 'trend.fortyFiveDown'),
  SingleDown: trend(TREND_ARROWS.SingleDown, 'trend.singleDown'),
  DoubleDown: trend(TREND_ARROWS.DoubleDown, 'trend.doubleDown'),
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
  if (!iso) return tt('age.never');
  const seconds = Math.round((now - Date.parse(iso)) / 1000);
  if (seconds < -60) return tt('age.future');
  if (seconds < 60) return tt('age.justNow');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return tt('age.minutes', { minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return tt('age.hours', { hours, minutes: minutes % 60 });
  return tt('age.days', { count: Math.floor(hours / 24) });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(locales(), { hour: '2-digit', minute: '2-digit' });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(locales(), {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function describeReading(r: GlucoseReading, unit: GlucoseUnit, t: Thresholds): string {
  const params = {
    value: formatGlucose(r.valueMgDl, unit),
    unit,
    time: formatDateTime(r.timestamp),
    range: RANGE_LABEL[classify(r.valueMgDl, t)].text.toLocaleLowerCase(locales()),
  };
  return r.direction
    ? tt('glucose.readingTrend', { ...params, trend: TREND[r.direction].label })
    : tt('glucose.reading', params);
}

const AMOUNT = numberFormat({ maximumFractionDigits: 2 });

/** "Meal Bolus: 45 g carbs, 4.5 U insulin (note)", for tooltips, tables and SVG titles. */
export function describeTreatment(t: Treatment): string {
  const amounts = [
    t.carbsGrams !== undefined
      ? tt('glucose.carbs', { amount: AMOUNT.format(t.carbsGrams) })
      : null,
    t.insulinUnits !== undefined
      ? tt('glucose.insulin', { amount: AMOUNT.format(t.insulinUnits) })
      : null,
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
