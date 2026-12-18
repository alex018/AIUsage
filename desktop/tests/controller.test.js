import test from "node:test";
import assert from "node:assert/strict";
import { createController } from "../main/controller.js";
import { partitionFor, onSignInPage } from "../main/services.js";

const now = 1_800_000_000_000;
const claudeAnswer = percent => ({ status: 200, body: { org: { tier: "pro" }, usage: { five_hour: { utilization: percent } } } });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function setup({ data = {}, signedIn = () => true, answer = () => claudeAnswer(10) } = {}) {
  const calls = { signIn: [], cleared: [], fetched: [], badges: [], saves: 0 };
  const store = { data: structuredClone(data), save() { calls.saves++; } };
  const controller = createController({
    store, now: () => now,
    signIn: async (id, options) => { calls.signIn.push({ id, ...options }); return signedIn(id); },
    clearAccount: async id => { calls.cleared.push(id); },
    fetchUsage: async (provider, id) => { calls.fetched.push(id); return answer(id); },
    setBadge: badge => calls.badges.push(badge.text),
  });
  return { controller, store, calls };
}

test("Connect opens the sign-in window and reads the account once signed in", async () => {
  const { controller, store, calls } = setup();
  await controller.handle({ type: "connect", id: "claude" });
  await settle(); await settle();
  assert.deepEqual(calls.signIn.map(call => call.id), ["claude"]);
  assert.equal(store.data.readings.claude.enabled, true);
  assert.equal(store.data.readings.claude.snapshot.meters[0].percent, 10);
  assert.equal(calls.badges.at(-1), "10%");
});

test("several accounts of one service: each its own sign-in, card and reading", async () => {
  const { controller, store, calls } = setup({
    data: { readings: { claude: { enabled: true, generation: "g" } } },
    answer: id => ({ ...claudeAnswer(id === "claude~1" ? 70 : 20), who: id === "claude~1" ? "work@example.com" : "home@example.com" }),
  });
  await controller.handle({ type: "add-account", id: "claude" });
  await settle(); await settle();
  assert.deepEqual(store.data.accounts, [{ id: "claude~1", provider: "claude" }]);
  const state = (await controller.handle({ type: "state" })).providers;
  assert.deepEqual(Object.keys(state).slice(0, 2), ["claude", "claude~1"]);
  assert.equal(state["claude~1"].snapshot.meters[0].percent, 70);
  assert.equal(state["claude~1"].who, "work@example.com");
  assert.equal(state["claude~1"].provider, "claude");
  await controller.refresh();
  assert.ok(calls.fetched.includes("claude") && calls.fetched.includes("claude~1"));
  // Separate browser storage per account.
  assert.notEqual(partitionFor("claude"), partitionFor("claude~1"));
  // Remove: its storage is erased, the first account stays.
  await controller.handle({ type: "disconnect", id: "claude~1" });
  assert.deepEqual(store.data.accounts, []);
  assert.deepEqual(calls.cleared, ["claude~1"]);
  assert.equal(store.data.readings.claude.enabled, true);
});

test("backing out of adding an account leaves nothing behind", async () => {
  const { controller, store, calls } = setup({ data: { readings: { codex: { enabled: true } } }, signedIn: id => id === "codex" });
  await controller.handle({ type: "add-account", id: "codex" });
  await settle(); await settle();
  assert.deepEqual(store.data.accounts, []);
  assert.deepEqual(calls.cleared, ["codex~1"]);
});

test("adding needs the service's first account, and unknown ids are refused", async () => {
  const { controller } = setup();
  await assert.rejects(controller.handle({ type: "add-account", id: "gemini" }), /Sign in to Gemini first/);
  await assert.rejects(controller.handle({ type: "refresh", id: "claude~4" }), /Unknown service/);
  await assert.rejects(controller.handle({ type: "disconnect", id: "nope" }), /Unknown service/);
});

test("a signed-out account hides its old numbers and waits for a new sign-in", async () => {
  const { controller, store } = setup({ data: { readings: { claude: { enabled: true, generation: "g", snapshot: { provider: "claude", meters: [], notes: [], fetchedAtMs: now } } } },
    answer: () => ({ status: 401 }) });
  await controller.refresh();
  assert.equal(store.data.readings.claude.snapshot, null);
  assert.equal(store.data.readings.claude.needsSignIn, true);
  assert.deepEqual(controller.due(), []);
});

test("sign-in pages are recognised, so a redirect to one means signed out", () => {
  assert.equal(onSignInPage("https://claude.ai/login?returnTo=%2F"), true);
  assert.equal(onSignInPage("https://accounts.google.com/v3/signin"), true);
  assert.equal(onSignInPage("https://auth.openai.com/log-in"), true);
  assert.equal(onSignInPage("https://claude.ai/settings/usage"), false);
});
