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
export const storageKey = id => `provider:${id}`;
export const REFRESH_MINUTES = 15;
export const STALE_MS = 20 * 60_000;
