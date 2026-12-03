import { readUsageInPage } from "./page-fetch.js";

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
  async function waitForPage(id, provider) {
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const tab = await api.tabs.get(id);
      if (await ready(tab, provider)) return tab;
      if (tab.status === "complete" && !onSite(tab, provider)) return tab;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    throw new Error(`${provider.name}'s usage page did not become ready. Open its usage page in Chrome, let it load, then refresh.`);
  }
  return {
    ownedTabs,
    async fetch(provider) {
      let created;
      try {
        const pattern = provider.id === "gemini" ? `${provider.origin}/usage*` : provider.id === "antigravity" ? `${provider.origin}/remote*` : `${provider.origin}/*`;
        const tabs = (await api.tabs.query({ url: pattern })).filter(tab => {
          if (!onSite(tab, provider) || tab.discarded || tab.frozen || tab.incognito) return false;
          const path = new URL(tab.url).pathname;
          if (provider.id === "gemini") return ["/usage", "/usage/"].includes(path);
          // Antigravity: only a tab already showing Settings > Models; a working session tab is left alone.
          if (provider.id === "antigravity") return new URL(tab.url).searchParams.get("settingsScreen") === "Models";
          return !/^\/(?:artifacts?|share|public|login|auth)(?:\/|$)/.test(path);
        });
        const score = tab => (tab.url === provider.usageUrl ? 100 : 0) + (tab.active ? 20 : 0) + (tab.status === "complete" ? 10 : 0);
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
          return results[0]?.result || { status: 0 };
        };
        if (tab) {
          const result = await readTab(tab);
          // Reused DOM-scraped tabs can be stale (e.g. closed Antigravity Settings modal); fall back to a fresh tab.
          if (result.status !== 404 && result.status !== 0) return result;
          if (provider.id !== "antigravity" && provider.id !== "gemini" && result.status === 404) return result;
        }
        tab = await api.tabs.create({ url: provider.startUrl, active: false });
        created = tab.id;
        ownedTabs.add(created);
        tab = await waitForPage(tab.id, provider);
        return await readTab(tab);
      } finally {
        if (created !== undefined) {
          // Never close a temporary tab the user has since selected, navigated or pinned.
          try {
            const tab = await api.tabs.get(created);
            const samePage = tab.url === provider.startUrl || tab.url === provider.usageUrl
              || (provider.id === "antigravity" && tab.url?.startsWith(`${provider.origin}/remote`));
            if (!tab.active && !tab.pinned && samePage) {
              await api.tabs.remove(created);
            }
          } catch { /* Already closed by the user. */ }
          ownedTabs.delete(created);
        }
      }
    },
  };
}
