# AIUsage: notes for contributors and coding agents

Android app and home-screen widget (plus a Chrome extension and a Windows app) that show how much of your AI subscription limits you have used
(Claude Code, ChatGPT Codex, Gemini and Google Antigravity: a short window and a weekly one each; Antigravity has
two pools). A fourth service, DeepSeek
(account balance), is planned.

## How it gets the numbers
- You sign in **on the real claude.ai / chatgpt.com / gemini.google.com** inside the app (`LoginActivity`, a WebView).
- A hidden WebView (`WebFetcher`) runs a `fetch()` against the site's own pages with that sign-in's cookies.
  Plain HTTP gets `403` from Cloudflare, so do not replace this with OkHttp.
- Claude: `/api/organizations`, then `/api/organizations/{id}/usage?cedar_ember=1`. Without `cedar_ember=1`,
  `cedar_ember` (free limit resets: `grants[].resets_left`, `resets_total`, `ends_at`) is null. Resets become a note;
  the extension shows them on the Claude card.
  ChatGPT: `/api/auth/session` (gives an access token), then `/backend-api/wham/usage`.
  Gemini: the page `gemini.google.com/usage`; its text is split at the "Current usage" and "Weekly limit" headings
  (the weekly reset line is above its percent). `Parsers.parseReset` understands several wordings of the reset time.
