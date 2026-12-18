import test from "node:test";
import assert from "node:assert/strict";
import { createController } from "../src/controller.js";
import { createFetcher } from "../src/fetcher.js";
import { PROVIDERS } from "../src/providers.js";
import { LOOKS } from "../src/looks.js";

const now = 1800000000000;
const snapshot = { provider: "codex", plan: "Plus", fetchedAtMs: now - 1000, notes: [],
  meters: [{ label: "5-hour", percent: 21, windowMs: 18000000, resetsAtMs: now + 3600000 }] };
const connected = () => ({ enabled: true, generation: "original", snapshot: structuredClone(snapshot) });
const validResponse = { status: 200, body: { rate_limit: { primary_window: { used_percent: 32, limit_window_seconds: 18000, reset_after_seconds: 3600 } } } };
function mock(initial = {}) {
  const stored = structuredClone(initial), calls = { tabs: [], badges: [], alarms: [] };
  return { stored, calls, api: {
    storage: { local: {
      async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter(key => key in stored).map(key => [key, structuredClone(stored[key])])); },
      async set(values) { Object.assign(stored, structuredClone(values)); },
      async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete stored[key]; },
      async setAccessLevel(value) { calls.accessLevel = value; },
    } },
    action: { async setBadgeText(value) { calls.badges.push(value.text); }, async setBadgeBackgroundColor(value) { calls.color = value.color; }, async setTitle(value) { calls.title = value.title; } },
    alarms: { async get() {}, async create(name, config) { calls.alarms.push({ name, ...config }); } },
    tabs: { async create(value) { calls.tabs.push(value); return { id: 1, ...value }; } },
    runtime: { getManifest() { return { version: "0.1.1" }; } },
  } };
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

test("successful refresh persists normalized usage and a toolbar percentage", async () => {
  const { api, stored, calls } = mock({ "provider:codex": connected() });
  const controller = createController(api, async () => validResponse, () => now);
  await controller.refresh();
  assert.equal(stored["provider:codex"].snapshot.meters[0].percent, 32);
  assert.equal(stored["provider:codex"].snapshot.fetchedAtMs, now);
  assert.equal(stored["provider:codex"].refreshing, false);
  assert.equal(calls.badges.at(-1), "32%");
  assert.equal(stored["provider:codex"].error, null);
});

test("network failure retains last reading and its timestamp, and marks it saved", async () => {
  const { api, stored, calls } = mock({ "provider:codex": connected() });
  await createController(api, async () => ({ status: 0 }), () => now).refresh();
  assert.deepEqual(stored["provider:codex"].snapshot, snapshot);
  assert.match(stored["provider:codex"].error, /connection/);
  assert.equal(calls.badges.at(-1), "!");
});

test("signed-out response clears old account usage without deleting Chrome cookies", async () => {
  const { api, stored } = mock({ "provider:codex": connected() });
  await createController(api, async () => ({ status: 401 }), () => now).refresh();
  assert.equal(stored["provider:codex"].snapshot, null);
  assert.equal(stored["provider:codex"].needsSignIn, true);
});

test("duplicate refresh requests share one fetch", async () => {
  const { api } = mock({ "provider:codex": connected() });
  const response = deferred(), started = deferred();
  let calls = 0;
  const controller = createController(api, async () => { calls++; started.resolve(); return response.promise; }, () => now);
  const first = controller.refreshOne("codex"), second = controller.refreshOne("codex");
  await started.promise;
  response.resolve(validResponse);
  await Promise.all([first, second]);
  assert.equal(calls, 1);
});

test("Disconnect during refresh discards late results and erases usage", async () => {
  const { api, stored } = mock({ "provider:codex": connected() });
  const response = deferred(), started = deferred();
  const controller = createController(api, async () => { started.resolve(); return response.promise; }, () => now);
  const work = controller.refresh();
  await started.promise;
  await controller.handle({ type: "disconnect", id: "codex" });
  response.resolve(validResponse);
  await work;
  assert.equal(stored["provider:codex"].enabled, false);
  assert.equal(stored["provider:codex"].snapshot, undefined);
});

test("Connect opens the real usage page; only connected providers are fetched", async () => {
  const { api, stored, calls } = mock();
  const fetched = [];
  const controller = createController(api, async provider => { fetched.push(provider.id); return validResponse; }, () => now);
  await controller.handle({ type: "connect", id: "codex" });
  assert.equal(stored["provider:codex"].enabled, true);
  assert.equal(calls.tabs[0].url, "https://chatgpt.com/codex/settings/usage");
  await controller.refresh();
  assert.deepEqual(fetched, ["codex"]);
  await assert.rejects(controller.handle({ type: "connect", id: "untrusted" }), /Unknown service/);
});

