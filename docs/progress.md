# Progress and status

Status as of 2026-12-11 (version 0.1.3). Scope: [plan.md](../plan.md), work packages WP1–WP7,
followed by the follow-ups listed below.

## Summary

The MVP (WP1–WP7) is done, and so are these follow-ups: password change and reset, treatments,
statistics, the PWA with an offline copy, widgets (device tokens, pop-out window, Cinnamon
desklet), passkeys, display preferences saved to the account, user management, quieter
logging, insights over up to 90 days (GMI and a daily pattern) from an encrypted copy of the
readings on the server, and basal per day from the Nightscout profile and temp basals. All tests, lint, typecheck and `pnpm audit` pass. The main open items are
in [Known limitations and open risks](#known-limitations-and-open-risks); options for later
versions are in [Options for future versions](#options-for-future-versions).

## Work packages

### WP1: Skeleton and quality gates ✅

pnpm workspace with three packages: `apps/server` (Fastify 5), `apps/web` (Lit 3 + Vite 8) and
`packages/contracts` (Zod 4). TypeScript 6 runs in strict mode with `noUncheckedIndexedAccess`.
ESLint 10 (with typescript-eslint and the Lit plugin), Prettier and Vitest are set up. Node 26 LTS
is pinned in `.nvmrc`, `engines` and the Dockerfile. CI (`.github/workflows/ci.yml`) runs lint,
typecheck, tests, build, `pnpm audit`, Playwright and a Docker smoke test. Renovate
(`renovate.json`) keeps dependencies up to date, including the Node and pnpm versions in the
Dockerfile.

### WP2: Persistent configuration and secure setup ✅

- SQLite (`node:sqlite`, WAL) with versioned migrations.
- Tables for users, sessions, connections
  (`id, name, baseUrl, authType, secretRef, enabled, active, createdAt, updatedAt`) and secrets.
  A unique index enforces a single active connection.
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
- `scripts/docker.mjs` (`pnpm docker:build|push|up|down|logs`) builds for `linux/amd64` and
  `linux/arm64`, and works with Docker or Podman.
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

## Follow-ups

### Password change and reset ✅

`POST /api/v1/session/password` (current password required; other sessions end) with a form in
_Settings → Account_. Reset with the CLI `node server/dist/cli.js reset-password <user>` (also
`list-users`).

### Treatments overlay ✅

Read-only carbs and insulin from Nightscout (other events such as temp basals are left out),
normalised and validated, refreshed at most once a minute, pushed via `treatments.updated`.
Shown as markers with amounts in the dashboard and history charts, in the tooltip and in the
table view. Can be turned off. Missing permission is a notice, not a sync error.

### Statistics ✅

- **Dashboard:** a donut with time in range for the selected 3–24 h period, below the current
  value, with the average for that period.
- **History:** a Time in Range card (stacked bar plus a list), with average, SD, CV, min/max,
  count and data coverage. A warning appears below 70 % coverage, and the formulas are shown in
  the UI.

### PWA ✅

Manifest, icons (including maskable), and a service worker (vite-plugin-pwa / Workbox) that
caches only the app shell. When the server can't be reached, the last dashboard saved on the
device is shown with its save time and age. In an installed app, the window title shows the
current value.

### Widgets ✅

See [widgets.md](widgets.md).

- **Device tokens:** per device, created and revoked under _Settings → Widgets and devices_,
  shown once, stored as a SHA-256 hash. They open only `GET /api/v1/widget` (current value,
  ready-to-show text), by header or `?token=`; the token is redacted from server logs.
- **Pop out:** a small always-on-top window with the current value (Document Picture-in-Picture,
  desktop Chromium), using the normal session and live updates.
- **Cinnamon desklet** in [clients/cinnamon-desklet](../clients/cinnamon-desklet/README.md),
  with its own icon and configurable range limits for the colours. Tested on a real device.

### Passkeys ✅

- Sign in with a passkey (WebAuthn, via SimpleWebAuthn) next to the password, which keeps
  working. Passkeys are added and removed under _Settings → Passkeys_; resident key and user
  verification are required, challenges are single-use and expire after 5 minutes.
- Tested end to end with Chromium's virtual authenticator (in the E2E suite) and by hand on
  real devices.

### Display preferences on the server ✅

- Unit, range limits, theme, accent, chart period and showing treatments are saved per user
  (`GET`/`PUT /api/v1/preferences`, table `user_preferences`), so every device shows the same.
  "Keep last data on this device" stays per device.
- Changes reach the user's other open devices right away via `preferences.updated`, and are
  fetched again after a reconnect. Every save increases a revision, so an older update can't
  overwrite a newer one.
- The browser keeps a copy for a fast start and offline use. A change that couldn't be saved
  (offline) is kept and saved later; _Settings_ says so. Signing out drops it.
- On the first sign-in after updating, the browser's existing preferences become the
  account's. Details in [decisions.md](decisions.md#display-preferences).

### User management ✅

- Administrators add, edit and delete users under _Settings → Users_ (`/api/v1/users`), as
  viewer or administrator. Editing covers the username, the role and a new password (which
  signs that user out everywhere).
- There is always at least one administrator (checked in the same transaction as the change).
  Administrators cannot delete themselves or change their own role.
- Deleting a user removes their sessions, passkeys, device tokens and preferences, and closes
  their open streams. A role change applies at once, also in the user's open app.
- Viewers see the data and manage only their own password, passkeys and preferences. Only
  administrators create device tokens; viewers can list and revoke the ones they have.
- Viewers see the connection and can test it; adding, editing, activating and deleting are for
  administrators, and those buttons are hidden for viewers.
- The event stream rate limit (30 opens a minute) now counts per session instead of per IP
  address, so the people in one household don't share it.

### Quieter logging ✅

- At the default level `info` only key events are logged: startup and shutdown, sign-ins,
  changes to users, connections, passkeys and device tokens, and Nightscout outages (once) and
  recovery. `debug` adds a line per request and every poll and retry; `trace` everything. See
  the README, section Logging.

### Insights and stored history ✅

- **Stored readings:** the server keeps an encrypted copy of the readings in SQLite (one row per
  connection and day, deflated and sealed with AES-256-GCM, same keys as the secrets). Each poll
  stores what it fetched; between polls a background import fetches older history, 2 days every
  2 seconds, until `NSC_HISTORY_DAYS` (default 90) are stored. After downtime a poll pages back
  until the gap is closed. After a restart the dashboard shows the stored readings at once,
  marked as not recent. Older days are pruned hourly; deleting a connection or changing its URL
  removes its copy. Key rotation re-encrypts it; with a lost key it is imported again.
- **History** is served from the copy where it is complete, so ranges no longer depend on
  Nightscout answering. New periods of 30 and 90 days use `GET /api/v1/glucose/series` (values
  only, never from Nightscout), with a note from which date the copy starts while it imports; the page reloads itself every 3 seconds until the import is done.
- **Daily pattern** (AGP-style) for periods of 7 days or more: median, middle 50 % and middle
  90 % per half hour of the day, over the target range; keyboard and pointer exploration, a
  tooltip and a table view.
- **GMI** (estimated HbA1c, in % and mmol/mol) for periods of 14 days or more with at least
  70 % coverage, with the formula under "How is this calculated?".
- **Carbs and insulin per day** in the statistics for every period: the treatment amounts
  divided by the length of the period, hidden when "Show treatments" is off.
- Periods of 7 days or more show the pattern and statistics instead of a chart of every
  reading; 1 and 3 days keep that chart. On phones the six period buttons wrap into two rows.

### Prediction and history transitions ✅

- **Prediction** (Settings → Glucose & data, off by default): the AR2 forecast that Nightscout
  uses, on the dashboard chart as a dashed line in a widening band, for 30 minutes to 2 hours.
  The setting and the chart say it is an estimate not to be used for treatment decisions; there
  is none from stale data or an offline copy.
- **History transitions:** a new period morphs the cards in a view transition (the cards move,
  resize, fade in or out). This also fixed a race where a transition that was still finishing
  removed the next one's direction.

### Basal, tooltips and chart motion ✅

- **Basal per day** in the history statistics, with bolus and total insulin per day next to it.
  The server works it out like Nightscout does: the profile's basal schedule (in its timezone,
  with AAPS profile switches) replaced by temp basals while they run. Without a pump basal
  (injections) the card shows one "Insulin per day" figure, as before.
- **Chart tooltips** are placed by CSS anchor positioning: they stay inside the window and can't
  add a scrollbar. Same for the daily pattern.
- **Chart motion:** the per-element animations (every dot gliding) are gone; a new period on the
  dashboard or the history page cross-fades the chart in a view transition.
- The "Add a user" heading has room above it.

### Polish ✅

- Dates, times and numbers follow the browser's language list (`navigator.languages`), not the
  OS or browser UI language.
- Settings are grouped into categories: a sidebar on desktop, a list with a back button on
  phones.
- Page changes use a view transition of the page content only, and none when reduced motion is
  requested.
- Unknown pages return a real 404, every page has its own title, and nothing is indexed by
  search engines.

### Translations ✅

- The whole web app in 11 languages: English, Chinese (Simplified), Hindi, Spanish, Arabic,
  French, Bengali, Portuguese (Brazilian), Russian, Urdu and Dutch, with Arabic and Urdu right to
  left.
- The browser's language is used by default; **Settings → Appearance → Language** overrides it
  and is saved to the account. Switching applies at once, without a reload.
- Common server errors and Nightscout connection problems are translated by their code.
- [TRANSLATING.md](../TRANSLATING.md) explains how to fix a translation or add a language with a
  GitHub pull request. A unit test checks every language file against English.

## Test results

Run on 2026-12-11 on `10e9ee4` plus the translation changes (not yet committed).

| Suite                                       | Result                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `packages/contracts` (unit conversion)      | 4 / 4 passed                                                             |
| `apps/server` (unit + integration)          | 180 / 180 passed                                                         |
| `apps/web` (unit)                           | 78 / 78 passed                                                           |
| Playwright E2E (Chromium, production build) | 28 / 28 passed                                                           |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` | clean                                                                    |
| `pnpm audit --prod`                         | no known vulnerabilities                                                 |
| Docker image                                | builds; healthy; settings survive container replacement; stops in ~0.5 s |

The Docker row is from the CI smoke test and was not re-run by hand for this update.

The E2E suite runs against the real server build and a mock Nightscout. It covers:

- first-run setup, including a wrong setup token
- connection test and save, and an SSRF block shown in the UI
- SSE delivering the same reading to two browsers
- preferences: unit, theme and period
- preferences following the account to a fresh browser, and live to a second open browser
- the language: Dutch from the browser on the sign-in page, Arabic chosen in settings (right to
  left, without a horizontal scrollbar), and back to automatic
- time in range on the dashboard, and a new period cross-fading the chart without animating
  its elements
- keyboard chart exploration and the table view; the tooltip anchored to the point, inside a
  narrow window and without changing the page size
- treatments in the chart and table, and the preference to hide them
- history, including the statistics card, carbs, bolus, basal and total insulin per day (the
  total matching the sum), and the explanation
- upstream failure and automatic recovery
- stale data from another Nightscout URL (the stored readings are dropped), never shown as in
  range
- 30, 14, 7 and 3 day periods: the import note, the daily pattern with keyboard tooltip and
  table, GMI only with enough data and only from 14 days, the chart of every reading only up to
  3 days
- browser offline and recovery
- a reload without network, served by the service worker, showing the saved copy with its age
- user management: adding a viewer who can test the connection but has no buttons to change
  it, and no user management, making them an
  administrator (applied live), resetting their password (signed out) and deleting them; no
  delete button and no role change for yourself; viewers can't create device tokens
- password change (wrong current password, other sessions signed out)
- a device token reading the widget value until it is revoked
- 404 pages, page titles and no indexing
- the settings layout on desktop and phone
- mobile layout with the bottom view switcher
- view transitions, and none with reduced motion; a new history period morphs the cards
- prediction: switched on with a 2-hour window, the disclaimer in settings and under the chart,
  named in the chart summary, and off again
- adding a passkey, signing in with it, and removing it
- logout, which also removes the offline copy

The suite also fails on any CSP violation or console error.

## Known limitations and open risks

1. **No automated test against a real Nightscout.** The auth headers (an access token sent in
   the `api-secret` header, and the API secret sent as a SHA-1 hash) were confirmed by hand
   against a running instance; see [nightscout-api.md](nightscout-api.md).
2. **Treatments filter not verified live:** the `find[created_at]` filter is assumed to compare
   ISO strings (see [nightscout-api.md](nightscout-api.md)). We filter again by time ourselves.
3. **E2E runs in Chromium only.** Firefox and Safari (WebKit) are not covered.
4. **Stored readings are not re-checked.** A reading deleted or corrected in Nightscout after the
   server copied it stays in the copy, and so in history and statistics. Only a changed URL or a
   deleted connection clears it.
5. **Basal not checked against real pump data.** The calculation follows Nightscout's
   (profile, profile switches, temp basals) and is tested on synthetic data, including a
   daylight saving day, but not yet against a real Loop or AAPS history and its pump totals.
6. **Long periods can hit the treatments limit with a loop.** The carbs and insulin of 30 and 90
   days come from one treatments request of at most 20,000 items, and Nightscout returns temp
   basals in it too: 288 a day with a loop is about 26,000 for 90 days, which shows "too many
   treatments". Asking for carbs and insulin by field would avoid it, but Nightscout's handling
   of such filters has not been verified.
7. **No push source.** The server polls Nightscout. Nightscout's socket.io or the v3 API could
   push changes instead, which would mean fewer requests and faster updates.
8. **Session store and rate limiter are in-process.** That is fine for a single container.
   Running several replicas would need shared state.
9. **Offline copy is per browser and in `localStorage`.** Anyone with access to that browser
   profile can read it until sign-out. It can be turned off in Settings.
10. **Translations not reviewed by native speakers.** All languages except English were written
    by an AI model, including the medical warnings. They may contain mistakes or unusual medical
    terms until reviewed; [TRANSLATING.md](../TRANSLATING.md) asks for that.
11. **Not a medical device.** No alarms. The existing systems remain primary.

## Options for future versions

Grouped by theme, with a rough size (S, M, L). Nothing here is planned yet.

### Confidence and testing

| Option                                                                                                    | Size | Why                                        |
| --------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------ |
| Nightly CI job against a real Nightscout 15.x (container with MongoDB) for both auth types and treatments | M    | Closes risks 1 and 2 above                 |
| Add Firefox and WebKit projects to Playwright                                                             | S    | Closes risk 3; Pop out stays Chromium-only |

### Accounts and security

| Option                                                | Size | Why                                                        |
| ----------------------------------------------------- | ---- | ---------------------------------------------------------- |
| Active sessions list with per-device sign-out         | S    | Builds on the device-token page; useful after a lost phone |
| Passkey-only sign-in (option to disable the password) | S    | Removes the phishable factor for those who want it         |
| Sign-in log (time, device, method, success)           | S    | Spot unexpected access                                     |

### Data and sync

| Option                                                                                       | Size | Why                                              |
| -------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------ |
| Push source: Nightscout socket.io, or v3 `lastModified` polling                              | L    | Fewer requests, faster updates (risk 7)          |
| Read-only `devicestatus`: IOB, COB, pump and loop status                                     | M    | Context next to the glucose value for loop users |
| More treatment types (temp basals, notes, site and sensor changes) as optional chart markers | M    | Completes the picture on the history page        |
| Watch several connections at once (e.g. a caregiver following two people)                    | L    | Today only one connection is active              |

### Insights and reports

| Option                                                                          | Size | Why                                                     |
| ------------------------------------------------------------------------------- | ---- | ------------------------------------------------------- |
| Overlay of several days in one chart                                            | M    | Compare days directly                                   |
| CSV export and a printable report (print stylesheet or PDF) for a chosen period | M    | Take to an appointment                                  |
| Re-check the stored copy against Nightscout (e.g. nightly for the last 7 days)  | S    | Deletions and corrections in Nightscout follow (risk 4) |

### Widgets and surfaces

| Option                                                                           | Size | Why                                                            |
| -------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------- |
| GNOME Shell extension and KDE Plasma widget on the existing widget endpoint      | M    | Same as the Cinnamon desklet, for other Linux desktops         |
| Home Assistant integration (REST sensor example, or a custom integration)        | S–M  | Use the value in dashboards and automations                    |
| macOS menu bar and Windows tray app                                              | M    | Pop out needs the app window open; this would not              |
| Notification when data has been stale for a while (Web Push), not glucose alarms | M    | Tells you the chain is broken without becoming a medical alarm |

### Operations

| Option                                                                          | Size | Why                                             |
| ------------------------------------------------------------------------------- | ---- | ----------------------------------------------- |
| `backup` and `restore` CLI commands (consistent SQLite snapshot plus key check) | S    | Today backup is a documented manual step        |
| Prometheus metrics (poll latency, upstream errors, SSE clients)                 | S    | Monitor a self-hosted instance                  |
| Signed images and SBOM on release (cosign, provenance)                          | S    | Supply-chain trust for people pulling the image |
| Shared session and rate-limit store (e.g. Redis), only if replicas are needed   | M    | Risk 8; low priority for a home install         |

### Suggested order

1. The testing items (real Nightscout in CI, more browsers): small, and they reduce the most
   risk.
2. The sessions list: small, and useful after a lost or replaced device.
3. CSV export and a printable report: the daily pattern, time in range and GMI are in place, so
   a report for appointments is mostly layout.
4. The push source, once the nightly real-Nightscout job exists to catch regressions.
