// Serialized by chrome.scripting: keep this function self-contained. Requests execute
// in an isolated content-script world on the real site, with its first-party cookies.
// The ChatGPT website token stays here; it is never returned or saved by AIUsage.
// [account]: an added account. Claude `{ org }` (organization id), Codex `{ accountId }` (workspace id),
// Google `{ authuser }` (Chrome's Nth signed-in Google account, read from /u/N/). Results may carry `who`
// (email or name, to label the card) and, for a first account, `accounts`: the other organizations or workspaces
// of the same sign-in that can be added.
export async function readUsageInPage(id, pageDeadline, account) {
  const expected = { claude: "https://claude.ai", codex: "https://chatgpt.com", gemini: "https://gemini.google.com", antigravity: "https://antigravity.google.com" }[id];
  if (location.origin !== expected) return { status: 401 };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 22_000);
  const request = (path, options = {}) => fetch(path, { ...options, credentials: "include", signal: controller.signal });
  const json = async response => {
    if (!response.ok) return { status: response.status };
    if (!response.headers.get("content-type")?.includes("json")) return { status: 403 };
    return { status: 200, body: await response.json() };
  };
  try {
    if (id === "claude") {
      const organizations = await json(await request("/api/organizations"));
      if (organizations.status !== 200) return organizations;
      if (!Array.isArray(organizations.body)) return { status: 422 };
      const chat = organizations.body.filter(org => org?.uuid && org.capabilities?.includes("chat"));
      const org = account?.org ? organizations.body.find(org => org?.uuid === account.org)
        : chat[0] || organizations.body[0];
      if (account?.org && !org) return { status: 410 };
      if (!org?.uuid) return { status: 422 };
      const usage = await json(await request(`/api/organizations/${encodeURIComponent(org.uuid)}/usage?cedar_ember=1`)); // cedar_ember=1 adds free limit resets
      // Personal organizations are named "<email>'s Organization".
      const name = String(org.name || "").replace(/'s organi[sz]ation$/i, "").slice(0, 80);
      return usage.status === 200
        ? { status: 200, body: { org: { capabilities: org.capabilities, tier: org.rate_limit_tier }, usage: usage.body }, who: name,
          ...(account ? {} : { accounts: chat.filter(other => other !== org).slice(0, 20)
            .map(other => ({ org: other.uuid, name: String(other.name || "").replace(/'s organi[sz]ation$/i, "").slice(0, 80) })) }) }
        : { status: usage.status };
    }
    if (id === "codex") {
      const session = await json(await request("/api/auth/session"));
      if (session.status !== 200) return { status: session.status };
      if (!session.body.accessToken) return { status: 401 };
      const headers = { Authorization: `Bearer ${session.body.accessToken}` };
      const current = account?.accountId || session.body.account?.id;
      if (current) headers["ChatGPT-Account-Id"] = current;
      // The workspaces of this sign-in (personal, team...): names for labels, and others that can be added.
      let workspaces = [];
      try {
        const list = await json(await request("/backend-api/accounts/check/v4-2023-04-27", { headers }));
        workspaces = Object.values(list.body?.accounts || {}).map(entry => entry?.account).filter(item => item?.account_id)
          .map(item => ({ accountId: String(item.account_id), name: String(item.name || (item.structure === "personal" ? "Personal" : "Workspace")).slice(0, 80) }));
      } catch { /* Labels are optional. */ }
      if (account?.accountId && workspaces.length && !workspaces.some(item => item.accountId === account.accountId)) return { status: 410 };
      const mine = workspaces.find(item => item.accountId === current);
      const email = typeof session.body.user?.email === "string" ? session.body.user.email.slice(0, 80) : "";
      const extra = { who: mine && mine.name !== "Personal" ? mine.name : email,
        ...(account ? {} : { accounts: workspaces.filter(item => item.accountId !== current).slice(0, 20) }) };
      let last;
      for (const path of ["/backend-api/wham/usage", "/backend-api/codex/usage"]) {
        last = await json(await request(path, { headers }));
        if (last.status === 200) return { ...last, ...extra };
        // Only a missing endpoint warrants trying the older route.
        if (last.status !== 404) break;
      }
      return { status: last.status };
    }
    // Google: the signed-in email from the account button's label; and an added account must stay on its /u/N/.
    const googleEmail = () => {
      const element = document.querySelector?.('a[aria-label*="@"], button[aria-label*="@"], [data-email]');
      const text = element ? element.getAttribute?.("data-email") || element.getAttribute?.("aria-label") || "" : "";
      return (text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [""])[0].slice(0, 80);
    };
    const wrongGoogleAccount = () => Boolean(account?.authuser) && !location.pathname.startsWith(`/u/${account.authuser}/`);
    let lastWake = 0;
    const waitNext = ms => new Promise(resolve => {
      let settled = false, observer;
      const done = () => {
        if (settled) return;
        settled = true;
        observer?.disconnect();
        clearTimeout(timer);
        lastWake = Date.now();
        resolve();
      };
      const timer = setTimeout(done, ms);
      if (typeof MutationObserver === "function" && document.documentElement) {
        observer = new MutationObserver(() => {
          if (Date.now() - lastWake >= 80) done();
        });
        observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      }
    });
    if (id === "gemini") {
      const deadline = Date.now() + 20_000;
      let previous = "", stable = 0;
      while (Date.now() < deadline) {
        if (/sign in|anmelden/i.test(document.title || "")) return { status: 401 };
        if (wrongGoogleAccount()) return { status: 410 };
        const fullPage = document.body?.innerText || "";
        if (!/^(?:\/u\/\d+)?\/usage\/?$/.test(location.pathname)) {
          if (/\bsign in\b/i.test(fullPage) && !/usage limits/i.test(fullPage)) return { status: 401 };
          return { status: 404 };
        }
        const block = selector => document.querySelector?.(selector)?.innerText || "";
        const cur = block('[data-test-id="gxu-currently"], .gxu-currently');
        const wk = block('[data-test-id="gxu-weekly"], .gxu-weekly');
        const mainText = document.querySelector?.("main, [role=main]")?.innerText || "";
        const source = /%/.test(mainText) ? mainText : fullPage;
        const start = source.search(/usage limits|(?:current|5[- ]hour|session)(?:\s+(?:usage|limit))?/i);
        const page = (start >= 0 ? source.slice(Math.max(0, start - 120)) : source).slice(0, 12_000);
        if (!cur && !wk && !/%/.test(page) && /\bsign in\b/i.test(fullPage) && !/usage limits/i.test(fullPage)) {
          return { status: 401 };
        }
        const bothBlocks = cur && wk && /%/.test(cur) && /%/.test(wk);
        const curAt = page.search(/(?:current|5[- ]hour|session)(?:\s+(?:usage|limit))?/i);
        const wkAt = page.search(/weekly(?:\s+(?:usage|limit))?/i);
        const bothSections = curAt >= 0 && wkAt >= 0
          && /\d+(?:\.\d+)?\s*%/.test(page.slice(curAt, wkAt > curAt ? wkAt : undefined))
          && /\d+(?:\.\d+)?\s*%/.test(page.slice(wkAt, curAt > wkAt ? curAt : undefined));
        if (bothBlocks || bothSections) {
          return { status: 200, body: { cur, wk, page }, who: googleEmail() };
        }
        const percentages = page.match(/\d+(?:\.\d+)?\s*%/g) || [];
        const raw = JSON.stringify({ cur, wk, page });
        stable = percentages.length && raw === previous ? stable + 1 : 0;
        if (stable >= 3) return { status: 200, body: { cur, wk, page }, who: googleEmail() };
        previous = raw;
        await waitNext(500);
      }
      return { status: 404 };
    }
    if (id === "antigravity") {
      // The Models & Usage panel draws itself after the app loads; wait for its "Limit Remaining" rows.
      const deadline = pageDeadline ?? Date.now() + 14_000;
      const started = Date.now();
      let lastClickAt = 0, completeAt = 0;
      const sliceUsage = text => {
        const at = text.search(/models\s*&\s*usage/i);
        const anchor = at >= 0 ? at : text.search(/your plan:|gemini models|claude (?:and|&) gpt/i);
        const fallback = text.toLowerCase().lastIndexOf("limit remaining");
        const start = anchor >= 0 ? anchor : fallback >= 0 ? Math.max(0, fallback - 2000) : 0;
        return text.slice(start, start + 12_000);
      };
      const inspectLimits = text => {
        const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
        const ready = new Set();
        let group;
        for (let i = 0; i < lines.length; i++) {
          if (/^gemini models/i.test(lines[i])) group = "Gemini";
          if (/^claude (?:(?:and|&) gpt|models)/i.test(lines[i])) group = "Claude";
          const period = lines[i].match(/(weekly|five[ -]hour) limit remaining/i)?.[1];
          if (!group || !period) continue;
          let block = lines[i];
          for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
            if (/limit remaining|^gemini models|^claude (?:and|&) gpt|^claude models/i.test(lines[j])) break;
            block += `\n${lines[j]}`;
          }
          if (/\d+(?:\.\d+)?\s*%/.test(block)) ready.add(`${group} ${/^weekly$/i.test(period) ? "weekly" : "five-hour"}`);
        }
        return ready.size;
      };
      const clickExact = label => {
        const matches = [...(document.querySelectorAll?.("button, a, [role=tab], [role=button], [role=menuitem], [role=treeitem], [role=option], li, div, span") || [])]
          .filter(element => element.innerText?.trim() === label);
        const target = matches.find(element => !matches.some(other => other !== element && element.contains(other)));
        if (target) (target.closest?.("button, a, [role=tab], [role=button], [role=menuitem], [role=treeitem], [role=option], li") || target).click();
        return Boolean(target);
      };
      while (Date.now() < deadline) {
        if (/sign in|anmelden/i.test(document.title || "")) return { status: 401 };
        if (wrongGoogleAccount()) return { status: 410 };
        const fullPage = document.body?.innerText || "";
        const dialog = [...(document.querySelectorAll?.('[role="dialog"], [aria-modal="true"]') || [])]
          .map(element => element.innerText || "").find(text => /limit remaining|models\s*&\s*usage|gemini models/i.test(text));
        const sliced = sliceUsage(dialog || fullPage);
        if (inspectLimits(sliced) === 4) return { status: 200, body: { page: sliced }, who: googleEmail() };
        if (!completeAt && (!document.readyState || document.readyState === "complete")) completeAt = Date.now();
        const elapsed = Date.now() - started;
        const completeElapsed = completeAt ? Date.now() - completeAt : 0;
        if (completeAt && /\bsign in\b/i.test(fullPage) && !/settings|models|limit remaining/i.test(fullPage)
          && ((completeElapsed > 5_000 && /welcome to antigravity|sign in with google|get started/i.test(fullPage))
            || (completeElapsed > 10_000 && fullPage.length < 600))) {
          return { status: 401 };
        }
        // If settings opened on another screen (or stayed closed), open Models (reads only; changes nothing).
        if (!/models\s*&\s*usage/i.test(dialog || fullPage) && elapsed >= 2_500 && Date.now() - lastClickAt >= 3_000) {
          lastClickAt = Date.now();
          if (!clickExact("Models") && !clickExact("Models & Usage")) {
            // Settings closed (the app remembers that across reloads): open it by its accessible name or text,
            // not by class names. The Models screen then loads and the app asks for its quota.
            const named = [...(document.querySelectorAll?.('button, [role="button"], a, [role="menuitem"]') || [])].find(element => {
              const name = `${element.getAttribute?.("aria-label") || ""} ${element.getAttribute?.("title") || ""} ${element.innerText?.trim() || ""}`;
              return /(^|\s)settings(\s|$)/i.test(name.trim());
            });
            if (named) named.click();
          }
        }
        await waitNext(500);
      }
      return { status: 404 };
    }
    return { status: 422 };
  } catch (error) {
    return { status: error.name === "AbortError" ? 408 : 0 };
  } finally {
    clearTimeout(timeout);
  }
}
