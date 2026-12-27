# Nightscout API usage

Verified against the official source of
[cgm-remote-monitor](https://github.com/nightscout/cgm-remote-monitor) `master`, version
**15.0.9** (`lib/authorization/index.js`, `lib/api/entries/index.js`, `lib/api/treatments/index.js`,
`lib/api/verifyauth.js`).
Earlier 14.x versions use the same v1 endpoints. The behaviour below is also encoded in the mock
used by the integration tests (`apps/server/test/helpers.ts`).

## Endpoints used (read-only)

| Endpoint                                                                                        | Purpose                                                   |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `GET /api/v1/verifyauth`                                                                        | Connection test: are the credentials good enough to read? |
| `GET /api/v1/entries/sgv.json?count=N&find[date][$gte]=<ms>&find[date][$lte]=<ms>`              | Glucose readings (newest first)                           |
| `GET /api/v1/treatments.json?count=N&find[created_at][$gte]=<iso>&find[created_at][$lte]=<iso>` | Read-only treatments overlay                              |
| `GET /api/v1/devicestatus.json?count=N&find[created_at][$gte]=<iso>`                            | Pump and loop status                                      |

Nothing is ever written to Nightscout.

### `verifyauth`

Always responds HTTP 200, wrapped by `res.sendJSONStatus`:
`{ "status": 200, "message": { "canRead", "canWrite", "isAdmin", "message": "OK"|"UNAUTHORIZED", "rolefound", "permissions" } }`.
We use `message.canRead`. Before 14.x this endpoint returned 404; we then skip the check and rely
on the entries request.

### `entries/sgv.json`

- `count` defaults to 10 on the server. We always pass it: 3,000 for the initial 24-hour load,
  200 for incremental polls, 10,000 for history.
- Responses are sorted newest first. We sort, deduplicate and validate them ourselves.
- If `AUTH_DEFAULT_ROLES` doesn't grant read access and no valid credential is sent, the response
  is HTTP 401.

Fields used:

| Field                                    | Use                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| `_id`                                    | Stable id (falls back to the timestamp)                                                    |
| `type`                                   | Must be `sgv` (or absent)                                                                  |
| `sgv`                                    | mg/dL. Valid range 39–600; below 39 is a sensor error code                                 |
| `date` (epoch ms), `mills`, `dateString` | Timestamp, in this order of preference                                                     |
| `direction`                              | Only the 7 real trend values; `NONE`, `NOT COMPUTABLE` and `RATE OUT OF RANGE` are dropped |
| `device`                                 | Shown as the source (may be obscured by Nightscout)                                        |

Ignored: `delta` (we compute our own, only over a 4–6 minute gap), `noise`, `filtered`,
`unfiltered`, `rssi`, `utcOffset`, `sysTime`.

### `treatments.json`

- Requires the permission `api:treatments:read` (included in the `readable` role). Without it
  the response is 401; the companion then shows "Treatments are not shown" and keeps syncing
  glucose normally.
- `created_at` is stored as an ISO 8601 string. The server defaults `count` to 1000 when a
  `find` is given; we pass 1000. Results are newest first.
- Refreshed after a successful glucose poll, at most once a minute, for the dashboard window;
  fetched on demand for history.

Fields used:

| Field                 | Use                                                                    |
| --------------------- | ---------------------------------------------------------------------- |
| `_id`                 | Stable id (falls back to the timestamp)                                |
| `created_at`, `mills` | Timestamp, in this order of preference; more than 5 min ahead: dropped |
| `eventType`           | Shown as text (max 60 characters)                                      |
| `carbs`               | Grams; only 0 < value ≤ 500 is shown                                   |
| `insulin`             | Units; only 0 < value ≤ 100 is shown                                   |
| `notes`               | Shown as plain text, whitespace collapsed (max 280 characters)         |

Only entries with a plausible carbs or insulin amount are kept; temp basals, notes-only
entries, site changes and other events are dropped. `eventType` and `notes` of kept entries
are shown in the tooltip and table. Other fields (profiles, `enteredBy`, …) are ignored.

### `devicestatus.json`

- Requires `api:devicestatus:read` (included in the `readable` role). Without it the companion
  says that the pump status is not shown, and keeps syncing glucose normally.
- The newest 10 documents of the last 48 hours, at most once a minute after a glucose poll.
  Not stored. The parsing is in `apps/server/src/nightscout/pump.ts`.
- Uploaders use different shapes, and several may write to one site. Each part (pump, IOB, COB)
  comes from the newest document that has it, and keeps its own time.

| Part        | Fields                                                                                  |
| ----------- | --------------------------------------------------------------------------------------- |
| IOB         | `loop.iob.iob`, `openaps.iob.iob`; without a loop `pump.iob.iob` or `pump.iob.bolusiob` |
| COB         | `loop.cob.cob`, `openaps.suggested.COB`, `openaps.enacted.COB`                          |
| Reservoir   | `pump.reservoir`; `pump.reservoir_display_override` such as `50+U` is shown as "50+"    |
| Battery     | `pump.battery.percent`, else `pump.battery.voltage`                                     |
| Suspended   | `pump.suspended`, `pump.status.suspended`, `pump.status.status`                         |
| Latest data | `pump.clock` or `pump.status.timestamp` when they have a UTC offset, else `created_at`  |

IOB, COB and "suspended" are hidden after 30 minutes; other values show their age after 15
minutes and disappear after 48 hours. The ages come from the newest
`Site Change` and `Insulin Change` (last 14 days) and `Sensor Change` or `Sensor Start` (last 16
days, unless a `Sensor Stop` followed), looked up every 5 minutes. Older ones are left out:
newer changes were then probably not registered. Sensors worn for longer (Eversense) therefore
show no age.

tconnectsync (Tandem pumps) sends treatments and, with its `DEVICE_STATUS` feature, the newest
battery status at each sync that has new pump data. That status and the newest treatment are requested by their `device` and
`enteredBy`, `Pump (tconnectsync)`.

The time left on the battery is an estimate (`apps/server/src/nightscout/battery.ts`): the newest
percentage divided by the average use per hour in the last 7 days. Rises of more than 2 points
(charging, a new battery) and gaps of more than 12 hours are left out, and at least 12 hours and
5 points of use are needed. The percentages are kept in memory; after a start, the last document
of every 6 hours (`count=1`, same `device`) is looked up, 4 requests a minute, 28 in total. Pumps
that only report a voltage get no estimate.

The field names follow the known uploader formats and are tested against
synthetic documents only, not against a live pump.

## Authentication

| Companion setting | Sent as                                  | Notes                                                                                                                                                                       |
| ----------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `none`            | nothing                                  | Works when `AUTH_DEFAULT_ROLES` includes `readable`.                                                                                                                        |
| `access-token`    | header `api-secret: <token>`             | Nightscout checks `doesAccessTokenExist(api_secret)` and treats a match as a token. A raw access token is **not** accepted as `Authorization: Bearer` (that must be a JWT). |
| `api-secret`      | header `api-secret: sha1hex(API_SECRET)` | What the Nightscout UI and uploaders send. Grants admin, so it is not recommended.                                                                                          |

Credentials are never put in the URL (`?token=` or `?secret=`), so they don't end up in proxy or
Nightscout access logs.

## Verification against a live instance

Both auth methods were checked by hand against a running Nightscout 15.x instance:

1. An access token in the `api-secret` header (the code path exists in `lib/authorization`).
2. `api-secret` with the SHA-1 hex digest (the long-standing, documented behaviour of
   `enclave.isApiKey`).

Still not verified live (the tests cover it against a mock that mirrors the source code):

- The `find[created_at][$gte]` / `[$lte]` filter on treatments with ISO strings. The query
  parsing lives in `lib/server/query.js`, which was not reviewed; we assume a string comparison
  on the stored ISO value. Treatments are also filtered by time on our side, so a looser
  upstream filter only costs bandwidth.
