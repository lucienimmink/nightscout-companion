# Progress and status (MVP)

Status as of 2026-12-09. Scope: [plan.md](../plan.md), work packages WP1–WP7.

## Work packages

### WP1: Skeleton and quality gates ✅

pnpm workspace with three packages: `apps/server` (Fastify 5), `apps/web` (Lit 3 + Vite 8) and
`packages/contracts` (Zod 4). TypeScript 6 runs in strict mode with `noUncheckedIndexedAccess`.
ESLint 10 (with typescript-eslint and the Lit plugin), Prettier and Vitest are set up. Node 26 LTS
is pinned in `.nvmrc`, `engines` and the Dockerfile. CI (`.github/workflows/ci.yml`) runs lint,
typecheck, tests, build, `pnpm audit`, Playwright and a Docker smoke test. Dependabot is
configured.

### WP2: Persistent configuration and secure setup ✅

- SQLite (`node:sqlite`, WAL) with versioned migrations.
- Tables for users, sessions, connections (`id, name, baseUrl, authType, secretRef, enabled, active, createdAt, updatedAt`)
  and secrets. A unique index enforces a single active connection.
- Secrets are stored with AES-256-GCM. The key lives outside the database, and keys can be
  rotated.
- The first admin is created with a one-time setup token. Passwords are hashed with scrypt.
- Sessions are server-side, bound to an HttpOnly + SameSite=Strict cookie. Mutations require
  CSRF and same-origin checks, and login is rate limited.
- The UI covers setup, login, the connection form with a test step, and managing connections
  (edit, test, activate, delete).

### WP3: Nightscout adapter ✅

- The API was verified against the cgm-remote-monitor 15.0.9 source (see
  [nightscout-api.md](nightscout-api.md)).
- The HTTP client has SSRF protection, including a connect-time IP check, and refuses redirects.
  It enforces timeouts and a size cap.
- Entries are normalised: validation, deduplication, sorting, and a delta only across 4–6 minute
  gaps.
- Tested with fixtures and a mock server: empty, slow, invalid-JSON, wrong-shape, 401, 429, 500
  and redirect responses.

### WP4: Synchronisation and SSE ✅

- A single poll loop runs for the active connection: the initial 24-hour load, then incremental
  polls.
- Readings are held in a bounded cache, and errors trigger exponential backoff with jitter.
- Data is marked stale when the latest reading is too old.
- The SSE broadcaster sends a snapshot on connect, then heartbeats. Events carry ids.
- Switching connections clears the cache and sends `resync.required` to clients.
- Logging out closes that session's streams.
- Shutdown is graceful: streams close first, then in-flight upstream requests are aborted.
- The frontend opens exactly one `EventSource`, with a watchdog and offline/visibility handling.

### WP5: Dashboard and history ✅

The dashboard is responsive: two columns on desktop, and on mobile a single column with a bottom
view switcher. Styling is libadwaita-like:

- light, dark or system theme
- 4 accent colours (blue, teal, purple, slate); none resemble the glucose range colours
- a choice of unit
- configurable range limits

The current value shows a trend arrow, a 5-minute delta, its age, and a range label (text +
symbol + colour). When data is stale, the value is struck through with a warning, and "In
range" is never shown.

The chart is drawn in SVG. It is keyboard-operable and has a table view. Users can pick a 3, 6,
12 or 24 hour window. The history page has a date picker, a 1, 3, 7 or 14 day range, and
earlier/later navigation. Loading, empty, error, offline and stale states are all covered.

### WP6: Containerisation and documentation ✅

- The Dockerfile is multi-stage on Alpine. The container runs as non-root (uid 1000) with a
  healthcheck, and works with a read-only root filesystem and `cap_drop: ALL`.
- `compose.yaml` covers the volume, the encryption key as a Docker secret, and an optional
  external network.
- The README covers installation, reverse proxy (nginx, Caddy, Synology), backup and restore,
  updates, key rotation and troubleshooting. `.env.example` is included.

### WP7: Verification and hardening ✅

See the test results below. The following were tested:

- SSRF (literals, DNS rebinding, schemes, credentials in URLs, redirects)
- auth and CSRF
- rate limiting
- that secrets don't appear in responses, the database or logs
- reconnect, stale data, timezones and future timestamps
- wrong credentials and upstream downtime

All test fixtures are synthetic.

### Follow-up: steps 2, 3, 4 and 6 ✅

- **Password change and reset (2):** `POST /api/v1/session/password` (current password required;
  other sessions end) with a form in _Settings → Account_. Reset with the CLI
  `node server/dist/cli.js reset-password <user>` (also `list-users`).
