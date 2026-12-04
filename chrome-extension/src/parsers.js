// Keep these shapes in step with the Android Parsers.kt. Only normalized usage is stored.
const number = (object, ...keys) => {
  for (const key of keys) {
    const value = object?.[key];
    if ((typeof value === "number" || (typeof value === "string" && value.trim())) && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return null;
};
const title = value => typeof value === "string" && value.trim()
  ? value[0].toUpperCase() + value.slice(1) : null;
export function timestamp(value) {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return null;
  if ((typeof value === "number" || typeof value === "string") && Number.isFinite(Number(value))) {
    const n = Number(value);
    return n < 100_000_000_000 ? n * 1000 : n;
  }
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}
function snapshot(provider, plan, meters, notes, now) {
  return { provider, plan, meters, notes, fetchedAtMs: now };
}
function meter(label, percent, resetsAtMs, windowMs) {
  return { label, percent: Math.max(0, percent), resetsAtMs, windowMs };
}

export function parseClaude(root, now = Date.now()) {
  if (!root || typeof root !== "object" || !root.usage || typeof root.usage !== "object") {
    throw new Error("Claude did not return usage for this account.");
  }
  const usage = root.usage;
  const meters = [];
  const labels = {
    session: "5-hour", five_hour: "5-hour", weekly_all: "Weekly", weekly: "Weekly", seven_day: "Weekly",
    weekly_opus: "Weekly Opus", seven_day_opus: "Weekly Opus", weekly_sonnet: "Weekly Sonnet", seven_day_sonnet: "Weekly Sonnet",
  };
  const add = (key, value, scope) => {
    const percent = number(value, "percent", "utilization");
    if (percent === null) return;
    const base = labels[key] || title(String(key || "Limit").replaceAll("_", " "));
    const windowMs = base === "5-hour" ? 18_000_000 : base.startsWith("Weekly") ? 604_800_000 : null;
    meters.push(meter(base + (scope ? ` · ${scope}` : ""), percent, timestamp(value.resets_at), windowMs));
  };
  if (Array.isArray(usage.limits) && usage.limits.length) {
    for (const limit of usage.limits) if (limit) add(limit.kind, limit, limit.scope);
  } else {
    for (const key of ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"]) {
      if (usage[key]) add(key, usage[key]);
    }
  }
  const org = root.org || {};
  const tier = `${org.tier || ""} ${(org.capabilities || []).join(" ")}`.toLowerCase();
  const plan = ["max", "pro", "team", "enterprise"].find(value => tier.includes(value));
  const notes = [];
  for (const row of usage.seven_day_breakdown?.rows || []) {
    const percent = number(row, "percent");
    if (row.key === "claude_code" && percent !== null) notes.push(`Claude Code is ${Math.round(percent)}% of your weekly use`);
  }
  const extra = usage.extra_usage;
  if (extra?.is_enabled && number(extra, "utilization") !== null) notes.push(`Extra usage: ${Math.round(number(extra, "utilization"))}% used`);
  return snapshot("claude", title(plan), meters, notes, now);
}

export function windowLabel(seconds, primary) {
  if (!(seconds > 0)) return primary ? "Short window" : "Long window";
  if (seconds % 604800 === 0) return seconds === 604800 ? "Weekly" : `${seconds / 604800} weeks`;
  if (seconds % 86400 === 0) return `${seconds / 86400} days`;
  if (seconds % 3600 === 0) return `${seconds / 3600}-hour`;
  return `${Math.floor(seconds / 60)} min`;
}
export function parseCodex(root, now = Date.now()) {
  if (!root || typeof root !== "object" || !("rate_limit" in root || "rateLimit" in root)) {
    throw new Error("Codex returned an unfamiliar usage response. Its usage page may have changed.");
  }
  const meters = [];
  for (const [limits, prefix] of [[root.rate_limit ?? root.rateLimit, ""],
    [root.code_review_rate_limit ?? root.codeReviewRateLimit, "Code review "]]) {
    for (const [snake, camel, primary] of [["primary_window", "primaryWindow", true], ["secondary_window", "secondaryWindow", false]]) {
      const value = limits?.[snake] ?? limits?.[camel];
      const percent = number(value, "used_percent", "usedPercent");
      if (percent === null) continue;
      const seconds = number(value, "limit_window_seconds", "limitWindowSeconds");
      const after = number(value, "reset_after_seconds", "resetAfterSeconds");
      const resetsAt = timestamp(value.reset_at ?? value.resetAt) ?? (after === null ? null : now + after * 1000);
      meters.push(meter(prefix + windowLabel(seconds, primary), percent, resetsAt, seconds > 0 ? seconds * 1000 : null));
    }
  }
  const credits = root.credits;
  const notes = credits?.unlimited ? ["Credits: unlimited"]
    : (credits?.has_credits || credits?.hasCredits) && credits.balance != null ? [`Credits left: ${credits.balance}`] : [];
  return snapshot("codex", title(root.plan_type ?? root.planType), meters, notes, now);
}

// Dates without an offset are interpreted in the browser's timezone, like the usage page.
export function parseReset(text, now = Date.now()) {
  const value = text.toLowerCase().trim();
  if (!value) return null;
  const rel = value.match(/\bin\s+(?:(?:about|around|under|less than)\s+|~?\s*<?\s*)?(?:\d+|an?)\s*(?:w|wk|wks|week|weeks|d|day|days|h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)\b/);
  if (rel) {
    const tail = value.slice(rel.index);
    const unit = pattern => {
      const m = tail.match(new RegExp(`(\\d+|\\ban?)\\s*(?:${pattern})\\b`));
      return m ? (/^\d+$/.test(m[1]) ? Number(m[1]) : 1) : 0;
    };
    const duration = unit("w|wk|wks|week|weeks") * 604800000
      + unit("d|day|days") * 86400000
      + unit("h|hr|hrs|hour|hours") * 3600000
      + unit("m|min|mins|minute|minutes") * 60000
      + unit("s|sec|secs|second|seconds") * 1000;
    if (duration) return now + duration;
  }
  const clock = value.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/);
  const clock24 = value.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (!clock && !clock24) return null;
  if (clock && (+clock[1] < 1 || +clock[1] > 12)) return null;
  const hour = clock ? Number(clock[1]) % 12 + (clock[3] === "pm" ? 12 : 0) : Number(clock24[1]);
  const minute = Number((clock || clock24)[2] || 0);
  const date = new Date(now);
  date.setHours(hour, minute, 0, 0);
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const month = value.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(20\d{2}))?\b/);
  if (month) {
    const monthIndex = months.indexOf(month[1]);
    date.setFullYear(month[3] ? Number(month[3]) : date.getFullYear(), monthIndex, Number(month[2]));
    if (date.getMonth() !== monthIndex) return null;
    if (!month[3] && date.getTime() < now - 86400000) date.setFullYear(date.getFullYear() + 1);
  } else if (value.includes("tomorrow")) date.setDate(date.getDate() + 1);
  else if (!value.includes("today")) {
    const day = value.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/);
    if (day) {
      const target = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(day[1]);
      while (date.getDay() !== target || date.getTime() <= now) date.setDate(date.getDate() + 1);
    } else if (date.getTime() <= now) date.setDate(date.getDate() + 1);
  }
  return date.getTime();
}
export function parseGemini(root, now = Date.now()) {
  const meters = [], notes = [];
  const percentPattern = /(\d+(?:\.\d+)?)\s*%\s*(left|remaining)?/i;
  const add = (label, raw) => {
    const percent = raw.match(percentPattern);
    if (!percent) return;
    const used = percent[2] ? 100 - Number(percent[1]) : Number(percent[1]);
    const resetLine = raw.split("\n").map(line => line.trim()).find(line => /reset|refresh/i.test(line)) || "";
    const resetsAt = parseReset(resetLine, now);
    meters.push(meter(label, used, resetsAt, label === "Weekly" ? 604800000 : 18000000));
    if (!resetsAt && resetLine) notes.push(`${label}: ${resetLine}`);
  };
  const lines = String(root.page || "").split("\n").map(line => line.trim()).filter(Boolean);
  let current = lines.findIndex(line => /^(?:current|5[- ]hour|session)(?:\s+(?:usage|limit))?(?:\s+info)?$/i.test(line));
  let weekly = lines.findIndex(line => /^weekly(?:\s+(?:usage|limit))?(?:\s+info)?$/i.test(line));
  if (current < 0) current = lines.findIndex(line => /\b(?:current|5[- ]hour)\s+(?:usage|limit)\b/i.test(line));
  if (weekly < 0) weekly = lines.findIndex(line => /\bweekly\s+(?:usage|limit)\b/i.test(line));
  const section = (start, other) => start >= 0
    ? lines.slice(start, Math.min(other > start ? other : lines.length, start + 10)).join("\n") : "";
  // Fall back independently so a single missing data-test-id does not hide the other window.
  add("5-hour", root.cur || section(current, weekly));
  add("Weekly", root.wk || section(weekly, current));
  if (!meters.length && /usage limits/i.test(root.page || "")) {
    const indices = lines.map((line, index) => percentPattern.test(line) ? index : -1).filter(index => index >= 0).slice(0, 2);
    indices.forEach((index, position) => {
      add(position === 0 ? "5-hour" : "Weekly", lines.slice(Math.max(0, index - 2), Math.min(lines.length, index + 4)).join("\n"));
    });
  }
  if (!meters.length) throw new Error("Could not find Gemini usage limits. Open its usage page and check your plan or page language (English).");
  const titleAt = lines.findIndex(line => /usage limits/i.test(line));
  const rawPlan = lines.slice(Math.max(0, titleAt + 1), Math.max(0, titleAt + 1) + 3)
    .find(line => /^(?:GOOGLE\s+)?(?:AI\s+)?(?:PLUS|PRO|ULTRA|ADVANCED|FREE)$/i.test(line));
  const cleanPlan = rawPlan?.replace(/^google\s+/i, "");
  const plan = cleanPlan ? (/^ai\s+/i.test(cleanPlan) ? `AI ${title(cleanPlan.slice(3).toLowerCase())}` : title(cleanPlan.toLowerCase())) : null;
  return snapshot("gemini", plan, meters, notes, now);
}

