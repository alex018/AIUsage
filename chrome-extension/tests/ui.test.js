import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { mountApp } from "../src/ui.js";
import { LOOKS } from "../src/looks.js";
import { PROVIDERS } from "../src/providers.js";

const now = Date.now();
const snapshot = (overrides = {}) => ({ provider: "claude", plan: "Pro", fetchedAtMs: now, notes: [], meters: [
  { label: "5-hour", percent: 38, resetsAtMs: now + 7200000, windowMs: 18000000 },
  { label: "Weekly", percent: 46, resetsAtMs: now + 3 * 86400000, windowMs: 7 * 86400000 },
], ...overrides });
async function setup(providers = {}, suffix = "", initialLook = "big") {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url: `https://extension.test/popup.html${suffix}` });
  dom.window.localStorage.clear();
  const old = { document: globalThis.document, window: globalThis.window, location: globalThis.location };
  Object.assign(globalThis, { document: dom.window.document, window: dom.window, location: dom.window.location });
  const messages = [], listeners = new Set();
  let expandCount = 0;
  let look = initialLook;
  const data = structuredClone(providers);
  await mountApp({
    async send(message) {
      messages.push(message);
      if (message.type === "state") return { ok: true, providers: structuredClone(data), look, version: "0.1.1" };
      if (message.type === "set-look") look = message.id;
      if (message.type === "connect") data[message.id] = { enabled: true, lastAttemptMs: now };
      if (message.type === "disconnect") data[message.id] = { enabled: false };
      for (const listener of listeners) listener();
      return { ok: true };
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async expand() { expandCount++; },
  });
  return {
    doc: dom.window.document, messages, get expands() { return expandCount; },
    async click(selector) {
      const element = dom.window.document.querySelector(selector);
      assert.ok(element, `Missing UI element: ${selector}`);
      element.click();
      await new Promise(resolve => setImmediate(resolve));
    },
    cleanup() {
      dom.window.dispatchEvent(new dom.window.Event("pagehide"));
      dom.window.close();
      for (const [key, value] of Object.entries(old)) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    },
  };
}

test("empty popup offers a connection for every service and a useful Connected empty state", async () => {
  const ui = await setup();
  try {
    assert.equal(ui.doc.querySelectorAll('[data-action="connect"]').length, PROVIDERS.length);
    assert.equal(ui.doc.querySelector('.refresh-button').disabled, true);
    await ui.click('[data-action="filter"][data-id="connected"]');
    assert.match(ui.doc.body.textContent, /No services connected yet/);
    await ui.click('[data-action="filter"][data-id="all"]');
    await ui.click('[data-action="connect"][data-id="codex"]');
    assert.ok(ui.messages.some(message => message.type === "connect" && message.id === "codex"));
    assert.match(ui.doc.body.textContent, /Finish signing in/);
  } finally { ui.cleanup(); }
});

test("connected popup exposes accessible percentages, pace marks and reset times", async () => {
  const ui = await setup({ claude: { enabled: true, snapshot: snapshot(), lastAttemptMs: now } });
  try {
    assert.equal(ui.doc.querySelectorAll('[role="progressbar"]').length, 2);
    assert.equal(ui.doc.querySelector('[role="progressbar"]').getAttribute("aria-valuenow"), "38");
    assert.equal(ui.doc.querySelectorAll('.pace-mark').length, 2);
    assert.match(ui.doc.body.textContent, /Resets in 1h 59m|Resets in 2h/);
    await ui.click('[data-action="refresh"]');
    assert.ok(ui.messages.some(message => message.type === "refresh"));
    await ui.click('[data-action="expand"]');
    assert.equal(ui.expands, 1);
    await ui.click('[data-action="disconnect"][data-id="claude"]');
    assert.equal(ui.doc.querySelectorAll('[role="progressbar"]').length, 0);
  } finally { ui.cleanup(); }
});

