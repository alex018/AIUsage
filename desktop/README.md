# AIUsage for Windows (and Mac)

A tray app with the same panel as the [Chrome extension](../chrome-extension/README.md), but it signs in like the
Android app: on the real sites, inside the app, with **separate storage for every account**. So you can show two
Claude accounts (or Codex, Gemini, Antigravity) at once, which one Chrome profile cannot do.

## Install (Windows)

Run `AIUsage-Setup-<version>.exe`, or unpack `AIUsage-Windows-<version>.zip` and run `AIUsage.exe`.
It is not signed with a paid certificate, so the first time Windows says "Windows protected your PC": choose
**More info**, then **Run anyway**.

## Use

- Click the tray icon (bottom right; it may be under the ^ arrow) to open the panel. Right-click for the menu:
  dashboard, refresh, **Start with Windows**, quit. Closing the panel keeps AIUsage in the tray.
- **Connect** a service, sign in on the real site in the window that opens. It closes by itself once you are signed in.
- **••• → Add another … account** signs in a second (third…) account in its own storage.
- **••• → Disconnect** (or **Remove this account**) erases that account's sign-in from AIUsage only.
- Every account is read every 15 minutes. If a site asks for a check or a new sign-in, use **Sign in ↗** or
  **Open usage page** on that card.
- Google may refuse to sign in inside an app (as on Android). Claude and ChatGPT sign-ins work by email too.

## Privacy

The app talks only to the services' own sites. It never sees your password. Each account's cookies stay in its own
browser storage in the app's data folder; readings and settings are in `aiusage.json` there. No server, no tracking.

## Develop

```
npm ci
npm test         # logic tests
npm start        # run it (Mac or Windows)
npm run smoke    # sample numbers only: pictures of the panel and dashboard, then quit
npm run build:win  # Windows installer and zip in dist/ (works on a Mac: no Wine needed)
npm run build:mac  # unsigned Mac app in dist/
```

The panel, looks, pace rules, parsers and page reader are the Chrome extension's files, copied into `app/shared/`
by `npm run sync` (part of every command above). Fix them in `chrome-extension/` so both stay the same.
