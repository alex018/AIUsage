import { PROVIDERS, isReusableTabUrl } from "./providers.js";
import { createFetcher } from "./fetcher.js";
import { createController } from "./controller.js";

const fetcher = createFetcher(chrome);
const controller = createController(chrome, (provider, options) => fetcher.fetch(provider, options));
const report = error => console.error("AIUsage:", error.message);

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  // Only our packaged popup/dashboard may issue commands. No website message bridge.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  controller.handle(message).then(respond, error => respond({ ok: false, error: error.message }));
  return true;
});
chrome.runtime.onInstalled.addListener(() => controller.setup().catch(report));
chrome.runtime.onStartup.addListener(() => controller.setup().then(() => controller.refresh(undefined, { automatic: true })).catch(report));
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === controller.alarmName) controller.refresh(undefined, { automatic: true }).catch(report);
});
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status !== "complete" || fetcher.ownedTabs.has(tabId) || !tab.url || tab.incognito) return;
  const provider = PROVIDERS.find(candidate => isReusableTabUrl(tab.url, candidate));
  if (!provider || controller.pending.has(provider.id)) return;
  controller.state().then(all => {
    const state = all[provider.id];
    const cooldown = !state.snapshot || state.error ? 5_000 : 60_000;
    if (state.enabled && Date.now() - (state.lastAttemptMs || 0) > cooldown) return controller.refreshOne(provider.id);
  }).catch(report);
});
// Alarms can be lost across a browser restart. Re-check whenever the worker wakes.
controller.setup().catch(report);