- **Treatments overlay (3):** read-only carbs and insulin from Nightscout (other events such as temp basals are left out), normalised and
  validated, refreshed at most once a minute, pushed via `treatments.updated`. Shown as markers
  with amounts in the dashboard and history charts, in the tooltip and in the table view. Can be turned
  off. Missing permission is a notice, not a sync error.
- **Statistics (4):** on the dashboard, a donut with time in range for the selected 3–24 h
  period, below the current value. On the history page, a Time in Range card (stacked bar plus a list), with
  average, SD, CV, min/max, count and data coverage. A warning appears below 70 % coverage, and
  the formulas are shown in the UI.
- **PWA (6):** manifest, icons (including maskable), and a service worker (vite-plugin-pwa /
  Workbox) that caches only the
  app shell. When the server can't be reached, the last dashboard saved on the device is shown
  with its save time and age.

### Follow-up: widgets

- **Device tokens:** per device, created and revoked under _Settings → Widgets and devices_,
  shown once, stored as a SHA-256 hash. They open only `GET /api/v1/widget` (current value,
  ready-to-show text), by header or `?token=`; the token is redacted from server logs.
- **Pop out:** a small always-on-top window with the current value (Document Picture-in-Picture,
  desktop Chromium), using the normal session and live updates.
- **Cinnamon desklet** in [clients/cinnamon-desklet](../clients/cinnamon-desklet/README.md). Not
  tested on a real Linux Mint device yet.

### Follow-up: passkeys

- Sign in with a passkey (WebAuthn, via SimpleWebAuthn) next to the password, which keeps
  working. Passkeys are added and removed under _Settings → Passkeys_; resident key and user
  verification are required, challenges are single-use and expire after 5 minutes.
- Tested end to end with Chromium's virtual authenticator; not yet with a real phone or
  security key.

## Test results

| Suite                                       | Result                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `packages/contracts` (unit conversion)      | 4 / 4 passed                                                             |
| `apps/server` (unit + integration)          | 110 / 110 passed                                                         |
| `apps/web` (unit)                           | 22 / 22 passed                                                           |
| Playwright E2E (Chromium, production build) | 15 / 15 passed                                                           |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | clean                                                                    |
| `pnpm audit --prod`                         | no known vulnerabilities                                                 |
| Docker image                                | builds; healthy; settings survive container replacement; stops in ~0.5 s |

The E2E suite runs against the real server build and a mock Nightscout. It covers:

- first-run setup, including a wrong setup token
- connection test and save
- an SSRF block shown in the UI
- SSE delivering the same reading to two browsers
- preferences: unit, theme and period
- keyboard chart exploration and the table view
- history, including the statistics card and its explanation
- treatments in the chart and table, and the preference to hide them
- upstream failure and automatic recovery
- stale data
- browser offline and recovery
- a reload without network, served by the service worker, showing the saved copy with its age
- password change (wrong current password, other sessions signed out)
- mobile layout
- logout, which also removes the offline copy

The test also fails on any CSP violation or console error.

E2E stability: the first test failed once in three full runs, and the failure did not
reproduce in later runs. If it recurs, inspect the Playwright trace.

## Known limitations and open risks

1. **Live Nightscout check is manual.** The auth headers (an access token sent in the
   `api-secret` header, and the API secret sent as a SHA-1 hash) were confirmed by hand against
   a running instance. No automated test runs against a real Nightscout; see
   [nightscout-api.md](nightscout-api.md).
2. **One user (admin).** There is no UI for extra or viewer accounts.
3. **Display preferences are per browser** (`localStorage`). They are not synced between devices.
4. **History is capped at 15 days per request and 10,000 readings.** When the cap is hit, the UI
   says so (`truncated`).
5. **No push source.** The server polls Nightscout. Nightscout's socket.io or the v3 API could
   push changes instead, which would mean fewer requests and faster updates.
6. **Session store and rate limiter are in-process.** That is fine for a single container. Running
   several replicas would need shared state.
7. **Not a medical device.** No alarms. The existing systems remain primary.
8. **Treatments filter not verified live:** the `find[created_at]` filter is assumed to compare
   ISO strings (see [nightscout-api.md](nightscout-api.md)). We filter again by time ourselves.
9. **Offline copy is per browser and in `localStorage`.** Anyone with access to that browser
   profile can read it until sign-out. It can be turned off in Settings.

## Suggested next steps

1. ~~Run an integration test against a real Nightscout 15.x instance for `access-token` and
   `api-secret`~~ (done, checked by hand against a live instance).
2. ~~Password change and admin reset~~ (done).
3. ~~Read-only treatments overlay~~ (done).
4. ~~Time in Range and simple statistics~~ (done).
5. Consider a push source (Nightscout socket.io or v3 `lastModified` polling) to replace polling.
6. ~~PWA shell with explicit age of cached data~~ (done).
7. Extra (viewer) accounts managed from the UI.
