# AIUsage for Chrome

Claude Code, ChatGPT Codex, Gemini and Google Antigravity subscription usage in one toolbar popup. See percent used, reset countdowns,
the same even-pace indicators as the Android app, and extra limits or credits when the service provides them.
An expand button opens a wider dashboard. The toolbar badge shows the most concerning current limit.

All services fit in the popup without scrolling; with Antigravity added the cards get a little smaller. Antigravity shows its two pools
(Gemini models, and Claude and GPT models), each with a 5-hour and a weekly limit. Click the **four-square Looks button** beside the expand button to
choose **Big numbers, Rings, Traffic lights, Batteries, One line, Countdown, Colour tiles, Gauges, Columns** or
**One number**. The choice is saved on this device and also applies to the expanded dashboard. Batteries show capacity
left; One number emphasizes each service's tightest limit and keeps both percentages underneath.

Detailed errors open from **Details** on the service card. Model-specific limits, credit notes and other extra facts
are available in the expanded dashboard, so they do not push the main services off the popup.

## Install locally

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Click **Load unpacked** and select this `chrome-extension` folder (the folder containing `manifest.json`).
   If you downloaded the release ZIP, extract it first and select the extracted folder.
3. Pin **AIUsage** using Chrome's puzzle-piece Extensions menu, then click its icon.
4. Click **Connect** for a service. Sign in on its actual website in the same Chrome profile. If you are already
   signed in, that session is used. The extension attempts a refresh when the page finishes loading.
5. Open AIUsage again and click **Refresh all** to see your readings.

No API keys, CLI tokens, desktop app or separate server are needed. Chrome 120 or later is required.
The Android app and extension have separate sign-ins and saved readings.

To update an existing unpacked installation, replace its files with the new package's files in the **same folder**,
then click AIUsage's **Reload** button on `chrome://extensions`. This preserves the extension's saved connections and
appearance. Reopen the popup after reloading and check the version in its footer.

## Refresh and saved readings

- Connected services refresh every 15 minutes while Chrome is running. Chrome may delay background work while
  sleeping or busy. Opening the popup retries readings last attempted more than a minute ago.
- A refresh usually reuses a matching service tab or briefly opens an inactive tab. Gemini needs its rendered
  `/usage` page. Antigravity opens a temporary Settings > Models window and closes it after the attempt.
  **Refresh all**, **Refresh usage**, and **Open and retry** bring that window to the foreground. Scheduled refreshes
  open it in the background. If the four limits do not load, AIUsage reloads the same window once. Pinning the quota
  tab or navigating away leaves it open. For other services, selecting a temporary tab also leaves it open.
- Claude prefers its real usage page and skips public artifact, sign-in and frozen tabs. The extension can read a
  usable document while unrelated resources are still loading, so an endless tab spinner does not block usage.
- If a website asks you to sign in or complete a browser check, open its usage page yourself and then refresh.
  AIUsage does not solve browser checks or bypass them.
- Errors preserve the previous reading and its original timestamp. Antigravity shows **Needs refresh** after a failed
  refresh. Other services show **Saved reading**. Readings older than 20 minutes also show **Saved reading**. A passed reset says **Refresh needed**; it is not treated as current usage.
  A detected sign-out clears that service's readings and pauses scheduled refreshes until you sign in and refresh.
- The badge shows the most concerning current limit's percent used. Grey means one or more readings need refreshing;
  `!` means no current reading is available. This compares limit pressure, not a combined percentage across services.
- **Several accounts.** A Chrome profile is signed in to one Claude and one ChatGPT account at a time, so the extension
  adds what that sign-in can see: in **••• → Add …**, other Claude organizations (for example a Team plan) and other
  ChatGPT workspaces. For Gemini and Antigravity, **••• → Add another Google account** reads Chrome's second, third…
  signed-in Google account (`/u/1/`, `/u/2/`). If Chrome has no such account, Google shows an account that is already
  on screen, and that card says so. Each account gets its own card, named by organization, workspace or email.
  For two separate Claude or ChatGPT logins, use a second Chrome profile with the extension.
- Use a service's **••• → Disconnect** to stop collection and erase its saved usage (with any accounts added to it;
  **Remove this account** removes just one). This leaves your website
  sign-in active. To sign out of the actual service, use its website.

## Privacy and permissions

Unofficial; not affiliated with Anthropic, OpenAI or Google. The same undocumented usage endpoints and page text
used by the Android app may change at any time. The Gemini and Antigravity text parsers currently expect English
headings and reset times. A free or unsupported plan may not expose subscription limits. DeepSeek is not implemented.

- Requests run on **claude.ai**, **chatgpt.com**, **gemini.google.com** and **antigravity.google.com**, using the browser's existing sign-ins.
  Chrome may show its normal website sign-in redirects when opening those sites.
- No passwords, cookie values, CLI credentials, conversation contents or account tokens are stored by the extension.
  ChatGPT's website session token is used transiently inside its tab to request usage and never leaves that tab's code.
- Only normalized percentages, reset dates, plan labels, credit notes, timestamps, error states, refresh status, your selected look and,
  to tell accounts apart, account names (organization, workspace or email) and organization or workspace ids are kept in
  `chrome.storage.local`. Nothing is synced through Chrome Sync or sent to an AIUsage server.
- `storage` keeps readings on this device. `alarms` schedules refreshes. `scripting` reads the usage APIs or rendered
  usage page within those four sites. Host access is limited to those four domains. There is no cookies permission,
  general browsing-history permission, analytics, remote code or advertising.
- The extension does not connect any service until you click Connect. A website cannot send collection commands to it.

## Development

There is no build step and no runtime dependency. Edit the files and click **Reload** on `chrome://extensions`.
Keep the Chrome parsers in `src/parsers.js` aligned with Android's `Parsers.kt` when an endpoint changes.

```sh
npm ci                 # test dependencies only
npm test               # parser, pace, collection and DOM interaction checks
npm run package        # build/AIUsage-Chrome-<version>.zip and an unpacked directory
npm run preview        # sample UI at http://127.0.0.1:8765/tests/preview.html
```

The preview uses clearly labeled sample data, never live accounts. Add `?state=empty`, `?state=error`,
`?state=details` or `?state=accounts` for other states, `&look=rings` (or another look's ID) for a style, and `&view=dashboard` for the expanded layout. Preview and test files are excluded
from release packages. To recreate the toolbar icons from the app's existing bar mark, run `python3 scripts/make-icons.py`.

Bump `version` in `manifest.json`, `package.json` and `package-lock.json` for extension releases. Chrome and Android
have independent version numbers; do not bump the Android version for extension-only changes.
