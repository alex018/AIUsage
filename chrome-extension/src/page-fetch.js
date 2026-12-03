// Serialized by chrome.scripting: keep this function self-contained. Requests execute
// in an isolated content-script world on the real site, with its first-party cookies.
// The ChatGPT website token stays here; it is never returned or saved by AIUsage.
export async function readUsageInPage(id) {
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
    if (id === "gemini") {
      if (location.pathname !== "/usage" && location.pathname !== "/usage/") return { status: 404 };
      let previous = "";
      for (let attempt = 0; attempt < 40; attempt++) {
        const block = selector => document.querySelector(selector)?.innerText || "";
        const cur = block('[data-test-id="gxu-currently"], .gxu-currently');
        const wk = block('[data-test-id="gxu-weekly"], .gxu-weekly');
        const page = document.body?.innerText || "";
        if (/sign in|anmelden/i.test(document.title)) return { status: 401 };
        // Wait until both windows appear, or the partial result has stopped changing.
        const raw = JSON.stringify({ cur, wk, page: page.slice(0, 12_000) });
        const percentages = page.match(/\d+(?:\.\d+)?\s*%/g) || [];
        if ((cur && wk && /%/.test(cur) && /%/.test(wk)) || (attempt > 8 && raw === previous && percentages.length)) {
          return { status: 200, body: { cur, wk, page: page.slice(0, 12_000) } };
        }
        previous = raw;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      return { status: 404 };
    }
    if (id === "antigravity") {
      // The Models & Usage panel draws itself after the app loads; wait for its "Limit Remaining" rows.
      let previous = "";
      const sliceUsage = text => {
        const at = text.search(/models\s*&\s*usage/i);
        const anchor = at >= 0 ? at : text.search(/your plan:/i);
        const fallback = text.toLowerCase().lastIndexOf("limit remaining");
        const start = anchor >= 0 ? Math.max(0, anchor - 200) : fallback >= 0 ? Math.max(0, fallback - 2000) : 0;
        return text.slice(start, start + 12_000);
      };
      const clickExact = label => {
        const matches = [...document.querySelectorAll("button, a, [role=tab], [role=button], [role=menuitem], [role=treeitem], li, div, span")]
          .filter(element => element.innerText?.trim() === label);
        const target = matches.find(element => !matches.some(other => other !== element && element.contains(other)));
        if (target) target.click();
        return Boolean(target);
      };
      for (let attempt = 0; attempt < 60; attempt++) {
        const page = document.body?.innerText || "";
        const hasLimits = /limit remaining/i.test(page) && /\d+\s*%/.test(page);
        const hasBothPools = /gemini models/i.test(page) && /claude (?:and|&) gpt|claude models/i.test(page);
        if (hasLimits && (hasBothPools || (attempt > 8 && page === previous))) {
          return { status: 200, body: { page: sliceUsage(page) } };
        }
        if (attempt > 10 && /welcome to antigravity/i.test(page) && /sign in/i.test(page) && !/settings/i.test(page)) return { status: 401 };
        // If settings opened on another screen (or stayed closed), open Models (reads only; changes nothing).
        if (!hasLimits && attempt >= 6 && attempt % 6 === 0) {
          if (!clickExact("Models")) {
            const settings = document.querySelector('button[aria-label="Settings"], [role="button"][aria-label="Settings"], button[title="Settings"]');
            if (settings) settings.click();
          }
        }
        previous = page;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      const finalPage = document.body?.innerText || "";
      if (/limit remaining/i.test(finalPage) && /\d+\s*%/.test(finalPage)) {
        return { status: 200, body: { page: sliceUsage(finalPage) } };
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
