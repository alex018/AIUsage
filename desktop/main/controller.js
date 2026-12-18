// The desktop app's state and rules. It answers the same messages as the Chrome extension's controller, so the
// shared panel (app/shared/ui.js) works unchanged. Differences: every account has its own sign-in (a separate browser
// storage), so any service can have several accounts, and Connect opens a sign-in window instead of a Chrome tab.
import { PROVIDERS, providerById, baseId, STALE_MS } from "../app/shared/providers.js";
import { parseUsage } from "../app/shared/parsers.js";
import { worstMeter, STATUS } from "../app/shared/pace.js";
import { normalizeLook, validLook } from "../app/shared/looks.js";

export const REFRESH_MS = 15 * 60_000;

function responseError(status) {
  if (status === 401) return "Signed out. Sign in again.";
  if (status === 403) return "The site asked for a check. Open its page, finish the check, then refresh.";
  if (status === 410) return "This account is no longer available.";
  if (status === 429) return "The service is rate limiting requests. Try again in a few minutes.";
  if (status === 408 || status === 0) return "Could not reach the service. Check your connection and try again.";
  if (status === 404) return "Usage was not found. Open the usage page to check your account and plan.";
  return `Could not read usage (HTTP ${status}). The service may have changed.`;
}

/**
 * [deps]: store ({ data, save() }), fetchUsage(provider, accountId, options) -> { status, body, who },
 * signIn(accountId, { url }) -> Promise<boolean> (opens the site; true when signed in when it closes or finishes),
 * clearAccount(accountId) (erases its browser storage), notify() (panels reload), setBadge({ text, title }), now().
 */