test("saved and reset readings never show healthy bars or pace markers", async () => {
  const ui = await setup({
    claude: { enabled: true, snapshot: snapshot(), error: "Network failed", lastAttemptMs: now },
    codex: { enabled: true, snapshot: snapshot({ meters: [{ label: "5-hour", percent: 10, resetsAtMs: now - 1, windowMs: 18000000 }] }), lastAttemptMs: now },
  });
  try {
    assert.match(ui.doc.body.textContent, /Saved reading/);
    assert.match(ui.doc.body.textContent, /Reset passed/);
    assert.equal(ui.doc.querySelectorAll('.pace-mark').length, 0);
    assert.equal(ui.doc.querySelectorAll('.meter.good').length, 0);
    assert.equal(ui.doc.querySelectorAll('.look-meter.good').length, 0);
    assert.match(ui.doc.querySelector("h1").textContent, /up to date/);
  } finally { ui.cleanup(); }
});

test("Antigravity labels a failed refresh and offers an explicit retry", async () => {
  const ui = await setup({
    antigravity: { enabled: true, snapshot: snapshot({ provider: "antigravity" }),
      error: "Antigravity didn’t finish loading.", debug: { status: 404 }, lastAttemptMs: now },
  });
  try {
    const card = ui.doc.querySelector(".antigravity");
    assert.match(card.querySelector(".status").textContent, /Needs refresh/);
    assert.match(card.querySelector('[role="progressbar"]').getAttribute("aria-label"), /saved reading/);
    await ui.click('[data-action="open-and-retry"][data-id="antigravity"]');
    assert.ok(ui.messages.some(message => message.type === "open-and-retry"));
  } finally { ui.cleanup(); }
});

test("a first refresh failure is not mislabeled as a saved reading or a sign-in failure", async () => {
  const ui = await setup({ claude: { enabled: true, lastAttemptMs: now, error: "Claude's usage page did not become ready." } });
  try {
    const card = ui.doc.querySelector(".claude");
    assert.match(card.querySelector(".status").textContent, /Refresh failed/);
    assert.doesNotMatch(card.textContent, /Saved reading|Finish signing in/);
    assert.match(card.querySelector(".error-details").textContent, /did not become ready/);
    // Services that are not connected stay out of the way once one is connected.
    assert.equal(ui.doc.querySelectorAll(".service-card").length, 1);
  } finally { ui.cleanup(); }
});

test("appearance chooser offers all ten Android looks and sends the selected preference", async () => {
  const ui = await setup({ claude: { enabled: true, snapshot: snapshot(), lastAttemptMs: now } });
  try {
    await ui.click('[data-action="choose-looks"]');
    assert.equal(ui.doc.querySelectorAll('[data-action="set-look"]').length, 10);
    assert.equal(ui.doc.querySelector('[data-action="set-look"][data-id="big"]').getAttribute("aria-pressed"), "true");
    await ui.click('[data-action="set-look"][data-id="rings"]');
    assert.equal(ui.doc.querySelector('[role="dialog"]'), null);
    assert.equal(ui.doc.querySelector('#app').dataset.look, "rings");
    assert.equal(ui.doc.querySelectorAll('.ring-face').length, 2);
    assert.ok(ui.messages.some(message => message.type === "set-look" && message.id === "rings"));
    await ui.click('[data-action="choose-looks"]');
    assert.equal(ui.doc.querySelector('[data-action="set-look"][data-id="rings"]').getAttribute("aria-pressed"), "true");
    await ui.click('[data-action="close-looks"]');
    assert.equal(ui.doc.querySelector('[role="dialog"]'), null);
  } finally { ui.cleanup(); }
});

