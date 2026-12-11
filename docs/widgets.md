# Widgets

Ways to see the current value outside the dashboard. None of them has alarms: keep using
your CGM app, pump or Nightscout alarms.

| Where                 | How                                              | Signs in with     |
| --------------------- | ------------------------------------------------ | ----------------- |
| Windows, Linux, macOS | **Pop out** in the installed app                 | your normal login |
| Linux Mint (Cinnamon) | [desklet](../clients/cinnamon-desklet/README.md) | a device token    |
| Anything else         | the [widget endpoint](#widget-endpoint)          | a device token    |

## Floating window (Pop out)

In the installed app on desktop Chromium (Chrome, Edge), the current glucose card has a **Pop
out** button. It opens a small window that stays on top of other windows, using the browser's
Document Picture-in-Picture feature. It shows the same value, trend, range, change and age as
the dashboard, follows your theme, unit and range limits, and updates live.

- It belongs to the app window: closing or reloading the app closes it. Open it again after
  starting the app.
- Browsers that don't support it (Firefox, Safari, Android) don't show the button.

## Device tokens

Desklets and other widgets can't use your browser login, so they use a device token instead.
An administrator creates one per device under **Settings → Widgets and devices**; viewers can
see and revoke their own tokens there, but not create new ones:

- The token is shown **once**, when it is created. Only a hash is stored on the server.
- It opens only `GET /api/v1/widget`: the current value. Not the history, the connection or the
  settings.
- The list shows when each token was last used (to within 5 minutes). **Revoke** stops it
  immediately.

**Address with token.** For tools that can't send an Authorization header, Companion also shows
the address with the token in it (`…/api/v1/widget?token=nscd_…`). Keep it private: it contains
the token, and anyone who has it can read your current value until you revoke the token.
Companion never logs the token, but a reverse proxy in front of it may log full addresses; turn
off query logging there, or accept that risk.

## Widget endpoint

See [api.md](api.md#widget-endpoint) for the response format, to build your own widget.
