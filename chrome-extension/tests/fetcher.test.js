import test from "node:test";
import assert from "node:assert/strict";
import { createFetcher } from "../src/fetcher.js";
import { PROVIDERS, isReusableTabUrl } from "../src/providers.js";

const claude = PROVIDERS[0];
const antigravity = PROVIDERS.find(provider => provider.id === "antigravity");
const reading = { status: 200, body: { org: { tier: "pro" }, usage: { five_hour: { utilization: 38 } } } };
function mock(tabs, { ready = true, freshReady = true, freshUrl = claude.startUrl } = {}) {
  const calls = { created: [], removed: [], reads: [], probes: [] };
  const fresh = { id: 100, status: "loading", url: freshUrl, active: false };
  const api = {
    tabs: {
      async query() { return tabs; },
      async get(id) { return [...tabs, fresh].find(tab => tab.id === id); },
      async create(options) { calls.created.push(options); return fresh; },
      async remove(id) { calls.removed.push(id); },
    },
    scripting: {
      async executeScript(options) {
        if (options.args?.[0] === "claude") { calls.reads.push(options); return [{ result: reading }]; }
        calls.probes.push(options);
        return [{ result: { origin: claude.origin, ready: options.target.tabId === 100 ? freshReady : ready } }];
      },
    },
  };
  return { api, calls };
}

test("Claude refresh succeeds when its document is usable but the tab never finishes loading", async () => {
  const { api, calls } = mock([{ id: 1, url: claude.usageUrl, status: "loading" }]);
  assert.deepEqual(await createFetcher(api).fetch(claude), reading);
  assert.equal(calls.reads[0].target.tabId, 1);
  assert.equal(calls.reads[0].injectImmediately, true);
  assert.deepEqual(calls.created, []);
});

test("Claude prefers the usage page over an older public artifact tab", async () => {
  const { api, calls } = mock([
    { id: 1, url: `${claude.origin}/artifact/public-example`, status: "loading" },
    { id: 2, url: claude.usageUrl, status: "complete" },
  ]);
  assert.deepEqual(await createFetcher(api).fetch(claude), reading);
  assert.equal(calls.reads[0].target.tabId, 2);
});

test("Claude skips frozen tabs and creates a temporary real usage page", async () => {
  const { api, calls } = mock([{ id: 1, url: claude.usageUrl, status: "complete", frozen: true }]);
  assert.deepEqual(await createFetcher(api).fetch(claude), reading);
  assert.equal(calls.created[0].url, claude.usageUrl);
  assert.equal(calls.created[0].active, false);
  assert.equal(calls.reads[0].target.tabId, 100);
  assert.deepEqual(calls.removed, [100]);
});

test("a stalled existing document does not block a new usage tab", async () => {
  const { api, calls } = mock([{ id: 1, url: `${claude.origin}/new`, status: "loading" }], { ready: false });
  assert.deepEqual(await createFetcher(api).fetch(claude), reading);
  assert.equal(calls.reads[0].target.tabId, 100);
  assert.deepEqual(calls.removed, [100]);
});

test("the readiness probe will not accept a document from a different origin", async () => {
  const { api, calls } = mock([{ id: 1, url: claude.usageUrl, status: "loading" }]);
  api.scripting.executeScript = async options => {
    if (options.args?.[0] === "claude") { calls.reads.push(options); return [{ result: reading }]; }
    return [{ result: { origin: options.target.tabId === 1 ? "https://example.com" : claude.origin, ready: true } }];
  };
  assert.deepEqual(await createFetcher(api).fetch(claude), reading);
  assert.equal(calls.reads[0].target.tabId, 100);
});

test("Gemini reuses multi-account /u/N/usage tabs and cleans up redirected /u/0/usage background tabs", async () => {
  const gemini = PROVIDERS.find(provider => provider.id === "gemini");
  assert.equal(isReusableTabUrl("https://gemini.google.com/u/1/usage", gemini), true);
  assert.equal(isReusableTabUrl("https://gemini.google.com/app", gemini), false);
  assert.equal(isReusableTabUrl("https://antigravity.google.com/remote", antigravity), false);
  assert.equal(isReusableTabUrl("https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models", antigravity), true);

  const removed = [];
  const redirected = { id: 202, url: "https://gemini.google.com/u/0/usage", status: "complete", active: false };
  const api = {
    tabs: {
      async query() { return []; },
      async create() { return redirected; },
      async get() { return redirected; },
      async remove(id) { removed.push(id); },
    },
    scripting: {
      async executeScript() { return [{ result: { status: 200, body: { page: "ok" } } }]; },
    },
  };
  const result = await createFetcher(api).fetch(gemini);
  assert.equal(result.status, 200);
  assert.deepEqual(removed, [202]);
});

function mockAntigravity(userTabs = []) {
  const calls = { windows: [], removed: [], reads: [], reloads: [] };
  const tabs = new Map(userTabs.map(tab => [tab.id, tab]));
  const api = {
    tabs: {
      async query() { return [...tabs.values()]; },
      async get(id) {
        if (!tabs.has(id)) throw new Error("Tab was closed");
        return tabs.get(id);
      },
      async remove(id) { calls.removed.push(id); tabs.delete(id); },
      async reload(id) { calls.reloads.push(id); },
    },
    windows: {
      async getLastFocused() { return { left: 0, top: 0, width: 1600, height: 900 }; },
      async create(options) {
        calls.windows.push(options);
        const tab = { id: 200 + calls.windows.length, windowId: 9 + calls.windows.length, status: "complete", url: options.url, active: true };
        tabs.set(tab.id, tab);
        return { id: tab.windowId, tabs: [tab] };
      },
    },
    scripting: {
      async executeScript(options) {
        if (options.args?.[0] === "antigravity") {
          calls.reads.push(options);
          return [{ result: { status: 200, body: { page: "old usage" } } }];
        }
        return [{ documentId: calls.reloads.length ? "reloaded" : "original", result: { origin: antigravity.origin, ready: true } }];
      },
    },
  };
  return { api, calls, tabs };
}

