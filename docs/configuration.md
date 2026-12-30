# Configuration reference

[← README](../README.md)

All settings are optional environment variables, except the encryption key. Each `*_FILE`
variant reads the value from a file, for use with Docker secrets.

| Variable                                                                    | Default          | Description                                                                                                                                                                       |
| --------------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NSC_ENCRYPTION_KEY` / `_FILE`                                              | **required**     | 32-byte key (base64 or hex) that encrypts stored credentials.                                                                                                                     |
| `NSC_ENCRYPTION_KEY_GENERATE`                                               | `false`          | `true`: create the file named by `NSC_ENCRYPTION_KEY_FILE` on the very first start (never once a database exists). See [one volume](installation.md#one-volume-for-data-and-key). |
| `NSC_ENCRYPTION_KEY_PREVIOUS` / `_FILE`                                     | –                | Old key(s), comma separated, during rotation.                                                                                                                                     |
| `NSC_SETUP_TOKEN` / `_FILE`                                                 | random, logged   | One-time token for creating the first administrator.                                                                                                                              |
| `NSC_UPSTREAM_ALLOWLIST`                                                    | –                | Hostnames, IPs or CIDRs allowed over http or on private networks.                                                                                                                 |
| `NSC_TRUST_PROXY`                                                           | `false`          | `true`, hop count (e.g. `1`) or proxy IPs/CIDRs. Needed for https detection.                                                                                                      |
| `NSC_COOKIE_SECURE`                                                         | `auto`           | `auto` sets the Secure flag on https requests; `true` or `false` force it.                                                                                                        |
| `NSC_PUBLIC_URL`                                                            | (unset)          | The address you open the app at, e.g. `https://companion.example.org:6443`. Used for passkeys; set it when the proxy doesn't pass on the external port or https.                  |
| `NSC_SESSION_TTL_HOURS`                                                     | `336`            | Session lifetime (14 days).                                                                                                                                                       |
| `NSC_LOGIN_RATE_LIMIT`                                                      | `10`             | Login and setup attempts per minute per client IP.                                                                                                                                |
| `NSC_POLL_INTERVAL_SECONDS`                                                 | `30`             | Nightscout poll interval (10–300). Backs off on errors.                                                                                                                           |
| `NSC_STALE_AFTER_MINUTES`                                                   | `15`             | When the latest reading is older than this, it is shown as "no recent data" (5–60).                                                                                               |
| `NSC_HISTORY_DAYS`                                                          | `730`            | Days of readings to import from Nightscout and keep, encrypted, in the database (1–3650). See [stored readings](operations.md#stored-readings).                                   |
| `NSC_UPSTREAM_TIMEOUT_MS`                                                   | `10000`          | Timeout per Nightscout request.                                                                                                                                                   |
| `NSC_UPSTREAM_MAX_BYTES`                                                    | `16777216`       | Maximum Nightscout response size.                                                                                                                                                 |
| `NSC_PORT` / `NSC_HOST`                                                     | `8080`/`0.0.0.0` | Listen address.                                                                                                                                                                   |
| `NSC_DATA_DIR`                                                              | `/data`          | SQLite location (a volume in Docker).                                                                                                                                             |
| `NSC_LOG_LEVEL`                                                             | `info`           | `info` logs key events only (see [Logging](operations.md#logging)); `debug` adds every request and poll; `trace` everything. Also `warn`, `error`, `fatal`, `silent`.             |
| `NSC_BOOTSTRAP_NIGHTSCOUT_URL` (+ `_NAME`, `_AUTH_TYPE`, `_SECRET`/`_FILE`) | –                | Creates a first connection at startup if none exists. After that, the UI is the source of truth.                                                                                  |

Display preferences (unit, range limits, theme, accent, chart period, treatments on or off) are
saved to your account, so every device you sign in on shows the same. Only "Keep last data on
this device" is set per device.
