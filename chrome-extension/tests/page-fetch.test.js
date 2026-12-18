import test from "node:test";
import assert from "node:assert/strict";
import { readUsageInPage } from "../src/page-fetch.js";

async function inPage(origin, fetch, run) {
  const original = { location: globalThis.location, fetch: globalThis.fetch };
  globalThis.location = new URL(origin);
  globalThis.fetch = fetch;
  try { return await run(); }
  finally {
    globalThis.fetch = original.fetch;
    if (original.location === undefined) delete globalThis.location;
    else globalThis.location = original.location;
  }
}

test("Codex uses the website token inside the tab and returns only usage", async () => {
  const calls = [], token = "test-website-token";
  const result = await inPage("https://chatgpt.com/", async (path, options) => {
    calls.push({ path, options });
    return Response.json(path === "/api/auth/session" ? { accessToken: token, account: { id: "test-account" } }
      : { rate_limit: { primary_window: { used_percent: 42 } } });
  }, () => readUsageInPage("codex"));
  assert.equal(result.status, 200);
  assert.equal(result.body.rate_limit.primary_window.used_percent, 42);
  assert.equal(calls[1].options.headers.Authorization, `Bearer ${token}`);
  assert.equal(calls[1].options.headers["ChatGPT-Account-Id"], "test-account");
  assert.equal(calls[1].options.credentials, "include");
  assert.ok(!JSON.stringify(result).includes(token));
  assert.ok(!JSON.stringify(result).includes("test-account"));
});

test("Codex fallback is attempted only for a missing endpoint", async () => {
  for (const status of [404, 403, 429]) {
    const calls = [];
    await inPage("https://chatgpt.com/", async path => {
      calls.push(path);
      if (path === "/api/auth/session") return Response.json({ accessToken: "test-token" });
      if (path === "/backend-api/wham/usage") return new Response("", { status });
      return Response.json({ rate_limit: null });
    }, () => readUsageInPage("codex"));
    assert.equal(calls.includes("/backend-api/codex/usage"), status === 404);
  }
});

test("Cloudflare HTML cannot be mistaken for a successful API response", async () => {
  const result = await inPage("https://chatgpt.com/", async () => new Response("<h1>Just a moment...</h1>", {
    headers: { "content-type": "text/html" },
  }), () => readUsageInPage("codex"));
  assert.deepEqual(result, { status: 403 });
});

test("a missing website session becomes signed out without calling usage", async () => {
  let calls = 0;
  const result = await inPage("https://chatgpt.com/", async () => { calls++; return Response.json({}); }, () => readUsageInPage("codex"));
  assert.deepEqual(result, { status: 401 });
  assert.equal(calls, 1);
});

test("Claude chooses a chat-capable organization and returns only its short name besides usage", async () => {
  const calls = [];
  const result = await inPage("https://claude.ai/", async path => {
    calls.push(path);
    return Response.json(path === "/api/organizations"
      ? [{ uuid: "other", capabilities: ["api"] }, { uuid: "test-org", name: "someone@example.com's Organization", capabilities: ["chat", "claude_pro"], rate_limit_tier: "pro", billing: "private" }]
      : { five_hour: { utilization: 38 } });
  }, () => readUsageInPage("claude"));
  assert.equal(calls[1], "/api/organizations/test-org/usage?cedar_ember=1");
  assert.deepEqual(result.body.org, { capabilities: ["chat", "claude_pro"], tier: "pro" });
  assert.equal(result.who, "someone@example.com");
  // API-only organizations cannot be added; nothing else about the organization is returned.
  assert.deepEqual(result.accounts, []);
  assert.ok(!JSON.stringify(result).includes("private"));
});

test("Claude lists the other chat organizations, and an added account reads its own organization", async () => {
  const orgs = [{ uuid: "personal", name: "someone@example.com's Organization", capabilities: ["chat"] },
    { uuid: "team-org", name: "Team Space", capabilities: ["chat", "claude_team"] }];
  const calls = [];
  const fetch = async path => { calls.push(path); return Response.json(path === "/api/organizations" ? orgs : { five_hour: { utilization: 5 } }); };
  const first = await inPage("https://claude.ai/", fetch, () => readUsageInPage("claude"));
  assert.deepEqual(first.accounts, [{ org: "team-org", name: "Team Space" }]);
  const added = await inPage("https://claude.ai/", fetch, () => readUsageInPage("claude", null, { org: "team-org" }));
  assert.equal(calls.at(-1), "/api/organizations/team-org/usage?cedar_ember=1");
  assert.equal(added.who, "Team Space");
  assert.equal(added.accounts, undefined);
  const gone = await inPage("https://claude.ai/", fetch, () => readUsageInPage("claude", null, { org: "left-org" }));
  assert.equal(gone.status, 410);
});