test("Antigravity opens a dedicated unfocused popup and keeps the account from a multi-account usage tab", async () => {
  const { api, calls } = mockAntigravity([
    { id: 1, url: `${antigravity.origin}/remote`, status: "complete", active: true },
    { id: 2, url: `${antigravity.origin}/u/3/remote?settingsOpen=true&settingsScreen=Models`, status: "complete" },
  ]);
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 200);
  assert.equal(calls.windows.length, 1);
  assert.equal(new URL(calls.windows[0].url).pathname, "/u/3/remote");
  assert.equal(calls.windows[0].focused, false);
  assert.equal(calls.windows[0].type, "popup");
  assert.equal(calls.windows[0].left, 1600 - 960 - 16);
  assert.deepEqual(calls.reads.map(read => read.target), [{ tabId: 201 }]);
  assert.deepEqual(calls.removed, [201]);
});

test("Antigravity opens and closes a fresh window for each reading", async () => {
  const { api, calls, tabs } = mockAntigravity();
  const fetcher = createFetcher(api);
  await fetcher.fetch(antigravity);
  await fetcher.fetch(antigravity);
  assert.equal(calls.windows.length, 2);
  assert.deepEqual(calls.removed, [201, 202]);
  assert.equal(tabs.size, 0);
});

test("Antigravity closes its temporary window when the quota read fails", async () => {
  const { api, calls } = mockAntigravity();
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = async options => {
    if (!options.args) return execute(options);
    calls.reads.push(options);
    return [{ result: { status: 404 } }];
  };
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 404);
  assert.equal(calls.windows.length, 1);
  assert.deepEqual(calls.reloads, [201]);
  assert.deepEqual(calls.reads.map(read => read.target), [
    { tabId: 201 }, { tabId: 201, documentIds: ["reloaded"] },
  ]);
  assert.deepEqual(calls.removed, [201]);
});

test("Antigravity saves a successful retry in the same window and can explicitly open it focused", async () => {
  const { api, calls } = mockAntigravity();
  const execute = api.scripting.executeScript;
  api.scripting.executeScript = async options =>
    options.args && !calls.reloads.length ? [{ result: { status: 404 } }] : execute(options);
  const result = await createFetcher(api).fetch(antigravity, { focused: true });
  assert.equal(result.status, 200);
  assert.equal(calls.windows.length, 1);
  assert.equal(calls.windows[0].focused, true);
  assert.deepEqual(calls.reloads, [201]);
  assert.deepEqual(calls.removed, [201]);
});

test("Antigravity leaves a temporary tab open if the user navigated away", async () => {
  const { api, calls, tabs } = mockAntigravity();
  api.scripting.executeScript = async () => {
    tabs.get(201).url = antigravity.origin + "/remote";
    return [{ result: { status: 404 } }];
  };
  await createFetcher(api).fetch(antigravity);
  assert.deepEqual(calls.removed, []);
});

test("Antigravity retries a read if its new popup navigates during injection", async () => {
  const { api } = mockAntigravity();
  const execute = api.scripting.executeScript;
  let reads = 0;
  api.scripting.executeScript = async options => {
    if (++reads === 1) throw new Error("Frame with ID 0 was removed");
    return execute(options);
  };
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 200);
  assert.equal(reads, 2);
});

test("an added Google account opens and reuses only its own /u/N/ page", async () => {
  const gemini = PROVIDERS.find(provider => provider.id === "gemini");
  assert.equal(isReusableTabUrl("https://gemini.google.com/u/2/usage", gemini, { authuser: 2 }), true);
  assert.equal(isReusableTabUrl("https://gemini.google.com/usage", gemini, { authuser: 2 }), false);
  assert.equal(isReusableTabUrl("https://gemini.google.com/u/1/usage", gemini, { authuser: 2 }), false);
  assert.equal(isReusableTabUrl("https://antigravity.google.com/u/1/remote?settingsScreen=Models", antigravity, { authuser: 1 }), true);
  assert.equal(isReusableTabUrl("https://antigravity.google.com/remote?settingsScreen=Models", antigravity, { authuser: 1 }), false);
  const created = [];
  const api = {
    tabs: {
      async query() { return [{ id: 1, url: "https://gemini.google.com/usage", status: "complete" }]; },
      async get(id) { return { id, url: "https://gemini.google.com/u/2/usage", status: "complete", active: false }; },
      async create(options) { created.push(options); return { id: 7, ...options }; },
      async remove() {},
    },
    scripting: { async executeScript(options) { return [{ result: { status: 200, body: {}, args: options.args } }]; } },
  };
  const result = await createFetcher(api).fetch(gemini, {}, { authuser: 2 });
  assert.equal(created[0].url, "https://gemini.google.com/u/2/usage");
  assert.deepEqual(result.args, ["gemini", null, { authuser: 2 }]);
});
