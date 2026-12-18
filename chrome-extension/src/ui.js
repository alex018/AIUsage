import { PROVIDERS, providerById, providerRows, STALE_MS, baseId, isGoogle } from "./providers.js";
import { assess, ago, STATUS, worstMeter } from "./pace.js";
import { normalizeLook, renderLimits, lookPicker, escapeHtml as escape } from "./looks.js";

const icons = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 18 17"/></svg>',
  expand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M14 4h6v6M20 4l-8 8M10 4H4v16h16v-6"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/></svg>',
  looks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
};
// Provider responses are untrusted text. Escape all interpolated text; never render page HTML.
const button = (action, id, label, className = "text-button", disabled = false) =>
  `<button class="${className}" data-action="${action}" data-id="${id}"${disabled ? " disabled" : ""}>${escape(label)}</button>`;

function renderMeter(raw, saved, now) {
  const item = assess(raw, now);
  const unknown = saved || item.expired;
  const status = unknown ? "unknown" : item.status;
  const resetDate = raw.resetsAtMs === null ? "Reset time not provided" : new Date(raw.resetsAtMs).toLocaleString();
  return `<div class="meter ${status}">
    <div class="meter-heading"><span>${escape(raw.label)}</span><span class="percent">${Math.round(raw.percent)}<small>%</small></span></div>
    <div class="track" role="progressbar" aria-label="${escape(raw.label)} used${unknown ? " (saved reading)" : ""}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, raw.percent)}" aria-valuetext="${escape(`${raw.percent}% used`)}">
      <span class="fill" style="width:${Math.min(100, raw.percent)}%"></span>
      ${!unknown && item.pace !== null ? `<span class="pace-mark" style="left:${item.pace}%" title="Even pace: ${Math.round(item.pace)}%"></span>` : ""}
    </div>
    <div class="meter-caption"><span title="${escape(resetDate)}">${item.expired ? "Reset passed · refresh needed" : item.resetIn ? `Resets in ${escape(item.resetIn)}` : raw.percent === 0 ? "Full limit available" : "Reset time unavailable"}</span>
      ${!unknown && item.runsOutIn ? `<span class="forecast">May run out in ${escape(item.runsOutIn)}</span>` : ""}</div>
  </div>`;
}

