import { assess, STATUS, worstMeter } from "./pace.js";

// Matches Android's WidgetStyle choices, adapted to a toolbar popup with three services.
export const LOOKS = [
  { id: "big", title: "Big numbers", hint: "Numbers with pace bars" },
  { id: "rings", title: "Rings", hint: "Circular usage meters" },
  { id: "traffic", title: "Traffic lights", hint: "Your pace at a glance" },
  { id: "batteries", title: "Batteries", hint: "Shows how much is left" },
  { id: "one_line", title: "One line", hint: "Two tidy rows per service" },
  { id: "countdown", title: "Countdown", hint: "Put reset times first" },
  { id: "tiles", title: "Colour tiles", hint: "Usage in coloured tiles" },
  { id: "gauges", title: "Gauges", hint: "Half-circle dials" },
  { id: "columns", title: "Columns", hint: "Vertical usage bars" },
  { id: "one_number", title: "One number", hint: "Emphasize each service’s tightest limit" },
];
export const validLook = id => LOOKS.some(look => look.id === id);
export const normalizeLook = id => validLook(id) ? id : "big";
export const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const clamp = value => Math.min(100, Math.max(0, value));

function model(raw, saved, now) {
  const item = assess(raw, now);
  return { ...item, status: saved || item.expired ? "unknown" : item.status };
}
function access(item, left = false) {
  const value = left ? `${Math.round(Math.max(0, 100 - item.percent))}% left (${item.percent}% used)` : `${item.percent}% used`;
  return `role="progressbar" aria-label="${escapeHtml(item.label)} ${left ? "remaining" : "used"}${item.status === "unknown" ? " (saved reading)" : ""}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${clamp(left ? 100 - item.percent : item.percent)}" aria-valuetext="${escapeHtml(value)}"`;
}
function tooltip(item) {
  return escapeHtml(`${item.label}: ${item.percent}% used${item.status === "unknown" ? " · Saved reading" : ` · ${STATUS[item.status].label}`}${item.pace !== null ? ` · Even pace ${Math.round(item.pace)}%` : ""}${item.resetsAtMs !== null ? ` · Reset ${new Date(item.resetsAtMs).toLocaleString()}` : ""}${item.runsOutIn ? ` · May run out in ${item.runsOutIn}` : ""}`);
}
function number(value, suffix = "%") {
  return `<span class="look-number">${Math.round(value)}<small>${suffix}</small></span>`;
}
function track(item, left = false) {
  const width = clamp(left ? 100 - item.percent : item.percent);
  const mark = left ? 100 - item.pace : item.pace;
  return `<span class="look-track"><span class="look-fill" style="width:${width}%"></span>${item.status !== "unknown" && item.pace !== null ? `<span class="pace-mark" style="left:${clamp(mark)}%"></span>` : ""}</span>`;
}
function reset(item) {
  return `<span class="look-reset">${item.expired ? "Reset passed · refresh" : item.resetIn ? `Resets in ${escapeHtml(item.resetIn)}` : item.percent === 0 ? "Full limit available" : "Reset time unavailable"}</span>`;
}
function ring(item) {
  const angle = (item.pace || 0) / 100 * 2 * Math.PI - Math.PI / 2;
  const pace = item.status !== "unknown" && item.pace !== null
    ? `<circle class="ring-pace" cx="${24 + 19 * Math.cos(angle)}" cy="${24 + 19 * Math.sin(angle)}" r="1.8"/>` : "";
  return `<span class="ring-face"><svg viewBox="0 0 48 48" aria-hidden="true"><circle class="ring-track" cx="24" cy="24" r="19"/><circle class="ring-fill" cx="24" cy="24" r="19" pathLength="100" stroke-dasharray="${clamp(item.percent)} 100" transform="rotate(-90 24 24)"/>${pace}</svg>${number(item.percent)}</span>`;
}
function gauge(item) {
  const angle = Math.PI + (item.pace || 0) / 100 * Math.PI;
  const pace = item.status !== "unknown" && item.pace !== null
    ? `<circle class="ring-pace" cx="${28 + 23 * Math.cos(angle)}" cy="${28 + 23 * Math.sin(angle)}" r="1.8"/>` : "";
  return `<span class="gauge-face"><svg viewBox="0 0 56 34" aria-hidden="true"><path class="ring-track" d="M5 28a23 23 0 0 1 46 0"/><path class="ring-fill" d="M5 28a23 23 0 0 1 46 0" pathLength="100" stroke-dasharray="${clamp(item.percent)} 100"/>${pace}</svg>${number(item.percent)}</span>`;
}
function renderLimit(item, look) {
  const label = `<span class="look-label">${escapeHtml(item.label)}</span>`;
  const percent = number(item.percent);
  const remaining = Math.max(0, 100 - item.percent);
  let content;
  switch (look) {
    case "rings": content = `${ring(item)}<span class="look-text">${label}${reset(item)}</span>`; break;
    case "traffic": content = `<span class="look-heading">${label}${percent}</span><span class="traffic-row"><span class="traffic-lights" aria-hidden="true">${["good", "warn", "bad"].map(status => `<i class="${status}${status === item.status ? " lit" : ""}"></i>`).join("")}</span>${reset(item)}</span>`; break;
    case "batteries": content = `<span class="look-heading">${label}<span class="left-caption">left</span></span><span class="battery-shell">${track(item, true)}${number(remaining)}</span>${reset(item)}`; break;
    case "one_line": content = `${label}${percent}${track(item)}${reset(item)}`; break;
    case "countdown": content = `<span class="look-heading">${label}<span class="used-caption">${Math.round(item.percent)}% used</span></span><span class="countdown-number">${item.expired ? "Refresh" : escapeHtml(item.resetIn || "—")}</span>${track(item)}`; break;
    case "tiles": content = `<span class="look-heading">${label}${percent}</span>${track(item)}${reset(item)}`; break;
    case "gauges": content = `${gauge(item)}<span class="look-text">${label}${reset(item)}</span>`; break;
    case "columns": content = `<span class="column-track"><span class="column-fill" style="height:${clamp(item.percent)}%"></span>${item.status !== "unknown" && item.pace !== null ? `<span class="column-pace" style="bottom:${clamp(item.pace)}%"></span>` : ""}</span><span class="look-text">${label}${percent}${reset(item)}</span>`; break;
    default: content = `<span class="look-heading">${label}${percent}</span>${track(item)}${reset(item)}`;
  }
  return `<div class="look-meter ${look} ${item.status}" ${access(item, look === "batteries")} title="${tooltip(item)}">${content}</div>`;
}
export function renderLimits(meters, saved, now, selected) {
  const look = normalizeLook(selected);
  const items = meters.map(raw => model(raw, saved, now));
  if (look === "one_number" && items.length) {
    const worst = saved ? items.toSorted((a, b) => b.percent - a.percent)[0] : worstMeter(meters, now) || items[0];
    const main = items.find(item => item.label === worst.label) || items[0];
    return `<div class="limit-grid one_number"><div class="one-number-main ${main.status}" aria-hidden="true">${number(main.percent)}<span class="look-text"><span class="look-label">Tightest · ${escapeHtml(main.label)}</span>${reset(main)}</span></div><div class="one-number-context">${items.map(item => `<span class="${item.status}" ${access(item)} title="${tooltip(item)}">${escapeHtml(item.label)} <b>${Math.round(item.percent)}%</b></span>`).join("")}</div></div>`;
  }
  return `<div class="limit-grid ${look}">${items.map(item => renderLimit(item, look)).join("")}</div>`;
}
export function lookPicker(selected) {
  return `<section class="looks-panel" role="dialog" aria-modal="true" aria-labelledby="looks-title"><header><div><div class="eyebrow">MAKE IT YOURS</div><h2 id="looks-title">Choose your look</h2><p>Ten looks. All three services in view.</p></div><button class="icon-button" data-action="close-looks" aria-label="Close appearance chooser">✕</button></header><div class="look-options">${LOOKS.map((look, index) => `<button class="look-option" data-action="set-look" data-id="${look.id}" aria-pressed="${selected === look.id}" title="${look.hint}"><span class="look-preview" aria-hidden="true">${renderLimits([
    { label: "5-hour", percent: 38, resetsAtMs: 9000000, windowMs: 18000000 },
    { label: "Weekly", percent: 64, resetsAtMs: 302400000, windowMs: 604800000 },
  ], false, 0, look.id)}</span><span class="look-option-label"><span><small>${String(index + 1).padStart(2, "0")}</small>${look.title}</span><span>${selected === look.id ? "✓" : ""}</span></span></button>`).join("")}</div><p class="looks-footnote">Saved on this device. Batteries show usage left.</p></section>`;
}
