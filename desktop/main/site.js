// The real websites, each account in its own browser storage (partition). Like the Android app: a visible window to
// sign in, and a hidden one that runs the shared page reader (readUsageInPage) on the site with that account's cookies.
import { BrowserWindow, session } from "electron";
import { providerById, baseId } from "../app/shared/providers.js";
import { readUsageInPage } from "../app/shared/page-fetch.js";
import { SIGN_IN, partitionFor, onSignInPage } from "./services.js";

const ISOLATED_WORLD = 1001; // like the extension's ISOLATED world: the site's own scripts cannot reach it
const prepared = new Set();

/** The account's browser storage, locked down: sites get no camera, microphone, location or notifications. */
export function sessionFor(accountId) {
  const partition = partitionFor(accountId);
  const ses = session.fromPartition(partition);
  if (!prepared.has(partition)) {
    prepared.add(partition);
    ses.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === "clipboard-sanitized-write"));
    ses.setPermissionCheckHandler((_contents, permission) => permission === "clipboard-sanitized-write");
  }
  return { partition, ses };
}

export async function hasSignInCookie(accountId) {
  const provider = providerById(baseId(accountId));
  const rule = SIGN_IN[provider.id];
  const { ses } = sessionFor(accountId);
  const cookies = await ses.cookies.get({ url: rule.cookieUrl });
  return cookies.some(cookie => rule.isSignInCookie(cookie.name));
}

/** Erase everything of one account: cookies, storage and cache. Other accounts are not touched. */
export async function clearAccount(accountId) {
  const { ses } = sessionFor(accountId);
  await ses.clearStorageData();
  await ses.clearCache();
}

const siteWindows = new Map();

/**
 * Opens [accountId]'s site: its sign-in page, or [url]. Without [keepOpen] it closes by itself once signed in.
 * Resolves with whether the account is signed in when the window is gone.
 */
export function signIn(accountId, { url, keepOpen = false, icon } = {}) {
  const provider = providerById(baseId(accountId));
  const rule = SIGN_IN[provider.id];
  const open = siteWindows.get(accountId);
  if (open && !open.window.isDestroyed()) {
    open.window.show();
    open.window.focus();
    return open.done;
  }
  const { partition } = sessionFor(accountId);
  const title = `${provider.detail} · ${keepOpen ? "usage page" : "sign in"} · the real ${new URL(rule.cookieUrl).hostname}. AIUsage never sees your password.`;
  const win = new BrowserWindow({
    width: 1040, height: 780, title, icon, autoHideMenuBar: true,
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.on("page-title-updated", event => event.preventDefault()); // keep saying which site and account this is
  // "Continue with Google" and similar open a pop-up that reports back to the page: keep it in this account's storage.
  win.webContents.setWindowOpenHandler(() => ({
    action: "allow",
    overrideBrowserWindowOptions: { parent: win, autoHideMenuBar: true, icon,
      webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } },
  }));
  let finished = false;
  const check = async () => {
    if (keepOpen || finished || win.isDestroyed()) return;
    const at = win.webContents.getURL();
    let host = "";
    try { host = new URL(at).hostname; } catch { /* not loaded yet */ }
    if (host === new URL(rule.cookieUrl).hostname && !onSignInPage(at) && await hasSignInCookie(accountId)) {
      finished = true;
      setTimeout(() => { if (!win.isDestroyed()) win.close(); }, 600);
    }
  };
  win.webContents.on("did-navigate", check);
  win.webContents.on("did-navigate-in-page", check);
  win.webContents.on("did-finish-load", check);
  const done = new Promise(resolve => {
    win.on("closed", async () => {
      siteWindows.delete(accountId);
      resolve(await hasSignInCookie(accountId).catch(() => false));
    });
  });
  siteWindows.set(accountId, { window: win, done });
  win.loadURL(url || rule.loginUrl).catch(() => { /* redirects abort the first load; that is fine */ });
  return done;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Reads usage as [accountId] in a hidden window. Cloudflare's check page reloads into the real page, so anything but
 * an answer (200), a sign-out (401) or a gone account (410) is retried until the time is up.
 */
export async function fetchUsage(provider, accountId) {
  // Like Android: no sign-in cookie, no request (signed-out Claude answers 403, which would look like a site check).
  if (!(await hasSignInCookie(accountId))) return { status: 401 };
  const antigravity = provider.id === "antigravity";
  const { partition } = sessionFor(accountId);
  const win = new BrowserWindow({
    show: false, width: 1100, height: 820, skipTaskbar: true, focusable: !antigravity,
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  if (antigravity) {
    // Antigravity draws its usage panel only while visible: show it, but fully transparent and unfocused.
    win.setOpacity(0);
    win.showInactive();
  }
  const deadline = Date.now() + (antigravity ? 45_000 : 40_000);
  let last = { status: 408 }, offSiteSince = 0;
  try {
    win.loadURL(provider.startUrl).catch(() => {});
    while (Date.now() < deadline) {
      await sleep(1200);
      if (win.isDestroyed()) break;
      const at = win.webContents.getURL();
      let origin = "";
      try { origin = new URL(at).origin; } catch { /* about:blank */ }
      if (origin !== provider.origin) {
        // Sent to a sign-in page (and staying there): signed out.
        if (!win.webContents.isLoading() && origin && origin !== "null") {
          offSiteSince ||= Date.now();
          if (onSignInPage(at) || Date.now() - offSiteSince > 4000) return { status: 401 };
        }
        continue;
      }
      offSiteSince = 0;
      if (onSignInPage(at)) return { status: 401 }; // the site's own sign-in page (claude.ai/login)
      const code = `(${readUsageInPage.toString()})(${JSON.stringify(provider.id)}, ${antigravity ? deadline : "undefined"})`;
      try {
        const result = await Promise.race([
          win.webContents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code }], true),
          sleep(Math.max(1000, deadline - Date.now())).then(() => ({ status: 408 })),
        ]);
        if (result && [200, 401, 410].includes(result.status)) return result;
        if (result?.status) last = result;
      } catch {
        // The page navigated while the reader ran (a check page reloading): try again on the new page.
      }
    }
    return last;
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}
