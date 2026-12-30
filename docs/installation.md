# Installation

[← README](../README.md)

- [Installation (Docker)](#installation-docker)
- [First start](#first-start)
- [Connecting to Nightscout](#connecting-to-nightscout)
- [Reverse proxy and TLS](#reverse-proxy-and-tls)
- [Synology NAS](#synology-nas)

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

The app listens on `127.0.0.1:8080`. Put a [TLS reverse proxy](#reverse-proxy-and-tls) in front of it. To use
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
