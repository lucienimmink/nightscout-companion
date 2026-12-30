# Running it

[← README](../README.md)

- [Backup, restore and updates](#backup-restore-and-updates)
- [Stored readings](#stored-readings)
- [Encryption key and rotation](#encryption-key-and-rotation)
- [Logging](#logging)
- [Troubleshooting](#troubleshooting)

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
| Status stays "Reconnecting…"                                            | The proxy buffers SSE. Disable buffering and raise the idle timeout; see [Reverse proxy](installation.md#reverse-proxy-and-tls).                               |
| Passkey: “could not be verified” behind a proxy                         | Set `NSC_PUBLIC_URL` to the exact address in your browser, with its port. The server log shows the address it expected (`expectedOrigin`).                     |
| Logged out right after login on https                                   | Set `NSC_TRUST_PROXY` so the app sees https, or set `NSC_COOKIE_SECURE` explicitly.                                                                            |
| "Too many requests"                                                     | Login is rate limited to 10 attempts per minute per IP.                                                                                                        |
| Forgot the admin password                                               | `docker compose exec companion node server/dist/cli.js reset-password admin`; see [Accounts](accounts.md#accounts-passkeys-and-password-reset).                |
| "Treatments are not shown: …"                                           | The Nightscout credential lacks `api:treatments:read` (or Nightscout is older). Glucose data is not affected; grant the permission or turn treatments off.     |
| "Pump status is not shown: …"                                           | The Nightscout credential lacks `api:devicestatus:read`, which is part of the `readable` role. Glucose data is not affected.                                   |
| No "Battery left (estimate)"                                            | It needs a battery percentage (not only a voltage), and at least 12 hours and 5 points of use in the last 7 days.                                              |

`GET /api/v1/health` reports liveness only. When logged in, the dashboard shows the sync state,
the last successful sync, and the last error.
