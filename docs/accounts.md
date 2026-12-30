# Accounts, passkeys and password reset

[← README](../README.md)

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