// [account]: { id, label, extra, addable } — which account this card is, its name when the service has several,
// whether it was added (Remove instead of Disconnect), and what can still be added from its ••• menu.
function renderProvider(provider, state, now, look, dashboard, account = {}) {
  const id = account.id || provider.id;
  const snapshot = state.snapshot;
  const refreshing = state.refreshing && now - state.lastAttemptMs < 90_000;
  const saved = Boolean(snapshot && (state.error || now - snapshot.fetchedAtMs >= STALE_MS));
  const meters = snapshot?.meters || [];
  const worst = worstMeter(meters, now);
  const expired = meters.some(meter => meter.resetsAtMs !== null && meter.resetsAtMs <= now);
  const status = !snapshot || saved || expired ? "unknown" : worst?.status || "good";
  const antigravityNeedsRefresh = provider.id === "antigravity" && state.error && !state.needsSignIn;
  const statusLabel = refreshing ? "Refreshing" : antigravityNeedsRefresh ? "Needs refresh" : saved ? "Saved reading" : state.error
    ? (state.needsSignIn ? "Sign in needed" : "Refresh failed") : expired ? "Refresh needed" : state.enabled
    ? (snapshot ? STATUS[status]?.label || "Connected" : "Not synced") : "Not connected";
  const menu = state.enabled ? `<details class="service-menu"><summary aria-label="Manage ${provider.name}${account.label ? ` · ${escape(account.label)}` : ""}" title="Manage ${provider.name}">•••</summary><div class="menu-items">
    ${button("open", id, "Open usage page")}${button("refresh", id, "Refresh usage", "text-button", refreshing)}${state.debug ? button("copy-debug", id, "Copy debug info") : ""}${!dashboard ? button("expand", id, "View full dashboard") : ""}${(account.addable || []).map(item => `<button class="text-button" data-action="add-account" data-id="${id}"${item.ref ? ` data-ref="${escape(item.ref)}"` : ""}>${escape(item.label)}</button>`).join("")}${button("disconnect", id, account.extra ? "Remove this account" : "Disconnect", "text-button danger")}
    <p>${account.desktop ? "Signs this account out of AIUsage only.<br>Other accounts and your browser stay signed in."
      : `${account.extra ? "Remove stops showing this account." : "Disconnect clears saved usage."}<br>Your website sign-in stays active.`}</p></div></details>` : "";
  const pick = list => {
    const primary = list.filter(meter => !meter.label.startsWith("Code review") && (meter.windowMs === 18000000 || meter.label === "Weekly"));
    return primary.length ? primary : list.slice(0, 2);
  };
  // Services with several pools (Antigravity) show each pool as its own pair of limits.
  const groups = [...new Set(meters.map(meter => meter.group).filter(Boolean))];
  const main = groups.length ? meters : pick(meters);
  const extra = meters.filter(meter => !main.includes(meter));
  // Free limit resets ("Free limit reset: 1 of 2 left · expires ...") show on the card itself; other notes stay in the dashboard.
  const isReset = note => /^[^:]*\breset\b[^:]*: \d/i.test(note);
  const resetNotes = (snapshot?.notes || []).filter(isReset), otherNotes = (snapshot?.notes || []).filter(note => !isReset(note));
  const poolTitle = group => ({ Gemini: "Gemini models", Claude: "Claude and GPT models" })[group] || `${group} models`;
  const limits = groups.length
    ? groups.map(group => `<div class="pool"><div class="pool-title">${escape(poolTitle(group))}</div>${renderLimits(pick(meters.filter(meter => meter.group === group)).toSorted((a, b) => (a.windowMs || 0) - (b.windowMs || 0)), saved, now, look)}</div>`).join("")
    : renderLimits(main, saved, now, look);
  const statusHtml = `<span class="status ${status} ${refreshing ? "syncing" : ""}"><i></i>${statusLabel}</span>`;
  const updated = snapshot ? `<span class="updated-at" title="${escape(new Date(snapshot.fetchedAtMs).toLocaleString())}">${ago(snapshot.fetchedAtMs, now)}</span>` : "";
  const canRetryInForeground = provider.id === "antigravity" && state.debug?.status === 404 && !state.needsSignIn;
  const errorAction = canRetryInForeground
    ? button("open-and-retry", id, "Open and retry", "text-button", refreshing)
    : button("open", id, state.needsSignIn ? "Sign in ↗" : "Open page ↗");
  const errorBody = state.error ? `<div class="service-error" role="status">${escape(state.error)} ${errorAction}</div>` : "";
  const errorHelp = state.error && !dashboard ? `<details class="error-details"><summary aria-label="${provider.name}${account.label ? ` · ${escape(account.label)}` : ""} refresh error">Details</summary>${errorBody}</details>` : "";
  const empty = refreshing ? "Reading your usage from Chrome…" : state.error && !state.needsSignIn
    ? `No usage reading yet. ${button("open", id, "Open usage page ↗")}`
    : "Finish signing in on the service’s website, then refresh your usage here.";
  return `<article class="service-card ${provider.id} ${!state.enabled ? "disconnected" : ""}" aria-label="${provider.detail}${account.label ? ` · ${escape(account.label)}` : ""}">
    <div class="service-heading"><div class="provider-mark" aria-hidden="true">${provider.mark}</div><div class="provider-title"><h2>${provider.name}${account.label ? `<span class="account-label" title="${escape(account.label)}">${escape(account.label)}</span>` : ""}${snapshot?.plan ? `<span class="plan">${escape(snapshot.plan)}</span>` : ""}</h2>${dashboard ? `<p>${provider.detail}</p>` : `<div class="popup-status">${statusHtml}</div>`}</div>${!dashboard && state.enabled ? `<div class="card-meta">${updated}${errorHelp}</div>` : ""}${menu}
      ${!state.enabled ? button("connect", id, "Connect", "connect-button") : ""}</div>
    ${state.enabled ? `${dashboard ? `<div class="connection-line">${statusHtml}${snapshot ? `Updated ${updated}` : ""}</div>${errorBody}` : ""}
      ${snapshot ? (main.length ? limits : '<p class="empty-copy">No subscription limits were reported for this plan.</p>') : `<p class="empty-copy">${empty}</p>`}
      ${snapshot && resetNotes.length ? resetNotes.map(note => `<p class="reset-note ${saved ? "saved" : ""}">↻ ${escape(note)}</p>`).join("") : ""}
      ${dashboard && (extra.length || otherNotes.length) ? `<details class="extra"><summary>More usage details</summary>${extra.map(meter => renderMeter(meter, saved, now)).join("")}${otherNotes.map(note => `<p class="note">${escape(note)}</p>`).join("")}</details>` : ""}`
    : `<p class="connect-copy">${account.desktop ? "Sign in on the real site to see your limits." : "Use your Chrome sign-in to see your limits."}</p>`}
  </article>`;
}

