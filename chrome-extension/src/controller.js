import { PROVIDERS, providerById, storageKey, REFRESH_MINUTES, STALE_MS } from "./providers.js";
import { parseUsage } from "./parsers.js";
import { worstMeter, STATUS } from "./pace.js";
import { normalizeLook, validLook } from "./looks.js";

const ALARM = "aiusage-refresh";
function responseError(status) {
  if (status === 401) return "Sign in to this service in Chrome, then refresh.";
  if (status === 403) return "Open the usage page in Chrome to check your sign-in or complete the site's browser check, then refresh.";
  if (status === 429) return "The service is rate limiting requests. Try again in a few minutes.";
  if (status === 408 || status === 0) return "Could not reach the service. Check your connection and try again.";
  if (status === 404) return "Usage was not found. Open the usage page to check your account and plan.";
  return `Could not read usage (HTTP ${status}). The service may have changed.`;
}

export function createController(api, fetchUsage, now = Date.now) {
  const pending = new Map(), writes = new Map();
  // Serialize changes per service so Disconnect wins over a late fetch completion.
  function mutate(id, update) {
    const task = (writes.get(id) || Promise.resolve()).catch(() => {}).then(async () => {
      const key = storageKey(id);
      const state = (await api.storage.local.get(key))[key] || {};
      const next = update(state);
      if (next) await api.storage.local.set({ [key]: next });
      return next || state;
    });
    writes.set(id, task);
    return task;
  }
  async function state() {
    const stored = await api.storage.local.get(PROVIDERS.map(provider => storageKey(provider.id)));
    return Object.fromEntries(PROVIDERS.map(provider => [provider.id, stored[storageKey(provider.id)] || { enabled: false }]));
  }
  async function badge() {
    const all = await state();
    const enabled = Object.values(all).filter(value => value.enabled);
    const fresh = enabled.filter(value => !value.error && value.snapshot && now() - value.snapshot.fetchedAtMs < STALE_MS);
    const meters = fresh.flatMap(value => value.snapshot.meters);
    const worst = worstMeter(meters, now());
    const incomplete = enabled.some(value => value.error || !value.snapshot || now() - value.snapshot.fetchedAtMs >= STALE_MS ||
      value.snapshot.meters.some(meter => meter.resetsAtMs !== null && meter.resetsAtMs <= now()));
    const text = worst ? (worst.percent > 100 ? "100+" : `${Math.round(worst.percent)}%`) : enabled.length ? "!" : "";
    await Promise.all([
      api.action.setBadgeText({ text }),
      api.action.setBadgeBackgroundColor({ color: incomplete ? "#64748b" : { good: "#27866c", warn: "#b16c21", bad: "#c44d58" }[worst?.status] || "#64748b" }),
      api.action.setTitle({ title: worst
        ? `AIUsage · ${Math.round(worst.percent)}% used · ${STATUS[worst.status].label}${incomplete ? " · Some readings need refreshing" : ""}`
        : enabled.length ? "AIUsage · Open to refresh your usage" : "AIUsage · Connect a service to get started" }),
    ]);
  }
  function refreshOne(id, options) {
    const provider = providerById(id);
    if (!provider) return Promise.reject(new Error("Unknown service"));
    if (pending.has(id)) return pending.get(id);
    const task = (async () => {
      const current = await mutate(id, value => value.enabled ? { ...value, refreshing: true, lastAttemptMs: now() } : null);
      if (!current.enabled) return;
      const generation = current.generation;
      let update;
      try {
        const result = await fetchUsage(provider, options);
        const debug = { status: result.status, at: new Date(now()).toISOString() };
        if (result.status !== 200) {
          update = { error: id === "antigravity" && result.status === 404 ? "Antigravity didn’t finish loading." : responseError(result.status), needsSignIn: result.status === 401, debug };
          // Do not show an old account's readings after detecting sign-out.
          if (result.status === 401) update.snapshot = null;
        } else {
          const snapshot = parseUsage(id, result.body, now());
          update = { snapshot, error: null, needsSignIn: false, debug };
        }
      } catch (error) {
        update = { error: error instanceof SyntaxError
          ? "The service returned an unreadable response. Open its usage page, then try again."
          : error.message || "Could not refresh usage. Try again." };
      }
      await mutate(id, value => value.enabled && value.generation === generation
        ? { ...value, ...update, refreshing: false } : null);
    })().finally(async () => { pending.delete(id); await badge(); });
    pending.set(id, task);
    return task;
  }
  async function refresh(ids, { automatic = false, focused = false } = {}) {
    const all = await state();
    const selected = (ids || PROVIDERS.map(provider => provider.id)).filter(id =>
      all[id]?.enabled && (!automatic || !all[id].needsSignIn));
    await Promise.all(selected.map(id =>
      refreshOne(id, focused && id === "antigravity" ? { focused: true } : undefined)));
  }
  async function connect(id) {
    const provider = providerById(id);
    if (!provider) throw new Error("Unknown service");
    await mutate(id, value => ({ ...value, enabled: true, generation: crypto.randomUUID(), refreshing: false, lastAttemptMs: 0 }));
    await api.tabs.create({ url: provider.usageUrl, active: true });
    await badge();
  }
  async function disconnect(id) {
    if (!providerById(id)) throw new Error("Unknown service");
    await mutate(id, () => ({ enabled: false, generation: crypto.randomUUID() }));
    await badge();
  }
  async function setup() {
    await api.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
    await api.storage.local.remove?.("windowTest");
    const all = await state();
    await Promise.all(PROVIDERS.filter(({ id }) => all[id].debug &&
      Object.keys(all[id].debug).some(key => key !== "status" && key !== "at")).map(({ id }) =>
      mutate(id, value => {
        const { debug, ...rest } = value;
        if (!debug) return null;
        const { status, at } = debug;
        return Number.isInteger(status) && typeof at === "string" && Number.isFinite(Date.parse(at))
          ? { ...rest, debug: { status, at: new Date(at).toISOString() } }
          : rest;
      })));
    if (!(await api.alarms.get(ALARM))) await api.alarms.create(ALARM, { periodInMinutes: REFRESH_MINUTES });
    await badge();
  }
  async function handle(message) {
    switch (message?.type) {
      case "state":
        await badge();
        return { ok: true, providers: await state(), look: normalizeLook((await api.storage.local.get("appearance")).appearance?.look), version: api.runtime.getManifest().version };
      case "set-look":
        if (!validLook(message.id)) throw new Error("Unknown appearance");
        await api.storage.local.set({ appearance: { look: message.id } });
        break;
      case "refresh": await refresh(message.id ? [message.id] : undefined, { focused: true }); break;
      case "open-and-retry": await refreshOne("antigravity", { focused: true }); break;
      case "connect": await connect(message.id); break;
      case "disconnect": await disconnect(message.id); break;
      case "open": {
        const provider = providerById(message.id);
        if (!provider) throw new Error("Unknown service");
        await api.tabs.create({ url: provider.usageUrl, active: true });
        break;
      }
      default: throw new Error("Unknown request");
    }
    return { ok: true };
  }
  return { state, badge, refresh, refreshOne, setup, handle, pending, alarmName: ALARM };
}
