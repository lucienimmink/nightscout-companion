import { z } from 'zod';
import {
  ACCENTS,
  PERIOD_HOURS,
  PREDICTION_MINUTES,
  THEMES,
  THRESHOLD_BOUNDS,
} from './constants.ts';
import { GlucoseUnitSchema } from './glucose.ts';

export {
  ACCENTS,
  API_PREFIX,
  CSRF_HEADER,
  DEVICE_TOKEN_PREFIX,
  PERIOD_HOURS,
  SSE_EVENTS,
  THEMES,
  THRESHOLD_BOUNDS,
  TREND_ARROWS,
} from './constants.ts';

export const ErrorResponseSchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const HealthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

// --- Session / auth -------------------------------------------------------

export const RoleSchema = z.enum(['admin', 'viewer']);
export type Role = z.infer<typeof RoleSchema>;

export const SessionResponseSchema = z.object({
  authenticated: z.boolean(),
  setupRequired: z.boolean(),
  user: z.object({ username: z.string(), role: RoleSchema }).nullable(),
  /** Echo in the x-csrf-token header for every mutating request. */
  csrfToken: z.string().nullable(),
});
export type SessionResponse = z.infer<typeof SessionResponseSchema>;

const UsernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-zA-Z0-9._-]+$/, 'Only letters, digits, dot, dash and underscore');
const PasswordSchema = z.string().min(12, 'Use at least 12 characters').max(256);

export const SetupRequestSchema = z.object({
  setupToken: z.string().min(1).max(256),
  username: UsernameSchema,
  password: PasswordSchema,
});
export type SetupRequest = z.infer<typeof SetupRequestSchema>;

export const ChangePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: PasswordSchema,
});
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequestSchema>;

export const LoginRequestSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

// --- Users (admin) ---------------------------------------------------------

/**
 * admin:  everything, including connections and users.
 * viewer: sees the data and manages only their own password, passkeys and preferences; can
 *         test (not change) connections, and revoke but not create device tokens.
 */
export const UserSchema = z.object({
  id: z.string(),
  username: z.string(),
  role: RoleSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type User = z.infer<typeof UserSchema>;

export const UserListResponseSchema = z.object({ users: z.array(UserSchema) });
export type UserListResponse = z.infer<typeof UserListResponseSchema>;

export const CreateUserRequestSchema = z.object({
  username: UsernameSchema,
  password: PasswordSchema,
  role: RoleSchema,
});
export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>;

/** Setting a password signs the user out everywhere. */
export const UpdateUserRequestSchema = z
  .object({
    username: UsernameSchema.optional(),
    role: RoleSchema.optional(),
    password: PasswordSchema.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: 'Nothing to change',
  });
export type UpdateUserRequest = z.infer<typeof UpdateUserRequestSchema>;

// --- Connections ----------------------------------------------------------

/**
 * none:         Nightscout allows anonymous reads (AUTH_DEFAULT_ROLES includes readable).
 * access-token: a Nightscout subject access token (e.g. "readable-…"), recommended.
 * api-secret:   the full API_SECRET; grants admin rights in Nightscout, not recommended.
 */
export const AuthTypeSchema = z.enum(['none', 'access-token', 'api-secret']);
export type AuthType = z.infer<typeof AuthTypeSchema>;

export const BaseUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), 'Only http(s) URLs are supported');

export const ConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  authType: AuthTypeSchema,
  /** Whether a secret is stored. The secret itself is never returned. */
  hasSecret: z.boolean(),
  enabled: z.boolean(),
  active: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Connection = z.infer<typeof ConnectionSchema>;

export const ConnectionListResponseSchema = z.object({ connections: z.array(ConnectionSchema) });
export type ConnectionListResponse = z.infer<typeof ConnectionListResponseSchema>;

const NameSchema = z.string().trim().min(1).max(100);
const SecretSchema = z.string().min(1).max(1024);

