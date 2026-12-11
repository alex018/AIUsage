import { readUsageInPage } from "./page-fetch.js";
import { isReusableTabUrl } from "./providers.js";

export function createFetcher(api) {
  const ownedTabs = new Set();
  const onSite = (tab, provider) => {
    try { return new URL(tab.url).origin === provider.origin; } catch { return false; }
  };
  async function probe(tabId) {
    try {
      const [page] = await api.scripting.executeScript({
        target: { tabId }, world: "ISOLATED", injectImmediately: true,
        func: () => ({ origin: location.origin, ready: document.readyState !== "loading" }),
      });
      return page;
    } catch { return undefined; /* A navigation may still be committing. */ }
  }
  async function ready(tab, provider) {
    if (tab.discarded || tab.frozen || tab.pendingUrl || !onSite(tab, provider)) return false;
    if (tab.status === "complete") return true;
    // A page can have a usable DOM while a subresource keeps Chrome's tab status
    // at "loading" indefinitely. Never wait for that resource to read usage APIs.
    const page = await probe(tab.id);
    return page?.result?.origin === provider.origin && page.result.ready === true;
  }
  async function waitForPage(id, provider, deadline) {
    let offSitePolls = 0;
    while (Date.now() < deadline) {
      const tab = await api.tabs.get(id);
      if (await ready(tab, provider)) return tab;
      if (tab.status === "complete" && !tab.pendingUrl && !onSite(tab, provider)) {
        // Explicit sign-in URLs fail fast; silent Google OAuth redirects (where Chrome omits
        // tab.url without host permission) and initial about:blank commits get a brief window.
        if (tab.url && tab.url !== "about:blank") return tab;
        if (++offSitePolls >= 16) return tab;
      } else {
        offSitePolls = 0;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(`${provider.name}'s usage page did not become ready. Open its usage page in Chrome, let it load, then refresh.`);
  }

  async function readTab(provider, tab, source) {
    if (!onSite(tab, provider)) return { status: 401 };
    const [reading] = await api.scripting.executeScript({
      target: { tabId: tab.id },
      world: "ISOLATED", injectImmediately: true, func: readUsageInPage, args: [provider.id],
    });
    const result = reading?.result || { status: 0 };
    if (result.debug) result.debug.tab = source;
    return result;
  }

  async function readFreshPage(id, provider, source) {
    const deadline = Date.now() + (provider.id === "antigravity" ? 28_000 : 22_000);
    for (let attempt = 0; attempt < 2; attempt++) {
      const tab = await waitForPage(id, provider, deadline);
      try {
        const result = await readTab(provider, tab, source);
        if (result.status !== 0 || attempt === 1 || Date.now() >= deadline - 1_000) return result;
      } catch (error) {
        if (attempt === 1 || Date.now() >= deadline - 1_000) throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
    return { status: 0 };
  }

  async function refreshAntigravity(provider, usageTab) {
    const base = await api.windows.getLastFocused().catch(() => null);
    const width = 960, height = 720;
    const url = new URL(provider.startUrl);
    const accountPath = usageTab && new URL(usageTab.url).pathname;
    if (/^\/u\/\d+\/remote\/?$/.test(accountPath)) url.pathname = accountPath;
    const options = { url: url.href, type: "popup", focused: false, width, height };
    if (base && Number.isFinite(base.left) && Number.isFinite(base.width)) {
      options.left = Math.max(0, base.left + base.width - width - 16);
      options.top = Math.max(0, base.top + base.height - height - 16);
    }
    const win = await api.windows.create(options);
    const tab = win.tabs?.[0] || (await api.tabs.query({ windowId: win.id }))[0];
    ownedTabs.add(tab.id);
    try {
      return await readFreshPage(tab.id, provider, "new window");
    } finally {
      try {
        const current = await api.tabs.get(tab.id);
        if (current.windowId === win.id && !current.pinned &&
            isReusableTabUrl(current.url, provider) && !current.pendingUrl) {
          await api.tabs.remove(tab.id);
        }
      } catch { /* The user may have closed the tab already. */ }
      ownedTabs.delete(tab.id);
    }
  }

  return {
    ownedTabs,
    async fetch(provider) {
      let created;
      try {
        const tabs = (await api.tabs.query({ url: `${provider.origin}/*` })).filter(tab =>
          onSite(tab, provider) && !tab.discarded && !tab.frozen && !tab.incognito && isReusableTabUrl(tab.url, provider));
        const score = tab => (tab.url === provider.usageUrl || (provider.id === "gemini" && isReusableTabUrl(tab.url, provider)) ? 100 : 0)
          + (tab.active ? 20 : 0) + (tab.status === "complete" ? 10 : 0);
        tabs.sort((a, b) => score(b) - score(a));
        if (provider.id === "antigravity") return await refreshAntigravity(provider, tabs[0]);
        let tab;
        for (const candidate of tabs) {
          if (await ready(candidate, provider)) { tab = candidate; break; }
        }
        if (tab) {
          try {
            const result = await readTab(provider, tab, "reused tab");
            if (result.status !== 404 && result.status !== 0) return result;
            if (provider.id !== "gemini" && result.status === 404) return result;
          } catch { /* Stale or navigating tab; fall back to a fresh temporary tab. */ }
        }
        tab = await api.tabs.create({ url: provider.startUrl, active: false });
        created = tab.id;
        ownedTabs.add(created);
        return await readFreshPage(created, provider, "new background tab");
      } finally {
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