test("setup restores the 15 minute alarm, clears leftover windowTest data and restricts storage to extension contexts", async () => {
  const { api, stored, calls } = mock({ windowTest: { results: [{ windowType: "popup", saved: false, elapsedMs: 12000 }] } });
  await createController(api, async () => validResponse).setup();
  assert.equal(calls.alarms[0].periodInMinutes, 15);
  assert.deepEqual(calls.accessLevel, { accessLevel: "TRUSTED_CONTEXTS" });
  assert.equal("windowTest" in stored, false);
});

test("appearance survives a new controller and disconnect without collecting usage", async () => {
  const { api, stored } = mock({ "provider:codex": connected() });
  let fetches = 0;
  const controller = createController(api, async () => { fetches++; return validResponse; }, () => now);
  assert.equal((await controller.handle({ type: "state" })).look, "big");
  for (const look of LOOKS) {
    await controller.handle({ type: "set-look", id: look.id });
    const restarted = createController(api, async () => validResponse, () => now);
    assert.equal((await restarted.handle({ type: "state" })).look, look.id);
  }
  await controller.handle({ type: "disconnect", id: "codex" });
  assert.equal(stored.appearance.look, "one_number");
  assert.equal(fetches, 0);
  await assert.rejects(controller.handle({ type: "set-look", id: "untrusted" }), /Unknown appearance/);
});

test("scheduled refresh pauses after sign-out; explicit refresh can recover", async () => {
  const { api, stored } = mock({ "provider:codex": { ...connected(), needsSignIn: true, snapshot: null } });
  let fetches = 0;
  const controller = createController(api, async () => { fetches++; return validResponse; }, () => now);
  await controller.refresh(undefined, { automatic: true });
  assert.equal(fetches, 0);
  await controller.handle({ type: "refresh", id: "codex" });
  assert.equal(fetches, 1);
  assert.equal(stored["provider:codex"].needsSignIn, false);
});

test("unfamiliar responses become errors without replacing valid readings", async () => {
  const { api, stored } = mock({ "provider:codex": connected() });
  await createController(api, async () => ({ status: 200, body: { nonsense: true } }), () => now).refresh();
  assert.match(stored["provider:codex"].error, /unfamiliar/);
  assert.deepEqual(stored["provider:codex"].snapshot, snapshot);
});

function fetcherMock({ existing = false, active = false, redirected = false } = {}) {
  const calls = { removed: [], created: [], scripts: [] };
  const tab = { id: 1, status: "complete", active, url: redirected ? "https://accounts.google.com/signin" : PROVIDERS[1].startUrl };
  const api = {
    tabs: {
      async query() { return existing ? [tab] : []; },
      async create(options) { calls.created.push(options); return tab; },
      async get() { return tab; },
      async remove(id) { calls.removed.push(id); },
    },
    scripting: { async executeScript(options) { calls.scripts.push(options); return [{ result: validResponse }]; } },
  };
  return { api, calls };
}
test("fetcher reuses an existing tab without closing or navigating it", async () => {
  const { api, calls } = fetcherMock({ existing: true });
  await createFetcher(api).fetch(PROVIDERS[1]);
  assert.deepEqual(calls.created, []);
  assert.deepEqual(calls.removed, []);
  assert.equal(calls.scripts[0].world, "ISOLATED");
});
test("fetcher closes only its own untouched background tab", async () => {
  const { api, calls } = fetcherMock();
  await createFetcher(api).fetch(PROVIDERS[1]);
  assert.equal(calls.created[0].active, false);
  assert.deepEqual(calls.removed, [1]);
  const selected = fetcherMock({ active: true });
  await createFetcher(selected.api).fetch(PROVIDERS[1]);
  assert.deepEqual(selected.calls.removed, []);
});
test("fetcher recognizes login redirects and leaves the sign-in tab available", async () => {
  const { api, calls } = fetcherMock({ redirected: true });
  const result = await createFetcher(api).fetch(PROVIDERS[1]);
  assert.equal(result.status, 401);
  assert.deepEqual(calls.scripts, []);
  assert.deepEqual(calls.removed, []);
});

test("upgrade removes stored quota responses and keeps only status and time", async () => {
  const at = new Date(now).toISOString();
  const { api, stored } = mock({
    "provider:codex": { ...connected(), debug: { status: 200, at, rpc: { sample: "private" }, lines: ["private"] } },
  });
  const controller = createController(api, async () => ({ ...validResponse, debug: { sample: "private" } }), () => now);
  await controller.setup();
  assert.deepEqual(stored["provider:codex"].debug, { status: 200, at });
  assert.deepEqual(stored["provider:codex"].snapshot, snapshot);
  await controller.refresh();
  assert.deepEqual(stored["provider:codex"].debug, { status: 200, at });
});

