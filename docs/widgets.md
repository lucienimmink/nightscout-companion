# Widgets

Three ways to see the current value outside the dashboard. None of them has alarms: keep using
your CGM app, pump or Nightscout alarms.

| Where                 | How                                              | Signs in with     |
| --------------------- | ------------------------------------------------ | ----------------- |
| Windows, Linux, macOS | **Pop out** in the installed app                 | your normal login |
| Linux Mint (Cinnamon) | [desklet](../clients/cinnamon-desklet/README.md) | a device token    |
| Android home screen   | a widget app such as KWGT (below)                | a device token    |

## Floating window (Pop out)

In the installed app on desktop Chromium (Chrome, Edge), the current glucose card has a **Pop
out** button. It opens a small window that stays on top of other windows, using the browser's
Document Picture-in-Picture feature. It shows the same value, trend, range, change and age as
the dashboard, follows your theme, unit and range limits, and updates live.

- It belongs to the app window: closing or reloading the app closes it. Open it again after
  starting the app.
- Browsers that don't support it (Firefox, Safari, Android) don't show the button.

## Device tokens

Desklets and widget apps can't use your browser login, so they use a device token instead.
Create one per device under **Settings → Widgets and devices**:

- The token is shown **once**, when it is created. Only a hash is stored on the server.
- It opens only `GET /api/v1/widget`: the current value. Not the history, the connection or the
  settings.
- The list shows when each token was last used (to within 5 minutes). **Revoke** stops it
  immediately.

## Android with KWGT

Android web apps can't add home screen widgets. [KWGT](https://kustom.rocks/) can show a value
from a web address instead. KWGT can't send an Authorization header, so it uses the address with
the token in it that Companion shows when you create a token
(`https://…/api/v1/widget?token=nscd_…`).

1. In Companion, create a token named, for example, "Phone widget", and copy the **address with
   token**.
2. Add a KWGT widget to the home screen, open it in KWGT, and add a text item.
3. Set the text to a formula (replace the address):

   ```text
   $wg("https://companion.example.org/api/v1/widget?token=nscd_…", json, ".text")$
   ```

   For mg/dL add `&unit=mg/dL` to the address. The age:

   ```text
   $wg("…same address…", json, ".ageMinutes")$ min
   ```

4. Optional colour by range: set the text colour to a formula such as

   ```text
   $if(wg("…", json, ".status") != ok, #9A9996, wg("…", json, ".valueMgDl") < 70, #FFA348, wg("…", json, ".valueMgDl") > 180, #F8E45C, #57E389)$
   ```

KWGT decides itself how often it fetches web content, and may cache it for several minutes.
Always check the age next to the value. The exact `wg` syntax and refresh options are described
in KWGT's own documentation.

**Keep the address private.** It contains the token: anyone who has it can read your current
value until you revoke the token. Companion never logs the token, but a reverse proxy in front
of it may log full addresses; turn off query logging there, or accept that risk.

## Widget endpoint

See [api.md](api.md#widget-endpoint) for the response format, to build your own widget.