test("all ten looks keep every connected service and all six primary limits in the popup", async () => {
  for (const look of LOOKS) {
    const ui = await setup(Object.fromEntries(["claude", "codex", "gemini"].map(id => [id, { enabled: true, snapshot: snapshot({ provider: id }), lastAttemptMs: now }])), "", look.id);
    try {
      assert.equal(ui.doc.querySelector('#app').dataset.look, look.id);
      assert.equal(ui.doc.querySelectorAll('.service-card').length, 3);
      assert.equal(ui.doc.querySelectorAll('.services [role="progressbar"]').length, 6, look.title);
      for (const card of ui.doc.querySelectorAll('.service-card:not(.disconnected)')) {
        assert.match(card.textContent, /5-hour/);
        assert.match(card.textContent, /Weekly/);
      }
    } finally { ui.cleanup(); }
  }
});

test("Batteries clearly show remaining capacity while preserving the used percentage", async () => {
  const ui = await setup({ claude: { enabled: true, snapshot: snapshot(), lastAttemptMs: now } }, "", "batteries");
  try {
    const meter = ui.doc.querySelector('.services [role="progressbar"]');
    assert.equal(meter.getAttribute("aria-valuenow"), "62");
    assert.match(meter.getAttribute("aria-valuetext"), /62% left \(38% used\)/);
    assert.match(ui.doc.querySelector('.pace-explainer').textContent, /usage left/);
  } finally { ui.cleanup(); }
});

test("One number emphasizes a service's tightest limit and retains the other percentage", async () => {
  const ui = await setup({ claude: { enabled: true, snapshot: snapshot({ meters: [
    { label: "5-hour", percent: 10, resetsAtMs: now + 1000000, windowMs: 18000000 },
    { label: "Weekly", percent: 91, resetsAtMs: now + 604800000, windowMs: 604800000 },
  ] }), lastAttemptMs: now } }, "", "one_number");
  try {
    assert.match(ui.doc.querySelector('.one-number-main').textContent, /91%/);
    assert.match(ui.doc.querySelector('.one-number-main').textContent, /Weekly/);
    assert.match(ui.doc.querySelector('.one-number-context').textContent, /5-hour 10%/);
    assert.equal(ui.doc.querySelectorAll('.services [role="progressbar"]').length, 2);
  } finally { ui.cleanup(); }
});

test("the looks dialog closes with Escape and returns focus to its trigger", async () => {
  const ui = await setup();
  try {
    await ui.click('[data-action="choose-looks"]');
    ui.doc.querySelector('.looks-panel').dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(ui.doc.querySelector('[role="dialog"]'), null);
    assert.equal(ui.doc.activeElement.dataset.action, "choose-looks");
  } finally { ui.cleanup(); }
});

test("provider plan, note, error and label text cannot inject HTML", async () => {
  const payload = '<img src=x onerror="alert(1)">';
  const ui = await setup({ claude: { enabled: true, lastAttemptMs: now, error: payload,
    snapshot: snapshot({ plan: payload, notes: [payload], meters: [{ label: payload, percent: 10, resetsAtMs: null, windowMs: null }] }) } });
  try {
    assert.equal(ui.doc.querySelectorAll("img, script").length, 0);
    assert.match(ui.doc.body.textContent, /<img src=x/);
    assert.match(ui.doc.querySelector(".service-error").textContent, /<img src=x/);
    assert.equal(ui.doc.querySelectorAll("[onerror]").length, 0);
  } finally { ui.cleanup(); }
});

test("free limit resets show on the popup card, not hidden in the dashboard details", async () => {
  const notes = ["Free limit reset: 1 of 2 left · expires 16 Dec, 12:59 pm", "Credits left: 12.50"];
  for (const suffix of ["", "?view=dashboard"]) {
    const ui = await setup({ claude: { enabled: true, lastAttemptMs: now, snapshot: snapshot({ notes }) } }, suffix);
    try {
      const reset = ui.doc.querySelector(".service-card.claude .reset-note");
      assert.ok(reset, `reset note missing (${suffix || "popup"})`);
      assert.match(reset.textContent, /1 of 2 left · expires 16 Dec, 12:59 pm/);
      assert.equal(ui.doc.querySelectorAll(".reset-note").length, 1);
      assert.doesNotMatch(ui.doc.querySelector(".extra")?.textContent || "", /Free limit reset/);
    } finally { ui.cleanup(); }
  }
});

