import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as c from '@nsc/contracts';
import { requireSession } from '../http-helpers.ts';
import { APP_VERSION } from '../version.ts';

const schema = (s: z.ZodType) => z.toJSONSchema(s, { io: 'output', unrepresentable: 'any' });
const json = (s: z.ZodType) => ({ content: { 'application/json': { schema: schema(s) } } });
const err = { description: 'Error', ...json(c.ErrorResponseSchema) };

function op(summary: string, res: z.ZodType | null, extra: Record<string, unknown> = {}) {
  return {
    summary,
    responses: {
      [res ? '200' : '204']: res
        ? { description: 'OK', ...json(res) }
        : { description: 'No content' },
      default: err,
    },
    ...extra,
  };
}
const body = (s: z.ZodType) => ({ requestBody: { required: true, ...json(s) } });
const mutation = { security: [{ session: [], csrf: [] }] };

export function buildOpenApi() {
  return {
    openapi: '3.1.0',
    info: { title: 'Nightscout Companion API', version: APP_VERSION },
    components: {
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'nsc_session' },
        csrf: { type: 'apiKey', in: 'header', name: c.CSRF_HEADER },
        deviceToken: { type: 'http', scheme: 'bearer' },
        deviceTokenQuery: { type: 'apiKey', in: 'query', name: 'token' },
      },
    },
    security: [{ session: [] }],
    paths: {
      '/api/v1/health': { get: op('Liveness (public)', c.HealthResponseSchema, { security: [] }) },
      '/api/v1/session': {
        get: op('Current session (public)', c.SessionResponseSchema, { security: [] }),
      },
      '/api/v1/session/setup': {
        post: op('Create first administrator', c.SessionResponseSchema, {
          security: [],
          ...body(c.SetupRequestSchema),
        }),
      },
      '/api/v1/session/login': {
        post: op('Log in', c.SessionResponseSchema, {
          security: [],
          ...body(c.LoginRequestSchema),
        }),
      },
      '/api/v1/session/passkey/options': {
        post: op('Passkey sign-in options (WebAuthn); sets a challenge cookie', null, {
          security: [],
        }),
      },
      '/api/v1/session/passkey': {
        post: op('Sign in with a passkey', c.SessionResponseSchema, {
          security: [],
          ...body(c.PasskeyLoginRequestSchema),
        }),
      },
      '/api/v1/passkeys': {
        get: op('List own passkeys', c.PasskeyListResponseSchema),
        post: op('Register a passkey', c.PasskeySchema, {
          ...mutation,
          ...body(c.RegisterPasskeyRequestSchema),
        }),
      },
      '/api/v1/passkeys/options': {
        post: op('Passkey registration options (WebAuthn)', null, mutation),
      },
      '/api/v1/passkeys/{id}': { delete: op('Remove a passkey', null, mutation) },
      '/api/v1/session/logout': { post: op('Log out', null, mutation) },
      '/api/v1/session/password': {
        post: op('Change own password; ends other sessions', null, {
          ...mutation,
          ...body(c.ChangePasswordRequestSchema),
        }),
      },
      '/api/v1/connections': {
        get: op('List connections (secrets never included)', c.ConnectionListResponseSchema),
        post: op('Create connection', c.ConnectionSchema, {
          ...mutation,
          ...body(c.CreateConnectionRequestSchema),
        }),
      },
      '/api/v1/connections/test': {
        post: op('Test an unsaved configuration', c.ConnectionTestResultSchema, {
          ...mutation,
          ...body(c.TestDraftRequestSchema),
        }),
      },
      '/api/v1/connections/{id}': {
        patch: op('Update connection', c.ConnectionSchema, {
          ...mutation,
          ...body(c.UpdateConnectionRequestSchema),
        }),
        delete: op('Delete connection', null, mutation),
      },
      '/api/v1/connections/{id}/test': {
        post: op('Test stored connection', c.ConnectionTestResultSchema, mutation),
      },
      '/api/v1/connections/{id}/activate': {
        post: op('Make connection active', c.ConnectionSchema, mutation),
      },
      '/api/v1/dashboard': { get: op('Dashboard snapshot', c.DashboardResponseSchema) },
      '/api/v1/glucose/current': { get: op('Current reading', c.GlucoseCurrentResponseSchema) },
      '/api/v1/glucose/history': {
        get: op('Readings and treatments in a range (max 15 days)', c.HistoryResponseSchema, {
          parameters: [
            {
              name: 'from',
              in: 'query',
              required: true,
              schema: { type: 'string', format: 'date-time' },
            },
            {
              name: 'to',
              in: 'query',
              required: true,
              schema: { type: 'string', format: 'date-time' },
            },
          ],
        }),
      },
      '/api/v1/storage': {
        get: op(
          'Counts and sizes of the stored readings (no data itself)',
          c.StorageStatsResponseSchema,
        ),
      },
      '/api/v1/glucose/series': {
        get: op(
          'Stored values and treatments in a range (max 92 days), for statistics and the daily pattern',
          c.SeriesResponseSchema,
          {
            parameters: [
              {
                name: 'from',
                in: 'query',
                required: true,
                schema: { type: 'string', format: 'date-time' },
              },
              {
                name: 'to',
                in: 'query',
                required: true,
                schema: { type: 'string', format: 'date-time' },
              },
            ],
          },
        ),
      },
      '/api/v1/users': {
        get: op('List users (admin)', c.UserListResponseSchema),
        post: op('Create a user (admin)', c.UserSchema, {
          ...mutation,
          ...body(c.CreateUserRequestSchema),
        }),
      },
      '/api/v1/users/{id}': {
        patch: op(
          'Change username, role or password of a user (admin); a new password signs them out',
          c.UserSchema,
          { ...mutation, ...body(c.UpdateUserRequestSchema) },
        ),
        delete: op('Delete a user (admin); not yourself, not the last admin', null, mutation),
      },
      '/api/v1/preferences': {
        get: op('Own display preferences (null until first saved)', c.PreferencesResponseSchema),
        put: op('Replace own display preferences', c.PreferencesResponseSchema, {
          ...mutation,
          ...body(c.PreferencesSchema),
        }),
      },
      '/api/v1/device-tokens': {
        get: op('List own device tokens (tokens never included)', c.DeviceTokenListResponseSchema),
        post: op(
          'Create a device token; the token is only returned here',
          c.CreateDeviceTokenResponseSchema,
          {
            ...mutation,
            ...body(c.CreateDeviceTokenRequestSchema),
          },
        ),
      },
      '/api/v1/device-tokens/{id}': { delete: op('Revoke a device token', null, mutation) },
      '/api/v1/widget': {
        get: op('Current value for widgets (device token only)', c.WidgetResponseSchema, {
          security: [{ deviceToken: [] }, { deviceTokenQuery: [] }],
          parameters: [
            {
              name: 'unit',
              in: 'query',
              required: false,
              schema: { type: 'string', enum: ['mmol/L', 'mg/dL'], default: 'mmol/L' },
            },
          ],
        }),
      },
      '/api/v1/events': {
        get: {
          summary:
            'Server-Sent Events: snapshot, glucose.updated, treatments.updated, pump.updated, preferences.updated, connection.status, heartbeat, resync.required',
          responses: { '200': { description: 'text/event-stream' }, default: err },
        },
      },
    },
  };
}

export async function openApiRoutes(app: FastifyInstance) {
  const doc = buildOpenApi();
  app.get('/api/v1/openapi.json', async (req) => {
    requireSession(req);
    return doc;
  });
}