export const CreateConnectionRequestSchema = z
  .object({
    name: NameSchema,
    baseUrl: BaseUrlSchema,
    authType: AuthTypeSchema,
    secret: SecretSchema.optional(),
    activate: z.boolean().optional(),
  })
  .refine((c) => c.authType === 'none' || c.secret !== undefined, {
    message: 'A secret is required for this authentication type',
    path: ['secret'],
  });
export type CreateConnectionRequest = z.infer<typeof CreateConnectionRequestSchema>;

export const UpdateConnectionRequestSchema = z.object({
  name: NameSchema.optional(),
  baseUrl: BaseUrlSchema.optional(),
  authType: AuthTypeSchema.optional(),
  /** Omit to keep the stored secret; send a value to replace it. */
  secret: SecretSchema.optional(),
  enabled: z.boolean().optional(),
});
export type UpdateConnectionRequest = z.infer<typeof UpdateConnectionRequestSchema>;

export const ConnectionTestStatusSchema = z.enum([
  'ok',
  'blocked',
  'unreachable',
  'timeout',
  'unauthorized',
  'invalid_response',
  'upstream_error',
]);
export type ConnectionTestStatus = z.infer<typeof ConnectionTestStatusSchema>;

export const ConnectionTestResultSchema = z.object({
  status: ConnectionTestStatusSchema,
  reachable: z.boolean(),
  authorized: z.boolean(),
  message: z.string(),
  latestReadingAt: z.iso.datetime().nullable(),
  durationMs: z.number().int().nonnegative(),
});
export type ConnectionTestResult = z.infer<typeof ConnectionTestResultSchema>;

// --- SSE ------------------------------------------------------------------

export const ResyncRequiredEventSchema = z.object({
  reason: z.enum(['connection_changed', 'cache_reset', 'session_changed']),
});
export type ResyncRequiredEvent = z.infer<typeof ResyncRequiredEventSchema>;

/** Test a configuration before saving it. With connectionId and no secret, the stored secret is used. */
export const TestDraftRequestSchema = z.object({
  baseUrl: BaseUrlSchema,
  authType: AuthTypeSchema,
  secret: SecretSchema.optional(),
  connectionId: z.string().max(64).optional(),
});
export type TestDraftRequest = z.infer<typeof TestDraftRequestSchema>;

// --- Device tokens (widgets) ---------------------------------------------

/**
 * A device token lets a widget (desklet, …) read the current value, and nothing else.
 * The token itself is only returned once, when it is created.
 */
export const DeviceTokenSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type DeviceToken = z.infer<typeof DeviceTokenSchema>;

export const DeviceTokenListResponseSchema = z.object({ tokens: z.array(DeviceTokenSchema) });
export type DeviceTokenListResponse = z.infer<typeof DeviceTokenListResponseSchema>;

export const CreateDeviceTokenRequestSchema = z.object({ name: NameSchema });
export type CreateDeviceTokenRequest = z.infer<typeof CreateDeviceTokenRequestSchema>;

export const CreateDeviceTokenResponseSchema = DeviceTokenSchema.extend({ token: z.string() });
export type CreateDeviceTokenResponse = z.infer<typeof CreateDeviceTokenResponseSchema>;

// --- Passkeys (WebAuthn) --------------------------------------------------

export const PasskeySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Synced by a passkey provider (e.g. Google Password Manager, iCloud Keychain). */
  backedUp: z.boolean(),
  createdAt: z.iso.datetime(),
  lastUsedAt: z.iso.datetime().nullable(),
});
export type Passkey = z.infer<typeof PasskeySchema>;

export const PasskeyListResponseSchema = z.object({ passkeys: z.array(PasskeySchema) });
export type PasskeyListResponse = z.infer<typeof PasskeyListResponseSchema>;

/** The browser's WebAuthn response; its contents are verified by the server's WebAuthn library. */
const WebAuthnResponseSchema = z.looseObject({
  id: z.string().min(1).max(1024),
  type: z.literal('public-key'),
});

