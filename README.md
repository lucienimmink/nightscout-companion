# Nightscout Companion

A modern, read-only web interface on top of an existing [Nightscout](https://nightscout.github.io/)
site. You don't need to change Nightscout.

- **Lit + TypeScript** frontend with native CSS, styled after libadwaita (light, dark or system
  theme, and a choice of accent colors).
- **Fastify BFF** (Backend for Frontend): the browser never talks to Nightscout directly, and
  never sees its credentials.
- **Live updates via Server-Sent Events.** One poller on the server, no matter how many browsers
  are open.
- **Configured from the UI.** The Nightscout URL and credentials are stored server-side in
  SQLite, and the credentials are encrypted.
- **Read-only treatments** (carbs and insulin) as markers in the charts, and **Time in Range**
  statistics with the formulas spelled out, including carbs, bolus, basal and total insulin per
  day (basal worked out from the Nightscout profile and temp basals, like Nightscout does).
- **Pump and sensor card:** insulin and carbs on board, reservoir, pump battery with an estimate
  of the time left, time of the latest pump data, and the age of the infusion set, reservoir and
  sensor. Only what is uploaded to Nightscout is shown (by AAPS, Loop, Trio, tconnectsync or
  another uploader). For a Tandem pump through tconnectsync, enable its optional `DEVICE_STATUS`
  feature to get the battery, which is often hours old; it does not upload the reservoir level.
- **Insights over 1 to 90 days:** a daily pattern (median and percentile bands by time of
  day), low events and average glucose per 3 hours of the day, and GMI, the estimated HbA1c.
  The server keeps its own encrypted copy of the readings, so long periods don't depend on
  Nightscout answering. **Settings → Stored data** shows what is kept, in numbers.
- **Optional prediction** on the dashboard chart, up to 2 hours ahead (Nightscout's AR2 model).
  Off by default, and always marked as an estimate that is not for treatment decisions.
- **In 11 languages:** English, Chinese, Hindi, Spanish, Arabic (right to left), French,
  Bengali, Portuguese, Russian, Urdu and Dutch. The browser's language is used unless you pick
  one in Settings. Help improve them: see [TRANSLATING.md](TRANSLATING.md).
- **Installable (PWA).** When the server can't be reached, the last data saved on the device is
  shown, always labelled with its age.
- **One Docker image** that serves both the API and the frontend.

![Dashboard with current glucose, time in range and the last 24 hours](docs/screenshots/dashboard-light.png)

<details>
<summary>More screenshots: dark style, history, insights, mobile</summary>

![Dashboard in the dark style](docs/screenshots/dashboard-dark.png)

![History of one day with time in range and statistics](docs/screenshots/history.png)

![30 days of history: the daily pattern, low events and average by time of day, time in range, statistics and GMI](docs/screenshots/insights.png)

<img src="docs/screenshots/mobile.png" alt="Dashboard on a phone, with the view switcher at the bottom" width="390" />
<img src="docs/screenshots/mobile-history.png" alt="History on a phone: one chart at a time, here the average by time of day, chosen with the switcher under the period" width="390" />

</details>

All screenshots show synthetic demo data.

> **Not a medical device.** This is a convenience view. It gives no medical advice and must not
> be used for treatment decisions. Keep relying on your CGM app, pump, and Nightscout alarms.

---

## Contents

- [Installation (Docker)](#installation-docker)
- [First start](#first-start)
- [Connecting to Nightscout](#connecting-to-nightscout)
- [Configuration reference](#configuration-reference)
- [Reverse proxy and TLS](#reverse-proxy-and-tls)
- [Synology NAS](#synology-nas)
- [Accounts, passkeys and password reset](#accounts-passkeys-and-password-reset)
- [Installing as an app and offline use](#installing-as-an-app-and-offline-use)
- [Widgets](#widgets)
- [Backup, restore and updates](#backup-restore-and-updates)
- [Stored readings](#stored-readings)
- [Encryption key and rotation](#encryption-key-and-rotation)
- [Logging](#logging)
- [Troubleshooting](#troubleshooting)
- [Security model](#security-model)
- [Development](#development)
- [Further documentation](#further-documentation)

## Installation (Docker)

Requirements: Docker with Compose v2. Nightscout can run anywhere: in another Compose stack, on
the same host, or as a hosted service.

```sh
git clone <this repository> nightscout-companion
cd nightscout-companion

# 1. Encryption key for stored credentials (keep a copy somewhere safe!)
mkdir -p secrets
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))" > secrets/encryption_key
# or: openssl rand -base64 32 > secrets/encryption_key
chmod 644 secrets/encryption_key   # must be readable by uid 1000 inside the container

# 2. Optional settings
cp .env.example .env

# 3. Build and start
docker compose up -d --build
docker compose logs companion       # shows the one-time setup token
```

The app listens on `127.0.0.1:8080`. Put a TLS reverse proxy in front of it (see below). To use
another host port, set `NSC_HOST_PORT` in `.env`. If you only use it on a trusted LAN, also set
`NSC_HOST_BIND=0.0.0.0`.

## First start

1. Open the app. It asks you to create the administrator account.
2. Enter the **setup token**. While no administrator exists, the token is printed once in the
   container log:
   `First-run setup required. Open the app and use this one-time setup token: …`
   You can also set your own with `NSC_SETUP_TOKEN` or `NSC_SETUP_TOKEN_FILE`.
   This prevents a random visitor from claiming your instance.
3. Choose a username and a password of at least 12 characters.
4. Add your Nightscout connection, test it, and save. The dashboard starts filling right away.

## Connecting to Nightscout

| Authentication   | When to use                                                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **Access token** | Recommended. In Nightscout, go to _Admin Tools → Subjects_, add a subject with the `readable` role, and copy its token (e.g. `readable-1a2b…`). |
| No auth          | Only when Nightscout allows anonymous reading (`AUTH_DEFAULT_ROLES=readable`).                                                                  |
| API secret       | Works, but grants full admin rights in Nightscout. Avoid it if you can.                                                                         |

Credentials are only ever sent to Nightscout in a request header, never in the URL. The
companion only reads from Nightscout; it never writes to it.

**Which URLs are allowed?** To protect against SSRF, the server enforces a policy:

- `https://` to public addresses: always allowed.
- Plain `http://`, private IPs (`10.x`, `192.168.x`, …), `localhost` and Docker container
  names: only when they are listed in **`NSC_UPSTREAM_ALLOWLIST`**. Only the server operator can
  change that list, not the UI.

Example: Nightscout runs as container `nightscout` on the Docker network `nightscout_default`:

```yaml
# compose.yaml: uncomment the networks sections, then in .env:
NSC_UPSTREAM_ALLOWLIST=nightscout
```

Then use `http://nightscout:1337` as the URL in the UI.

## Configuration reference

All settings are optional environment variables, except the encryption key. Each `*_FILE`
variant reads the value from a file, for use with Docker secrets.

| Variable                                                                    | Default          | Description                                                                                                                                                        |
| --------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NSC_ENCRYPTION_KEY` / `_FILE`                                              | **required**     | 32-byte key (base64 or hex) that encrypts stored credentials.                                                                                                      |
| `NSC_ENCRYPTION_KEY_GENERATE`                                               | `false`          | `true`: create the file named by `NSC_ENCRYPTION_KEY_FILE` on the very first start (never once a database exists). See [one volume](#one-volume-for-data-and-key). |
| `NSC_ENCRYPTION_KEY_PREVIOUS` / `_FILE`                                     | –                | Old key(s), comma separated, during rotation.                                                                                                                      |
| `NSC_SETUP_TOKEN` / `_FILE`                                                 | random, logged   | One-time token for creating the first administrator.                                                                                                               |
| `NSC_UPSTREAM_ALLOWLIST`                                                    | –                | Hostnames, IPs or CIDRs allowed over http or on private networks.                                                                                                  |
| `NSC_TRUST_PROXY`                                                           | `false`          | `true`, hop count (e.g. `1`) or proxy IPs/CIDRs. Needed for https detection.                                                                                       |
| `NSC_COOKIE_SECURE`                                                         | `auto`           | `auto` sets the Secure flag on https requests; `true` or `false` force it.                                                                                         |
| `NSC_PUBLIC_URL`                                                            | (unset)          | The address you open the app at, e.g. `https://companion.example.org:6443`. Used for passkeys; set it when the proxy doesn't pass on the external port or https.   |
| `NSC_SESSION_TTL_HOURS`                                                     | `336`            | Session lifetime (14 days).                                                                                                                                        |
| `NSC_LOGIN_RATE_LIMIT`                                                      | `10`             | Login and setup attempts per minute per client IP.                                                                                                                 |
| `NSC_POLL_INTERVAL_SECONDS`                                                 | `30`             | Nightscout poll interval (10–300). Backs off on errors.                                                                                                            |
| `NSC_STALE_AFTER_MINUTES`                                                   | `15`             | When the latest reading is older than this, it is shown as "no recent data" (5–60).                                                                                |
| `NSC_HISTORY_DAYS`                                                          | `730`            | Days of readings to import from Nightscout and keep, encrypted, in the database (1–3650). See [stored readings](#stored-readings).                                 |
| `NSC_UPSTREAM_TIMEOUT_MS`                                                   | `10000`          | Timeout per Nightscout request.                                                                                                                                    |
| `NSC_UPSTREAM_MAX_BYTES`                                                    | `16777216`       | Maximum Nightscout response size.                                                                                                                                  |
| `NSC_PORT` / `NSC_HOST`                                                     | `8080`/`0.0.0.0` | Listen address.                                                                                                                                                    |
| `NSC_DATA_DIR`                                                              | `/data`          | SQLite location (a volume in Docker).                                                                                                                              |
| `NSC_LOG_LEVEL`                                                             | `info`           | `info` logs key events only (see [Logging](#logging)); `debug` adds every request and poll; `trace` everything. Also `warn`, `error`, `fatal`, `silent`.           |
| `NSC_BOOTSTRAP_NIGHTSCOUT_URL` (+ `_NAME`, `_AUTH_TYPE`, `_SECRET`/`_FILE`) | –                | Creates a first connection at startup if none exists. After that, the UI is the source of truth.                                                                   |

Display preferences (unit, range limits, theme, accent, chart period, treatments on or off) are
saved to your account, so every device you sign in on shows the same. Only "Keep last data on
this device" is set per device.

## Reverse proxy and TLS

Run the app behind your existing TLS proxy and set `NSC_TRUST_PROXY=1`. For Server-Sent Events,
the proxy **must not buffer** responses and must allow long-lived connections. The server sends a
heartbeat every 20 seconds.

**nginx**

```nginx
location / {
  proxy_pass http://127.0.0.1:8080;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header Connection "";
}
location /api/v1/events {
  proxy_pass http://127.0.0.1:8080;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header Connection "";
  proxy_buffering off;
  proxy_cache off;
  proxy_read_timeout 1h;
}
```

**Caddy** streams SSE correctly by default:

```caddy
companion.example.com {
  reverse_proxy 127.0.0.1:8080
}
```

Let the proxy add HSTS. The app sets CSP, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`
and `Cache-Control: no-store` on API responses itself.

## Synology NAS

1. Install **Container Manager**, and copy this repository to e.g. `/volume1/docker/nightscout-companion`.
2. Create `secrets/encryption_key` as shown above (via SSH, or create the file in File Station).
   Or keep everything in one shared folder: see [one volume for data and key](#one-volume-for-data-and-key).
3. In _Container Manager → Project → Create_, choose that folder. It picks up `compose.yaml`.
4. Under _Control Panel → Login Portal → Advanced → Reverse Proxy_, add a rule from
   `https://companion.your-nas…` to `http://localhost:8080`. Under _Advanced Settings_, raise
   the proxy read timeout to at least 3600 s, so SSE streams are not cut off after 60 s.
5. If Nightscout runs on the same NAS, put both projects on the same Docker network and set
   `NSC_UPSTREAM_ALLOWLIST` to the Nightscout container name.

### One volume for data and key

By default the key is kept apart from the data (a Docker secret), so that a copy of the data
volume alone can't decrypt your Nightscout credentials. If you prefer a single folder that
holds everything, for example one shared folder on a NAS, put the key inside the data volume:

```yaml
services:
  companion:
    image: jsmusicdb/nightscout-companion:latest
    restart: unless-stopped
    ports:
      - '8080:8080'
    environment:
      NSC_ENCRYPTION_KEY_FILE: /data/encryption_key
      NSC_ENCRYPTION_KEY_GENERATE: 'true' # creates the key on the very first start
    volumes:
      - /volume1/docker/nightscout-companion:/data
    read_only: true
    tmpfs:
      - /tmp
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
```

- The folder must be writable by uid 1000 (`sudo chown -R 1000:1000 /volume1/docker/nightscout-companion`).
- On the first start the server creates `encryption_key` (mode 600) next to `companion.db` and
  logs `Created a new encryption key at /data/encryption_key. Back it up`. Later starts reuse it.
- To use a key you already have, put it in `encryption_key` in that folder before the first
  start (one line, base64 or hex) and leave out `NSC_ENCRYPTION_KEY_GENERATE`.
- A new key is never created once a database exists: if the key file goes missing, the
  container refuses to start until you restore it, instead of silently losing the stored
  credentials.
- Anyone with a copy of this folder (or a backup of it) can decrypt the stored Nightscout
  credentials and glucose readings. Treat backups of it like the credentials themselves.

## Accounts, passkeys and password reset

Change your password in _Settings → Account_. All your other sessions are signed out; the
current one stays signed in.

**Passkeys:** under _Settings → Passkeys_ you can add a passkey on this device (fingerprint,
face, screen lock or a security key). On the sign-in page, _Sign in with a passkey_ then signs
you in without a password. Your password keeps working; removing a passkey in Settings stops it
from signing in. Passkeys need https (or `localhost`) and are tied to the address you use: if
you move Companion to another domain or port, add them again. Behind a reverse proxy, set
`NSC_PUBLIC_URL` to the address you open the app at, including its port (for example
`https://companion.example.org:6443`): proxies often don't pass the external port on.

**More users.** An administrator adds people under _Settings → Users_, as **viewer** (sees the
glucose data and can test the connection; manages only their own password, passkeys and
preferences) or **administrator** (also adds, changes and removes the connection, users and
device tokens). Administrators can rename users, change
their role, set a new password (which signs them out everywhere) and delete them. There is
always at least one administrator, and you cannot delete yourself or change your own role.

**Forgot the password?** Reset it from the command line. This works while the server is running,
needs no encryption key, and signs out every session of that user:

```sh
docker compose exec companion node server/dist/cli.js list-users
docker compose exec companion node server/dist/cli.js reset-password admin
# → New password for "admin": …  (sign in with it, then change it in Settings → Account)
```

The new password is printed once to your terminal and never logged. In development, use
`pnpm --filter @nsc/server cli reset-password <username>`.

## Installing as an app and offline use

Browsers that support it offer to install the app ("Install" / "Add to Home Screen"). It then
opens in its own window. Installing requires https (or `localhost`).

The service worker (generated by [vite-plugin-pwa](https://vite-pwa-org.netlify.app/) with
Workbox) precaches **only the app itself** (HTML, scripts, styles, icons) and installs a
new version in the background. The browser starts using it once every window of the app is
closed; _Settings → About → Update and restart_ does it at once. It never touches `/api/`, so glucose data, sessions and live
updates always come from the server.

**Search engines:** every instance asks not to be indexed (`<meta name="robots">` and an
`X-Robots-Tag: noindex, nofollow` header on every response), because it is a personal app with
health data. `robots.txt` allows crawling on purpose, so crawlers can see that request.

Separately, and only when _Settings → Data → Keep last data on this device_ is on (the default),
the browser keeps a copy of the most recent dashboard in `localStorage`. If the server can't be
reached when you open the app, that copy is shown with a prominent banner saying when it was
saved and how old it is; it is never updated or shown as live. The copy is deleted when you
sign out, when your session is no longer valid, or when you turn the setting off. On a shared
device, turn it off or sign out.

## Widgets

The current value can also be shown outside the app:

- **Floating window (Windows, Linux, macOS):** in the installed app on desktop Chromium
  (Chrome, Edge), choose **Pop out** on the current glucose card. A small window opens that
  stays on top of other windows. It uses your normal login and closes with the app window.
- **Cinnamon desklet (Linux Mint):** a desktop widget that starts with your computer. See
  [clients/cinnamon-desklet](clients/cinnamon-desklet/README.md).
- **Anything else:** the widget endpoint gives the current value as JSON, for your own widget or
  tool. See [docs/widgets.md](docs/widgets.md).

Desklets and other widgets sign in with a **device token**: an administrator creates one per
device under _Settings → Widgets and devices_. A token can only read the current value (`GET /api/v1/widget`),
nothing else, and you can revoke it there at any time.

## Backup, restore and updates

All state lives in the `companion-data` volume (`/data/companion.db`, a SQLite database in WAL
mode), plus your **encryption key**. Back up both, and store them separately.

```sh
# Consistent online backup (uses SQLite's backup API via Node)
docker compose exec companion node -e "require('node:sqlite').backup(new (require('node:sqlite').DatabaseSync)('/data/companion.db'), '/data/backup.db').then(()=>console.log('ok'))"
docker compose cp companion:/data/backup.db ./companion-backup.db
```

Or stop the container and copy the volume.

**Restore:** stop the container, put the backup at `/data/companion.db` in the volume, delete any
`companion.db-wal` and `companion.db-shm` files, and start the container with the _same_
encryption key.

**Update:** `git pull && docker compose up -d --build`. Database migrations run automatically at
startup, and the volume and settings are kept. Nightscout itself is not touched.

**Lost the encryption key?** Users and settings stay readable, but stored Nightscout credentials
can't be decrypted. Re-enter them in _Settings → Edit_. The stored readings are removed at the
next start and imported from Nightscout again.

## Stored readings

The server copies every reading it fetches from Nightscout into the database, and in the
background imports older history until `NSC_HISTORY_DAYS` (default 730, two years) are stored: a
few days per request, every two seconds, between the normal polls. 90 days take about a minute
and a half, two years about 12 minutes; the newest days come first.
After a restart the dashboard shows the stored readings straight away (marked as not recent
until Nightscout answers), and after downtime the server fetches everything it missed.

- History and insights are read from this copy wherever it is complete; a 1–14 day period that
  it doesn't cover yet is fetched from Nightscout as before. The 30 and 90 day periods use only
  the copy for readings (treatments are always fetched from Nightscout, at most once a minute),
  and say from which date it starts while the import is still running; the page then reloads itself every 3 seconds until it is done.
- Readings older than `NSC_HISTORY_DAYS` are removed, once an hour.
- Deleting a connection deletes its readings. Changing its Nightscout URL removes them too, and
  imports again from the new site.
- A reading deleted or changed in Nightscout after it was copied stays as it was in the copy.
- Size: about 7 KB per day of 5-minute readings (33 KB with 1-minute readings), so two years take
  about 5 MB (24 MB).

## Encryption key and rotation

1. Generate a new key.
2. Set the new key as `NSC_ENCRYPTION_KEY(_FILE)` and the old one as
   `NSC_ENCRYPTION_KEY_PREVIOUS(_FILE)`.
3. Restart. All secrets and stored readings are re-encrypted with the new key at startup; the
   log says `re-encrypted secrets with the current encryption key` (and the same for stored
   readings).
4. Remove `NSC_ENCRYPTION_KEY_PREVIOUS` and restart again. Update your backups.

## Logging

By default (`NSC_LOG_LEVEL=info`) the log holds only key events, one plain-text line each
(time, level, message, then `key=value` fields; error stacks follow on indented lines):

```
2026-12-14T15:18:10.394Z INFO  signed in with a password reqId=req-1 username=alice
```

The key events are:

- startup, the setup token on first run, a new encryption key, shutdown
- sign-ins (password or passkey), failed sign-ins and password changes
- changes to users, connections, passkeys and device tokens (who did it, never secrets)
- Nightscout becoming unreachable (once per outage, or when the cause changes) and reachable
  again; treatments or pump status that can no longer be read
- unexpected errors

To find a problem, set `NSC_LOG_LEVEL=debug`: that adds one line per request (method, path,
status, duration) and every Nightscout poll and retry. `trace` also logs each incoming request
before it is handled. Cookies, CSRF tokens, credentials and device tokens are redacted at every
level, and glucose values are never logged.

## Troubleshooting

| Symptom                                                                 | Cause and fix                                                                                                                                                  |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ports are not available … bind: … forbidden by its access permissions` | On Windows the port is reserved by Hyper-V/WSL (`netsh interface ipv4 show excludedportrange protocol=tcp`). Set `NSC_HOST_PORT` to a free port, e.g. `18080`. |
| Container exits with code 78                                            | Missing or invalid configuration, usually `NSC_ENCRYPTION_KEY`. See `docker compose logs`.                                                                     |
| "Private or local addresses must be on the server allowlist"            | Add the host to `NSC_UPSTREAM_ALLOWLIST`, or use the public https URL.                                                                                         |
| "Nightscout refused access (HTTP 401)"                                  | Wrong token or secret, or the subject lacks the `readable` role.                                                                                               |
| "redirects are not followed"                                            | Use the final URL. Nightscout often redirects http → https or adds a trailing path.                                                                            |
| Status stays "Reconnecting…"                                            | The proxy buffers SSE. Disable buffering and raise the idle timeout (see above).                                                                               |
| Passkey: “could not be verified” behind a proxy                         | Set `NSC_PUBLIC_URL` to the exact address in your browser, with its port. The server log shows the address it expected (`expectedOrigin`).                     |
| Logged out right after login on https                                   | Set `NSC_TRUST_PROXY` so the app sees https, or set `NSC_COOKIE_SECURE` explicitly.                                                                            |
| "Too many requests"                                                     | Login is rate limited to 10 attempts per minute per IP.                                                                                                        |
| Forgot the admin password                                               | `docker compose exec companion node server/dist/cli.js reset-password admin`; see [Accounts](#accounts-passkeys-and-password-reset).                           |
| "Treatments are not shown: …"                                           | The Nightscout credential lacks `api:treatments:read` (or Nightscout is older). Glucose data is not affected; grant the permission or turn treatments off.     |
| "Pump status is not shown: …"                                           | The Nightscout credential lacks `api:devicestatus:read`, which is part of the `readable` role. Glucose data is not affected.                                   |
| No "Battery left (estimate)"                                            | It needs a battery percentage (not only a voltage), and at least 12 hours and 5 points of use in the last 7 days.                                              |

`GET /api/v1/health` reports liveness only. When logged in, the dashboard shows the sync state,
the last successful sync, and the last error.

## Security model

- Every endpoint except `/api/v1/health` and the session endpoints requires a session.
  Mutations also require a CSRF token header and a same-origin `Origin`; managing the connection
  and users requires the administrator role.
- Sessions: random 256-bit ids in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` on https).
  The database stores only a SHA-256 hash of each id.
- Passwords: scrypt. Login and setup are rate limited. Changing the password requires the
  current one and ends all other sessions.
- Nightscout credentials: AES-256-GCM. The key is outside the database, and the row id is bound
  in as AAD.
- Stored readings: compressed and encrypted per connection and day with the same key
  (AES-256-GCM, with the connection and day as AAD). The database shows which days hold data,
  not the readings themselves.
- SSRF: scheme and host policy, a connect-time IP check (which covers DNS rebinding), no
  redirects, timeouts, and a response size cap.
- Strict CSP (`default-src 'self'`, no inline scripts or styles), no third-party requests, no
  analytics. Logs never contain tokens, cookies or glucose values.
- The service worker never caches API responses. The optional offline copy lives only in that
  browser and is removed on sign-out.
- Container: non-root user, read-only root filesystem, all capabilities dropped. The only
  writable path is `/data`.

## Development

Requirements: Node.js 26 (see `.nvmrc`) and pnpm 12.

```sh
pnpm install
cp .env.example .env    # set NSC_ENCRYPTION_KEY, and for a local Nightscout:
                        # NSC_UPSTREAM_ALLOWLIST=localhost,127.0.0.1
pnpm dev                # API on :8080 (Node runs the TypeScript directly), Vite on :5173
```

| Command                                          | What it does                                                                                                   |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                      | ESLint and a Prettier check                                                                                    |
| `pnpm typecheck`                                 | TypeScript strict, all packages                                                                                |
| `pnpm test`                                      | Vitest: unit and integration tests (Fastify, SQLite, mock Nightscout, SSE)                                     |
| `pnpm build`                                     | Builds contracts, server and web                                                                               |
| `pnpm test:e2e`                                  | Playwright against the production build (run `pnpm build` first)                                               |
| `pnpm docker:up` / `docker:down` / `docker:logs` | `docker compose up -d --build` / `down` / `logs -f`                                                            |
| `pnpm docker:build`                              | Build the image locally, tagged `nightscout-companion:latest` plus the Docker Hub `:latest` and `:<version>`   |
| `pnpm screenshots`                               | Builds, then regenerates the README screenshots in `docs/screenshots` from synthetic demo data (a few minutes) |
| `pnpm docker:push`                               | Build for `linux/amd64` and `linux/arm64` and push `:<version>` and `:latest` to Docker Hub                    |

### Publishing the image

`pnpm docker:push` pushes to your docker repository (set in `.env`) with two tags: the `version` from the root `package.json` and `latest`. To publish a release:

1. Bump `version` in `package.json` and commit. Pushing is refused with uncommitted changes, so
   the image always matches a commit (override with `--allow-dirty`).
2. `docker login` once.
3. `pnpm docker:push`. Add `--dry-run` to see the commands first.

The first push creates a buildx builder named `nsc-multiplatform` (`docker-container` driver),
because Docker's default builder can't build for several platforms at once. Set
`NSC_DOCKER_REPO` (in the shell or in `.env`) to push elsewhere, and `NSC_DOCKER_PLATFORMS` to change the platforms. The
image gets OCI labels with the version, the git revision and the source repository.

Layout:

```text
apps/server       Fastify BFF: routes, auth, connections, nightscout adapter, sync, events, persistence
apps/web          Lit app: app shell, pages, components, state (single EventSource), services, styles
packages/contracts  Shared Zod schemas and DTO types (+ a zod-free browser entry)
```

## Further documentation

- [docs/api.md](docs/api.md): API contract, errors and SSE events (OpenAPI at
  `/api/v1/openapi.json` when logged in)
- [docs/nightscout-api.md](docs/nightscout-api.md): supported Nightscout versions, endpoints and
  fields
- [docs/widgets.md](docs/widgets.md): widgets, device tokens and the widget endpoint
- [docs/decisions.md](docs/decisions.md): design decisions and their rationale
- [docs/progress.md](docs/progress.md): work package status, test results, known limitations
- [CHANGELOG.md](CHANGELOG.md): what changed in each version, with upgrade notes
- [TRANSLATING.md](TRANSLATING.md): fixing a translation or adding a language
