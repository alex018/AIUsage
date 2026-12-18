// Local design/test fixture only. This file is excluded from release packages.
// It never requests or impersonates live account data.
import { mountApp } from "../src/ui.js";
import { normalizeLook } from "../src/looks.js";
const mode = new URLSearchParams(location.search).get("state") || "connected";
let look = normalizeLook(new URLSearchParams(location.search).get("look"));
const now = Date.now(), hour = 3600000, day = 86400000;
const snapshot = (provider, plan, short, weekly) => ({ provider, plan, fetchedAtMs: now, notes: [], meters: [
  { label: "5-hour", percent: short, resetsAtMs: now + 2 * hour, windowMs: 5 * hour },
  { label: "Weekly", percent: weekly, resetsAtMs: now + 3 * day, windowMs: 7 * day },
] });
const data = { claude: { enabled: true, snapshot: snapshot("claude", "Pro", 38, 46), lastAttemptMs: now },
  codex: { enabled: true, snapshot: snapshot("codex", "Plus", 21, 64), lastAttemptMs: now },
  gemini: { enabled: true, snapshot: snapshot("gemini", "Plus", 18, 3), lastAttemptMs: now },
  antigravity: { enabled: true, lastAttemptMs: now, snapshot: { provider: "antigravity", plan: "AI Pro", fetchedAtMs: now, notes: [], meters: [
    { label: "5-hour", percent: 6, resetsAtMs: now + 2 * hour, windowMs: 5 * hour, group: "Gemini" },
    { label: "Weekly", percent: 7, resetsAtMs: now + 6 * day, windowMs: 7 * day, group: "Gemini" },
    { label: "5-hour", percent: 6, resetsAtMs: now + 4.8 * hour, windowMs: 5 * hour, group: "Claude" },
    { label: "Weekly", percent: 3, resetsAtMs: now + 6.9 * day, windowMs: 7 * day, group: "Claude" },
  ] } } };
if (mode === "accounts") {
  // Sample names only: a second Claude organization and a second Google account.
  data.claude.who = "Sample personal";
  data.claude.available = [{ org: "sample-org-3", name: "Sample club" }];
  data["claude~1"] = { enabled: true, snapshot: snapshot("claude", "Team", 72, 55), lastAttemptMs: now, provider: "claude",
    account: { id: "claude~1", provider: "claude", org: "sample-org-2", name: "Sample team" } };
  data.gemini.who = "sample.one@example.com";
  data["gemini~1"] = { enabled: true, snapshot: snapshot("gemini", "Pro", 40, 12), lastAttemptMs: now, provider: "gemini",
    who: "sample.two@example.com", account: { id: "gemini~1", provider: "gemini", authuser: 1, name: "" } };
}
if (mode === "empty") for (const key of Object.keys(data)) data[key] = { enabled: false };
if (mode === "error") {
  data.claude.error = "Could not reach the service. Check your connection and try again.";
  data.codex.snapshot.meters[0].resetsAtMs = now - 1000;
  data.gemini = { enabled: true, needsSignIn: true, error: "Sign in to this service in Chrome, then refresh." };
}
if (mode === "details") {
  data.claude.snapshot.notes = ["Claude Code is 83% of your weekly use"];
  data.claude.snapshot.meters.push({ label: "Weekly Sonnet", percent: 91, resetsAtMs: now + 3 * day, windowMs: 7 * day });
  data.codex.snapshot.plan = '<img src=x onerror="alert(1)">';
  data.codex.snapshot.notes = ["Credits left: 12.50"];
}
document.title = "AIUsage · Sample data preview";
const listeners = new Set();
await mountApp({
  async send(message) {
    if (message.type === "state") return { ok: true, providers: structuredClone(data), look, version: "0.1.1 · preview" };
    if (message.type === "set-look") look = normalizeLook(message.id);
    if (message.type === "disconnect") data[message.id] = { enabled: false };
    else if (message.type === "connect") data[message.id] = { enabled: true, lastAttemptMs: now };
    else if (message.type === "refresh") {
      for (const [id, state] of Object.entries(data)) if (state.enabled && (!message.id || message.id === id)) {
        state.error = null; state.needsSignIn = false; state.lastAttemptMs = now;
        state.snapshot ||= snapshot(id, "Plus", 18, 3);
        state.snapshot.fetchedAtMs = Date.now();
      }
    }
    else if (message.type === "open") return { ok: false, error: "This is a sample preview. Load the extension to connect your actual accounts." };
    for (const listener of listeners) listener();
    return { ok: true };
  },
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  expand() { location.href = `?view=dashboard&state=${mode}&look=${look}`; },
});