test("Antigravity keeps its saved reading after a load failure and focuses only on manual refresh", async () => {
  const previous = { ...snapshot, provider: "antigravity" };
  const { api, stored } = mock({
    "provider:antigravity": { ...connected(), snapshot: previous },
    "provider:codex": connected(),
  });
  const calls = [];
  const controller = createController(api, async (provider, options) => {
    calls.push([provider.id, options]);
    return { status: 404 };
  }, () => now);
  await controller.refresh(undefined, { automatic: true });
  assert.equal(stored["provider:antigravity"].error, "Antigravity didn’t finish loading.");
  assert.deepEqual(stored["provider:antigravity"].snapshot, previous);
  await controller.refreshOne("antigravity");
  await controller.handle({ type: "refresh" });
  await controller.handle({ type: "refresh", id: "antigravity" });
  await controller.handle({ type: "open-and-retry" });
  assert.deepEqual(calls.filter(([id]) => id === "antigravity").map(([, options]) => options),
    [undefined, undefined, { focused: true }, { focused: true }, { focused: true }]);
  assert.deepEqual(calls.filter(([id]) => id === "codex").map(([, options]) => options),
    [undefined, undefined]);
});

test("added accounts: a Claude organization from the sign-in's list gets its own card, reading and removal", async () => {
  const { api, stored } = mock({ "provider:claude": { enabled: true, generation: "g" } });
  const seen = [];
  const reading = { status: 200, body: { org: { tier: "pro" }, usage: { five_hour: { utilization: 10 } } } };
  const controller = createController(api, async (provider, options, account) => {
    seen.push(account);
    return account ? { ...reading, who: "Team Space" } : { ...reading, who: "someone@example.com", accounts: [{ org: "team-org", name: "Team Space" }] };
  }, () => now);
  await controller.refresh();
  assert.deepEqual(stored["provider:claude"].available, [{ org: "team-org", name: "Team Space" }]);
  await controller.handle({ type: "add-account", id: "claude", ref: "team-org" });
  await Promise.all(controller.pending.values());
  assert.deepEqual(stored.accounts, [{ id: "claude~1", provider: "claude", org: "team-org", name: "Team Space" }]);
  assert.deepEqual(seen.at(-1), { org: "team-org" });
  const all = await controller.state();
  assert.deepEqual(Object.keys(all).slice(0, 2), ["claude", "claude~1"]);
  assert.equal(all["claude~1"].snapshot.meters[0].percent, 10);
  await assert.rejects(controller.handle({ type: "add-account", id: "claude", ref: "team-org" }), /already shown/);
  await assert.rejects(controller.handle({ type: "add-account", id: "claude", ref: "made-up" }), /not on this sign-in/);
  await controller.handle({ type: "disconnect", id: "claude~1" });
  assert.deepEqual(stored.accounts, []);
  assert.equal("provider:claude~1" in stored, false);
  assert.equal(stored["provider:claude"].enabled, true);
});

test("added accounts: Google uses the next /u/N/ and flags the same account shown twice", async () => {
  const { api, stored } = mock({ "provider:gemini": { enabled: true, generation: "g", who: "first@example.com" } });
  const page = { status: 200, body: { cur: "Current usage 10%", wk: "Weekly limit 20%", page: "" } };
  let who = "first@example.com";
  const controller = createController(api, async () => ({ ...page, who }), () => now);
  await controller.handle({ type: "add-account", id: "gemini" });
  await Promise.all(controller.pending.values());
  assert.equal(stored.accounts[0].authuser, 1);
  assert.match(stored["provider:gemini~1"].error, /no Google account #2/);
  assert.equal(stored["provider:gemini~1"].snapshot, null);
  who = "second@example.com";
  await controller.refresh(["gemini~1"]);
  assert.equal(stored["provider:gemini~1"].error, null);
  await controller.handle({ type: "add-account", id: "gemini" });
  assert.equal(stored.accounts[1].authuser, 2);
  // Disconnecting the service removes the accounts added under it.
  await controller.handle({ type: "disconnect", id: "gemini" });
  assert.deepEqual(stored.accounts, []);
});

test("an added account needs its service connected, and unknown account ids are refused", async () => {
  const { api } = mock({});
  const controller = createController(api, async () => validResponse, () => now);
  await assert.rejects(controller.handle({ type: "add-account", id: "gemini" }), /Connect Gemini first/);
  await assert.rejects(controller.handle({ type: "refresh", id: "claude~9" }), /Unknown service/);
});
