# AIUsage

An Android home-screen widget and Chrome extension that show how much of your AI subscription limits you have used:
**Claude Code**, **ChatGPT Codex**, **Gemini** and **Google Antigravity** (a short window and a weekly one each;
Antigravity has two pools), so you can pace yourself.
A fourth service, DeepSeek balance, is planned.

> **Unofficial.** Not affiliated with, endorsed by or supported by Anthropic, OpenAI or Google. "Claude", "ChatGPT",
> "Codex", "Gemini" and "Antigravity" are trademarks of their owners and are used only to say what the app works with.
> It reads the same pages you can open in a browser, through interfaces that are **not documented** and can change at any
> time, so it may stop working until it is updated. Use it at your own risk and follow each service's terms.

## What it does
- Shows percent used, when each limit resets, and a status: **On track**, **A bit fast** or **Too fast**.
- Draws a dotted **even pace** mark on every bar: where you would be if you used the limit evenly over its window
  (a week is about 14% a day). A bar past the mark means you are using it faster than average.
- Ten widget looks (big numbers, rings, traffic lights, batteries, one line, countdown, colour tiles, gauges, columns,
  one number). Each looks right with one to four services.
- Every widget on your home screen has its own look and its own services, so you can have several different ones.
- A big refresh button on the widget with clear feedback when you tap it.
- Several accounts per service (for example two Claude accounts). Each has its own card in the app and its own row on
  the widget ("Claude 2", or a short name you give it). Needs Android System WebView 110 or newer.

## Chrome extension

The [Chrome extension](chrome-extension/README.md) shows the same services in a toolbar popup, with reset
countdowns, pace indicators, ten selectable looks, a usage badge and a wider dashboard. Three services fit in the
popup; with Antigravity added the cards get a little smaller so all stay in view. It uses your existing Chrome sign-ins and refreshes
every 15 minutes while Chrome runs. No API key or Android app is needed.

To install, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select the
[`chrome-extension`](chrome-extension) folder. Pin **AIUsage**, open it, and click **Connect** for each service.
Sign in on the service's website, then open the popup and click **Refresh all**.

## Windows app

The [Windows app](desktop/README.md) puts the same panel in the Windows tray. Like the Android app, you sign in on
the real sites inside it, and every account has its own storage, so it can show several Claude, Codex, Gemini or
Antigravity accounts at once. It runs on a Mac too.

## How it works
On Android, you sign in on the real sites inside the app. A hidden WebView then asks each site's own pages for your usage,
the same way the site's usage page does, and the numbers are drawn onto the widget. Nothing leaves your phone.
Details are in [`CLAUDE.md`](CLAUDE.md). In Chrome, requests run in real website tabs with that browser profile's
sign-ins. Saved readings stay on the computer; the [extension privacy notes](chrome-extension/README.md#privacy-and-permissions)
explain its three permissions and refresh behavior.

## Privacy
- The app talks only to claude.ai, chatgpt.com, gemini.google.com and antigravity.google.com (and Google's sign-in). There is no server of
  ours, no analytics and no ads.
- The app never sees your password. It keeps only the sign-in cookies the sites set, in the WebView's private storage
  on your phone (each added account in its own separate WebView profile). **Disconnect** or **Remove** deletes them.
- Permissions: internet, network state and vibrate (a short buzz when you tap refresh).
- A small diagnostic log stays on the phone. You can copy or clear it from the app.

## Build
You need JDK 17 or newer and the Android SDK (platform 37).

```bash
./gradlew :app:testDebugUnitTest   # unit tests
./gradlew :app:assembleDebug       # APK in app/build/outputs/apk/debug/
```

Install the APK, open **AI Usage**, tap **Connect** for each service, then add the widget from the home screen's widget
list (or from the button in the app) and pick a look.

## Contributing
Issues and pull requests are welcome. The most useful ones: a service whose page changed (fix its parser in
`Parsers.kt`, with a test), a new service (`Providers.kt`) and new widget looks (`WidgetDraw.kt`).

## License
[MIT](LICENSE)
