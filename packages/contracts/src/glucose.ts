import { z } from 'zod';

import { SERIES_MAX_DAYS, TREND_DIRECTIONS } from './constants.ts';

export { TREND_DIRECTIONS };
export const TrendDirectionSchema = z.enum(TREND_DIRECTIONS);
export type TrendDirection = z.infer<typeof TrendDirectionSchema>;

export const GlucoseReadingSchema = z.object({
  id: z.string().min(1),
  /** ISO 8601, UTC. */
  timestamp: z.iso.datetime(),
  /** Canonical internal unit. Always an integer-ish mg/dL value from the source. */
  valueMgDl: z.number().positive(),
  /** Only a validated source value; absent when the source gave none or an unusable one. */
  direction: TrendDirectionSchema.optional(),
  /** Only present when computed from two consecutive readings that are close enough in time. */
  deltaMgDl: z.number().optional(),
  source: z.string().max(200).optional(),
});
export type GlucoseReading = z.infer<typeof GlucoseReadingSchema>;

/**
 * A Nightscout treatment, read-only. Only fields we can present faithfully are kept;
 * carbs and insulin are absent unless the source has a positive number.
 */
export const TreatmentSchema = z.object({
  id: z.string().min(1),
  timestamp: z.iso.datetime(),
  eventType: z.string().max(60).optional(),
  carbsGrams: z.number().positive().optional(),
  insulinUnits: z.number().positive().optional(),
  notes: z.string().max(280).optional(),
});
export type Treatment = z.infer<typeof TreatmentSchema>;

export const ConnectionStateSchema = z.enum(['connected', 'degraded', 'disconnected']);
export type ConnectionState = z.infer<typeof ConnectionStateSchema>;

export const GlucoseSnapshotSchema = z.object({
  current: GlucoseReadingSchema.nullable(),
  history: z.array(GlucoseReadingSchema),
  fetchedAt: z.iso.datetime().nullable(),
  latestReadingAt: z.iso.datetime().nullable(),
  connectionStatus: ConnectionStateSchema,
  /** True when the latest reading is older than the configured stale threshold, or absent. */
  stale: z.boolean(),
  staleAfterSeconds: z.number().int().positive(),
  /** Treatments of the same 24 h window; empty when unavailable (see sync.treatmentsError). */
  treatments: z.array(TreatmentSchema),
});
export type GlucoseSnapshot = z.infer<typeof GlucoseSnapshotSchema>;

export const SyncStatusSchema = z.object({
  connectionId: z.string().nullable(),
  state: ConnectionStateSchema,
  lastSuccessAt: z.iso.datetime().nullable(),
  lastAttemptAt: z.iso.datetime().nullable(),
  nextAttemptAt: z.iso.datetime().nullable(),
  consecutiveFailures: z.number().int().nonnegative(),
  lastError: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .nullable(),
  pollIntervalSeconds: z.number().int().positive(),
  /** Treatments failing (e.g. missing permission) never affects glucose data. */
  treatmentsError: z.object({ code: z.string(), message: z.string() }).nullable(),
  /** Same for the pump status: never affects glucose data. */
  pumpError: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

/**
 * What the pump, loop app and treatments last reported. Every part has its own time, because
 * they can come from different uploads; a part nobody reported is null or absent.
 */
export const PumpStatusSchema = z.object({
  pump: z
    .object({
      /** When the pump was last heard from. */
      at: z.iso.datetime(),
      suspended: z.boolean(),
      reservoirUnits: z.number().nonnegative().optional(),
      /** The pump only reports "at least this much" (Omnipod: 50+). */
      reservoirAtLeast: z.boolean().optional(),
      batteryPercent: z.number().min(0).max(100).optional(),
      batteryVolts: z.number().positive().optional(),
      /** Estimate, from how fast the battery percentage went down in the past days. */
      batteryEmptyAt: z.iso.datetime().optional(),
    })
    .nullable(),
  /** Insulin on board; negative while less basal than scheduled has been given. */
  iob: z.object({ units: z.number(), at: z.iso.datetime() }).nullable(),
  /** Carbs on board. */
  cob: z.object({ grams: z.number().nonnegative(), at: z.iso.datetime() }).nullable(),
  /** The newest event a pump uploader (tconnectsync) sent; it can lag hours behind. */
  pumpDataAt: z.iso.datetime().nullable(),
  insulinChangedAt: z.iso.datetime().nullable(),
  siteChangedAt: z.iso.datetime().nullable(),
  sensorChangedAt: z.iso.datetime().nullable(),
});
export type PumpStatus = z.infer<typeof PumpStatusSchema>;

export const DashboardResponseSchema = z.object({
  connection: z.object({ id: z.string(), name: z.string() }).nullable(),
  snapshot: GlucoseSnapshotSchema,
  sync: SyncStatusSchema,
  /** Null when Nightscout has no pump data (e.g. CGM only). */
  pump: PumpStatusSchema.nullable(),
});
export type DashboardResponse = z.infer<typeof DashboardResponseSchema>;

export const HistoryQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), {
    message: '`from` must be before `to`',
  })
  // 14 local days plus slack for daylight saving changes.
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= 15 * 24 * 3600 * 1000, {
    message: 'Range may not exceed 15 days',
  });
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;

