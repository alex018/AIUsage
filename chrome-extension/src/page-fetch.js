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
      let clicked = false;
      for (let attempt = 0; attempt < 44; attempt++) {
        const page = document.body?.innerText || "";
        if (/limit remaining/i.test(page) && /\d+\s*%/.test(page)) return { status: 200, body: { page: page.slice(0, 12_000) } };
        if (attempt > 10 && /welcome to antigravity/i.test(page) && /sign in/i.test(page) && !/settings/i.test(page)) return { status: 401 };
        // If settings opened on another screen, open "Models" (reads only; changes nothing).
        if (!clicked && attempt > 6) {
          const models = [...document.querySelectorAll("button, a, [role=tab], [role=button], li")].find(e => e.innerText?.trim() === "Models");
          if (models) { models.click(); clicked = true; }
        }
        await new Promise(resolve => setTimeout(resolve, 500));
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
