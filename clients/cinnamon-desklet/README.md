# Cinnamon desklet

A desktop widget for Linux Mint (Cinnamon) that shows the current glucose value, trend, change
and age from your Nightscout Companion server. It is read-only and has no alarms: it is not a
medical device.

## Install

1. In Nightscout Companion, open **Settings → Widgets and devices**, enter a name (for example
   "Mint desklet") and choose **Create token**. Copy the token: it is shown only once.
2. Copy the desklet folder to your desklets folder:

   ```sh
   cp -r "nightscout-companion@pretty-nightscout" ~/.local/share/cinnamon/desklets/
   ```

3. Right-click the desktop → **Add Desklets**, select **Nightscout Companion** and add it.
4. Right-click the desklet → **Configure…**. Enter the address you open Companion at (for
   example `https://companion.example.org`) and the device token.

The desklet refreshes every 60 seconds by default (at least 30). Range colours use their own
limits in the settings, because the app's range limits are stored per browser.

## What it shows

| State                         | Display                                                   |
| ----------------------------- | --------------------------------------------------------- |
| Current                       | `8.1 →` in the range colour, with `Δ +0.2 · 3 min ago`    |
| No recent data                | `⚠ 8.1`, struck through and grey, with its age            |
| Server unreachable or refused | The last value struck through, with the error and its age |
| Not configured                | `—` and a hint to open the settings                       |

A value is never shown as current when it may not be.

## Security

The token is stored in plain text in `~/.config/cinnamon/spices/nightscout-companion@pretty-nightscout/`,
readable by your user account. It can only read the current value. Revoke it in Companion under
**Settings → Widgets and devices** if the computer is lost or shared.

## Updating

Copy the folder again, then right-click the desklet → **Remove**, and add it again (or restart
Cinnamon with <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Esc</kbd>).
