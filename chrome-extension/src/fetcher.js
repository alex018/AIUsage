import { readUsageInPage } from "./page-fetch.js";
import { isReusableTabUrl } from "./providers.js";

export function createFetcher(api) {
  const ownedTabs = new Set();
  const onSite = (tab, provider) => {
    try { return new URL(tab.url).origin === provider.origin; } catch { return false; }
  };
  async function ready(tab, provider) {
    if (tab.discarded || tab.frozen || tab.pendingUrl || !onSite(tab, provider)) return false;
    if (tab.status === "complete") return true;
    // A page can have a usable DOM while a subresource keeps Chrome's tab status
    // at "loading" indefinitely. Never wait for that resource to read usage APIs.
    try {
      const results = await api.scripting.executeScript({
        target: { tabId: tab.id }, world: "ISOLATED", injectImmediately: true,
        func: () => ({ origin: location.origin, ready: document.readyState !== "loading" }),
      });
      return results[0]?.result?.origin === provider.origin && results[0].result.ready === true;
    } catch { return false; /* A navigation may still be committing. */ }
  }
  async function waitForPage(id, provider, deadline = Date.now() + 20_000) {
    let offSitePolls = 0;
    while (Date.now() < deadline) {
      const tab = await api.tabs.get(id);
      if (await ready(tab, provider)) return tab;
      if (tab.status === "complete" && !tab.pendingUrl && !onSite(tab, provider)) {
        // Explicit sign-in URLs fail fast; silent Google OAuth redirects (where Chrome omits
        // tab.url without host permission) and initial about:blank commits get a brief window.
        if (tab.url && tab.url !== "about:blank") return tab;
        if (++offSitePolls >= 8) return tab;
      } else {
        offSitePolls = 0;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(`${provider.name}'s usage page did not become ready. Open its usage page in Chrome, let it load, then refresh.`);
  }
  return {
    ownedTabs,
    async fetch(provider) {
      let created, createdWindow;
      try {
        const pattern = provider.id === "antigravity" ? `${provider.origin}/remote*` : `${provider.origin}/*`;
        const tabs = (await api.tabs.query({ url: pattern })).filter(tab =>
          onSite(tab, provider) && !tab.discarded && !tab.frozen && !tab.incognito && isReusableTabUrl(tab.url, provider));
        const score = tab => (tab.url === provider.usageUrl || (provider.id === "gemini" && isReusableTabUrl(tab.url, provider)) ? 100 : 0)
          + (tab.active ? 20 : 0) + (tab.status === "complete" ? 10 : 0);
        tabs.sort((a, b) => score(b) - score(a));
        let tab;
        for (const candidate of tabs) {
          if (await ready(candidate, provider)) { tab = candidate; break; }
        }
        const readTab = async target => {
          if (!target.url || new URL(target.url).origin !== provider.origin) return { status: 401 };
          const results = await api.scripting.executeScript({
            target: { tabId: target.id }, world: "ISOLATED", injectImmediately: true, func: readUsageInPage, args: [provider.id],
          });
          const result = results[0]?.result || { status: 0 };
          if (result.debug) result.debug.tab = created === undefined ? "reused tab" : "new background tab";
          return result;
        };
        if (tab) {
          try {
            const result = await readTab(tab);
            // Reused DOM-scraped tabs can be stale (e.g. closed Antigravity Settings modal); fall back to a fresh tab.
            if (result.status !== 404 && result.status !== 0) return result;
            if (provider.id !== "antigravity" && provider.id !== "gemini" && result.status === 404) return result;
          } catch { /* Stale or navigating tab; fall back to a fresh temporary tab. */ }
        }
        if (provider.id === "antigravity" && api.windows?.create) {
          // Antigravity does not load at all in a background tab (it waits until its page is visible).
          // Open it in a small unfocused window in the corner of the current window; it closes when done.
          const base = await api.windows.getLastFocused?.().catch(() => null);
          const width = 420, height = 560;
          const options = { url: provider.startUrl, type: "popup", focused: false, width, height };
          if (base && Number.isFinite(base.left) && Number.isFinite(base.width)) {
            options.left = Math.max(0, base.left + base.width - width - 16);
            options.top = Math.max(0, base.top + base.height - height - 16);
          }
          const win = await api.windows.create(options);
          createdWindow = win.id;
          tab = win.tabs?.[0] || (await api.tabs.query({ windowId: win.id }))[0];
        } else {
          tab = await api.tabs.create({ url: provider.startUrl, active: false });
        }
        created = tab.id;
        ownedTabs.add(created);
        const deadline = Date.now() + (provider.id === "antigravity" ? 28_000 : 22_000);
        for (let attempt = 0; attempt < 2; attempt++) {
          tab = await waitForPage(tab.id, provider, deadline);
          try {
            const result = await readTab(tab);
            if (result.status !== 0 || attempt === 1 || Date.now() >= deadline - 1_000) return result;
          } catch (error) {
            if (attempt === 1 || Date.now() >= deadline - 1_000) throw error;
          }
          await new Promise(resolve => setTimeout(resolve, 300));
        }
        return { status: 0 };
      } finally {
        if (createdWindow !== undefined) {
          // Close the helper window unless the user has started using it.
          try {
            const win = await api.windows.get(createdWindow, { populate: true });
            if (!win.focused && (win.tabs || []).every(tab => onSite(tab, provider))) await api.windows.remove(createdWindow);
          } catch { /* Already closed by the user. */ }
          if (created !== undefined) ownedTabs.delete(created);
          created = undefined;
        }
        if (created !== undefined) {
          // Never close a temporary tab the user has since selected, navigated off-site or pinned.
          try {
            const tab = await api.tabs.get(created);
            if (!tab.active && !tab.pinned && onSite(tab, provider)) {
              await api.tabs.remove(created);
            }
          } catch { /* Already closed by the user. */ }
          ownedTabs.delete(created);
        }
      }
    },
  };
}
