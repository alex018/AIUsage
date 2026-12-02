export const STATUS = {
  good: { label: "On track", rank: 0 },
  warn: { label: "A bit fast", rank: 1 },
  bad: { label: "Too fast", rank: 2 },
};
export function duration(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes <= 0) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`;
  return `${Math.floor(hours / 24)}d${hours % 24 ? ` ${hours % 24}h` : ""}`;
}
export function ago(then, now = Date.now()) {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return `${Math.floor(minutes / 1440)}d ago`;
}
export function paceStatus(used, pace) {
  if (used >= 90) return "bad";
  let status = pace === null ? (used >= 80 ? "bad" : used >= 50 ? "warn" : "good")
    : used - pace > 20 ? "bad" : used - pace > 5 ? "warn" : "good";
  if (used >= 75 && status === "good") status = "warn";
  return status;
}
export function assess(meter, now = Date.now()) {
  const { resetsAtMs: reset, windowMs: window, percent: used } = meter;
  const expired = reset !== null && reset <= now;
  const elapsed = window && reset !== null ? Math.min(window, Math.max(0, window - (reset - now))) : null;
  const pace = elapsed !== null ? elapsed * 100 / window : null;
  const runsOut = elapsed >= window / 20 && used > 0 && used < 100 ? (100 - used) * elapsed / used : null;
  return { ...meter, pace, expired, status: expired ? "unknown" : paceStatus(used, pace),
    resetIn: reset === null ? null : duration(reset - now),
    runsOutIn: runsOut !== null && runsOut < reset - now ? duration(runsOut) : null };
}
export function worstMeter(meters, now = Date.now()) {
  return meters.map(meter => assess(meter, now)).filter(meter => !meter.expired)
    .sort((a, b) => STATUS[b.status].rank - STATUS[a.status].rank || (b.percent - (b.pace || 0)) - (a.percent - (a.pace || 0)))[0] || null;
}
