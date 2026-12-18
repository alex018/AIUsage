import { PROVIDERS, providerById, storageKey, REFRESH_MINUTES, STALE_MS, baseId, isGoogle, accountUrl } from "./providers.js";
import { parseUsage } from "./parsers.js";
import { worstMeter, STATUS } from "./pace.js";
import { normalizeLook, validLook } from "./looks.js";

const ALARM = "aiusage-refresh";
// Added accounts: [{ id: "claude~1", provider: "claude", org | accountId | authuser, name }]. Each has its own
// `provider:<id>` state like a first account. Labels (names, emails) stay in local storage only.
const ACCOUNTS = "accounts";
const text = (value, max = 80) => typeof value === "string" ? value.trim().slice(0, max) : "";
function responseError(status) {
  if (status === 401) return "Sign in to this service in Chrome, then refresh.";
  if (status === 403) return "Open the usage page in Chrome to check your sign-in or complete the site's browser check, then refresh.";
  if (status === 429) return "The service is rate limiting requests. Try again in a few minutes.";
  if (status === 408 || status === 0) return "Could not reach the service. Check your connection and try again.";
  if (status === 404) return "Usage was not found. Open the usage page to check your account and plan.";
  if (status === 410) return "This account is no longer available in your Chrome sign-in. Remove it, or sign in to it again.";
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
  async function accounts() {
    const list = (await api.storage.local.get(ACCOUNTS))[ACCOUNTS];
    return Array.isArray(list) ? list.filter(item => providerById(item?.provider) && baseId(item.id) === item.provider) : [];
  }
  /** Every account id in display order: each service's first account, then its added ones. */
  async function accountIds() {
    const extra = await accounts();
    return PROVIDERS.flatMap(provider => [provider.id, ...extra.filter(item => item.provider === provider.id).map(item => item.id)]);
  }
  async function state() {
    const extra = await accounts();
    const ids = PROVIDERS.flatMap(provider => [provider.id, ...extra.filter(item => item.provider === provider.id).map(item => item.id)]);
    const stored = await api.storage.local.get(ids.map(storageKey));
    return Object.fromEntries(ids.map(id => {
      const value = stored[storageKey(id)] || { enabled: false };
      const account = extra.find(item => item.id === id);
      return [id, account ? { ...value, provider: account.provider, account: { ...account } } : value];
    }));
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
    const provider = providerById(baseId(id));
    if (!provider) return Promise.reject(new Error("Unknown service"));
    if (pending.has(id)) return pending.get(id);
    const task = (async () => {
      const account = id === provider.id ? undefined : (await accounts()).find(item => item.id === id);
      if (id !== provider.id && !account) return;
      const current = await mutate(id, value => value.enabled ? { ...value, refreshing: true, lastAttemptMs: now() } : null);
      if (!current.enabled) return;
      const generation = current.generation;
      let update;
      try {
        const { id: _id, provider: _provider, name: _name, ...selector } = account || {};
        const result = await fetchUsage(provider, options, account ? selector : undefined);
        const debug = { status: result.status, at: new Date(now()).toISOString() };
        if (result.status !== 200) {
          update = { error: id === "antigravity" && result.status === 404 ? "Antigravity didn’t finish loading." : responseError(result.status), needsSignIn: result.status === 401, debug };
          // Do not show an old account's readings after detecting sign-out.
          if (result.status === 401) update.snapshot = null;
        } else {
          const snapshot = parseUsage(provider.id, result.body, now());
          update = { snapshot, error: null, needsSignIn: false, debug, who: text(result.who) || null };
          // A first account lists the other organizations or workspaces of its sign-in, to offer adding them.
          if (!account && Array.isArray(result.accounts)) {
            update.available = result.accounts.slice(0, 20).map(item => ({
              ...(text(item?.org, 200) ? { org: text(item.org, 200) } : {}),
              ...(text(item?.accountId, 200) ? { accountId: text(item.accountId, 200) } : {}),
              name: text(item?.name) || "Unnamed",
            })).filter(item => item.org || item.accountId);
          }
          // Google sends an unknown /u/N/ to an account that is already shown: say so instead of showing it twice.
          if (account?.authuser && update.who) {
            const all = await state();
            const twin = Object.entries(all).find(([other, value]) => other !== id && baseId(other) === provider.id && value.enabled && value.who === update.who);
            if (twin) update = { snapshot: null, error: `Chrome has no Google account #${account.authuser + 1} for ${provider.name}: this shows the same account as another card. Sign in to another Google account in Chrome, or remove this card.`, needsSignIn: false, debug, who: update.who };
          }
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
    const selected = (ids || Object.keys(all)).filter(id =>
      all[id]?.enabled && (!automatic || !all[id].needsSignIn));
    await Promise.all(selected.map(id =>
      refreshOne(id, focused && baseId(id) === "antigravity" ? { focused: true } : undefined)));
  }
  /**
   * Adds an account of a connected service. Claude/Codex: [ref] is an organization or workspace id the first
   * account listed. Google services: the next of Chrome's signed-in Google accounts (/u/1/, /u/2/...).
   */
  async function addAccount(id, ref) {
    const provider = providerById(id);
    if (!provider) throw new Error("Unknown service");
    const all = await state();
    if (!all[id]?.enabled) throw new Error(`Connect ${provider.name} first.`);
    const extra = await accounts();
    const mine = extra.filter(item => item.provider === id);
    let account;
    if (isGoogle(provider)) {
      const authuser = Math.max(0, ...mine.map(item => item.authuser || 0)) + 1;
      if (authuser > 9) throw new Error("That is as many Google accounts as AIUsage can show.");
      account = { authuser, name: "" };
    } else {
      const choice = (all[id].available || []).find(item => item.org === ref || item.accountId === ref);
      if (!choice || !ref) throw new Error("That account is not on this sign-in any more. Refresh, then try again.");
      if (mine.some(item => item.org === ref || item.accountId === ref)) throw new Error("That account is already shown.");
      account = { ...(choice.org ? { org: choice.org } : { accountId: choice.accountId }), name: choice.name };
    }
    const slot = Math.max(0, ...mine.map(item => Number(item.id.split("~")[1]) || 0)) + 1;
    const accountId = `${id}~${slot}`;
    await api.storage.local.set({ [ACCOUNTS]: [...extra, { id: accountId, provider: id, ...account }] });
    await mutate(accountId, () => ({ enabled: true, generation: crypto.randomUUID(), refreshing: false, lastAttemptMs: 0 }));
    await badge();
    return accountId;
  }
  async function removeAccount(accountId) {
    const extra = await accounts();
    if (!extra.some(item => item.id === accountId)) throw new Error("Unknown account");
    await api.storage.local.set({ [ACCOUNTS]: extra.filter(item => item.id !== accountId) });
    await mutate(accountId, () => ({ enabled: false, generation: crypto.randomUUID() }));
    await api.storage.local.remove(storageKey(accountId));
    await badge();
  }
  async function connect(id) {
    const provider = providerById(id);
    if (!provider) throw new Error("Unknown service");
    await mutate(id, value => ({ ...value, enabled: true, generation: crypto.randomUUID(), refreshing: false, lastAttemptMs: 0 }));
    await api.tabs.create({ url: provider.usageUrl, active: true });
    await badge();
  }
  async function disconnect(id) {
    if (id !== baseId(id)) return removeAccount(id);
    if (!providerById(id)) throw new Error("Unknown service");
    // Added accounts ride on the same website sign-in: they go too.
    for (const item of (await accounts()).filter(item => item.provider === id)) await removeAccount(item.id);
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
      case "refresh": {
        if (message.id && !(await accountIds()).includes(message.id)) throw new Error("Unknown service");
        await refresh(message.id ? [message.id] : undefined, { focused: true });
        break;
      }
      case "open-and-retry": {
        const id = message.id && baseId(message.id) === "antigravity" && (await accountIds()).includes(message.id) ? message.id : "antigravity";
        await refreshOne(id, { focused: true });
        break;
      }
      case "add-account": {
        const added = await addAccount(message.id, message.ref);
        refreshOne(added).catch(() => {}); // the popup shows "Refreshing" meanwhile
        break;
      }
      case "connect": await connect(message.id); break;
      case "disconnect": await disconnect(message.id); break;
      case "open": {
        const provider = providerById(baseId(message.id));
        if (!provider) throw new Error("Unknown service");
        const account = (await accounts()).find(item => item.id === message.id);
        await api.tabs.create({ url: accountUrl(provider, account, "usageUrl"), active: true });
        break;
      }
      default: throw new Error("Unknown request");
    }
    return { ok: true };
  }
  return { state, badge, refresh, refreshOne, setup, handle, pending, addAccount, removeAccount, alarmName: ALARM };
}