// Antigravity Settings > Models & Usage (seen December 2026): "Gemini Models" and "Claude and GPT models", each with
// "Weekly Limit Remaining" and "Five Hour Limit Remaining", a sentence ending "...refresh in 2 hours, 2 minutes." and
// "94%". The page shows what is LEFT; meters keep what is USED. Each meter carries its pool in `group`.
// Antigravity: the page text first (verified format). If the panel text is missing, try the captured
// GetUserQuotaSummary answer (format not yet confirmed: names like remainingFraction/resetTime are looked for).
export function parseAntigravity(root, now = Date.now()) {
  try {
    return parseAntigravityPage(root, now);
  } catch (error) {
    const fromRpc = root?.rpc ? parseAntigravityRpc(root.rpc, now) : null;
    if (fromRpc) return fromRpc;
    throw error;
  }
}

export function parseAntigravityRpc(text, now = Date.now()) {
  let data;
  try { data = typeof text === "string" ? JSON.parse(text.replace(/^\)\]\}'\s*/, "")) : text; } catch { return null; }
  const meters = [];
  const walk = (node, group, key = "") => {
    if (!node || typeof node !== "object") return;
    const strings = Object.values(node).filter(value => typeof value === "string").join(" ").toLowerCase();
    const here = /claude|gpt/.test(strings) ? "Claude" : /gemini/.test(strings) ? "Gemini" : group;
    if (!Array.isArray(node)) {
      const entries = Object.entries(node);
      const fraction = entries.find(([key, value]) => /remaining.*fraction|fraction.*remaining/i.test(key) && Number.isFinite(Number(value)));
      const percentLeft = entries.find(([key, value]) => /remaining.*percent|percent.*remaining/i.test(key) && Number.isFinite(Number(value)));
      if ((fraction || percentLeft) && here) {
        const left = fraction ? Number(fraction[1]) * 100 : Number(percentLeft[1]);
        const resetEntry = entries.find(([key]) => /reset|refresh/i.test(key));
        const resetValue = resetEntry?.[1] && typeof resetEntry[1] === "object" ? resetEntry[1].seconds : resetEntry?.[1];
        const weekly = /week/i.test(`${key} ${strings} ${entries.map(([name]) => name).join(" ")}`);
        meters.push({ ...meter(weekly ? "Weekly" : "5-hour", Math.min(100, Math.max(0, 100 - left)), timestamp(resetValue),
          weekly ? 604800000 : 18000000), group: here });
      }
    }
    for (const [name, value] of Object.entries(node)) walk(value, here, name);
  };
  walk(data, null);
  if (!meters.length) return null;
  const order = ["Gemini", "Claude"];
  meters.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || (a.label === "Weekly") - (b.label === "Weekly"));
  return snapshot("antigravity", null, meters, [], now);
}

