/** Zod-free constants, safe to import in the browser bundle. */
export const API_PREFIX = '/api/v1';
export const CSRF_HEADER = 'x-csrf-token';

export const SSE_EVENTS = {
  snapshot: 'snapshot',
  glucoseUpdated: 'glucose.updated',
  connectionStatus: 'connection.status',
  heartbeat: 'heartbeat',
  resyncRequired: 'resync.required',
  treatmentsUpdated: 'treatments.updated',
  pumpUpdated: 'pump.updated',
  preferencesUpdated: 'preferences.updated',
} as const;

/** Display preferences: the options the web app offers, shared with the server's validation. */
export const THEMES = ['system', 'light', 'dark'] as const;
/**
 * Accent colors. Green, yellow, orange, red and pink are left out on purpose: they are (or
 * resemble) the glucose range colors, and an accent in those hues could be mistaken for a
 * glucose status.
 */
export const ACCENTS = ['blue', 'teal', 'purple', 'slate'] as const;
export const PERIOD_HOURS = [3, 6, 12, 24] as const;
/** How far ahead the dashboard prediction may look, in minutes (at most 2 hours). */
export const PREDICTION_MINUTES = [30, 60, 90, 120] as const;
/** Range limits (mg/dL) must lie within this span. */
export const THRESHOLD_BOUNDS = { min: 39, max: 400 } as const;

/** Nightscout trend arrows that carry an actual trend meaning. */
export const TREND_DIRECTIONS = [
  'DoubleUp',
  'SingleUp',
  'FortyFiveUp',
  'Flat',
  'FortyFiveDown',
  'SingleDown',
  'DoubleDown',
] as const;

/** Arrow per trend direction: the web app, the window title and widgets all use these. */
export const TREND_ARROWS = {
  DoubleUp: '⇈',
  SingleUp: '↑',
  FortyFiveUp: '↗',
  Flat: '→',
  FortyFiveDown: '↘',
  SingleDown: '↓',
  DoubleDown: '⇊',
} as const satisfies Record<(typeof TREND_DIRECTIONS)[number], string>;

/** Prefix of device tokens, so a leaked one is recognisable (e.g. by secret scanners). */
export const DEVICE_TOKEN_PREFIX = 'nscd_';

/** Longest period one /glucose/series request may cover: 90 local days plus DST slack. */
export const SERIES_MAX_DAYS = 92;
