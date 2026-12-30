# Changelog

All notable changes to Nightscout Companion. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Before 1.0, a minor version (0.x) can contain
changes that need attention when updating; they are listed under **Upgrade notes**.

## [Unreleased]

### Added

- **Pump battery time left** on the pump and sensor card: an estimate from how fast the battery
  percentage went down in the past 7 days, leaving out charging. Not shown for pumps that only
  report a voltage, or while there is less than about half a day of use to go by.
- **Settings → About → Update and restart** gets the newest version of the app and restarts it
  right away. Before, a new version was only used once every window of the app was closed.
- **Pump and sensor card** on the dashboard: insulin and carbs on board, reservoir, pump
  battery, time of the latest pump data, and the age of the infusion set, reservoir and
  sensor, as uploaded to Nightscout by AAPS, Loop, Trio, tconnectsync or another uploader. Only what is reported is shown, old values are
  labelled with their age, and without pump data there is no card. Needs
  `api:devicestatus:read`, which is part of the `readable` role.

### Security

- Without signing in, it was possible to find out whether certain files existed on the server
  outside the web app's folder. Their contents could not be read.
- Without signing in, addresses with thousands of slashes could keep the server busy and make it
  slow for everyone.

## [0.3.1] - 2026-12-18

### Added

- `pnpm screenshots` builds the app and regenerates the README screenshots in one go,
  including a new one of the history on a phone.

### Changed

- **Prediction:** based on all readings of the last 20 minutes instead of only the last two,
  with recent readings counting most, so one noisy reading no longer swings the forecast. It
  needs at least three readings spread over about 10 minutes.
- **History on phones:** the day and the period share one compact toolbar: the date switcher,
  and the period as a drop-down instead of six buttons in two rows, with the dates it covers as
  a caption below. A chart now fits on the screen below it.
- **History:** the low events and average charts have a value axis: an axis line with round
  values from zero and faint gridlines. The limits of the target range are labelled on the
  right of the average chart.

### Fixed

- **History on phones:** a chart tab tapped while a new period was loading could open another
  chart than the one tapped.
- The web app's own files no longer count towards the server's rate limit of 600 requests a
  minute. Each load of the app fetches dozens of them, so a few reloads or open tabs could
  block the app with "Too many requests".

## [0.3.0] - 2026-12-15

### Added

- **History: low events by time of day.** A bar per 3 hours of the day counts how often glucose
  was below your low limit for at least 15 minutes, by when it started (the international
  consensus definition). The tooltip and the table also say how many went below the urgent-low
  limit.
- **History: average by time of day.** A bar per 3 hours of the day with the mean glucose, over
  the target range. The heading shows the average of the whole period, and a bar whose average is
  above or below the target range is drawn in the warning color (also said in the tooltip, the
  legend and the table).
- **History on phones:** one chart at a time instead of one long column. A view switcher under
  the period chooses between Readings (1 and 3 days), Pattern, Lows, Average and Statistics; the
  choice is kept when you change the period.
- **Settings → Stored data:** the stored readings in numbers: readings, days, oldest and newest
  reading, the complete period, how long they are kept, the typical interval, and the size
  before and after compression. No glucose values. Also available as `GET /api/v1/storage`.

### Changed

- **Readings are kept for two years** by default (`NSC_HISTORY_DAYS` 730, was 90).
- **History:** the daily pattern is shown for every period, also 1 and 3 days. Under 14 days it
  still says that 14 days give a more reliable pattern.
- **History:** time in range and the statistics are separate panels. The statistics are a
  list of rows with the value on the right, like a GNOME settings page, and "How is this
  calculated?" opens as the last row of that list. Both panels move smoothly when you change
  the period.
- **History:** time in range and the statistics are shown next to each other when the window
  is wide enough, and one below the other otherwise.
- For translators: `pattern.summary` and `pattern.fewDays` now get the number of days as a
  whole phrase ("14 days"), so it is correct for 1 day too; `pattern.needsDays` and
  `pattern.needsDaysNow` are gone. New: `slots.*`, `storage.*`, `history.lows*`,
  `history.average*`, `history.view*` and `settings.storage*`. All languages have been updated.
- For translators: `history.stats` is now just the heading "Statistics"; it used to be "Time
  in range and statistics". All languages have been updated.
- Translations use Markdown `**bold**` for emphasis instead of HTML tags. Translation files may
  no longer contain any HTML; see [TRANSLATING.md](TRANSLATING.md).

### Fixed

- On narrow screens the header stays visible during page transitions, like the bottom bar.
  Before, it disappeared behind the sliding page when the page was scrolled.

### Upgrade notes

- The default `NSC_HISTORY_DAYS` is now 730. After updating, the server imports older history
  from Nightscout in the background until two years are stored (about 12 minutes; the newest
  days first), and the database grows to about 5 MB (24 MB with 1-minute readings). Set
  `NSC_HISTORY_DAYS=90` to keep the old behaviour.

## [0.2.0] - 2026-12-11

### Added

