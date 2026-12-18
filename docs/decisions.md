# Design decisions

These are the open design decisions from plan §14, plus other choices made during implementation.
Each one is a simple default that can be reversed later.

## Administrator bootstrap and sessions

- **Bootstrap:** the first administrator can only be created with a **one-time setup token**. It
  comes from `NSC_SETUP_TOKEN(_FILE)`, or is generated at startup and written to the log while no
  user exists. It is invalid once the first admin exists, or after a restart if it was generated.
  This stops an arbitrary visitor from claiming a freshly deployed instance. Compared with an
  admin password in an env var, it avoids long-lived credentials in the container config.
- **Sessions:** opaque server-side sessions in SQLite. The cookie `nsc_session` holds 256 random
  bits; only their SHA-256 is stored. The cookie is `HttpOnly`, `SameSite=Strict`, and `Secure`
  on https (`NSC_COOKIE_SECURE=auto`). Lifetime is 14 days, configurable. Cookies were chosen
  over tokens so that native `EventSource` works without tokens in query strings.
- **CSRF:** a per-session synchronizer token in the `x-csrf-token` header for every mutation,
  plus an `Origin` / `Sec-Fetch-Site` same-origin check. `SameSite=Strict` is defence in depth.
- **Roles:** `admin` (everything) and `viewer` (sees the data; manages only their own
  password, passkeys and preferences, and can list and revoke device tokens they already have,
  but not create new ones). Viewers see the connections and can test a stored one, but not
  add, edit, activate or delete one, or test an unsaved draft. See [Users](#users).

## Nightscout versions, endpoints and auth

See [nightscout-api.md](nightscout-api.md). We target the **REST API v1**, verified against
cgm-remote-monitor **15.0.x** source. Credentials travel only in the `api-secret` header.

## SSRF allowlist

- Default: `https` to public IPs only. Any private, loopback, link-local, CGNAT, multicast,
  documentation or IPv4-mapped address is rejected, both as an IP literal and after DNS
  resolution at connect time.
- Plain `http`, `localhost`, `*.local`, `*.internal`, Docker service names and private networks
  must be listed in `NSC_UPSTREAM_ALLOWLIST` (hostnames, IPs or CIDRs). This list is
  **server-side only**; the UI can't widen it.
- Redirects are never followed. A redirect is reported as a configuration error, so a public
  host can't bounce the server to an internal address.

## Secret encryption key

- AES-256-GCM with a 32-byte key from `NSC_ENCRYPTION_KEY(_FILE)`. The service **refuses to
  start without it**: it never generates and stores a key next to the database. Otherwise a
  single backup would contain both the ciphertext and the key.
- The row id is used as AAD, so ciphertexts can't be swapped between rows.
- **Rotation:** each secret row records the id of the key that encrypted it. At startup, secrets
  encrypted with a key listed in `NSC_ENCRYPTION_KEY_PREVIOUS` are re-encrypted with the current
  key.
- **Restore** needs the same key. If the key is lost, the credentials must be re-entered; nothing
  else is affected.

## Chart implementation (technical spike)

We compared native SVG (hand-written in a Lit component), D3 and Apache ECharts:

| Criterion     | Native SVG                                                         | D3                                       | ECharts                                                 |
| ------------- | ------------------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------- |
| Bundle size   | 0 KB extra                                                         | ~30–90 KB, depending on modules          | ~300 KB+ min (tree-shaken ~150 KB)                      |
| Accessibility | Full control: role/label summary, keyboard exploration, table view | Same as SVG; we would write it ourselves | Built-in aria descriptions, keyboard support is limited |
| Interactivity | Hover and keyboard selection, which is all we need now             | Rich                                     | Very rich (zoom, brush)                                 |
| CSP           | Works with a strict CSP (no inline styles)                         | OK                                       | Canvas fine; some features use inline styles            |
| Theming       | CSS custom properties directly                                     | CSS                                      | JS theme objects that duplicate the tokens              |
| Maintenance   | ~400 lines we own                                                  | Library plus our code                    | Large dependency                                        |

**Decision:** native SVG for the MVP. The glucose plot is a time-scaled scatter with a target band
and threshold lines; it needs no charting library. Reconsider ECharts when zoom, brush or
statistics charts are needed in a later phase.

## Stale data and sync interval

- Poll interval: **30 s** by default (`NSC_POLL_INTERVAL_SECONDS`, 10–300). Most CGMs upload
  every 1–5 minutes.
- On errors: exponential backoff (interval × 2ⁿ) with ±20% jitter, capped at 5 minutes. It
  honours `Retry-After`. Auth errors wait at least 60 s.
- Stale: the latest reading is older than **15 minutes** (`NSC_STALE_AFTER_MINUTES`, 5–60),
  three missed 5-minute readings. The browser re-evaluates staleness every 15 s with its own
  clock, so data that stops arriving is flagged even with no new events. A stale value is struck
  through and greyed, and never labelled "In range".
- The delta is shown only when a reading exists 4–6 minutes before the current one. Otherwise no
  delta is shown, rather than one computed over a gap.

## Treatments overlay

- Read-only, from `api/v1/treatments.json`, normalised like entries: implausible amounts
  (carbs > 500 g, insulin > 100 U, ≤ 0) are dropped rather than clamped, text is shortened and
  shown as plain text only.
- Fetched after a successful glucose poll, at most once a minute, for the dashboard window.
  Treatments are best effort: a failure (often a missing `api:treatments:read` permission) sets
  `treatmentsError` and is shown as a notice, but never changes the glucose sync state or
  backoff.
- `treatments.updated` is only sent when the list actually changed.
- Drawn in the plot at the glucose level of their time (interpolated between readings within
  15 minutes; otherwise mid-target), like Nightscout: carbs ▲ just below the curve, insulin ▼
  just above it, each with its amount and a faint vertical guide. Temp basals and other events
  without carbs or insulin are dropped during normalisation. They are offset
  from the curve so they don't hide readings. Shape as well as color tells them apart. With more
  than 40 in view the amount labels are left out; the tooltip and table view list them all.

## Statistics

- Computed in the browser from the readings of the selected history period
  (`apps/web/src/lib/stats.ts`), so they always match what the chart shows. For 30 and 90 days
  the browser gets values only (`/glucose/series`) and computes the same way.
- Time in range is the share of _readings_ per range, not time-weighted. With regular CGM
  intervals both are equivalent, and it is easier to explain. A value exactly on a threshold
  counts as the less extreme range, consistent with the chart colors.
- Standard deviation is the sample SD (n − 1); CV = SD ÷ mean.
- Coverage = readings ÷ expected readings, where the interval is the median gap between readings
  (clamped to 1–15 min). Below 70 % (the consensus minimum) a warning is shown.
- Percentages are rounded with the largest-remainder method so they add up to 100.
- GMI (Glucose Management Indicator, Bergenstal et al. 2018): 3.31 + 0.02392 × mean mg/dL in %,
  and (GMI − 2.152) × 10.929 in mmol/mol (the IFCC conversion). This replaces the earlier choice
  not to show it, on request. It is shown only for periods of 14 days or more (the consensus
  minimum) and only with at least 70 % coverage; otherwise it says "Not enough data". The
  explanation says that a lab HbA1c can differ from it.
- Daily pattern (AGP-style, `apps/web/src/lib/pattern.ts`): readings folded onto local time of
  day in 30-minute bins; per bin the median, 25th–75th and 5th–95th percentile (linear
  interpolation between ranks). No smoothing, so each bin shows only its own readings. A bin
  with fewer than 5 readings is a gap, never bridged. Shown for every period (1 to 90 days, on
  request; it used to need 7 days and 5 days with readings); under 14 days it says that 14 give
  a more reliable pattern. Bands use the accent color in two strengths with the median as a 2 px line over the
  target range; a legend names all three, and the table view lists every bin.
- Low events and average by time of day (`apps/web/src/lib/slots.ts`, on request): 8 slots of
  3 hours in local time, for every period. A low event follows the international consensus
  (Battelino et al., Diabetes Care 2023): below the low limit for at least 15 minutes; it ends
  after 15 minutes at or above it, so shorter recoveries merge into one event; readings more
  than 15 minutes apart are a gap that an event never spans. Each event counts in the slot where
  it started; events that went below the urgent-low limit are counted too (tooltip and table).
  The bars are a single series in the low range color, not stacked low/urgent-low: the two range
  colors are too close to tell apart as adjacent fills (ΔE 14.9 light, 12.1 dark with normal
  vision). The average is the plain mean of the readings in a slot, shown with fewer than 5
  readings as a gap; the bars start at zero, over the target range band. Both charts share
  `components/slot-bars.ts`: direct value labels, a value axis (axis line, round ticks from
  zero in the user's unit from `lib/ticks.ts`, faint gridlines; on request), a tooltip per slot
  from pointer or keyboard, and a table. The limit lines are labelled on the right, so their
  values never collide with the ticks. The average card's heading carries the mean of the whole period (the same figure
  as "Average" in the statistics). A slot whose average is outside the target range is drawn in
  Adwaita's `warning_color` rather than `warning_bg_color`: the latter has only about 2:1
  contrast on a light card, too little for a mark. The legend, tooltip and table say "outside
  the target range" in words.
- History on narrow screens (≤ 640 px, where the bottom bar appears): one card at a time, like
  AdwViewStack with an AdwInlineViewSwitcher under the period, instead of a long column; on
  request. Considered: a swipeable carousel (AdwCarousel), which fights the charts' own pointer
  exploration, and a list that opens each chart as a sub-page, which costs an extra tap and a
  back button for every chart. The switcher is an ARIA tab list (arrow keys, Home, End); only the
  chosen view is rendered. Time in range and the statistics share a view. The choice is kept for
  the session; when a period has no chart of every reading, Readings falls back to Pattern.
  On the same screens the day and the period are one toolbar instead of a boxed list of two
  rows: the date switcher and the period as a native `<select>` (instead of six linked buttons
  in two rows), without visible titles (they are the accessible names), and the dates the
  period covers as a caption below; on request, so a chart fits below the controls.
- Only periods of 1 and 3 days are charted reading by reading. From 7 days on (on request) the
  page shows the daily pattern and the statistics instead; a chart of every reading gets too
  dense to read (2,000 dots a week, 26,000 for 90 days, five times that with 1-minute sensors).
  Up to 14 days the readings still come from `/glucose/history`, which falls back to Nightscout
  while the import hasn't reached that far.
- The formulas are shown in the UI under "How is this calculated?".
- Carbs and insulin per day: the sum of the treatment amounts in the period divided by its
  length in days (a period that ends now counts the part that has passed), so a day without
  entries counts as zero rather than being left out. Shown only with "Show treatments" on;
  "Not available" when treatments can't be loaded.
- Basal per day: a pump's basal is not a treatment amount, so the server works it out
  (`history/basal.ts`) the way Nightscout's own basal display does: the scheduled rate from the
  profile (`api/v1/profile.json`; the document with the latest `startDate`, its basal schedule in
  the profile's IANA timezone, UTC without one), AAPS profile switches (another profile or
  `profileJson`, percentage, timeshift, duration with fallback to the previous switch), and temp
  basals (`absolute`, else `percent` of the scheduled rate; a newer one ends the one before,
  duration 0 cancels). Integrated per minute at mid-minute: well under a percent off, without
  working out every schedule boundary in local time.
  - With a basal, insulin shows as bolus, basal and total per day; the history and series
    responses carry `basalUnits` and `basalError`.
  - No temp basal in the period and a scheduled rate of zero (or no profile) means injections:
    `basalUnits` is null without an error, and the card shows one "Insulin per day" figure as
    recorded, as before. A non-zero profile basal without a pump would be counted; the
    explanation in the card says what it is based on.
  - Times without data in Nightscout count at the scheduled rate, and a suspension counts only
    when uploaded as a zero temp basal: an estimate, which the card says.
  - Temp basals (288 a day with a loop) are fetched by event type in blocks of a week, in
    parallel (3); blocks that ended over an hour ago are kept an hour, recent ones a minute.
    Profiles are kept 10 minutes, a result a minute. A block at the 10,000-item limit gives
    an error rather than a wrong total. Nothing of it is stored. For 30 and 90 days the
    treatments come with `/glucose/series` from Nightscout (cached a minute, so the reload during
    an import doesn't repeat the request); they are small and can change upstream, so they are
    not stored.
- The dashboard donut uses the same `computeStats` over the selected chart period, so its
  numbers always match the history card for the same span. Its list repeats every percentage
  as text; the donut alone never carries the information.

## Stored readings

- The server keeps a copy of the readings in SQLite (`apps/server/src/history/store.ts`): one
  row per connection and UTC day, the day's readings as deflated JSON sealed with AES-256-GCM.
  Same keys as the secrets, so rotation and `NSC_ENCRYPTION_KEY_PREVIOUS` work the same way. The
  AAD is `reading-day:<connection>:<day>`, so a row can't be moved to another day or connection.
  Per day rather than per reading: far fewer rows and crypto operations, and only the days with
  data are visible, not the time of each reading. Rewriting today's row on every poll is cheap.
- `reading_coverage` holds the period the copy is complete for (everything Nightscout had
  between `complete_from` and `complete_to`) and the URL it came from. A different URL clears
  the copy at the next load, because it is probably another Nightscout.
- One loop does both jobs: a live poll when it is due, otherwise one import step (2 days, at
  most 4 pages of 1000) every 2 s until `NSC_HISTORY_DAYS` are stored. An import failure is
  retried after 5 minutes and never changes the live sync state.
- Nightscout returns the newest `count` entries of a range, so a full page means older ones were
  cut off; the next request ends just before the oldest one received. A live poll after
  downtime pages back like this until it reaches the stored period (at most 200 pages), so the
  copy stays without holes.
- Readings are copied, never re-checked: a reading deleted in Nightscout afterwards stays in the
  copy. Re-reading the whole period now and then would fix that at the cost of many requests.
- If the key that sealed a day is no longer configured, the copy of that connection is dropped
  at startup and imported again: it is a copy of Nightscout, so nothing is lost, unlike the
  credentials.

- Readings are kept for two years by default (`NSC_HISTORY_DAYS` 730, on request; it was 90),
  up to 3650. Two years of 5-minute readings is about 5 MB, and the import takes about 12
  minutes in the background. The history periods stay at most 90 days; the rest of the copy is
  there for longer periods later and for when Nightscout is unavailable.
- Settings → Stored data (`GET /api/v1/storage`, any signed-in user): counts and sizes of the
  stored readings only, never values; database internals were left out on request. The reading
  count is inside the encrypted rows, so every stored day is opened once; the result is cached
  until a row changes (count, newest `updated_at`, first and last day).

## PWA and offline copy

- The service worker and manifest are generated by vite-plugin-pwa (Workbox, `generateSW`,
  configured in `apps/web/vite.config.ts`). It precaches only the app shell; navigations fall
  back to the precached `index.html` except under `/api/`, and there is no runtime caching, so
  medical data never sits in the Cache Storage and SSE is never intercepted. `autoUpdate`
  installs new versions silently; outdated precaches are cleaned up.
- Registration uses the plugin's external `registerSW.js` (`injectRegister: 'script-defer'`),
  because the CSP forbids inline scripts.
- The last dashboard is stored by the app itself in `localStorage` (`nsc.offline-copy.v1`),
  opt-out in Settings. It is only used when the session request fails with a network error,
  and the UI then shows a banner with the save time and age; live sync status is hidden so
  nothing suggests the data is current. The copy is removed on sign-out, when the server reports
  no valid session, and when the setting is turned off. Coming back online reconnects
  automatically.
- Registered only in production builds, so Vite's dev server is unaffected.

## Users

- Administrators manage users under _Settings → Users_ (`/api/v1/users`).
- **Always at least one administrator.** Demoting or deleting the last one is refused. The
  check and the change run in one SQLite transaction (`BEGIN IMMEDIATE`), so two requests at
  once cannot both pass it.
- **No self-lockout:** administrators cannot delete themselves or change their own role, even
  when another administrator exists; another administrator has to do that. Their own password
  is changed under Security, which asks for the current one.
- An administrator can set a new password for someone else (no current password needed); that
  ends all of that user's sessions and streams, like the CLI reset.
- Deleting a user removes their sessions, passkeys, device tokens and preferences through
  `ON DELETE CASCADE`, and closes their open streams.
- Roles are read from the database on every request, so a change applies at once. The user's
  open app gets `resync.required` (`session_changed`) and reloads its session, so its menus
  match the new role.
- **Device tokens are created by administrators only.** A token keeps a widget reading the
  value without a sign-in, so handing them out is an administrator's decision. Viewers can
  still list and revoke their own tokens (e.g. ones made while they were an administrator), and
  those tokens keep working until revoked.
- Stream opens are rate limited per session instead of per IP address: the people in one
  household usually share an address.
- The general rate limit (600 requests a minute per IP address) counts only `/api/`. The web
  app's static files are cheap to serve, and one load of the app with its service worker fetches
  dozens of them: counted, a few reloads or tabs would use up the API's budget.

## Password reset

- Change in the UI requires the current password and ends all other sessions of that user.
- Reset via `node server/dist/cli.js reset-password <user>` inside the container instead of an
  environment variable: an env-based reset would stay active until someone removes it, and would
  put a password in the container configuration. The CLI prints a random password once and needs
  no encryption key.

## Motion

- The glucose chart itself does not animate its elements. Moving hundreds of dots, ticks and
  markers at once (each with its own CSS transition) was heavy. A new period cross-fades the
  chart from the old drawing to the new one in a View Transition instead (see below); new data
  arriving just redraws.
- The dashboard donut (`stroke-dasharray`) and the history bar (`width`) keep their cheap CSS
  transitions, only inside `@media (prefers-reduced-motion: no-preference)`.
- Switching pages uses the View Transitions API (`app/view-transition.ts`): only the page
  content (`<main part="page">`) slides, in the order of the navigation tabs; the header and
  bottom bar stay put. The transition name is set from the document stylesheet through
  `app-shell::part(page)`, because a name declared inside a shadow tree is not captured by
  `document.startViewTransition`. With reduced motion, or in a browser without the API, the page
  just switches.
- A new period on the dashboard or the history page is a view transition too (direction
  `period`): each card (`dashboard-chart`, `dashboard-tir`, `history-readings`,
  `history-pattern`, `history-stats`, exported by app-shell through `exportparts`) is its own
  group, so it moves and resizes to its new place, a chart cross-fades between its old and new
  drawing, and a card that comes or goes fades. The browser animates two snapshots, whatever
  the number of readings. The names only apply during that transition, so on a page change the
  cards slide with the page. The transition runs when the new data arrives, and the cards follow
  the period of the data they show, not the button just pressed, so nothing jumps at the click.
  The automatic reload during an import has no transition.
- A transition that is skipped because a new one starts (e.g. a period chosen while the page
  change into History is still running) finishes at once; only the latest transition may clear
  `data-nav-direction`, or it would take the new one's card names away.

## Chart tooltips

- Placed by CSS anchor positioning (`.chart-anchor` and `.chart-tooltip` in
  `styles/shared.ts`): above the selected point, centred when there is room, otherwise shifted
  to one side or flipped below (`position-try-fallbacks`), so it stays inside the window.
- `position: fixed` takes it out of the page's scrollable area, so a tooltip can never add a
  scrollbar. Nothing above the charts creates a containing block for fixed elements
  (`transform`, `filter`, `contain`, `container-type`); one would break this.
- The anchor is a zero-size HTML element on the selected point. SVG elements, and HTML inside an
  SVG `foreignObject`, are not accepted as anchors (Chromium). The anchor's two coordinates are
  set by CSSOM (`lib/chart-anchor.ts`), because the strict CSP refuses style attributes; that is
  the only script involved.
- A browser without anchor positioning shows the tooltip at the top centre of the plot.

## Prediction

- Optional (off by default, per account), on the dashboard chart only, for 30 minutes up to
  2 hours ahead. Never from an offline copy, and only when the latest reading is not stale and
  the last 20 minutes hold at least 3 readings spanning at least 9 minutes; otherwise the chart
  says there is no prediction.
- The AR2 model of Nightscout's forecast (`lib/plugins/ar2.js` in cgm-remote-monitor): a
  second-order autoregression on ln(BG / 140) in 5-minute steps with coefficients −0.723 and
  1.716 (`apps/web/src/lib/prediction.ts`). Chosen because Nightscout users know it, it is
  published and simple, and it needs only the glucose readings. It knows nothing about food,
  insulin or activity, and it drifts back towards 140 mg/dL over time.
- Nightscout starts AR2 from the last two readings, so one noisy reading swings the whole
  forecast. Here it starts from a weighted least-squares line through ln(BG / 140) of the
  readings in the last 20 minutes (5 at a 5-minute interval, 21 at a 1-minute one), a
  reading's weight halving every 10 minutes it is older than the latest: the line's level at the
  latest reading and 5 minutes before it are AR2's two inputs. On a steady trend this is the
  same as Nightscout; noise counts for less, and a change of trend still shows within a few
  readings.
- The band is ±w in ln space around the line. Nightscout's cone covers 13 steps (0.020 to 0.201);
  w(n) = 0.0205·n ÷ (1 + 0.02507·n) follows it at both ends and keeps widening, more and more
  slowly, up to 24 steps (0.31). Values are kept within 39–400 mg/dL.
- Drawn as a dashed line in a grey band (not the range colors, so it never looks like a
  reading), named in the legend and in the chart's text summary. The disclaimer "Do not use it
  for treatment decisions" is in the setting and under the chart whenever it is shown.

## Search engines

- Instances are personal and hold health data, so every response carries
  `X-Robots-Tag: noindex, nofollow` and `index.html` has the same robots meta tag.
- `robots.txt` allows crawling: a crawler blocked by robots.txt never sees the noindex and may
  still list the bare URL.
- Still good hygiene: a meta description, `application-name`, one `h1` per page, page names in
  the title, and a real 404 status for unknown paths (the app shows "Page not found").

## Display preferences

- Saved per user on the server (`user_preferences`, one JSON document validated against
  `PreferencesSchema`), so all devices show the same. They only affect presentation, never data.
- The browser keeps a copy in `localStorage`, so the app starts with the right theme and unit
  before the server answers, and works offline.
- "Keep last data on this device" stays per device: it is about what this browser stores.
- Sync: a save goes out 300 ms after the last change (`PUT /preferences`, one request at a time).
  The server sends `preferences.updated` to the user's other streams; after a reconnect the
  client fetches them again. Every save increases `revision`, so an older update is ignored.
- Conflicts: last write wins. A change made on a device that could not be saved yet (offline)
  wins over the account's copy and is saved on the next reconnect. Signing out drops it, so it
  can't end up in someone else's account.
- The first time a device signs in to an account without saved preferences, that device's
  choices become the account's. That migrates the earlier per-browser preferences.

## Languages

- The UI texts live in one JSON file per language (`apps/web/src/i18n/locales/`), nested by part
  of the app. English is the source and the fallback for anything missing; the other languages
  load on demand, so they don't grow the first download. No i18n library: placeholders,
  `Intl.PluralRules` plurals and Markdown `**bold**` cover every text, in about 150 lines.
- Translations never contain HTML. Emphasis is `**bold**`, rendered as `<strong>` by Lit
  templates, so a translation can't inject markup and translators don't have to balance tags.
  A unit test rejects any HTML tag in a catalog.
- The setting is part of the display preferences, so it follows the account. `auto` (the
  default) uses the first language in `navigator.languages` that has a translation, else
  English. Dates and numbers keep following the browser's own list when on `auto`, so `en-GB`
  keeps its date order; with a chosen language they use the browser's regional variant of it
  when there is one, else the language itself.
- The contract accepts any language tag (`auto` or e.g. `pt-BR`), not a fixed list: adding a
  language needs no server change, and an older server keeps a newer client's choice.
- Server errors are translated by their `code`. Messages that carry details in English (a
  refused address, a Nightscout status) stay as sent for English and become a translated summary
  in other languages. Validation details (which field) stay English.
- Right-to-left: the layout uses logical CSS properties (`margin-inline-start`, `inset-inline-*`)
  and `dir` on `<html>`. Charts stay left to right, as time axes are read that way in Arabic and
  Urdu too; directional arrows are mirrored.
- The translations were written by an AI model, not by native speakers. The settings page says
  translations may contain mistakes, and [TRANSLATING.md](../TRANSLATING.md) asks for reviews
  through pull requests. A unit test checks every catalog against English (same messages,
  placeholders, bold parts and the plural forms the language needs).

## Logging

- The default level `info` holds key events only, so the log stays readable on a NAS for months.
  Fastify's own request logging (two lines per request at `info`) is turned off: widgets polling
  every minute and event streams would bury everything else.
- Requests are logged in one line at `debug` from an `onResponse` hook, and at `trace` also when
  they come in. Event streams are hijacked (no `onResponse`), so opening one is logged at `debug`.
- A Nightscout outage is logged once at `warn`, again only when the cause changes, and its end
  at `info`. Every retry and successful poll is `debug`.
- The same redaction applies at every level: cookies, CSRF tokens, credentials and device
  tokens (also `?token=` in URLs).

## Other choices

- **Node.js 26 LTS** with built-in `node:sqlite`: no native module to compile on Alpine or ARM
  NAS devices. In development, Node runs the TypeScript directly through type stripping, so the
  code uses only erasable TS syntax.
- **TypeScript 6.0:** TypeScript 7 (native) is not yet supported by typescript-eslint.
- **Display units:** stored and transported in mg/dL. mmol/L uses Nightscout's factor of 18,
  rounded to one decimal, so values match the Nightscout UI exactly.
- **Display preferences** (unit, thresholds, theme, accent, period, treatments): see
  [Display preferences](#display-preferences).
- **Valid readings:** `type = sgv` with 39 ≤ sgv ≤ 600 mg/dL. Values below 39 are Dexcom error
  codes. A reading must also not be more than 5 minutes in the future. Everything else is
  dropped, not guessed.
- **Snapshot on every `glucose.updated` event:** a whole 24-hour snapshot is ~40 KB, sent at most
  every few minutes. That is simpler and more robust than client-side merging, and reconnect
  recovery is the same path.
