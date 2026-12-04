// Runs in the Antigravity page's own JavaScript world (MAIN), before the app starts (manifest content_scripts).
// When the app asks for its quota (GetUserQuotaSummary, sent when Settings > Models opens), keep a copy of the
// answer on the page's <html> element, where AIUsage's reader (page-fetch.js, ISOLATED world) can see it.
// AIUsage never calls this API itself (it needs Google's own auth headers); it only listens. Nothing else is touched.
(() => {
  if (window.__aiusageQuotaHook) return;
  window.__aiusageQuotaHook = true;
  const MATCH = /GetUserQuotaSummary/;
  const keep = (url, text) => {
    try {
      document.documentElement.setAttribute("data-aiusage-quota",
        JSON.stringify({ at: Date.now(), url: String(url).split("?")[0], text: String(text).slice(0, 100_000) }));
    } catch { /* Never break the page. */ }
  };
  const originalFetch = window.fetch;
  window.fetch = function (input, init) {
    const promise = originalFetch.apply(this, arguments);
    try {
      const url = typeof input === "string" ? input : input?.url || "";
      if (MATCH.test(url)) promise.then(response => response.clone().text()).then(text => keep(url, text)).catch(() => {});
    } catch { /* Never break the page. */ }
    return promise;
  };
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__aiusageUrl = url;
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    try {
      if (MATCH.test(String(this.__aiusageUrl || ""))) {
        this.addEventListener("load", () => {
          try {
            keep(this.__aiusageUrl, this.responseType === "" || this.responseType === "text" ? this.responseText : JSON.stringify(this.response));
          } catch { /* Never break the page. */ }
        });
      }
    } catch { /* Never break the page. */ }
    return send.apply(this, arguments);
  };
})();
