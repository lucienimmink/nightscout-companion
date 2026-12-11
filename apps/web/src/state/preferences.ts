import {
  ACCENTS,
  PERIOD_HOURS,
  PREDICTION_MINUTES,
  THEMES,
  THRESHOLD_BOUNDS,
  type GlucoseUnit,
  type PreferencesDto,
  type PreferencesResponse,
} from '@nsc/contracts/client';
import { api, ApiError } from '../services/api.ts';
import { isLanguage, type LanguagePreference } from '../i18n/languages.ts';

export { ACCENTS };
export type ThemePreference = (typeof THEMES)[number];
/** A stored accent that is no longer offered falls back to blue (see ACCENTS). */
export type Accent = (typeof ACCENTS)[number];
export const PERIODS = PERIOD_HOURS;
export type PeriodHours = (typeof PERIODS)[number];
export { PREDICTION_MINUTES };
export type PredictionMinutes = (typeof PREDICTION_MINUTES)[number];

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
  /** Show a short-term prediction on the dashboard chart (not for treatment decisions). */
  showPrediction: boolean;
  /** How far ahead the prediction looks: at most 2 hours. */
  predictionMinutes: PredictionMinutes;
  /** Interface language: `auto` follows the browser. */
  language: LanguagePreference;
  /**
   * Keep the last received data on this device so it can be shown (marked as old) offline.
   * The only preference that is per device; the others are saved to the account.
   */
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
  showPrediction: false,
  predictionMinutes: 60,
  language: 'auto',
  keepOfflineCopy: true,
};

const KEY = 'nsc.preferences.v1';
/** Set while a change made on this device has not reached the server yet. */
const UNSAVED_KEY = 'nsc.preferences.unsaved';

