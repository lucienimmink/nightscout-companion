# Companion API (v1)

The contracts are defined once, as Zod schemas, in [`packages/contracts`](../packages/contracts/src).
The server validates every request **and** every response against them. When you're logged in,
the OpenAPI 3.1 document is served at `GET /api/v1/openapi.json`.

## Conventions

- Same origin only; there is no CORS. All responses have `Cache-Control: no-store`.
- Errors: `{ "code": string, "message": string, "details"?: unknown }`. `details` never contains
  secrets. Validation errors use `[{ path, message }]`.
- Auth: the session cookie `nsc_session`. Mutations also need the header `x-csrf-token` (from
  `GET /session`) and a same-origin `Origin`. Endpoints marked _admin_ also need the `admin`
  role; `viewer` users get 403 there.
- Times are ISO 8601 UTC. Glucose values are always in **mg/dL**; unit conversion happens only
  in the UI.

## Endpoints

| Method & path                           | Auth           | Description                                                                                                    |
| --------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/health`                    | public         | `{ status: "ok", version }`. No data, no configuration.                                                        |
| `GET /api/v1/session`                   | public         | `{ authenticated, setupRequired, user, csrfToken }`                                                            |
| `POST /api/v1/session/setup`            | setup token    | Create the first admin `{ setupToken, username, password }`                                                    |
| `POST /api/v1/session/login`            | public         | `{ username, password }`, rate limited                                                                         |
| `POST /api/v1/session/passkey/options`  | public         | WebAuthn sign-in options; sets a 5-minute `nsc_webauthn` challenge cookie                                      |
| `POST /api/v1/session/passkey`          | challenge      | `{ response }` (WebAuthn assertion) → `SessionResponse`, rate limited                                          |
| `POST /api/v1/session/logout`           | session + CSRF | Ends the session and its event streams                                                                         |
| `POST /api/v1/session/password`         | session + CSRF | `{ currentPassword, newPassword }` → 204. Ends all other sessions of the user                                  |
| `GET /api/v1/connections`               | session        | `{ connections: Connection[] }`. Never includes secrets                                                        |
| `POST /api/v1/connections`              | admin          | `{ name, baseUrl, authType, secret?, activate? }`. Activates if none is active                                 |
| `PATCH /api/v1/connections/:id`         | admin          | Partial update; omit `secret` to keep it                                                                       |
| `DELETE /api/v1/connections/:id`        | admin          | Removes the connection and its encrypted secret                                                                |
| `POST /api/v1/connections/:id/test`     | session + CSRF | Test the stored configuration (also for viewers; 20 a minute per IP address)                                   |
| `POST /api/v1/connections/test`         | admin          | Test an unsaved draft `{ baseUrl, authType, secret?, connectionId? }`                                          |
| `POST /api/v1/connections/:id/activate` | admin          | Make this the single active connection                                                                         |
| `GET /api/v1/dashboard`                 | session        | `{ connection, snapshot: GlucoseSnapshot, sync: SyncStatus }`                                                  |
| `GET /api/v1/glucose/current`           | session        | `{ current, latestReadingAt, stale, connectionStatus }`                                                        |
| `GET /api/v1/glucose/history?from&to`   | session        | Up to 15 days. `{ readings, treatments, truncated, treatmentsError, basalUnits, basalError }`                  |
| `GET /api/v1/glucose/series?from&to`    | session        | Up to 92 days. `{ times, values, storedFrom, importing, treatments, treatmentsError, basalUnits, basalError }` |
| `GET /api/v1/events`                    | session        | Server-Sent Events stream                                                                                      |
| `GET /api/v1/passkeys`                  | session        | `{ passkeys: Passkey[] }` of the own user                                                                      |
| `POST /api/v1/passkeys/options`         | session + CSRF | WebAuthn registration options (resident key and user verification required)                                    |
| `POST /api/v1/passkeys`                 | session + CSRF | `{ name, response }` (WebAuthn attestation) → `Passkey`                                                        |
| `DELETE /api/v1/passkeys/:id`           | session + CSRF | Removes the passkey → 204                                                                                      |
| `GET /api/v1/users`                     | admin          | `{ users: User[] }` (`{ id, username, role, createdAt, updatedAt }`)                                           |
| `POST /api/v1/users`                    | admin          | `{ username, password, role }` → `User`; 409 if the name is taken                                              |
| `PATCH /api/v1/users/:id`               | admin          | `{ username?, role?, password? }` → `User`; a new password ends their sessions                                 |
| `DELETE /api/v1/users/:id`              | admin          | Deletes the user and their sessions, passkeys, tokens and preferences → 204                                    |
| `GET /api/v1/preferences`               | session        | `{ preferences, revision, updatedAt }`; `preferences` is null until first saved                                |
| `PUT /api/v1/preferences`               | session + CSRF | Replace own `Preferences` → `{ preferences, revision, updatedAt }`                                             |
| `GET /api/v1/device-tokens`             | session        | `{ tokens: DeviceToken[] }` of the own user. Never includes the token                                          |
| `POST /api/v1/device-tokens`            | admin          | `{ name }` → `DeviceToken & { token }`. The only time the token is returned                                    |
| `DELETE /api/v1/device-tokens/:id`      | session + CSRF | Revokes the token → 204                                                                                        |
| `GET /api/v1/widget?unit`               | device token   | Current value for widgets, see below. A session does not open it                                               |

`POST /session/password` answers 403 when the current password is wrong and 400 when the new
password is the same or shorter than 12 characters. The history limit is 15 days so that 14
local days still fit across a daylight saving change. History readings come from the stored
readings when they cover the range, otherwise from Nightscout (cached 60 s).

`/glucose/series` is for statistics over long periods (90 local days fit in its 92). It never
asks Nightscout for readings: `times` (seconds since the epoch, ascending) and `values` (mg/dL)
are the stored readings in the range, as two parallel arrays to keep 90 days small.
`treatments` and `treatmentsError` are as in `/glucose/history`, fetched from Nightscout and
cached per range for a minute (treatments are not stored). `storedFrom` is where the
stored readings start (null when nothing is stored yet): before it nothing is known, after it a
gap is a real gap in the Nightscout data. `importing` is true while older history is still being
imported.

`basalUnits` (both endpoints) is the basal insulin delivered from `from` to `to` or now,
whichever is earlier, in units, worked out from the Nightscout profile, profile switches and
temp basals (see "Statistics" in [decisions.md](decisions.md)). It is null with `basalError`
null when there is no pump basal (no temp basals and a scheduled rate of zero, as with
injections), and null with `basalError` set when it could not be worked out (e.g. no permission).
Cached per range for a minute; never stored.

`GlucoseSnapshot.treatments` holds read-only treatments for the dashboard window:
`{ id, timestamp, eventType?, carbsGrams?, insulinUnits?, notes? }`. If they can't be fetched,
`SyncStatus.treatmentsError` is set; glucose data is never affected by treatment errors.

User rules: there is always at least one administrator (409 `last_admin`). Administrators
cannot delete themselves (400 `own_account`), change their own role (400 `own_role`) or set
their own password here (400 `own_password`; use `POST /session/password`). After a role or
name change, that user's open streams get `resync.required` with reason `session_changed`, so
their app reloads the session.

`Preferences` is
`{ theme, accent, unit, periodHours, thresholds, showTreatments, showPrediction, predictionMinutes, language }`:
`theme` is `system | light | dark`, `accent` is `blue | teal | purple | slate`, `periodHours` is
`3 | 6 | 12 | 24`, `thresholds` is `{ urgentLow, low, high, urgentHigh }` in whole mg/dL
between 39 and 400, each higher than the one before, and `predictionMinutes` is
`30 | 60 | 90 | 120`. `language` is `auto` (follow the browser) or a language tag such as `nl` or
`pt-BR`; the server accepts any well-formed tag, so a new translation needs no server change.
`showPrediction` (default false), `predictionMinutes` (default 60) and `language` (default
`auto`) may be left out; preferences saved before they existed read with those defaults. Unknown fields are dropped. Any signed-in
user (not only an admin) may save their own preferences.

### Widget endpoint

`GET /api/v1/widget` is the only endpoint a device token opens. Send the token as
`Authorization: Bearer nscd_…`; tools that cannot send headers may use `?token=nscd_…`
(the server never logs it, but a reverse proxy may). `unit` is `mmol/L` (default) or `mg/dL`.
Rate limit: 120 requests per minute.

```json
{
  "status": "ok",
  "text": "8.1 →",
  "unit": "mmol/L",
  "value": "8.1",
  "valueMgDl": 146,
  "direction": "Flat",
  "arrow": "→",
  "delta": "+0.2",
  "timestamp": "2026-12-09T15:02:00.000Z",
  "ageMinutes": 3,
  "connectionStatus": "connected"
}
```

`status` is `ok`, `stale` (`text` is `"⚠ 8.1"`; `arrow` and `delta` are null) or `no_data`
(`text` is `"—"`). The widget endpoint does not apply the user's range limits: the widget decides
its own colours from `valueMgDl`.

`ConnectionTestResult.status` is one of `ok | blocked | unreachable | timeout | unauthorized | invalid_response | upstream_error`.

## Server-Sent Events

`GET /api/v1/events` sends `retry: 5000`, then the events below. Every event has an increasing
`id`. There is no replay: after a reconnect, the client always gets a fresh `snapshot`.

| Event                 | Data                                     | When                                                                           |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| `snapshot`            | `DashboardResponse`                      | Immediately on connect                                                         |
| `glucose.updated`     | `{ added: GlucoseReading[], dashboard }` | A poll found new readings                                                      |
| `connection.status`   | `SyncStatus`                             | Sync state or error changed (at most once a minute when nothing else changed)  |
| `treatments.updated`  | `{ dashboard }`                          | The treatments in the dashboard window changed (checked at most once a minute) |
| `heartbeat`           | `{ serverTime }`                         | Every 20 s, together with a `: keep-alive` comment                             |
| `preferences.updated` | `PreferencesResponse`                    | The user saved preferences (sent only to that user's streams)                  |
| `resync.required`     | `{ reason }`                             | Active connection changed or the cache was reset: refetch `/dashboard`         |

The browser opens exactly **one** `EventSource` (in `apps/web/src/state/store.ts`). If nothing
arrives for 50 s, it reconnects and reconciles. When the session ends, the server closes the
stream.
