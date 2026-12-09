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
`unfiltered`, `rssi`, `utcOffset`, `sysTime`. Profiles and device status are not used.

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

## Authentication

| Companion setting | Sent as                                  | Notes                                                                                                                                                                       |
| ----------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `none`            | nothing                                  | Works when `AUTH_DEFAULT_ROLES` includes `readable`.                                                                                                                        |
| `access-token`    | header `api-secret: <token>`             | Nightscout checks `doesAccessTokenExist(api_secret)` and treats a match as a token. A raw access token is **not** accepted as `Authorization: Bearer` (that must be a JWT). |
| `api-secret`      | header `api-secret: sha1hex(API_SECRET)` | What the Nightscout UI and uploaders send. Grants admin, so it is not recommended.                                                                                          |

Credentials are never put in the URL (`?token=` or `?secret=`), so they don't end up in proxy or
Nightscout access logs.

## Not yet verified against a live instance

The tests cover these paths against a mock that mirrors the source code. Before relying on them
in production, verify them with an integration test against a real Nightscout 15.x instance:

1. An access token in the `api-secret` header (the code path exists in `lib/authorization`).
2. `api-secret` with the SHA-1 hex digest (the long-standing, documented behaviour of
   `enclave.isApiKey`).
3. The `find[created_at][$gte]` / `[$lte]` filter on treatments with ISO strings. The query
   parsing lives in `lib/server/query.js`, which was not reviewed; we assume a string comparison
   on the stored ISO value. Treatments are also filtered by time on our side, so a looser
   upstream filter only costs bandwidth.