- **Translations:** the app is available in English, Chinese (Simplified), Hindi, Spanish,
  Arabic, French, Bengali, Portuguese, Russian, Urdu and Dutch. Arabic and Urdu are laid out
  right to left. The browser's language is used unless you choose one under
  **Settings → Appearance → Language**. See [TRANSLATING.md](TRANSLATING.md) to improve a
  translation or add a language.
- **User management:** administrators can add, edit and delete users and choose their role
  (administrator or viewer). There is always at least one administrator, and you can't delete
  yourself or change your own role.
- **Settings saved to your account:** theme, accent, unit, range limits, period and the other
  display settings follow you to every device, and changes reach your other open devices
  straight away.
- **Stored history:** the server keeps its own encrypted copy of your readings (90 days by
  default, `NSC_HISTORY_DAYS`). It fetches new readings as they arrive and imports older ones
  in the background.
- **History periods of 7, 14, 30 and 90 days**, with a **daily pattern** (median and the middle
  50% and 90% of readings by time of day) and **GMI**, the estimated HbA1c, from 14 days with
  enough data.
- **Carbs, bolus, basal and total insulin per day** in the history statistics. Basal is worked
  out from the Nightscout profile and the temp basals, like Nightscout does.
- **Passkeys:** sign in with a fingerprint, face, screen lock or security key instead of your
  password. Manage them under **Settings → Security**.
- **Widgets:** device tokens that can only read the current glucose value, a widget endpoint
  for your own tools, a Cinnamon desklet for Linux Mint, and a small floating window that stays
  on top (desktop Chromium).
- The current glucose value is shown in the window and tab title of the installed app.
- **Prediction** on the dashboard chart, up to 2 hours ahead. It is off by default, and always
  marked as an estimate that is not for treatment decisions.
- Settings are grouped into categories: a sidebar on desktop, a list with a back button on
  phones.
- Page changes and period changes use smooth view transitions, and none when your device asks
  for reduced motion.
- `NSC_PUBLIC_URL`, for passkeys behind a proxy that doesn't pass on the external address or
  port.
- Podman can be used instead of Docker for the build and publish scripts.

### Changed

- **Device tokens** for widgets can only be created by administrators. Viewers can still see and
  revoke their own.
- **Viewers** can test the Nightscout connection but no longer add, change or remove it.
- **Quieter logs:** the default level (`info`) logs key events only, such as sign-ins, changes
  to users and connections, and Nightscout going down or coming back. Every request and poll
  is logged at `debug`.
- From 7 days on, the history page shows the daily pattern and statistics instead of a chart
  of every reading.
- While older readings are being imported, the history page updates itself every few seconds;
  the Refresh button is gone.
- Chart tooltips stay inside the window and never add a scrollbar.
- Charts cross-fade to a new period instead of animating every point, which is much lighter.
- The time in range card shows the average.
- Dates and numbers follow the language list of your browser.
- Unknown pages return a real "page not found", and every page has its own title.

### Fixed

- View transitions no longer cancel each other when you change pages quickly.
- The limit on live connections counts per session instead of per IP address, so several
  people in one household no longer block each other.

### Upgrade notes

- The database is updated automatically on the first start. Make a backup first (see
  [Backup, restore and updates](docs/operations.md#backup-restore-and-updates)).
- After updating, the server starts importing up to 90 days of readings from Nightscout. Set
  `NSC_HISTORY_DAYS` to keep fewer.
- Existing display settings are taken over from the first browser that signs in to each
  account.
- Viewers who created device tokens keep them, but can't create new ones.

## [0.1.3] - 2026-12-09

### Added

- View transitions between pages.

## [0.1.2] - 2026-12-09

### Changed

- New form and settings styling, after GNOME's libadwaita.
- Simpler Docker setup with a single volume: `NSC_ENCRYPTION_KEY_GENERATE=true` creates the
  encryption key file inside the data folder on the very first start (never when a database
  already exists).
- Removed accent colors that could be mistaken for glucose range colors.

## [0.1.1] - 2026-12-09

The first tagged release.

### Added

- A read-only dashboard on top of an existing Nightscout site: current glucose with trend and
  change, a chart of the last 3 to 24 hours, and time in range.
- History of any day or 3 days, with statistics and how they are calculated.
- Live updates via Server-Sent Events, from one poller on the server.
- Setup in the browser with a one-time setup token; the Nightscout address and credentials are
  stored encrypted on the server.
- Read-only treatments (carbs and insulin) as markers in the charts.
- Password change, and password reset from the command line.
- Installable as an app (PWA), with the last data kept on the device for offline use, always
  labelled with its age.
- Light, dark and system themes with a choice of accent colors.
- One Docker image for the API and the web app.
- Light animations in the charts, README screenshots, and no indexing by search engines.

[Unreleased]: https://github.com/lucienimmink/nightscout-companion/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/lucienimmink/nightscout-companion/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/lucienimmink/nightscout-companion/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/lucienimmink/nightscout-companion/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/lucienimmink/nightscout-companion/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/lucienimmink/nightscout-companion/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/lucienimmink/nightscout-companion/releases/tag/v0.1.1
