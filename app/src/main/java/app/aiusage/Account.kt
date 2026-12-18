package app.aiusage

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * One signed-in account of a service. Slot 0 is the first account: it uses the app's normal WebView cookies, so
 * sign-ins made before accounts existed keep working (and Gemini and Antigravity share Google's cookie there).
 * Every other slot has its own WebView profile (own cookies and storage), so its sign-in does not touch the others.
 */
data class Account(val provider: Provider, val slot: Int) {
    /** Stored names (snapshots, errors, widget choices) use this. Slot 0 keeps the old key: the provider id. */
    val key: String get() = if (slot == 0) provider.id else "${provider.id}~$slot"

    /** The WebView profile of this account, or null for the default one. */
    val profile: String? get() = if (slot == 0) null else "aiusage_${provider.id}_$slot"

    /**
     * Connected. Slot 0: the site's sign-in cookie is there and it was not disconnected in the app.
     * Other slots: remembered when the sign-in screen saw the cookie, and cleared when the site says signed out
     * (a profile's cookies can only be read on the main thread, and this is also called from the background).
     */
    fun signedIn(c: Context): Boolean =
        if (slot == 0) provider.hasCookie(CookieManager.getInstance()) && !Store.disconnected(c, provider)
        else Store.signedIn(c, this)

    /** Main thread only: the cookies of this account's profile. */
    fun cookies(): CookieManager =
        profile?.let { ProfileStore.getInstance().getOrCreateProfile(it).cookieManager } ?: CookieManager.getInstance()

    /** Main thread only: give a new WebView this account's profile. Call before anything else on that WebView. */
    fun applyTo(web: WebView) {
        val name = profile ?: return
        ProfileStore.getInstance().getOrCreateProfile(name)
        WebViewCompat.setProfile(web, name)
    }

    /**
     * Main thread only. The first account: stop showing it (Google's shared cookie is kept, so the other Google
     * service stays connected). An added account: sign out and forget it, with its profile.
     */
    fun disconnect(c: Context) {
        if (slot == 0) {
            Store.setDisconnected(c, provider, true)
            signOut(c)
            Store.clear(c, this)
        } else {
            signOut(c)
            deleteProfile()
            Store.removeSlot(c, this)
        }
    }

    /** Main thread only: forget this account's sign-in on the site. */
    fun signOut(c: Context) {
        if (slot == 0) provider.signOut(CookieManager.getInstance())
        else {
            Store.setSignedIn(c, this, false)
            runCatching {
                val p = ProfileStore.getInstance().getOrCreateProfile(profile!!)
                p.cookieManager.removeAllCookies(null)
                p.cookieManager.flush()
                p.webStorage.deleteAllData()
            }
        }
    }

    /** Main thread only. Fails quietly while a WebView still uses the profile; its cookies are gone by then anyway. */
    fun deleteProfile() {
        val name = profile ?: return
        runCatching { ProfileStore.getInstance().deleteProfile(name) }
            .onFailure { Diag.log("account: could not delete profile of $key (${it.javaClass.simpleName})") }
    }

    /** How the app names this account: the owner's nickname, else who the site says, else "Account 2". */
    fun label(c: Context): String =
        Store.nickname(c, this) ?: Store.who(c, this) ?: "Account ${Account.forProvider(c, provider).indexOf(this) + 1}"

    /** How many widget rows this account fills (Antigravity has two pools). */
    val rows: Int get() = provider.rows

    companion object {
        /** Extra accounts need WebView profiles (Android System WebView 110 or newer). */
        fun multiSupported(): Boolean = WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)

        fun parse(key: String?): Account? {
            if (key.isNullOrBlank()) return null
            val p = Provider.byId(key.substringBefore('~')) ?: return null
            val slot = if ('~' in key) key.substringAfter('~').toIntOrNull() ?: return null else 0
            return Account(p, slot)
        }

        /** Every account, by service: the first one of each service always, then the added ones. */
        fun all(c: Context): List<Account> = Provider.ALL.flatMap { forProvider(c, it) }

        fun forProvider(c: Context, p: Provider): List<Account> =
            listOf(Account(p, 0)) + Store.slots(c, p).map { Account(p, it) }

        /** The slot a new account of [p] gets. */
        fun nextSlot(c: Context, p: Provider): Int = (Store.slots(c, p).maxOrNull() ?: 0) + 1

        /** Keep accounts, in order, while they fit in the widget's rows. */
        fun fitting(list: List<Account>): List<Account> {
            var used = 0
            return list.filter { a -> (used + a.rows <= WidgetStyle.MAX_SERVICES).also { if (it) used += a.rows } }
        }
    }
}
