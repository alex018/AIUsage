import test from "node:test";
import assert from "node:assert/strict";
import { parseAntigravity, parseClaude, parseCodex, parseGemini, parseReset, shortDateTime, timestamp } from "../src/parsers.js";
import { assess, paceStatus, worstMeter, duration } from "../src/pace.js";

const now = new Date(2026, 10, 21, 12, 0).getTime();
const hour = 3600000, day = 86400000;

test("Claude handles current limits, plan, breakdown and scoped limits", () => {
  const result = parseClaude({ org: { tier: "default_claude_pro" }, usage: {
    limits: [{ kind: "session", percent: 38, resets_at: "2026-11-21T20:00:00Z" },
      { kind: "weekly_all", utilization: "59.5" }, { kind: "weekly_opus", percent: 10, scope: "Opus" }],
    seven_day_breakdown: { rows: [{ key: "claude_code", percent: 83 }] },
  } }, now);
  assert.equal(result.plan, "Pro");
  assert.deepEqual(result.meters.map(m => m.percent), [38, 59.5, 10]);
  assert.equal(result.meters[0].windowMs, 5 * hour);
  assert.equal(result.meters[0].resetsAtMs, Date.parse("2026-11-21T20:00:00Z"));
  assert.equal(result.meters[1].resetsAtMs, null);
  assert.equal(result.meters[2].label, "Weekly Opus · Opus");
  assert.match(result.notes[0], /83%/);
});

test("Claude legacy shape skips null and malformed values; free plans may have no meters", () => {
  const result = parseClaude({ org: { capabilities: ["claude_max"] }, usage: {
    five_hour: { utilization: 12 }, seven_day: { utilization: "40" },
    seven_day_opus: null, seven_day_sonnet: { utilization: "NaN" },
  } }, now);
  assert.equal(result.plan, "Max");
  assert.deepEqual(result.meters.map(m => m.percent), [12, 40]);
  assert.deepEqual(parseClaude({ org: {}, usage: {} }, now).meters, []);
  assert.throws(() => parseClaude({ usage: null }), /did not return usage/);
});

test("Claude free limit resets show how many are left and when they expire", () => {
  const at = Date.parse("2026-12-15T06:00:00Z"), ends = "2026-12-16T04:59:00+00:00";
  const usage = { cedar_ember: { grants: [
    { label: "Free limit reset", resets_total: 2, resets_left: 1, ends_at: ends },
    { label: "Used up", resets_total: 1, resets_left: 0, ends_at: ends },
    { label: "Expired", resets_total: 1, resets_left: 1, ends_at: "2026-12-01T00:00:00Z" },
    { resets_left: "2" },
  ] } };
  assert.deepEqual(parseClaude({ org: {}, usage }, at).notes,
    [`Free limit reset: 1 of 2 left · expires ${shortDateTime(Date.parse(ends))}`, "Limit reset: 2 left"]);
  assert.equal(shortDateTime(new Date(2026, 11, 16, 12, 59).getTime()), "16 Dec, 12:59 pm");
  assert.equal(shortDateTime(new Date(2026, 0, 2, 0, 5).getTime()), "2 Jan, 12:05 am");
  assert.deepEqual(parseClaude({ org: {}, usage: { cedar_ember: null } }, at).notes, []);
});

test("Codex handles snake case, absolute resets, review limits and credits", () => {
  const result = parseCodex({ plan_type: "plus", rate_limit: {
    primary_window: { used_percent: 21, limit_window_seconds: 18000, reset_at: 1800003600 },
    secondary_window: { used_percent: 64.5, limit_window_seconds: 604800, reset_after_seconds: 86400 },
  }, code_review_rate_limit: { primary_window: { used_percent: 8, limit_window_seconds: 604800 } },
  credits: { has_credits: true, balance: "12.50" } }, now);
  assert.equal(result.plan, "Plus");
  assert.deepEqual(result.meters.map(m => m.label), ["5-hour", "Weekly", "Code review Weekly"]);
  assert.equal(result.meters[0].resetsAtMs, 1800003600000);
  assert.equal(result.meters[1].resetsAtMs, now + day);
  assert.deepEqual(result.notes, ["Credits left: 12.50"]);
});