export const RegisterPasskeyRequestSchema = z.object({
  name: NameSchema,
  response: WebAuthnResponseSchema,
});
export type RegisterPasskeyRequest = z.infer<typeof RegisterPasskeyRequestSchema>;

export const PasskeyLoginRequestSchema = z.object({ response: WebAuthnResponseSchema });
export type PasskeyLoginRequest = z.infer<typeof PasskeyLoginRequestSchema>;

// --- Preferences ----------------------------------------------------------

const LimitSchema = z.number().int().min(THRESHOLD_BOUNDS.min).max(THRESHOLD_BOUNDS.max);

/** Display range limits in mg/dL. They only affect presentation, never the data. */
export const ThresholdsSchema = z
  .object({ urgentLow: LimitSchema, low: LimitSchema, high: LimitSchema, urgentHigh: LimitSchema })
  .refine((t) => t.urgentLow < t.low && t.low < t.high && t.high < t.urgentHigh, {
    message: 'Limits must increase: urgent low < low < high < urgent high',
  });
export type ThresholdsDto = z.infer<typeof ThresholdsSchema>;

/**
 * Display preferences kept on the server per user, so every device shows the same. Whether this
 * device keeps an offline copy is not part of it: that is a choice per device.
 */
export const PreferencesSchema = z.object({
  theme: z.enum(THEMES),
  accent: z.enum(ACCENTS),
  unit: GlucoseUnitSchema,
  periodHours: z.union(PERIOD_HOURS.map((h) => z.literal(h))),
  thresholds: ThresholdsSchema,
  showTreatments: z.boolean(),
  // Added later: defaults keep documents saved before them valid.
  /** A short-term estimate on the dashboard chart; never for treatment decisions. */
  showPrediction: z.boolean().default(false),
  predictionMinutes: z.union(PREDICTION_MINUTES.map((m) => z.literal(m))).default(60),
  /**
   * The interface language: `auto` follows the browser, otherwise a language code. Not an
   * enum, so a language added to the app needs no server change; the app ignores codes it does
   * not know.
   */
  language: z
    .string()
    .regex(/^(auto|[a-z]{2,3}(-[A-Za-z0-9]{2,8})?)$/)
    .default('auto'),
});
export type PreferencesDto = z.infer<typeof PreferencesSchema>;

/**
 * `preferences` is null until the user saves them for the first time. `revision` increases
 * with every save, so a client can ignore an update older than what it already has.
 */
export const PreferencesResponseSchema = z.object({
  preferences: PreferencesSchema.nullable(),
  revision: z.number().int().nonnegative(),
  updatedAt: z.iso.datetime().nullable(),
});
export type PreferencesResponse = z.infer<typeof PreferencesResponseSchema>;

/**
 * What is stored, for the curious (GET /api/v1/storage): the stored copy of the active
 * connection's readings, in counts and sizes (`readings` is null without a connection).
 */
export const StorageStatsResponseSchema = z.object({
  readings: z
    .object({
      connectionName: z.string(),
      /** Stored readings. */
      count: z.number().int().nonnegative(),
      /** Stored UTC days (one encrypted row each). */
      days: z.number().int().nonnegative(),
      oldest: z.iso.datetime().nullable(),
      newest: z.iso.datetime().nullable(),
      /** Everything Nightscout had in this period is stored. */
      completeFrom: z.iso.datetime().nullable(),
      completeTo: z.iso.datetime().nullable(),
      /** Size of the readings as JSON, before compression and encryption. */
      rawBytes: z.number().int().nonnegative(),
      /** Size of the compressed and encrypted rows (ciphertext, IV and tag). */
      storedBytes: z.number().int().nonnegative(),
      /** Median time between consecutive readings, seconds; null with fewer than 2. */
      intervalSeconds: z.number().nonnegative().nullable(),
      /** Readings are kept this many days. */
      retentionDays: z.number().int().positive(),
      importing: z.boolean(),
    })
    .nullable(),
});
export type StorageStatsResponse = z.infer<typeof StorageStatsResponseSchema>;
