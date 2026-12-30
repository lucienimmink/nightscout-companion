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

## Contents

- [Development](#development)
- [Layout](#layout)
- [Documentation](#documentation)

Only want to run it? Start with [Installation](docs/installation.md).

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

## Layout

```text
apps/server       Fastify BFF: routes, auth, connections, nightscout adapter, sync, events, persistence
apps/web          Lit app: app shell, pages, components, state (single EventSource), services, styles
packages/contracts  Shared Zod schemas and DTO types (+ a zod-free browser entry)
```

## Documentation

**Running it**

- [docs/installation.md](docs/installation.md): Docker, the first start, connecting to Nightscout,
  a reverse proxy, and Synology
- [docs/configuration.md](docs/configuration.md): every setting
- [docs/accounts.md](docs/accounts.md): users, passkeys and resetting a password
- [docs/app.md](docs/app.md): installing it as an app, offline use, and widgets
- [docs/operations.md](docs/operations.md): backups, updates, stored readings, the encryption key,
  logging and troubleshooting
- [docs/security.md](docs/security.md): the security model

**Working on it**

- [docs/publishing.md](docs/publishing.md): publishing the Docker image
- [docs/api.md](docs/api.md): API contract, errors and SSE events (OpenAPI at
  `/api/v1/openapi.json` when logged in)
- [docs/nightscout-api.md](docs/nightscout-api.md): supported Nightscout versions, endpoints and
  fields
- [docs/widgets.md](docs/widgets.md): widgets, device tokens and the widget endpoint
- [docs/decisions.md](docs/decisions.md): design decisions and their rationale
- [docs/progress.md](docs/progress.md): work package status, test results, known limitations
- [CHANGELOG.md](CHANGELOG.md): what changed in each version, with upgrade notes
- [TRANSLATING.md](TRANSLATING.md): fixing a translation or adding a language
