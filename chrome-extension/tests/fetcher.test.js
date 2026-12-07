import test from "node:test";
import assert from "node:assert/strict";
import { createFetcher } from "../src/fetcher.js";
import { PROVIDERS, isReusableTabUrl } from "../src/providers.js";

const claude = PROVIDERS[0];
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

test("Antigravity falls back to a fresh background tab when a reused tab returns 404", async () => {
  const antigravity = PROVIDERS.find(provider => provider.id === "antigravity");
  const calls = { created: [], removed: [], reads: [] };
  const existing = { id: 1, url: antigravity.usageUrl, status: "complete", active: false };
  const fresh = { id: 101, url: `${antigravity.origin}/remote?settingsOpen=true&settingsScreen=Models&ws=1`, status: "complete", active: false };
  const api = {
    tabs: {
      async query() { return [existing]; },
      async get(id) { return [existing, fresh].find(tab => tab.id === id); },
      async create(options) { calls.created.push(options); return fresh; },
      async remove(id) { calls.removed.push(id); },
    },
    scripting: {
      async executeScript(options) {
        calls.reads.push(options.target.tabId);
        return [{ result: options.target.tabId === 1 ? { status: 404 } : { status: 200, body: { page: "ok" } } }];
      },
    },
  };
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 200);
  assert.deepEqual(calls.reads, [1, 101]);
  assert.equal(calls.created.length, 1);
  assert.deepEqual(calls.removed, [101]);
});

test("Gemini reuses multi-account /u/N/usage tabs and cleans up redirected /u/0/usage background tabs", async () => {
  const gemini = PROVIDERS.find(provider => provider.id === "gemini");
  const antigravity = PROVIDERS.find(provider => provider.id === "antigravity");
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

test("fetcher survives a transient OAuth redirect before settling back on Antigravity", async () => {
  const antigravity = PROVIDERS.find(provider => provider.id === "antigravity");
  let gets = 0, scripts = 0;
  const api = {
    tabs: {
      async query() { return []; },
      async create() { return { id: 303, status: "loading", active: false }; },
      async get() {
        gets++;
        // Poll 1: hidden cross-origin OAuth bounce (Chrome omits tab.url without host permission).
        if (gets === 1) return { id: 303, status: "complete", url: undefined, active: false };
        return { id: 303, status: "complete", url: antigravity.startUrl, active: false };
      },
      async remove() {},
    },
    scripting: {
      async executeScript() {
        scripts++;
        if (scripts === 1) throw new Error("Frame with ID 0 was removed");
        return [{ result: { status: 200, body: { page: "ok" } } }];
      },
    },
  };
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 200);
  assert.equal(scripts, 2);
});

test("Antigravity opens a focused popup window (it does not load in background tabs) and leaves it open", async () => {
  const antigravity = PROVIDERS.find(provider => provider.id === "antigravity");
  const calls = { windows: [], removedWindows: [], removedTabs: [], reads: [] };
  const tab = { id: 200, windowId: 9, status: "complete", url: antigravity.startUrl, active: true };
  const api = {
    tabs: { async query() { return []; }, async get() { return tab; }, async create() { throw new Error("no background tab"); }, async remove(id) { calls.removedTabs.push(id); } },
    windows: {
      async getLastFocused() { return { left: 0, top: 0, width: 1600, height: 900 }; },
      async create(options) { calls.windows.push(options); return { id: 9, tabs: [tab] }; },
      async get() { return { id: 9, focused: true, tabs: [tab] }; },
      async remove(id) { calls.removedWindows.push(id); },
    },
    scripting: {
      async executeScript(options) {
        if (options.args?.[0] === "antigravity") {
          calls.reads.push(options);
          return [{ result: { status: 200, body: { page: "x" }, debug: {} } }];
        }
        return [{ result: { origin: antigravity.origin, ready: true } }];
      },
    },
  };
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 200);
  assert.equal(result.debug.tab, "new window");
  assert.equal(calls.windows.length, 1);
  assert.equal(calls.windows[0].focused, true);
  assert.equal(calls.windows[0].type, "popup");
  assert.equal(calls.windows[0].left, 1600 - 960 - 16);
  assert.deepEqual(calls.reads[0].args, ["antigravity", false]);
  assert.deepEqual(calls.removedWindows, []);
  assert.deepEqual(calls.removedTabs, []);
});

test("Antigravity queries all origin tabs so multi-account /u/N/remote Settings > Models tabs can be reused", async () => {
  const antigravity = PROVIDERS.find(provider => provider.id === "antigravity");
  const queries = [], reads = [];
  const existing = { id: 601, url: "https://antigravity.google.com/u/0/remote?settingsOpen=true&settingsScreen=Models", status: "complete", active: false };
  const api = {
    windows: { async create() { throw new Error("should reuse existing window/tab"); } },
    tabs: {
      async query(filter) { queries.push(filter); return [existing]; },
      async get() { return existing; },
      async remove() { throw new Error("must not close reused tab"); },
    },
    scripting: {
      async executeScript(options) {
        reads.push(options);
        return [{ result: { status: 200, body: { page: "ok" } } }];
      },
    },
  };
  const result = await createFetcher(api).fetch(antigravity);
  assert.equal(result.status, 200);
  assert.deepEqual(queries, [{ url: "https://antigravity.google.com/*" }]);
  assert.deepEqual(reads[0].args, ["antigravity", true]);
});
