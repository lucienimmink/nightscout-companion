# Security model

[← README](../README.md)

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
