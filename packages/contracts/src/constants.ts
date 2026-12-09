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
} as const;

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