/**
 * Basal insulin of a period (up to now), worked out from the Nightscout profile and temp basals.
 * null with no error: no pump basal to speak of (no temp basals, scheduled rate zero).
 */
const basalFields = {
  basalUnits: z.number().nonnegative().nullable(),
  /** Why the basal could not be worked out, or null. */
  basalError: z.string().nullable(),
};

export const HistoryResponseSchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  readings: z.array(GlucoseReadingSchema),
  /** True when the upstream hit the max number of readings and the range may be incomplete. */
  truncated: z.boolean(),
  treatments: z.array(TreatmentSchema),
  /** Why treatments could not be loaded for this range, or null. */
  treatmentsError: z.string().nullable(),
  ...basalFields,
});
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;

/** Long periods for insights (statistics, GMI, daily pattern): values only, from storage. */
export const SeriesQuerySchema = z
  .object({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  })
  .refine((q) => Date.parse(q.from) < Date.parse(q.to), {
    message: '`from` must be before `to`',
  })
  // 90 local days plus slack for daylight saving changes.
  .refine((q) => Date.parse(q.to) - Date.parse(q.from) <= SERIES_MAX_DAYS * 24 * 3600 * 1000, {
    message: `Range may not exceed ${SERIES_MAX_DAYS} days`,
  });
export type SeriesQuery = z.infer<typeof SeriesQuerySchema>;

export const SeriesResponseSchema = z
  .object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
    /** Reading times in seconds since the epoch (UTC), ascending. */
    times: z.array(z.number().int()),
    /** mg/dL, one per entry in `times`. */
    values: z.array(z.number().positive()),
    /**
     * Where the stored readings start; before it nothing is known yet (null: nothing stored).
     * Gaps after it are real gaps in the Nightscout data.
     */
    storedFrom: z.iso.datetime().nullable(),
    /** True while older history is still being imported from Nightscout. */
    importing: z.boolean(),
    /** Treatments in the range, from Nightscout (not stored); empty when unavailable. */
    treatments: z.array(TreatmentSchema),
    /** Why treatments could not be loaded for this range, or null. */
    treatmentsError: z.string().nullable(),
    ...basalFields,
  })
  .refine((r) => r.times.length === r.values.length, {
    message: '`times` and `values` must have the same length',
  });
export type SeriesResponse = z.infer<typeof SeriesResponseSchema>;

export const GlucoseCurrentResponseSchema = z.object({
  current: GlucoseReadingSchema.nullable(),
  latestReadingAt: z.iso.datetime().nullable(),
  stale: z.boolean(),
  connectionStatus: ConnectionStateSchema,
});
export type GlucoseCurrentResponse = z.infer<typeof GlucoseCurrentResponseSchema>;

export const GlucoseUpdatedEventSchema = z.object({
  added: z.array(GlucoseReadingSchema),
  dashboard: DashboardResponseSchema,
});
export type GlucoseUpdatedEvent = z.infer<typeof GlucoseUpdatedEventSchema>;

export const GlucoseUnitSchema = z.enum(['mmol/L', 'mg/dL']);

export const WidgetQuerySchema = z.object({
  unit: GlucoseUnitSchema.default('mmol/L'),
  /** For tools that cannot send headers; prefer the Authorization header. */
  token: z.string().max(128).optional(),
});
export type WidgetQuery = z.infer<typeof WidgetQuerySchema>;

/**
 * The current value for widgets, ready to show. `text` is what a small widget displays:
 * "8.1 →", "⚠ 8.1" when stale (never with a trend) or "—" without data.
 */
export const WidgetResponseSchema = z.object({
  status: z.enum(['ok', 'stale', 'no_data']),
  text: z.string(),
  unit: GlucoseUnitSchema,
  /** In the requested unit, as shown in `text`. */
  value: z.string().nullable(),
  valueMgDl: z.number().nullable(),
  direction: TrendDirectionSchema.nullable(),
  arrow: z.string().nullable(),
  /** Change over the last 5 minutes in the requested unit, e.g. "+0.3"; null when unknown or stale. */
  delta: z.string().nullable(),
  timestamp: z.iso.datetime().nullable(),
  ageMinutes: z.number().int().nullable(),
  connectionStatus: ConnectionStateSchema,
});
export type WidgetResponse = z.infer<typeof WidgetResponseSchema>;