export function validThresholds(t: Thresholds): boolean {
  return (
    [t.urgentLow, t.low, t.high, t.urgentHigh].every(
      (v) => Number.isInteger(v) && v >= THRESHOLD_BOUNDS.min && v <= THRESHOLD_BOUNDS.max,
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
    theme: THEMES.includes(p.theme as ThemePreference) ? (p.theme as ThemePreference) : d.theme,
    accent: ACCENTS.includes(p.accent as Accent) ? (p.accent as Accent) : d.accent,
    unit: p.unit === 'mg/dL' || p.unit === 'mmol/L' ? p.unit : d.unit,
    periodHours: PERIODS.includes(p.periodHours as PeriodHours)
      ? (p.periodHours as PeriodHours)
      : d.periodHours,
    thresholds: validThresholds(thresholds) ? thresholds : d.thresholds,
    showTreatments: typeof p.showTreatments === 'boolean' ? p.showTreatments : d.showTreatments,
    showPrediction: typeof p.showPrediction === 'boolean' ? p.showPrediction : d.showPrediction,
    predictionMinutes: PREDICTION_MINUTES.includes(p.predictionMinutes as PredictionMinutes)
      ? (p.predictionMinutes as PredictionMinutes)
      : d.predictionMinutes,
    language: isLanguage(p.language) ? p.language : 'auto',
    keepOfflineCopy: typeof p.keepOfflineCopy === 'boolean' ? p.keepOfflineCopy : d.keepOfflineCopy,
  };
}

/** The part saved to the account (everything except the per-device offline copy setting). */
export function toSynced(p: Preferences): PreferencesDto {
  const { keepOfflineCopy: _perDevice, ...synced } = p;
  return synced;
}

const sameSynced = (a: Preferences, b: Preferences) =>
  JSON.stringify(toSynced(a)) === JSON.stringify(toSynced(b));

export type SyncState = 'off' | 'saved' | 'saving' | 'unsaved';

type Listener = (p: Preferences) => void;

const PUSH_DELAY_MS = 300;
/** A pull right after another one (sign-in, then the stream snapshot) is skipped. */
const PULL_DEDUPE_MS = 2000;

/**
 * Display preferences. A copy is kept in localStorage, so the app starts with the right theme
 * and unit before the server answers, and works offline. While signed in, they are synced with
 * the account: changes here are saved to the server, and changes on other devices arrive via
 * the event stream (`preferences.updated`) or the next pull.
 *
 * Conflicts: last write wins. A change made here that has not been saved yet wins over the
 * server's copy, and is saved when the server can be reached again.
 */
class PreferenceStore {
  private value: Preferences;
  private listeners = new Set<Listener>();
  private syncing = false;
  private revision = 0;
  private unsaved = false;
  private pushTimer: number | undefined;
  private pushing: Promise<void> | null = null;
  private pushAgain = false;
  private lastPull = 0;
  private state: SyncState = 'off';

  constructor() {
    let stored: unknown;
    try {
      stored = JSON.parse(localStorage.getItem(KEY) ?? 'null');
      this.unsaved = localStorage.getItem(UNSAVED_KEY) === '1';
    } catch {
      stored = null;
    }
    this.value = sanitize(stored);
    this.apply();
  }

  get(): Preferences {
    return this.value;
  }

  /** Whether the preferences are saved to the account ('off' when signed out). */
  get syncState(): SyncState {
    return this.state;
  }

  update(patch: Partial<Preferences>): void {
    const next = sanitize({ ...this.value, ...patch });
    const syncedChanged = !sameSynced(next, this.value);
    this.set(next);
    if (syncedChanged && this.syncing) {
      this.markUnsaved(true);
      this.setState('saving');
      clearTimeout(this.pushTimer);
      this.pushTimer = window.setTimeout(() => void this.push(), PUSH_DELAY_MS);
    }
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Called when signed in: from now on, changes are saved to the account. */
  async startSync(): Promise<void> {
    this.syncing = true;
    await this.pull();
  }

  /** Called when signed out. A change that was not saved yet is dropped, not given to the next user. */
  stopSync(): void {
    this.syncing = false;
    this.revision = 0;
    this.lastPull = 0;
    clearTimeout(this.pushTimer);
    this.markUnsaved(false);
    this.setState('off');
  }

  /** Brings this device up to date with the account (on sign-in and after a reconnect). */
  async pull(): Promise<void> {
    if (!this.syncing || Date.now() - this.lastPull < PULL_DEDUPE_MS) return;
    this.lastPull = Date.now();
    let res: PreferencesResponse;
    try {
      res = await api.preferences();
    } catch {
      this.setState(this.unsaved ? 'unsaved' : this.state);
      return;
    }
    if (!this.syncing) return;
    // Unsaved changes made here win; nothing saved yet means this device's choices are the
    // starting point for the account (e.g. the first sign-in after updating).
    if (this.unsaved || res.preferences === null) {
      this.revision = res.revision;
      await this.push();
      return;
    }
    this.adopt(res);
  }

  /** An update from another device or tab (`preferences.updated`). */
  receive(res: PreferencesResponse): void {
    if (!this.syncing || this.unsaved || this.pushing) return;
    this.adopt(res);
  }

  private adopt(res: PreferencesResponse): void {
    if (res.revision < this.revision || !res.preferences) return;
    this.revision = res.revision;
    // The offline copy setting stays as chosen on this device.
    const next = sanitize({ ...res.preferences, keepOfflineCopy: this.value.keepOfflineCopy });
    if (!sameSynced(next, this.value)) this.set(next);
    this.setState('saved');
  }

  /** Saves this device's preferences to the account. One request at a time. */
  private async push(): Promise<void> {
    clearTimeout(this.pushTimer);
    if (this.pushing) {
      this.pushAgain = true; // a change made meanwhile goes out when this one is done
      return this.pushing;
    }
    this.pushing = this.pushLoop();
    try {
      await this.pushing;
    } finally {
      this.pushing = null;
    }
  }

  private async pushLoop(): Promise<void> {
    do {
      this.pushAgain = false;
      if (!this.syncing) return;
      const sent = this.value;
      this.setState('saving');
      try {
        const res = await api.savePreferences(toSynced(sent));
        this.revision = Math.max(this.revision, res.revision);
        if (sameSynced(sent, this.value)) {
          this.markUnsaved(false);
          this.setState('saved');
        } else {
          this.pushAgain = true;
        }
      } catch (err) {
        // 400: the server does not accept these values; retrying would not help.
        if (err instanceof ApiError && err.status === 400) this.markUnsaved(false);
        this.setState('unsaved'); // otherwise retried on the next pull (reconnect, sign-in)
        return;
      }
    } while (this.pushAgain);
  }

  private set(next: Preferences): void {
    this.value = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      /* storage may be unavailable (private mode); keep in memory */
    }
    this.apply();
    this.notify();
  }

  private setState(state: SyncState): void {
    if (state === this.state) return;
    this.state = state;
    this.notify();
  }

  private notify(): void {
    for (const l of this.listeners) l(this.value);
  }

  private markUnsaved(unsaved: boolean): void {
    this.unsaved = unsaved;
    try {
      if (unsaved) localStorage.setItem(UNSAVED_KEY, '1');
      else localStorage.removeItem(UNSAVED_KEY);
    } catch {
      /* see set() */
    }
  }

  private apply(): void {
    const root = document.documentElement;
    if (this.value.theme === 'system') root.removeAttribute('data-theme');
    else root.dataset.theme = this.value.theme;
    root.dataset.accent = this.value.accent;
  }
}

export const preferences = new PreferenceStore();