function parseAntigravityPage(root, now = Date.now()) {
  const lines = String(root?.page || "").split("\n").map(line => line.trim()).filter(Boolean);
  const meters = [];
  let group = null;
  lines.forEach((line, index) => {
    const lower = line.toLowerCase();
    if (lower.startsWith("gemini models")) group = "Gemini";
    else if (/^claude (and|&) gpt/.test(lower) || lower.startsWith("claude models")) group = "Claude";
    else if (group && lower.includes("limit remaining")) {
      const weekly = lower.includes("week");
      const block = [line];
      for (let i = index + 1; i < Math.min(lines.length, index + 6); i++) {
        const next = lines[i].toLowerCase();
        if (next.includes("limit remaining") || next.startsWith("gemini models") || /^claude (and|&) gpt/.test(next) || next.startsWith("claude models")) break;
        block.push(lines[i]);
      }
      const left = block.map(item => item.match(/(\d+(?:\.\d+)?)\s*%/)).find(Boolean);
      if (!left) return;
      const resetLine = block.find(item => /refresh|reset/i.test(item)) || "";
      meters.push({ ...meter(weekly ? "Weekly" : "5-hour", Math.min(100, 100 - Number(left[1])), parseReset(resetLine, now),
        weekly ? 604800000 : 18000000), group });
    }
  });
  if (!meters.length) throw new Error("Could not find Antigravity usage limits. Open Settings > Models in Antigravity and check you are signed in.");
  const planIndex = lines.findIndex(line => /^your plan:/i.test(line));
  const rawPlan = planIndex >= 0 ? (lines[planIndex].replace(/^your plan:\s*/i, "") || lines[planIndex + 1] || "") : "";
  const plan = rawPlan.replace(/^google\s+/i, "").trim() || null;
  return snapshot("antigravity", plan, meters, [], now);
}

export function parseUsage(id, body, now = Date.now()) {
  const root = typeof body === "string" ? JSON.parse(body) : body;
  const parse = { claude: parseClaude, codex: parseCodex, gemini: parseGemini, antigravity: parseAntigravity }[id];
  if (!parse) throw new Error("Unknown service");
  return parse(root, now);
}