/**
 * The cards to draw, in order: [{ id, provider, state, label, extra, addable }]. Every service's first account is
 * always there (even before the first state arrives); added accounts follow their service.
 */
export function accountCards(providers = {}, { desktop = false } = {}) {
  const ids = [...new Set([...PROVIDERS.map(provider => provider.id), ...Object.keys(providers)])]
    .filter(id => providerById(baseId(id)))
    .sort((a, b) => PROVIDERS.findIndex(p => p.id === baseId(a)) - PROVIDERS.findIndex(p => p.id === baseId(b)));
  return ids.map(id => {
    const provider = providerById(baseId(id)), state = providers[id] || {};
    const siblings = ids.filter(other => baseId(other) === provider.id);
    const position = siblings.indexOf(id) + 1;
    const extra = id !== provider.id;
    const label = siblings.length > 1
      ? state.account?.name || state.who || (!desktop && isGoogle(provider) && extra ? `Google account ${(state.account?.authuser || 0) + 1}` : `Account ${position}`)
      : "";
    let addable = [];
    // The desktop app keeps a separate sign-in per account, so any service can add another account.
    if (desktop) addable = !extra && state.enabled ? [{ label: `Add another ${provider.name} account` }] : [];
    else if (!extra && state.enabled) {
      if (isGoogle(provider)) addable = [{ label: "Add another Google account" }];
      else {
        const taken = siblings.map(other => providers[other]?.account).filter(Boolean);
        addable = (state.available || []).filter(item => !taken.some(t => (t.org && t.org === item.org) || (t.accountId && t.accountId === item.accountId)))
          .map(item => ({ ref: item.org || item.accountId, label: `Add ${item.name}` }));
      }
    }
    return { id, provider, state, label, extra, addable, desktop };
  });
}

