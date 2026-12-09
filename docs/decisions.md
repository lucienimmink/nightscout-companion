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
- **Roles:** `admin` and `viewer` exist in the schema. The MVP UI only creates the admin.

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

## Other choices

- **Node.js 26 LTS** with built-in `node:sqlite`: no native module to compile on Alpine or ARM
  NAS devices. In development, Node runs the TypeScript directly through type stripping, so the
  code uses only erasable TS syntax.
- **TypeScript 6.0:** TypeScript 7 (native) is not yet supported by typescript-eslint.
- **Display units:** stored and transported in mg/dL. mmol/L uses Nightscout's factor of 18,
  rounded to one decimal, so values match the Nightscout UI exactly.
- **Display preferences** (unit, thresholds, theme, accent, period) live in `localStorage`. They
  only affect presentation, never data, and are not server-side state in the MVP.
- **Valid readings:** `type = sgv` with 39 ≤ sgv ≤ 600 mg/dL. Values below 39 are Dexcom error
  codes. A reading must also not be more than 5 minutes in the future. Everything else is
  dropped, not guessed.
- **Snapshot on every `glucose.updated` event:** a whole 24-hour snapshot is ~40 KB, sent at most
  every few minutes. That is simpler and more robust than client-side merging, and reconnect
  recovery is the same path.
