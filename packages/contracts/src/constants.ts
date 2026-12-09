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