test("Codex reads an added workspace with its own account header and names it", async () => {
  const calls = [];
  const result = await inPage("https://chatgpt.com/", async (path, options) => {
    calls.push({ path, options });
    if (path === "/api/auth/session") return Response.json({ accessToken: "token", account: { id: "personal-id" }, user: { email: "someone@example.com" } });
    if (path.startsWith("/backend-api/accounts/check")) return Response.json({ accounts: {
      a: { account: { account_id: "personal-id", structure: "personal", name: null } },
      b: { account: { account_id: "team-id", structure: "workspace", name: "Team Space" } } } });
    return Response.json({ rate_limit: { primary_window: { used_percent: 7 } } });
  }, () => readUsageInPage("codex", null, { accountId: "team-id" }));
  assert.equal(result.status, 200);
  assert.equal(calls.at(-1).options.headers["ChatGPT-Account-Id"], "team-id");
  assert.equal(result.who, "Team Space");
  assert.ok(!JSON.stringify(result).includes("token"));
});

test("injected reader refuses to fetch on a different origin", async () => {
  const result = await inPage("https://example.com/", () => { throw new Error("must not fetch"); }, () => readUsageInPage("claude"));
  assert.deepEqual(result, { status: 401 });
});

test("Antigravity reader slices around Models & Usage even after long workspace text", async () => {
  const originalDocument = globalThis.document;
  const usage = "Models & Usage\nYour plan: Google AI Pro\nGemini Models\nFive Hour Limit Remaining\n94%\nWeekly Limit Remaining\n90%\nClaude and GPT models\nWeekly Limit Remaining\n97%\nFive Hour Limit Remaining\n100%";
  globalThis.document = { body: { innerText: `${"workspace output\n".repeat(1000)}${usage}` } };
  try {
    const result = await inPage("https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models", () => {}, () => readUsageInPage("antigravity"));
    assert.equal(result.status, 200);
    assert.match(result.body.page, /Models & Usage/);
    assert.match(result.body.page, /Claude and GPT models/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test("Gemini reader returns immediately on multi-account /u/1/usage when both sections have percentages", async () => {
  const originalDocument = globalThis.document;
  const page = "Gemini\nUsage limits\nAI PRO\nCurrent usage\n1% used\nResets in 3h 7m\nWeekly limit\nResets in 4d 14h\n4% used";
  globalThis.document = { title: "Gemini", body: { innerText: `${"Chat history\n".repeat(400)}${page}` } };
  const started = Date.now();
  try {
    const result = await inPage("https://gemini.google.com/u/1/usage", () => {}, () => readUsageInPage("gemini"));
    assert.equal(result.status, 200);
    assert.ok(Date.now() - started < 500);
    assert.match(result.body.page, /Current usage/);
    assert.match(result.body.page, /Weekly limit/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test("Antigravity reader waits for percentages inside Limit Remaining blocks rather than stray workspace percents", async () => {
  const originalDocument = globalThis.document;
  let reads = 0;
  globalThis.document = {
    title: "Antigravity",
    body: {
      get innerText() {
        reads++;
        return reads === 1
          ? "Workspace 50% indexed\nModels & Usage\nGemini Models\nFive Hour Limit Remaining\n93%\nWeekly Limit Remaining\nLoading...\nClaude and GPT models\nWeekly Limit Remaining\n97%\nFive Hour Limit Remaining\n100%"
          : "Workspace 50% indexed\nModels & Usage\nGemini Models\nFive Hour Limit Remaining\n94%\nWeekly Limit Remaining\n90%\nClaude and GPT models\nWeekly Limit Remaining\n97%\nFive Hour Limit Remaining\n100%";
      },
    },
  };
  try {
    const result = await inPage("https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models", () => {}, () => readUsageInPage("antigravity"));
    assert.equal(result.status, 200);
    assert.ok(reads >= 2);
    assert.match(result.body.page, /94%/);
    assert.match(result.body.page, /97%/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});

test("Antigravity reader does not return 401 on the pre-hydration Sign in shell while still loading", async () => {
  const originalDocument = globalThis.document;
  let reads = 0;
  globalThis.document = {
    title: "Google Antigravity",
    get readyState() { return reads < 2 ? "interactive" : "complete"; },
    body: {
      get innerText() {
        reads++;
        return reads < 2
          ? "Google Antigravity Sign in"
          : "Models & Usage\nGemini Models\nFive Hour Limit Remaining\n94%\nWeekly Limit Remaining\n90%\nClaude and GPT models\nWeekly Limit Remaining\n97%\nFive Hour Limit Remaining\n100%";
      },
    },
  };
  try {
    const result = await inPage("https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models", () => {}, () => readUsageInPage("antigravity"));
    assert.equal(result.status, 200);
    assert.match(result.body.page, /94%/);
    assert.match(result.body.page, /97%/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document;
    else globalThis.document = originalDocument;
  }
});
