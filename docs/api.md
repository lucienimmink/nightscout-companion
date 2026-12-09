# Companion API (v1)

The contracts are defined once, as Zod schemas, in [`packages/contracts`](../packages/contracts/src).
The server validates every request **and** every response against them. When you're logged in,
the OpenAPI 3.1 document is served at `GET /api/v1/openapi.json`.

## Conventions

- Same origin only; there is no CORS. All responses have `Cache-Control: no-store`.
- Errors: `{ "code": string, "message": string, "details"?: unknown }`. `details` never contains
  secrets. Validation errors use `[{ path, message }]`.
- Auth: the session cookie `nsc_session`. Mutations also need the header `x-csrf-token` (from
  `GET /session`), the admin role, and a same-origin `Origin`.
- Times are ISO 8601 UTC. Glucose values are always in **mg/dL**; unit conversion happens only
  in the UI.

## Endpoints

| Method & path                           | Auth           | Description                                                                    |
| --------------------------------------- | -------------- | ------------------------------------------------------------------------------ |
| `GET /api/v1/health`                    | public         | `{ status: "ok", version }`. No data, no configuration.                        |
| `GET /api/v1/session`                   | public         | `{ authenticated, setupRequired, user, csrfToken }`                            |
| `POST /api/v1/session/setup`            | setup token    | Create the first admin `{ setupToken, username, password }`                    |
| `POST /api/v1/session/login`            | public         | `{ username, password }`, rate limited                                         |
| `POST /api/v1/session/logout`           | session + CSRF | Ends the session and its event streams                                         |
| `POST /api/v1/session/password`         | session + CSRF | `{ currentPassword, newPassword }` → 204. Ends all other sessions of the user  |
| `GET /api/v1/connections`               | session        | `{ connections: Connection[] }`. Never includes secrets                        |
| `POST /api/v1/connections`              | admin          | `{ name, baseUrl, authType, secret?, activate? }`. Activates if none is active |
| `PATCH /api/v1/connections/:id`         | admin          | Partial update; omit `secret` to keep it                                       |
| `DELETE /api/v1/connections/:id`        | admin          | Removes the connection and its encrypted secret                                |
| `POST /api/v1/connections/:id/test`     | admin          | Test the stored configuration                                                  |
| `POST /api/v1/connections/test`         | admin          | Test an unsaved draft `{ baseUrl, authType, secret?, connectionId? }`          |
| `POST /api/v1/connections/:id/activate` | admin          | Make this the single active connection                                         |
| `GET /api/v1/dashboard`                 | session        | `{ connection, snapshot: GlucoseSnapshot, sync: SyncStatus }`                  |
| `GET /api/v1/glucose/current`           | session        | `{ current, latestReadingAt, stale, connectionStatus }`                        |
| `GET /api/v1/glucose/history?from&to`   | session        | Up to 15 days. `{ readings, treatments, truncated, treatmentsError }`          |
| `GET /api/v1/events`                    | session        | Server-Sent Events stream                                                      |

`POST /session/password` answers 403 when the current password is wrong and 400 when the new
password is the same or shorter than 12 characters. The history limit is 15 days so that 14
local days still fit across a daylight saving change. History readings come from the cache when
it covers the range, otherwise from Nightscout (cached 60 s).

`GlucoseSnapshot.treatments` holds read-only treatments for the dashboard window:
`{ id, timestamp, eventType?, carbsGrams?, insulinUnits?, notes? }`. If they can't be fetched,
`SyncStatus.treatmentsError` is set; glucose data is never affected by treatment errors.

`ConnectionTestResult.status` is one of `ok | blocked | unreachable | timeout | unauthorized | invalid_response | upstream_error`.

## Server-Sent Events

`GET /api/v1/events` sends `retry: 5000`, then the events below. Every event has an increasing
`id`. There is no replay: after a reconnect, the client always gets a fresh `snapshot`.

| Event                | Data                                     | When                                                                           |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| `snapshot`           | `DashboardResponse`                      | Immediately on connect                                                         |
| `glucose.updated`    | `{ added: GlucoseReading[], dashboard }` | A poll found new readings                                                      |
| `connection.status`  | `SyncStatus`                             | Sync state or error changed (at most once a minute when nothing else changed)  |
| `treatments.updated` | `{ dashboard }`                          | The treatments in the dashboard window changed (checked at most once a minute) |
| `heartbeat`          | `{ serverTime }`                         | Every 20 s, together with a `: keep-alive` comment                             |
| `resync.required`    | `{ reason }`                             | Active connection changed or the cache was reset: refetch `/dashboard`         |

The browser opens exactly **one** `EventSource` (in `apps/web/src/state/store.ts`). If nothing
arrives for 50 s, it reconnects and reconciles. When the session ends, the server closes the
stream.
