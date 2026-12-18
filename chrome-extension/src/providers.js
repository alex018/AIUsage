export const PROVIDERS = [
  { id: "claude", name: "Claude", detail: "Claude Code", mark: "C", origin: "https://claude.ai",
    startUrl: "https://claude.ai/settings/usage", usageUrl: "https://claude.ai/settings/usage" },
  { id: "codex", name: "Codex", detail: "ChatGPT Codex", mark: ">_", origin: "https://chatgpt.com",
    startUrl: "https://chatgpt.com/api/auth/session", usageUrl: "https://chatgpt.com/codex/settings/usage" },
  { id: "gemini", name: "Gemini", detail: "Google Gemini", mark: "✦", origin: "https://gemini.google.com",
    startUrl: "https://gemini.google.com/usage", usageUrl: "https://gemini.google.com/usage" },
  // Settings > Models & Usage of the Antigravity web app: two pools, each with a weekly and a five-hour limit.
  { id: "antigravity", name: "Antigravity", detail: "Google Antigravity", mark: "A", origin: "https://antigravity.google.com",
    startUrl: "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models",
    usageUrl: "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models" },
];

export const providerById = id => PROVIDERS.find(provider => provider.id === id);
export const providerRows = provider => provider.id === "antigravity" ? 2 : 1;
export const storageKey = id => `provider:${id}`;
export const REFRESH_MINUTES = 15;
export const STALE_MS = 20 * 60_000;

// Accounts: the first account of a service has the service's id ("claude"); added ones are "claude~1".
// Claude organizations and ChatGPT workspaces are picked by id inside one website sign-in; Google services
// read Chrome's other signed-in Google accounts by their number in the URL (/u/1/, /u/2/, ...).
export const baseId = accountId => String(accountId ?? "").split("~")[0];
export const isGoogle = provider => provider?.id === "gemini" || provider?.id === "antigravity";
export function accountUrl(provider, account, kind = "startUrl") {
  if (!account?.authuser) return provider[kind];
  const url = new URL(provider[kind]);
  url.pathname = `/u/${account.authuser}${url.pathname}`;
  return url.href;
}

export function isReusableTabUrl(rawUrl, provider, account) {
  try {
    const url = new URL(rawUrl);
    if (url.origin !== provider.origin) return false;
    const user = account?.authuser;
    if (provider.id === "gemini") return user ? new RegExp(`^/u/${user}/usage/?$`).test(url.pathname) : /^(?:\/u\/\d+)?\/usage\/?$/.test(url.pathname);
    // Antigravity: only a tab already showing Settings > Models; a working session tab is left alone.
    if (provider.id === "antigravity") return url.searchParams.get("settingsScreen") === "Models" &&
      (!user || new RegExp(`^/u/${user}/`).test(url.pathname));
    return !/^\/(?:artifacts?|share|public|login|auth)(?:\/|$)/.test(url.pathname);
  } catch {
    return false;
  }
}
