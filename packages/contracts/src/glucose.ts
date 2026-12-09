import { z } from 'zod';

import { TREND_DIRECTIONS } from './constants.ts';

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
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const DashboardResponseSchema = z.object({
  connection: z.object({ id: z.string(), name: z.string() }).nullable(),
  snapshot: GlucoseSnapshotSchema,
  sync: SyncStatusSchema,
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

export const HistoryResponseSchema = z.object({
  from: z.iso.datetime(),
  to: z.iso.datetime(),
  readings: z.array(GlucoseReadingSchema),
  /** True when the upstream hit the max number of readings and the range may be incomplete. */
  truncated: z.boolean(),
  treatments: z.array(TreatmentSchema),
  /** Why treatments could not be loaded for this range, or null. */
  treatmentsError: z.string().nullable(),
});
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;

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
