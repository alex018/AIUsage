package app.aiusage

import android.content.Context
import android.webkit.CookieManager

class NotSignedIn : Exception("Not signed in")
class FetchFailed(message: String) : Exception(message)

/** What a fetch got: the numbers, and who the site says is signed in (email or name; may be missing). */
data class Fetched(val snapshot: Snapshot, val who: String?)

/** Finds the signed-in email in the label of Google's account button (best effort). */
private const val GOOGLE_EMAIL_JS = """function googleEmail(){
                var e = document.querySelector('a[aria-label*="@"], button[aria-label*="@"], [data-email]');
                var t = e ? (e.getAttribute('data-email') || e.getAttribute('aria-label') || '') : '';
                var m = t.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/); return m ? m[0] : '';
              }"""

/** A service we can read usage from. Added one by one; the screens and the widget just loop over [ALL]. */
enum class Provider(
    val id: String,
    val title: String,
    /** Opened by the sign-in screen. */
    val loginUrl: String,
    val host: String,
    private val cookieUrl: String,
    /** Part of the cookie name that exists only while signed in. */
    private val cookieName: String,
    /** The page the hidden browser opens first (same site, so cookies and Cloudflare's pass apply). */
    private val startUrl: String,
    private val script: String,
    private val parse: (String, Long) -> Snapshot,
) {
    CLAUDE(
        id = "claude",
        title = "Claude Code",
        loginUrl = "https://claude.ai/login",
        host = "claude.ai",
        cookieUrl = "https://claude.ai",
        cookieName = "sessionKey",
        startUrl = "https://claude.ai/api/organizations",
        script = """
            (async function(){
              var r = await fetch('/api/organizations', {credentials:'include'});
              if (r.status !== 200) return {status:r.status, body:''};
              var orgs = await r.json();
              var org = orgs.find(function(o){return (o.capabilities||[]).indexOf('chat') >= 0}) || orgs[0];
              if (!org) return {status:200, body:JSON.stringify({org:null, usage:null})};
              var u = await fetch('/api/organizations/' + org.uuid + '/usage?cedar_ember=1', {credentials:'include'}); // adds free limit resets
              if (u.status !== 200) return {status:u.status, body:''};
              return {status:200, who:String(org.name||'').replace(/'s Organi[sz]ation$/i, ''), body:JSON.stringify({
                org:{capabilities:org.capabilities, tier:org.rate_limit_tier}, usage:await u.json()})};
            })()
        """.trimIndent(),
        parse = Parsers::claude,
    ),
    CODEX(
        id = "codex",
        title = "ChatGPT Codex",
        loginUrl = "https://chatgpt.com/auth/login",
        host = "chatgpt.com",
        cookieUrl = "https://chatgpt.com",
        cookieName = "session-token",
        startUrl = "https://chatgpt.com/api/auth/session",
        script = """
            (async function(){
              var s = await fetch('/api/auth/session', {credentials:'include'});
              if (s.status !== 200) return {status:s.status, body:''};
              var session = await s.json();
              if (!session.accessToken) return {status:401, body:''};
              var h = {Authorization:'Bearer ' + session.accessToken};
              var acct = session.account && session.account.id;
              if (acct) h['ChatGPT-Account-Id'] = acct;
              var paths = ['/backend-api/wham/usage', '/backend-api/codex/usage'];
              var last = {status:-1, body:''};
              for (var i = 0; i < paths.length; i++) {
                var r = await fetch(paths[i], {credentials:'include', headers:h});
                if (r.status === 200) return {status:200, who:(session.user && session.user.email) || '', body:await r.text()};
                last = {status:r.status, body:''};
              }
              return last;
            })()
        """.trimIndent(),
        parse = Parsers::codex,
    ),
    GEMINI(
        id = "gemini",
        title = "Gemini",
        loginUrl = "https://gemini.google.com/app",
        host = "gemini.google.com",
        cookieUrl = "https://gemini.google.com",
        cookieName = "__Secure-1PSID",
        startUrl = "https://gemini.google.com/usage",
        // The usage page draws itself after it loads, so wait for it. Its blocks are the same ones other
        // Gemini usage tools read: data-test-id "gxu-currently" (short limit) and "gxu-weekly".
        script = """
            (async function(){
              ${GOOGLE_EMAIL_JS}
              function block(sel, cls){ var e = document.querySelector(sel) || document.querySelector(cls); return e ? e.innerText : ''; }
              for (var i = 0; i < 40; i++) {
                if (location.host.indexOf('accounts.google.com') >= 0 || /sign in|anmelden/i.test(document.title)) return {status:401, body:''};
                var cur = block('[data-test-id="gxu-currently"]', '.gxu-currently');
                var wk = block('[data-test-id="gxu-weekly"]', '.gxu-weekly');
                var page = document.body ? document.body.innerText : '';
                if (cur || wk || (i > 12 && /\d+\s*%/.test(page))) return {status:200, who:googleEmail(), body:JSON.stringify({cur:cur, wk:wk, page:page.slice(0, 4000)})};
                await new Promise(function(r){ setTimeout(r, 500); });
              }
              return {status:404, body:''};
            })()
        """.trimIndent(),
        parse = Parsers::gemini,
    ),
    ANTIGRAVITY(
        id = "antigravity",
        title = "Antigravity",
        loginUrl = "https://antigravity.google.com/",
        host = "antigravity.google.com",
        cookieUrl = "https://antigravity.google.com",
        cookieName = "__Secure-1PSID",
        // Settings > Models & Usage of the web app. It shows two pools ("Gemini Models", "Claude and GPT models"),
        // each with a weekly and a five-hour "Limit Remaining".
        startUrl = "https://antigravity.google.com/remote?settingsOpen=true&settingsScreen=Models",
        script = """
            (async function(){
              ${GOOGLE_EMAIL_JS}
              var clicked = false;
              for (var i = 0; i < 50; i++) {
                var page = document.body ? document.body.innerText : '';
                if (/limit remaining/i.test(page) && /\d+\s*%/.test(page)) return {status:200, who:googleEmail(), body:JSON.stringify({page:page.slice(0, 6000)})};
                if (location.host.indexOf('accounts.google.com') >= 0) return {status:401, body:''};
                if (i > 10 && /welcome to antigravity/i.test(page) && !/settings/i.test(page)) return {status:401, body:''};
                // If the settings panel opened on another screen, open "Models".
                if (!clicked && i > 6) {
                  var items = Array.prototype.slice.call(document.querySelectorAll('button, a, [role=tab], [role=button], li, div'));
                  var models = items.find(function(e){ return e.innerText && e.innerText.trim() === 'Models'; });
                  if (models) { models.click(); clicked = true; }
                }
                await new Promise(function(r){ setTimeout(r, 500); });
              }
              return {status:404, body:''};
            })()
        """.trimIndent(),
        parse = Parsers::antigravity,
    );

    /** The site's sign-in cookie is in [cm]. Gemini and Antigravity share Google's, so it can outlive a Disconnect. */
    fun hasCookie(cm: CookieManager): Boolean = cm.getCookie(cookieUrl)?.contains(cookieName) == true

    /** Asks the site as [account]. */
    suspend fun fetch(context: Context, account: Account, nowMs: Long = System.currentTimeMillis()): Fetched {
        if (!account.signedIn(context)) throw NotSignedIn()
        Diag.init(context)
        val r = WebFetcher(context).run(startUrl, script, account)
        Diag.log("fetch ${account.key}: status ${r.status}, ${r.body.length} bytes")
        // Gemini's page wording is not documented: keep a short copy of the numbers' text to fix the parser if needed.
        if (this == GEMINI && r.status == 200) Diag.log("gemini text: " + r.body.replace("\\n", " | ").take(500))
        if (this == ANTIGRAVITY && r.status == 200) Diag.log("antigravity text: " + r.body.replace("\\n", " | ")
            .substringAfter("Gemini Models", r.body).take(700))
        return when {
            r.status == 401 -> throw NotSignedIn()
            r.status != 200 -> throw FetchFailed(
                if (r.status == -2) "Timed out. Is the phone online?" else "$title answered HTTP ${r.status}. Blocked or signed out?")
            else -> runCatching { Fetched(parse(r.body, nowMs), r.who.trim().take(80).ifEmpty { null }) }
                .getOrElse { throw FetchFailed("Could not read the answer (${it.javaClass.simpleName}). The service may have changed.") }
        }
    }

    /** Forget the sign-in in [cm] for this service (cookies of its own site only). */
    fun signOut(cm: CookieManager) {
        cm.getCookie(cookieUrl)?.split(';')?.forEach { part ->
            val name = part.substringBefore('=').trim()
            cm.setCookie(cookieUrl, "$name=; Max-Age=0; Path=/")
        }
        cm.flush()
    }

    /** How many widget rows this service fills (Antigravity has two pools). */
    val rows: Int get() = if (this == ANTIGRAVITY) 2 else 1

    companion object {
        val ALL = entries.toList()

        /** Keep services, in order, while they fit in the widget's four rows. */
        fun fitting(list: List<Provider>): List<Provider> {
            var used = 0
            return list.filter { p -> (used + p.rows <= WidgetStyle.MAX_SERVICES).also { if (it) used += p.rows } }
        }
        fun byId(id: String?) = ALL.firstOrNull { it.id == id }
    }
}