test("extra limits stay available, and dashboard mode uses the same readings", async () => {
  const extra = { label: "Weekly Sonnet", percent: 91, resetsAtMs: now + 86400000, windowMs: 604800000 };
  const ui = await setup({ claude: { enabled: true, lastAttemptMs: now, snapshot: snapshot({ meters: [...snapshot().meters, extra], notes: ["Credits left: 12.50"] }) } }, "?view=dashboard");
  try {
    assert.equal(ui.doc.body.classList.contains("dashboard"), true);
    assert.equal(ui.doc.querySelector('[data-action="expand"]'), null);
    assert.match(ui.doc.querySelector(".extra").textContent, /Weekly Sonnet/);
    assert.match(ui.doc.querySelector(".extra").textContent, /12.50/);
    assert.match(ui.doc.querySelector(".status").textContent, /Too fast/);
  } finally { ui.cleanup(); }
});

test("Antigravity shows both pools, each with its 5-hour and weekly limit, and alone it needs no compact fit", async () => {
  const pools = { provider: "antigravity", plan: "AI Pro", fetchedAtMs: now, notes: [], meters: [
    { label: "Weekly", percent: 7, resetsAtMs: now + 6 * 86400000, windowMs: 604800000, group: "Gemini" },
    { label: "5-hour", percent: 6, resetsAtMs: now + 7320000, windowMs: 18000000, group: "Gemini" },
    { label: "Weekly", percent: 3, resetsAtMs: now + 6 * 86400000, windowMs: 604800000, group: "Claude" },
    { label: "5-hour", percent: 6, resetsAtMs: now + 17220000, windowMs: 18000000, group: "Claude" },
  ] };
  const ui = await setup({ antigravity: { enabled: true, snapshot: pools, lastAttemptMs: now } });
  try {
    const card = ui.doc.querySelector(".service-card.antigravity");
    assert.deepEqual([...card.querySelectorAll(".pool-title")].map(e => e.textContent), ["Gemini models", "Claude and GPT models"]);
    assert.equal(card.querySelectorAll('[role="progressbar"]').length, 4);
    assert.equal(card.querySelectorAll('.pace-mark').length, 4);
    // 5-hour first in each pool, like the other services
    assert.match(card.querySelector(".pool").textContent, /5-hour[\s\S]*Weekly/);
    assert.ok(!ui.doc.querySelector(".services").classList.contains("many"));
    await ui.click("footer .hidden-toggle");
    assert.equal(ui.doc.querySelectorAll(".service-card").length, PROVIDERS.length);
    assert.ok(ui.doc.querySelector(".services").classList.contains("many"));
  } finally { ui.cleanup(); }
});

test("Antigravity 0% used without reset timestamp says Full limit available, and Connected 3-service view uses compact fit", async () => {
  const pools = { provider: "antigravity", plan: "AI Pro", fetchedAtMs: now, notes: [], meters: [
    { label: "5-hour", percent: 30, resetsAtMs: now + 9240000, windowMs: 18000000, group: "Gemini" },
    { label: "Weekly", percent: 22, resetsAtMs: now + 4 * 86400000, windowMs: 604800000, group: "Gemini" },
    { label: "5-hour", percent: 0, resetsAtMs: null, windowMs: 18000000, group: "Claude" },
    { label: "Weekly", percent: 3, resetsAtMs: now + 5 * 86400000, windowMs: 604800000, group: "Claude" },
  ] };
  const ui = await setup({
    codex: { enabled: true, snapshot: snapshot({ provider: "codex" }), lastAttemptMs: now - 120_000 },
    gemini: { enabled: true, snapshot: snapshot({ provider: "gemini" }), lastAttemptMs: now - 120_000 },
    antigravity: { enabled: true, snapshot: pools, error: "Previous timeout", lastAttemptMs: now - 120_000 },
  });
  try {
    // Healthy readings (< 5 min old) are not re-fetched on popup open; errored readings (> 1 min old) retry.
    const refreshed = ui.messages.filter(m => m.type === "refresh").map(m => m.id);
    assert.deepEqual(refreshed, ["antigravity"]);
    const card = ui.doc.querySelector(".service-card.antigravity");
    assert.match(card.textContent, /Full limit available/);
    assert.doesNotMatch(card.textContent, /Reset time unavailable/);
    await ui.click('[data-action="filter"][data-id="connected"]');
    assert.equal(ui.doc.querySelectorAll(".service-card").length, 3);
    // 3 cards including 2-pool Antigravity = 4 limit rows, so compact .many layout stays active.
    assert.ok(ui.doc.querySelector(".services").classList.contains("many"));
  } finally { ui.cleanup(); }
});

