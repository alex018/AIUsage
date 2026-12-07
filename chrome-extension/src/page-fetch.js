// Serialized by chrome.scripting: keep this function self-contained. Requests execute
// in an isolated content-script world on the real site, with its first-party cookies.
// The ChatGPT website token stays here; it is never returned or saved by AIUsage.
export async function readUsageInPage(id, reused = false) {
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
      const org = organizations.body.find(org => org.capabilities?.includes("chat")) || organizations.body[0];
      if (!org?.uuid) return { status: 422 };
      const usage = await json(await request(`/api/organizations/${encodeURIComponent(org.uuid)}/usage`));
      return usage.status === 200
        ? { status: 200, body: { org: { capabilities: org.capabilities, tier: org.rate_limit_tier }, usage: usage.body } }
        : { status: usage.status };
    }
    if (id === "codex") {
      const session = await json(await request("/api/auth/session"));
      if (session.status !== 200) return { status: session.status };
      if (!session.body.accessToken) return { status: 401 };
      const headers = { Authorization: `Bearer ${session.body.accessToken}` };
      if (session.body.account?.id) headers["ChatGPT-Account-Id"] = session.body.account.id;
      let last;
      for (const path of ["/backend-api/wham/usage", "/backend-api/codex/usage"]) {
        last = await json(await request(path, { headers }));
        if (last.status === 200) return last;
        // Only a missing endpoint warrants trying the older route.
        if (last.status !== 404) break;
      }
      return { status: last.status };
    }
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
          return { status: 200, body: { cur, wk, page } };
        }
        const percentages = page.match(/\d+(?:\.\d+)?\s*%/g) || [];
        const raw = JSON.stringify({ cur, wk, page });
        stable = percentages.length && raw === previous ? stable + 1 : 0;
        if (stable >= 3) return { status: 200, body: { cur, wk, page } };
        previous = raw;
        await waitNext(500);
      }
      return { status: 404 };
    }
    if (id === "antigravity") {
      // Debug aid: which web addresses the page called (no query values, no bodies), whether Chrome treats the
      // tab as hidden, and the usage-like lines seen. Used to find the data call behind the Models & Usage panel.
      // The quota answer captured by antigravity-hook.js (MAIN world), if the app asked for it in this page.
      const captured = () => {
        try { return JSON.parse(document.documentElement.getAttribute("data-aiusage-quota") || "null"); } catch { return null; }
      };
      const diagnostics = () => {
        const text = document.body?.innerText || "";
        const rpc = captured();
        const calls = (performance.getEntriesByType?.("resource") || [])
          .filter(entry => entry.initiatorType !== "img" && entry.initiatorType !== "css" && entry.initiatorType !== "link")
          .map(entry => {
            try {
              const url = new URL(entry.name);
              const keys = [...url.searchParams.keys()];
              return `${entry.initiatorType} ${url.origin}${url.pathname}${keys.length ? ` ?${keys.join("&")}` : ""}`;
            } catch { return entry.initiatorType; }
          })
          .filter((value, index, all) => all.indexOf(value) === index && !/\.(?:js|css|woff2?|png|svg|ico)$/i.test(value))
          .slice(-80);
        return {
          visibility: document.visibilityState, focused: document.hasFocus?.() ?? null, url: location.pathname + location.search,
          textLength: text.length,
          lines: text.split("\n").map(line => line.trim()).filter(line => /limit|usage|models|plan|refresh|%/i.test(line)).slice(0, 16),
          calls,
          rpc: rpc ? { at: new Date(rpc.at).toISOString(), url: rpc.url,
            sample: String(rpc.text).replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").slice(0, 4000) } : null,
        };
      };
      // The Models & Usage panel draws itself after the app loads; wait for its "Limit Remaining" rows.
      const deadline = Date.now() + (reused ? 4_000 : 25_000);
      const started = Date.now();
      let previous = "", stable = 0, stableSince = 0, lastClickAt = 0, completeAt = 0;
      const sliceUsage = text => {
        const at = text.search(/models\s*&\s*usage/i);
        const anchor = at >= 0 ? at : text.search(/your plan:|gemini models|claude (?:and|&) gpt/i);
        const fallback = text.toLowerCase().lastIndexOf("limit remaining");
        const start = anchor >= 0 ? Math.max(0, anchor - 200) : fallback >= 0 ? Math.max(0, fallback - 2000) : 0;
        return text.slice(start, start + 12_000);
      };
      const inspectLimits = text => {
        const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
        let headings = 0, ready = 0;
        for (let i = 0; i < lines.length; i++) {
          if (!/limit remaining/i.test(lines[i])) continue;
          headings++;
          let block = lines[i];
          for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
            if (/limit remaining|^gemini models|^claude (?:and|&) gpt|^claude models/i.test(lines[j])) break;
            block += `\n${lines[j]}`;
          }
          if (/\d+(?:\.\d+)?\s*%/.test(block)) ready++;
        }
        return { headings, ready };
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
        const fullPage = document.body?.innerText || "";
        const dialog = [...(document.querySelectorAll?.('[role="dialog"], [aria-modal="true"]') || [])]
          .map(element => element.innerText || "").find(text => /limit remaining|models\s*&\s*usage|gemini models/i.test(text));
        const sliced = sliceUsage(dialog || fullPage);
        const { headings, ready } = inspectLimits(sliced);
        const hasBothPools = /gemini models/i.test(sliced) && /claude (?:and|&) gpt|claude models/i.test(sliced);
        if (ready > 0 && hasBothPools && ready === headings) {
          return { status: 200, body: { page: sliced, rpc: captured()?.text || null }, debug: diagnostics() };
        }
        if (ready > 0 && sliced === previous) {
          stable++;
          if (!stableSince) stableSince = Date.now();
        } else {
          stable = 0;
          stableSince = 0;
        }
        if (stable >= 3 && Date.now() - stableSince >= 1_500) {
          return { status: 200, body: { page: sliced, rpc: captured()?.text || null }, debug: diagnostics() };
        }
        if (!completeAt && (!document.readyState || document.readyState === "complete")) completeAt = Date.now();
        const elapsed = Date.now() - started;
        const completeElapsed = completeAt ? Date.now() - completeAt : 0;
        if (completeAt && /\bsign in\b/i.test(fullPage) && !/settings|models|limit remaining/i.test(fullPage)
          && ((completeElapsed > 5_000 && /welcome to antigravity|sign in with google|get started/i.test(fullPage))
            || (completeElapsed > 10_000 && fullPage.length < 600))) {
          return { status: 401 };
        }
        // If settings opened on another screen (or stayed closed), open Models (reads only; changes nothing).
        if (ready === 0 && elapsed >= 2_500 && Date.now() - lastClickAt >= 3_000) {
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
        previous = sliced;
        await waitNext(500);
      }
      const finalSlice = sliceUsage(document.body?.innerText || "");
      if (inspectLimits(finalSlice).ready > 0) {
        return { status: 200, body: { page: finalSlice, rpc: captured()?.text || null }, debug: diagnostics() };
      }
      if (captured()?.text) return { status: 200, body: { page: finalSlice, rpc: captured().text }, debug: diagnostics() };
      return { status: 404, debug: diagnostics() };
    }
    return { status: 422 };
  } catch (error) {
    return { status: error.name === "AbortError" ? 408 : 0 };
  } finally {
    clearTimeout(timeout);
  }
}