export async function mountApp(bridge) {
  const root = document.getElementById("app");
  const dashboard = new URLSearchParams(location.search).get("view") === "dashboard";
  // The Windows/Mac app (desktop/) mounts the same panel; it signs in per account instead of using Chrome's sign-ins.
  const desktop = Boolean(bridge.desktop);
  document.body.classList.toggle("dashboard", dashboard);
  // Saved choice: "all" or "connected". Not chosen yet: show only connected services once there is one.
  const savedFilter = () => { try { return window.localStorage.getItem("aiusage.filter"); } catch { return null; } };
  let data = { providers: {}, version: "", look: "big" }, filter = savedFilter(), busy = false, notice = "", loading = true, choosingLook = false;
  let renderQueued = false, stopped = false;
  function draw() {
    if (stopped) return;
    const now = Date.now();
    const look = normalizeLook(data.look);
    root.dataset.look = look;
    const states = Object.values(data.providers);
    const connected = states.filter(state => state.enabled).length;
    const snapshots = states.filter(state => state.enabled && state.snapshot);
    const fresh = snapshots.filter(state => !state.error && now - state.snapshot.fetchedAtMs < STALE_MS);
    const worst = worstMeter(fresh.flatMap(state => state.snapshot.meters), now);
    const incomplete = states.some(state => state.enabled && (state.error || !state.snapshot || now - state.snapshot.fetchedAtMs >= STALE_MS || state.snapshot.meters.some(meter => meter.resetsAtMs !== null && meter.resetsAtMs <= now)));
    const summary = !connected ? "Your limits, at a glance." : incomplete ? "Let’s get you up to date." : !worst ? "You’re connected." : { good: "Room to keep creating.", warn: "Keep an eye on your pace.", bad: "A good moment to slow down." }[worst.status];
    const cards = accountCards(data.providers, { desktop });
    const subtitle = !connected ? "Connect your accounts to see your usage."
      : `${connected} of ${cards.length} connected${incomplete ? " · Refresh needed" : " · All up to date"}`;
    const showAll = filter === "all" || (filter !== "connected" && !connected);
    const visible = cards.filter(card => showAll || card.state.enabled);
    const hidden = cards.length - visible.length;
    // The filters hide when the popup is full, so the footer also offers the switch.
    const toggle = hidden ? `<button class="hidden-toggle" data-action="filter" data-id="all" title="Show services that are not connected">Unhide</button>`
      : showAll && connected && connected < cards.length ? '<button class="hidden-toggle" data-action="filter" data-id="connected" title="Hide services that are not connected">Hide unused</button>' : "";
    const visibleRows = visible.reduce((sum, card) => sum + (card.state.enabled ? providerRows(card.provider) : 1), 0);
    const many = visibleRows > 3;
    const refreshing = busy || states.some(state => state.refreshing && now - state.lastAttemptMs < 90_000);
    root.innerHTML = `<header class="app-header"><div class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>AIUsage</span></div>
      <div class="header-actions"><span class="private-label">${icons.shield} On your device</span><button class="icon-button" data-action="choose-looks" title="Choose your look" aria-label="Choose your look">${icons.looks}</button>${!dashboard ? `<button class="icon-button" data-action="expand" title="Open dashboard" aria-label="Open dashboard">${icons.expand}</button>` : ""}</div></header>
      <main><section class="overview"><div class="eyebrow">YOUR AI, IN BALANCE</div><h1>${summary}</h1><p>${subtitle}</p></section>
      <div class="list-toolbar"><div class="filters" aria-label="Service filter"><button data-action="filter" data-id="all" aria-pressed="${showAll}">All services</button><button data-action="filter" data-id="connected" aria-pressed="${!showAll}">Connected <span>${connected}</span></button></div><span class="service-count">${String(visible.length).padStart(2, "0")} SERVICES</span></div>
      ${notice ? `<p class="notice" role="alert">${escape(notice)}</p>` : ""}
      <div class="services ${many ? "many" : ""}" aria-busy="${loading}">${visible.map(card => renderProvider(card.provider, card.state, now, look, dashboard, card)).join("") || '<div class="filter-empty">No services connected yet.<br>Choose All services to get started.</div>'}</div>
      <p class="pace-explainer">${look === "batteries" ? "Battery charge shows usage left · Colour shows your pace" : ["traffic", "one_number"].includes(look) ? "Colour shows your pace · Hover over a limit for details" : '<span class="pace-sample"></span> Dotted mark = even pace · Hover for details'}</p>
      </main><footer><div><span class="auto-dot"></span> Auto-refresh · 15 min <span class="version">v${escape(data.version)}</span>${toggle}</div><button class="refresh-button ${refreshing ? "spinning" : ""}" data-action="refresh"${cards.some(card => card.provider.id === "antigravity" && card.state.enabled) ? ' title="Opens Antigravity briefly in the foreground"' : ""} ${!connected || refreshing || loading ? "disabled" : ""}>${icons.refresh}<span>${refreshing ? "Refreshing…" : "Refresh all"}</span></button></footer>${choosingLook ? lookPicker(look) : ""}`;
    root.classList.toggle("many", !dashboard && many);
    fitAll();
  }
  // More than three limit rows in the popup: everything must still be in view, without scrolling.
  // Shrink the cards step by step until the list fits (no effect where there is no layout, e.g. tests).
  function fitAll() {
    const list = root.querySelector(".services");
    if (!list || dashboard) return;
    const cards = [...list.querySelectorAll(".service-card")];
    let zoom = 1;
    cards.forEach(card => { card.style.zoom = ""; });
    list.classList.remove("scroll");
    while (list.scrollHeight > list.clientHeight + 1 && zoom > 0.6) {
      zoom -= 0.03;
      cards.forEach(card => { card.style.zoom = zoom.toFixed(2); });
    }
    // Several accounts can be more than fits even when small: then the list scrolls rather than cutting a card off.
    if (list.scrollHeight > list.clientHeight + 1) list.classList.add("scroll");
  }
  async function load() {
    const result = await bridge.send({ type: "state" });
    if (!result?.ok) throw new Error(result?.error || "Could not connect to AIUsage. Reload the extension and try again.");
    data = result;
    loading = false;
    draw();
  }
  function scheduleLoad() {
    if (renderQueued || stopped) return;
    renderQueued = true;
    queueMicrotask(() => { renderQueued = false; load().catch(error => { notice = error.message; draw(); }); });
  }
  root.addEventListener("click", async event => {
    const target = event.target.closest("button[data-action]");
    if (!target || target.disabled) return;
    const action = target.dataset.action, id = target.dataset.id;
    if (action === "filter") { filter = id; try { window.localStorage.setItem("aiusage.filter", id); } catch {} draw(); return; }
    if (action === "choose-looks") { choosingLook = true; draw(); root.querySelector('[data-action="close-looks"]').focus(); return; }
    if (action === "close-looks") { choosingLook = false; draw(); root.querySelector('[data-action="choose-looks"]').focus(); return; }
    if (action === "copy-debug") {
      const { status, at } = data.providers[id]?.debug || {};
      try { await navigator.clipboard.writeText(JSON.stringify({ status, at }, null, 1)); notice = "Refresh status and time copied."; }
      catch { notice = "Could not copy. Select and copy it from the dashboard instead."; }
      draw();
      return;
    }
    try {
      notice = "";
      if (action === "expand") { await bridge.expand(); return; }
      if (action === "refresh" || action === "open-and-retry") { busy = true; draw(); }
      const ref = target.dataset.ref;
      const response = await bridge.send({ type: action, ...(id ? { id } : {}), ...(ref ? { ref } : {}) });
      if (!response?.ok) throw new Error(response?.error || "The request could not be completed.");
      if (action === "set-look") choosingLook = false;
      await load();
    } catch (error) { notice = error.message; }
    finally { busy = false; draw(); }
  });
  root.addEventListener("keydown", event => {
    if (!choosingLook) return;
    if (event.key === "Escape") { event.preventDefault(); choosingLook = false; draw(); root.querySelector('[data-action="choose-looks"]').focus(); }
    else if (event.key === "Tab") {
      const buttons = [...root.querySelectorAll('.looks-panel button')];
      const first = buttons[0], last = buttons.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  const unsubscribe = bridge.subscribe(scheduleLoad);
  const timer = setInterval(draw, 60_000);
  window.addEventListener("pagehide", () => { stopped = true; clearInterval(timer); unsubscribe?.(); }, { once: true });
  try {
    await load();
    // Cached readings render first; refresh in the worker survives closing the popup.
    const due = accountCards(data.providers, { desktop }).filter(({ state }) => {
      if (!state?.enabled) return false;
      const now = Date.now();
      const expired = state.snapshot?.meters?.some(meter => meter.resetsAtMs !== null && meter.resetsAtMs <= now);
      const healthy = Boolean(state.snapshot && !state.error && !expired);
      return !state.lastAttemptMs || now - state.lastAttemptMs > (healthy ? 5 * 60_000 : 60_000);
    });
    for (const card of due) {
      bridge.send({ type: "refresh", id: card.id }).then(result => {
        if (!result?.ok) throw new Error(result?.error || "Could not refresh usage.");
        scheduleLoad();
      }).catch(error => { notice = error.message; draw(); });
    }
  } catch (error) { loading = false; notice = error.message; draw(); }
}