test("disconnected services hide once one is connected; the footer can show them again and the choice is kept", async () => {
  const providers = {
    claude: { enabled: true, snapshot: snapshot(), lastAttemptMs: now },
    antigravity: { enabled: true, snapshot: snapshot({ provider: "antigravity" }), lastAttemptMs: now },
  };
  let ui = await setup(providers);
  try {
    assert.equal(ui.doc.querySelector(".service-card.gemini"), null);
    const toggle = ui.doc.querySelector("footer .hidden-toggle");
    assert.equal(toggle.textContent, "Unhide");
    await ui.click("footer .hidden-toggle");
    assert.ok(ui.doc.querySelector('.service-card.gemini [data-action="connect"]'));
    assert.equal(ui.doc.querySelector("footer .hidden-toggle").textContent, "Hide unused");
    assert.equal(ui.doc.defaultView.localStorage.getItem("aiusage.filter"), "all");
    await ui.click("footer .hidden-toggle");
    assert.equal(ui.doc.querySelectorAll(".service-card").length, 2);
    await ui.click('[data-action="disconnect"][data-id="claude"]');
    assert.equal(ui.doc.querySelector(".service-card.claude"), null);
  } finally { ui.cleanup(); }
});

test("several accounts of a service each get a named card, with Add and Remove in their menus", async () => {
  const ui = await setup({
    claude: { enabled: true, snapshot: snapshot(), who: "someone@example.com",
      available: [{ org: "team-org", name: "Team <Space>" }, { org: "added-org", name: "Added Org" }] },
    "claude~1": { enabled: true, snapshot: snapshot(), provider: "claude", account: { id: "claude~1", provider: "claude", org: "added-org", name: "Added Org" } },
    gemini: { enabled: true, snapshot: snapshot({ provider: "gemini" }) },
  });
  try {
    const cards = [...ui.doc.querySelectorAll(".service-card")];
    assert.deepEqual(cards.filter(card => card.classList.contains("claude")).map(card => card.querySelector(".account-label")?.textContent),
      ["someone@example.com", "Added Org"]);
    // One service, one account: no label.
    assert.equal(ui.doc.querySelector(".service-card.gemini .account-label"), null);
    const add = [...ui.doc.querySelectorAll('[data-action="add-account"]')].map(button => button.textContent);
    // Added Org is already shown; names are text, never HTML.
    assert.deepEqual(add, ["Add Team <Space>", "Add another Google account"]);
    assert.equal(ui.doc.querySelector(".account-label b"), null);
    await ui.click('[data-action="add-account"][data-ref="team-org"]');
    assert.deepEqual(ui.messages.find(message => message.type === "add-account"), { type: "add-account", id: "claude", ref: "team-org" });
    assert.equal(ui.doc.querySelector('[data-action="disconnect"][data-id="claude~1"]').textContent, "Remove this account");
    assert.match(ui.doc.querySelector(".overview p").textContent, /3 of 5 connected/);
  } finally { ui.cleanup(); }
});