- Antigravity: the web app's Settings > Models & Usage page,
  `antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models`. Two pools ("Gemini Models", "Claude and GPT
  models"), each with "Weekly Limit Remaining" and "Five Hour Limit Remaining" (percent LEFT; stored as used) and
  "...fully refresh in 2 hours, 2 minutes.". Meters carry `group` ("Gemini"/"Claude"); the widget shows each pool as a
  row ("AG Gemini", "AG Claude"), so Antigravity takes two of the widget's five rows (`WidgetStyle.MAX_SERVICES`). Do not use Antigravity's Google OAuth
  client on the phone (accounts have reportedly been suspended for that).
- **Do not use the OAuth tokens of the Claude Code or Codex command-line tools.** Anthropic's consumer terms forbid
  them outside their own apps, and refreshing such a token on a phone would log the computer's tool out (tokens rotate).
- All of this is undocumented and can change at any time. If a service breaks, fix its parser in `Parsers.kt` first.
  The in-app diagnostic log (Copy log) keeps a short copy of the Gemini page text to help with that.
- Google may block sign-in inside a WebView.
- **Several accounts per service** (`Account.kt`). Slot 0 is the first account: the default WebView cookies and the old
  store keys (`snap_claude`), so existing sign-ins keep working. Added slots (`claude~1`) each get their own WebView
  profile (`androidx.webkit` `ProfileStore`, `WebViewFeature.MULTI_PROFILE`, WebView 110+): `Account.applyTo(webView)`
  must run right after the WebView is made (sign-in page, its pop-ups and `WebFetcher`). A profile's cookies can only be
  read on the main thread, so an added account's "signed in" is a stored flag, set by the sign-in screen and cleared on a
  401. A new slot is saved only after its sign-in works. The scripts may return `who` (email or org name) to label accounts.

## Layout (`app/src/main/java/app/aiusage/`)
| File | Job |
|---|---|
| `Providers.kt` | `Provider` enum: login URL, cookie check, JS to run, parser. **Add a service here.** |
| `Account.kt` | One account of a service (slot, WebView profile, sign-in state, label) |
| `Parsers.kt`, `Model.kt`, `Format.kt` | Pure Kotlin (page or JSON to `Snapshot`), unit-tested |
| `Pace.kt` | "Even pace" (share of the window that has passed), status colours, runs-out time. Unit-tested |
| `WebFetcher.kt` | Hidden WebView that runs the JS |
| `Repo.kt`, `Store.kt` | Refresh all accounts; keep the last numbers, errors, added accounts and nicknames |
| `RefreshWorker.kt` | WorkManager: every 15 minutes, and on demand |
| `WidgetDraw.kt` | The ten widget looks, each drawn as one bitmap with Canvas (`WidgetStyle`), for 1 to 4 services |
| `WidgetModel.kt` | Stored numbers (or demo numbers) to what the looks draw |
| `UsageWidget.kt`, `WidgetConfigActivity.kt` | The widget (one ImageView; tap = open the app, top-right = refresh) and its look screen |
| `MainActivity.kt`, `LoginActivity.kt`, `Looks.kt` | The app screen, the sign-in WebView, shared UI |
| `Diag.kt` | Small log of what happened (no passwords, cookie values or page contents except the Gemini usage text) |

## Chrome extension (`chrome-extension/`)

Manifest V3 with a module service worker and a plain HTML/CSS/JavaScript popup. No runtime dependencies or build step.
Load this folder using **Load unpacked** on `chrome://extensions`. Chrome 120+; independent version in `manifest.json`.

- `src/page-fetch.js` runs self-contained, isolated scripts on the real service tabs. Use Chrome's existing website
  sessions, never CLI credentials. The ChatGPT website token must stay inside that script and must not be stored.
- `src/fetcher.js` reuses service tabs or opens temporary inactive tabs; never navigate or close a user's existing tab.
  Antigravity can stall during background loading. Manual refreshes open Settings > Models in a focused temporary
  popup. Automatic refreshes open it unfocused. Close the temporary tab after the attempt if it still shows the usage page.
  `page-fetch.js` opens Settings > Models by accessible name and reads the rendered quota panel.
- Several accounts: a Chrome profile has one Claude and one ChatGPT sign-in, so added accounts are what that sign-in
  can see. Claude organizations (`{ org }`) and ChatGPT workspaces (`{ accountId }`, `ChatGPT-Account-Id` header) come
  from the first account's `accounts` list; Google accounts are `{ authuser }`, read on `/u/N/` (`accountUrl`). The list
  is local `accounts`; each has its own `provider:<id>~<n>` state. Google sends an unknown `/u/N/` to another account,
  so the controller flags a card whose `who` (email) matches another card. Never swap or copy cookies to fake logins.
  When cards do not fit even at 60% zoom, the popup list scrolls.
- `src/parsers.js` and `src/pace.js` port the Android parsers and pace rules. Keep both platforms aligned on API changes.
- `src/controller.js` owns local storage, refresh concurrency, 15-minute alarms and the badge; `src/background.js` wires events.
- `src/ui.js`, `popup.css` and `popup.html` render the popup and expanded dashboard. Treat all provider text as untrusted.
- `src/looks.js` ports all ten Android `WidgetStyle` looks. Store the selection in local `appearance.look`. Three service
  cards fit the 580 px popup; with more (`.services.many`) the subtitle and filters hide and `fitAll()` in `ui.js` zooms the cards down until all fit (no scrolling); errors and look selection overlay it, and extra usage is in the dashboard. Once one service is connected, the others hide (a footer `Hide unused` / `Unhide` button switches; choice kept in `localStorage`).
- Tab readiness means a usable DOM, not a fully loaded tab. Use `injectImmediately` for readiness probes and usage
  reads; prefer the usage page and skip frozen tabs and public artifacts. Do not wait on stalled page subresources.
- Disconnect erases extension readings and stops refresh; leave Chrome's website cookies alone. Failed refreshes retain
  the original timestamp. Expired limits and old readings must not appear current. Sign-out clears old readings.
- `npm ci && npm test` from `chrome-extension` runs parser, collection and DOM tests. `npm run package` creates a ZIP and
  unpacked folder under `chrome-extension/build/`, excluding tests, preview fixtures, dependencies and scripts.
- `npm run preview` serves `tests/preview.html` on port 8765 with explicitly labeled sample data only.
- Extension-only changes do not need an Android version bump. For an extension release, bump manifest/package/lock versions.

## Desktop app (`desktop/`)

Electron tray app for Windows (also runs on a Mac). It mounts the extension's panel (`ui.js` with `bridge.desktop`)
and reuses `parsers.js`, `pace.js`, `looks.js`, `providers.js` and `page-fetch.js`, copied to `app/shared/` by
`npm run sync` (not committed): change them in `chrome-extension/`.

- Like Android, every account signs in on the real site in its own Electron partition (`persist:aiusage-<id>`), so a
  service can have several separate logins. First accounts are `claude`; added ones `claude~1`.
- `main/site.js`: sign-in window (closes itself once the sign-in cookie is there, same cookies as `Providers.kt`) and a
  hidden window that runs `readUsageInPage` in an isolated world. No sign-in cookie means 401 without a request
  (signed-out Claude answers 403). Antigravity's window is shown fully transparent, because it only draws when visible.
- `main/controller.js` answers the extension's panel messages; `main/main.js` has the tray, panel, IPC (own pages only)
  and the 15-minute timer. Do not change the user agent to get past Google's block on embedded sign-in.
- `npm test`, `npm run smoke` (sample data; pictures of the panel), `npm run build:win` (NSIS installer and zip, built on
  a Mac: `scripts/after-pack.cjs` sets the exe icon with resedit instead of Wine). Own version in `desktop/package.json`.
- Electron's install script must be allowed (`allowScripts` in `package.json`, npm 11).

## Android commands
| What | Command |
|---|---|
| Tests | `./gradlew :app:testDebugUnitTest` |
| Build | `./gradlew :app:assembleDebug` (needs JDK 17 or newer and the Android SDK) |
| Install | `adb install -r app/build/outputs/apk/debug/app-debug.apk` |
| Open | `adb shell am start -n app.aiusage.debug/app.aiusage.MainActivity` |

Toolchain: Android Gradle Plugin 9.5 (it compiles Kotlin itself: do not add the `kotlin-android` plugin), Kotlin 2.4,
compileSdk 37, minSdk 26.

## Releases
Bump `versionName` and `versionCode` in `app/build.gradle.kts` for every new build; the app shows its version at the
bottom of its screen.

## Version numbers
The user's rule for all their projects (since 2026-12-31): the version says when it was made.
- The date plus a letter, `YYYYMMDD` + `A`: `20261231A`. The next version of the same day is `B`, then `C`. A new day starts at `A` again.
- Look at the last version before picking the letter, on GitHub too: a version is never used twice. Every build handed to the user gets a new one.
- People see this version everywhere: in the app, in the file name, in commit messages.
- Android: `versionName` is the date version. `versionCode` stays a plain number, +1 for each build: a lower one never installs over a higher one.
- Where only numbers are allowed (the extension's `manifest.json`, `package.json` and `package-lock.json`): `YY.M.DDNN`, with A = 01, B = 02. `20261231A` is `26.12.3101`, `20270105B` is `27.1.502`. The app still shows people the date version.
- Chrome shows `version_name` from `manifest.json` instead of `version`: put the date version there, and let the popup read it.
- Each app in this repo keeps its own version, as before.

## Gotchas
- A widget layout (RemoteViews) may only use allowed view classes. A plain `<View>` makes the whole widget show
  "Can't load widget". Use `ImageView`, `FrameLayout`, `TextView`, etc.
- Every look handles 1 to 5 rows (`WidgetStyle.refH(n)`; three or more use tighter layouts, five the tightest). Debug builds can
  draw all looks into one picture:
  `adb shell am start -n app.aiusage.debug/app.aiusage.GalleryActivity --ei n 5 --es names Claude,Codex,Gemini,AG_Gemini,AG_Claude`
  (add `--ei more 90` for a taller widget), then `adb exec-out run-as app.aiusage.debug cat files/gallery_5.png > gallery.png`.
- Debug builds can draw made-up numbers on the widget:
  `adb shell am broadcast -n app.aiusage.debug/app.aiusage.UsageWidget -a app.aiusage.DEMO --ez on true --ei n 4`
  (`--ez on false` to stop).
