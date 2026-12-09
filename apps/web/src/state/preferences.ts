import type { GlucoseUnit } from '@nsc/contracts/client';

export type ThemePreference = 'system' | 'light' | 'dark';
/**
 * Accent colors. Green, yellow, orange, red and pink are left out on purpose: they are (or
 * resemble) the glucose range colors, and an accent in those hues could be mistaken for a
 * glucose status. A stored accent that is no longer offered falls back to blue.
 */
export const ACCENTS = ['blue', 'teal', 'purple', 'slate'] as const;
export type Accent = (typeof ACCENTS)[number];
export const PERIODS = [3, 6, 12, 24] as const;
export type PeriodHours = (typeof PERIODS)[number];

/** Display thresholds in mg/dL. They only affect presentation, never the data. */
export interface Thresholds {
  urgentLow: number;
  low: number;
  high: number;
  urgentHigh: number;
}

export interface Preferences {
  theme: ThemePreference;
  accent: Accent;
  unit: GlucoseUnit;
  periodHours: PeriodHours;
  thresholds: Thresholds;
  /** Show carbs, insulin and other treatments on charts. */
  showTreatments: boolean;
  /** Keep the last received data on this device so it can be shown (marked as old) offline. */
  keepOfflineCopy: boolean;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  urgentLow: 54,
  low: 70,
  high: 180,
  urgentHigh: 250,
};

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'system',
  accent: 'blue',
  unit: 'mmol/L',
  periodHours: 6,
  thresholds: DEFAULT_THRESHOLDS,
  showTreatments: true,
  keepOfflineCopy: true,
};

const KEY = 'nsc.preferences.v1';

export function validThresholds(t: Thresholds): boolean {
  return (
    [t.urgentLow, t.low, t.high, t.urgentHigh].every(
      (v) => Number.isFinite(v) && v >= 39 && v <= 400,
    ) &&
    t.urgentLow < t.low &&
    t.low < t.high &&
    t.high < t.urgentHigh
  );
}

export function sanitize(raw: unknown): Preferences {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Partial<Preferences>;
  const d = DEFAULT_PREFERENCES;
  const thresholds = { ...d.thresholds, ...(p.thresholds ?? {}) };
  return {
    theme: p.theme === 'light' || p.theme === 'dark' || p.theme === 'system' ? p.theme : d.theme,
    accent: ACCENTS.includes(p.accent as Accent) ? (p.accent as Accent) : d.accent,
    unit: p.unit === 'mg/dL' || p.unit === 'mmol/L' ? p.unit : d.unit,
    periodHours: PERIODS.includes(p.periodHours as PeriodHours)
      ? (p.periodHours as PeriodHours)
      : d.periodHours,
    thresholds: validThresholds(thresholds) ? thresholds : d.thresholds,
    showTreatments: typeof p.showTreatments === 'boolean' ? p.showTreatments : d.showTreatments,
    keepOfflineCopy: typeof p.keepOfflineCopy === 'boolean' ? p.keepOfflineCopy : d.keepOfflineCopy,
  };
}

type Listener = (p: Preferences) => void;

class PreferenceStore {
  private value: Preferences;
  private listeners = new Set<Listener>();

  constructor() {
    let stored: unknown;
    try {
      stored = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      stored = null;
    }
    this.value = sanitize(stored);
    this.apply();
  }

  get(): Preferences {
    return this.value;
  }

  update(patch: Partial<Preferences>): void {
    this.value = sanitize({ ...this.value, ...patch });
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      /* storage may be unavailable (private mode); keep in memory */
    }
    this.apply();
    for (const l of this.listeners) l(this.value);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private apply(): void {
    const root = document.documentElement;
    if (this.value.theme === 'system') root.removeAttribute('data-theme');
    else root.dataset.theme = this.value.theme;
    root.dataset.accent = this.value.accent;
  }
}

export const preferences = new PreferenceStore();