export function createController(deps) {
  const { store, fetchUsage, signIn, clearAccount, notify = () => {}, setBadge = () => {}, now = Date.now } = deps;
  const pending = new Map();
  const data = () => {
    store.data.accounts ||= [];
    store.data.readings ||= {};
    return store.data;
  };
  const extras = () => data().accounts.filter(item => providerById(item?.provider) && baseId(item.id) === item.provider && item.id !== item.provider);
  const ids = () => PROVIDERS.flatMap(provider => [provider.id, ...extras().filter(item => item.provider === provider.id).map(item => item.id)]);
  const known = id => ids().includes(id);
  const reading = id => data().readings[id] || { enabled: false };
  function write(id, value) {
    if (value === undefined) delete data().readings[id];
    else data().readings[id] = value;
    store.save();
    badge();
    notify();
  }

  function state() {
    return Object.fromEntries(ids().map(id => {
      const value = structuredClone(reading(id));
      const account = extras().find(item => item.id === id);
      return [id, account ? { ...value, provider: account.provider, account: { id, provider: account.provider, name: "" } } : value];
    }));
  }

  function badge() {
    const all = Object.values(state()).filter(value => value.enabled);
    const fresh = all.filter(value => !value.error && value.snapshot && now() - value.snapshot.fetchedAtMs < STALE_MS);
    const worst = worstMeter(fresh.flatMap(value => value.snapshot.meters), now());
    const incomplete = all.some(value => value.error || !value.snapshot || now() - value.snapshot.fetchedAtMs >= STALE_MS);
    const text = worst ? (worst.percent > 100 ? "100+" : `${Math.round(worst.percent)}%`) : all.length ? "!" : "";
    const title = worst
      ? `AIUsage · ${Math.round(worst.percent)}% used · ${STATUS[worst.status].label}${incomplete ? " · Some readings need refreshing" : ""}`
      : all.length ? "AIUsage · Open to refresh your usage" : "AIUsage · Sign in to a service to get started";
    setBadge({ text, title, status: incomplete ? "unknown" : worst?.status || "unknown" });
  }

  function refreshOne(id, options) {
    const provider = providerById(baseId(id));
    if (!provider || !known(id)) return Promise.reject(new Error("Unknown service"));
    if (pending.has(id)) return pending.get(id);
    const task = (async () => {
      const current = reading(id);
      if (!current.enabled) return;
      const generation = current.generation;
      write(id, { ...current, refreshing: true, lastAttemptMs: now() });
      let update;
      try {
        const result = await fetchUsage(provider, id, options || {});
        const debug = { status: result.status, at: new Date(now()).toISOString() };
        if (result.status !== 200) {
          update = { error: responseError(result.status), needsSignIn: result.status === 401, debug };
          if (result.status === 401) update.snapshot = null; // never show a signed-out account's old numbers
        } else {
          update = { snapshot: parseUsage(provider.id, result.body, now()), error: null, needsSignIn: false, debug,
            who: typeof result.who === "string" && result.who.trim() ? result.who.trim().slice(0, 80) : reading(id).who || null };
        }
      } catch (error) {
        update = { error: error instanceof SyntaxError
          ? "The service returned an unreadable response. Open its usage page, then try again."
          : error?.message || "Could not refresh usage. Try again." };
      }
      const latest = reading(id);
      // Disconnected (or signed in again) meanwhile: drop this answer.
      if (latest.enabled && latest.generation === generation) write(id, { ...latest, ...update, refreshing: false });
    })().finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
  }

  async function refresh(list, { automatic = false } = {}) {
    const all = state();
    const selected = (list || Object.keys(all)).filter(id => all[id]?.enabled && (!automatic || !all[id].needsSignIn));
    await Promise.all(selected.map(id => refreshOne(id)));
  }

  /** Opens the sign-in window of [id]; when it ends signed in, the account is connected and read. */
  async function connectAccount(id, { adding = false } = {}) {
    const provider = providerById(baseId(id));
    const ok = await signIn(id, { url: undefined });
    if (!ok) {
      if (adding) await clearAccount(id); // backed out of adding: leave nothing behind
      notify();
      return false;
    }
    if (adding && !extras().some(item => item.id === id)) {
      data().accounts.push({ id, provider: provider.id });
      store.save();
    }
    write(id, { ...reading(id), enabled: true, generation: crypto.randomUUID(), error: null, needsSignIn: false, refreshing: false, lastAttemptMs: 0 });
    await refreshOne(id);
    return true;
  }

  const adding = new Set(); // accounts whose sign-in window is open, not saved yet
  function nextId(providerId) {
    const used = extras().map(item => item.id);
    let slot = 1;
    while (used.includes(`${providerId}~${slot}`) || adding.has(`${providerId}~${slot}`)) slot++;
    return `${providerId}~${slot}`;
  }

  async function disconnect(id) {
    if (!known(id)) throw new Error("Unknown service");
    await clearAccount(id);
    if (id === baseId(id)) write(id, { enabled: false, generation: crypto.randomUUID() });
    else {
      data().accounts = data().accounts.filter(item => item.id !== id);
      write(id, undefined);
    }
  }

  async function handle(message) {
    switch (message?.type) {
      case "state":
        badge();
        return { ok: true, providers: state(), look: normalizeLook(data().look), version: deps.version || "" };
      case "set-look":
        if (!validLook(message.id)) throw new Error("Unknown appearance");
        data().look = message.id;
        store.save();
        notify();
        break;
      case "refresh":
        if (message.id && !known(message.id)) throw new Error("Unknown service");
        await refresh(message.id ? [message.id] : undefined);
        break;
      case "open-and-retry":
        if (!known(message.id)) throw new Error("Unknown service");
        await refreshOne(message.id);
        break;
      case "connect": {
        if (!providerById(message.id) || message.id !== baseId(message.id)) throw new Error("Unknown service");
        connectAccount(message.id).catch(() => {});
        break;
      }
      case "add-account": {
        const provider = providerById(message.id);
        if (!provider) throw new Error("Unknown service");
        if (!reading(provider.id).enabled) throw new Error(`Sign in to ${provider.name} first.`);
        if (extras().filter(item => item.provider === provider.id).length >= 9) throw new Error("That is as many accounts as AIUsage can show.");
        const id = nextId(provider.id);
        adding.add(id);
        connectAccount(id, { adding: true }).catch(() => {}).finally(() => adding.delete(id));
        break;
      }
      case "disconnect": await disconnect(message.id); break;
      case "open": {
        // The account's own site window: to sign in again, or to pass a site check. Read again afterwards.
        if (!known(message.id)) throw new Error("Unknown service");
        const id = message.id;
        signIn(id, { url: providerById(baseId(id)).usageUrl, keepOpen: true }).then(ok => {
          const value = reading(id);
          if (ok && value.enabled) {
            write(id, { ...value, needsSignIn: false, generation: value.needsSignIn ? crypto.randomUUID() : value.generation });
            return refreshOne(id);
          }
        }).catch(() => {});
        break;
      }
      default: throw new Error("Unknown request");
    }
    return { ok: true };
  }

  /** Every 15 minutes, plus once at start. Signed-out accounts wait until you sign in again. */
  function due() {
    return Object.entries(state()).filter(([, value]) => value.enabled && !value.needsSignIn &&
      (!value.lastAttemptMs || now() - value.lastAttemptMs >= REFRESH_MS - 30_000)).map(([id]) => id);
  }

  return { state, handle, refresh, refreshOne, badge, due, pending };
}