test("Codex camel case does not double-count aliases and keeps exact window duration", () => {
  const limit = { primaryWindow: { usedPercent: "10", limitWindowSeconds: 9000, resetAfterSeconds: 600 } };
  const result = parseCodex({ rateLimit: limit, rate_limit: limit, credits: { unlimited: true } }, now);
  assert.equal(result.meters.length, 1);
  assert.equal(result.meters[0].windowMs, 9000000);
  assert.equal(result.meters[0].resetsAtMs, now + 600000);
  assert.deepEqual(result.notes, ["Credits: unlimited"]);
  assert.throws(() => parseCodex({ message: "signed out" }), /unfamiliar/);
});

test("Gemini parses the real page order: weekly reset precedes percentage", () => {
  const result = parseGemini({ page: "Gemini\nUsage limits\nPLUS\nYour plan's limits\nCurrent usage\ninfo\n18% used\nResets at 11:19 PM\nWeekly limit\nResets Nov 24 at 12:19 PM\n3% used\nUpgrade" }, now);
  assert.equal(result.plan, "Plus");
  assert.deepEqual(result.meters.map(m => m.percent), [18, 3]);
  assert.equal(result.meters[0].resetsAtMs, new Date(2026, 10, 21, 23, 19).getTime());
  assert.equal(result.meters[1].resetsAtMs, new Date(2026, 10, 24, 12, 19).getTime());
});

test("Gemini handles remaining percentages, partial blocks and unknown reset text", () => {
  const result = parseGemini({ cur: "Current limit\n72% remaining\nResets in 1 hr",
    page: "Current usage\n72% remaining\nResets in 1 hr\nWeekly limit\n50% used\nResets whenever" }, now);
  assert.deepEqual(result.meters.map(m => m.percent), [28, 50]);
  assert.equal(result.meters[0].resetsAtMs, now + hour);
  assert.equal(result.meters[1].resetsAtMs, null);
  assert.deepEqual(result.notes, ["Weekly: Resets whenever"]);
  assert.throws(() => parseGemini({ page: "Sign in to Gemini" }), /Could not find/);
});

test("English reset time variants preserve browser local timezone", () => {
  assert.equal(parseReset("Resets in 3 hr 12 min", now), now + 192 * 60000);
  assert.equal(parseReset("Resets in 2 days 5 hours", now), now + 2 * day + 5 * hour);
  assert.equal(parseReset("It will fully refresh in 1 week.", now), now + 7 * day);
  assert.equal(parseReset("It will fully refresh in 45 seconds.", now), now + 45000);
  assert.equal(parseReset("It will fully refresh in less than a minute.", now), now + 60000);
  assert.equal(parseReset("You have used some of your 5 hour limit, it will fully refresh in 45 minutes.", now), now + 45 * 60000);
  assert.equal(parseReset("Resets tomorrow at 6 AM", now), new Date(2026, 10, 22, 6).getTime());
  assert.equal(parseReset("Resets Dec 3, 9:00 PM", now), new Date(2026, 11, 3, 21).getTime());
  assert.equal(parseReset("Resets Tue 9:00 AM", now), new Date(2026, 10, 24, 9).getTime());
  assert.equal(parseReset("Resets today at 18:30", now), new Date(2026, 10, 21, 18, 30).getTime());
  assert.equal(parseReset("Resets soon", now), null);
  assert.equal(parseReset("Resets Feb 31 at 9 AM", now), null);
  assert.equal(parseReset("Resets at 19 PM", now), null);
});

test("timestamps accept seconds, milliseconds and ISO dates, rejecting missing times", () => {
  assert.equal(timestamp(1800003600), 1800003600000);
  assert.equal(timestamp("1800003600000"), 1800003600000);
  assert.equal(timestamp("2026-11-21T12:00:00Z"), Date.parse("2026-11-21T12:00:00Z"));
  for (const value of [null, undefined, "", "  ", "tomorrow", false]) assert.equal(timestamp(value), null);
});

test("pace matches Android thresholds and forecasts early exhaustion", () => {
  assert.equal(paceStatus(38, 56), "good");
  assert.equal(paceStatus(66, 55), "warn");
  assert.equal(paceStatus(76, 90), "warn");
  assert.equal(paceStatus(90, 99), "bad");
  assert.equal(paceStatus(60, null), "warn");
  assert.equal(paceStatus(85, null), "bad");
  const slow = assess({ label: "5-hour", percent: 38, windowMs: 5 * hour, resetsAtMs: now + 130 * 60000 }, now);
  assert.ok(Math.abs(slow.pace - 56.6667) < .01);
  assert.equal(slow.resetIn, "2h 10m");
  assert.equal(slow.runsOutIn, null);
  const fast = assess({ label: "Weekly", percent: 70, windowMs: 7 * day, resetsAtMs: now + 6 * day }, now);
  assert.equal(fast.status, "bad");
  assert.equal(fast.runsOutIn, "10h 17m");
  assert.equal(duration(3 * day + 4 * hour), "3d 4h");
});

test("expired readings never contribute a healthy status or toolbar badge", () => {
  const meter = { percent: 10, windowMs: 5 * hour, resetsAtMs: now - 1 };
  assert.equal(assess(meter, now).status, "unknown");
  assert.equal(worstMeter([meter], now), null);
});

test("Antigravity reads both pools from Settings > Models and turns 'remaining' into 'used'", () => {
  const page = ["Settings", "Models", "Models & Usage", "Your plan: Google AI Pro", "Gemini Models",
    "Weekly Limit Remaining", "You have used some of your weekly limit, it will fully refresh in 6 days.", "93%",
    "Five Hour Limit Remaining", "You have used some of your 5-hour limit, it will fully refresh in 2 hours, 2 minutes.", "94%",
    "Claude and GPT models",
    "Weekly Limit Remaining", "You have used some of your weekly limit, it will fully refresh in 6 days, 23 hours.", "97%",
    "Five Hour Limit Remaining", "You have used some of your 5-hour limit, it will fully refresh in 4 hours, 47 minutes.", "94%"].join("\n");
  const s = parseAntigravity({ page }, 0);
  assert.equal(s.plan, "AI Pro");
  assert.deepEqual(s.meters.map(m => [m.group, m.label, m.percent, m.resetsAtMs, m.windowMs]), [
    ["Gemini", "Weekly", 7, 6 * 86400000, 604800000],
    ["Gemini", "5-hour", 6, 122 * 60000, 18000000],
    ["Claude", "Weekly", 3, (6 * 24 + 23) * 3600000, 604800000],
    ["Claude", "5-hour", 6, 287 * 60000, 18000000],
  ]);
  assert.throws(() => parseAntigravity({ page: "Welcome to Antigravity\nSign in" }, 0), /Antigravity usage limits/);
});

test("Antigravity 100% remaining limit without refresh prose does not steal the next limit's reset time", () => {
  const page = [
    "Models & Usage", "Your plan:", "Google AI Pro",
    "Claude and GPT models",
    "Five Hour Limit Remaining", "You have not used any of your 5-hour limit.", "100%",
    "Weekly Limit Remaining", "You have used some of your weekly limit, it will fully refresh in 5 days, 14 hours.", "97%",
  ].join("\n");
  const result = parseAntigravity({ page }, now);
  assert.equal(result.plan, "AI Pro");
  assert.deepEqual(result.meters.map(m => [m.label, m.percent, m.resetsAtMs]), [
    ["5-hour", 0, null],
    ["Weekly", 3, now + (5 * 24 + 14) * hour],
  ]);
});

test("Gemini parses inline info icon headings and AI Pro plan badges", () => {
  const result = parseGemini({
    page: "Usage limits\nGOOGLE AI PRO\nCurrent usage info\n1% used\nResets in 3 hr 7 min\nWeekly limit info\nResets in 4 days 14 hours\n4% used",
  }, now);
  assert.equal(result.plan, "AI Pro");
  assert.deepEqual(result.meters.map(m => [m.label, m.percent, m.resetsAtMs]), [
    ["5-hour", 1, now + 187 * 60000],
    ["Weekly", 4, now + (4 * 24 + 14) * hour],
  ]);
});

test("Antigravity: a 100% row without a refresh line still counts", () => {
  const page = ["Models & Usage", "Gemini Models", "Weekly Limit Remaining", "You have used some of your weekly limit, it will fully refresh in 4 days, 3 hours.", "61%",
    "Five Hour Limit Remaining", "96%", "Claude and GPT models", "Weekly Limit Remaining", "93%", "Five Hour Limit Remaining", "100%"].join("\n");
  const s = parseAntigravity({ page }, 0);
  assert.deepEqual(s.meters.map(m => [m.group, m.label, m.percent, m.resetsAtMs]), [
    ["Gemini", "Weekly", 39, (4 * 24 + 3) * 3600000], ["Gemini", "5-hour", 4, null],
    ["Claude", "Weekly", 7, null], ["Claude", "5-hour", 0, null]]);

});
