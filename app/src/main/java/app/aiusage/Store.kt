package app.aiusage

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow

/** The last numbers and errors, kept on the phone so the widget can draw without a network call. */
object Store {
    /** Bumped on every change so screens know to read again. */
    val changes = MutableStateFlow(0)

    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences("aiusage", Context.MODE_PRIVATE)

    /** The look of one widget on the home screen. Widgets made before each had its own look use the old shared one. */
    /** When the refresh button was tapped (0 = nothing pending). The widget says "Refreshing..." meanwhile. */
    fun refreshRequestedAt(c: Context): Long = prefs(c).getLong("refreshRequestedAt", 0L)

    fun setRefreshRequestedAt(c: Context, at: Long) {
        prefs(c).edit().putLong("refreshRequestedAt", at).apply()
    }

    /** When the last tap-triggered refresh finished: the widget shows a green tick for a few seconds. */
    fun refreshDoneAt(c: Context): Long = prefs(c).getLong("refreshDoneAt", 0L)

    fun setRefreshDoneAt(c: Context, at: Long) {
        prefs(c).edit().putLong("refreshDoneAt", at).apply()
    }

    /** Which accounts a widget shows (keys, see [Account.key]). Empty = the first connected ones that fit. */
    fun services(c: Context, widgetId: Int): List<Account> =
        prefs(c).getString("services_$widgetId", null)?.split(',')?.mapNotNull { Account.parse(it) }.orEmpty()

    fun setServices(c: Context, widgetId: Int, list: List<Account>) {
        prefs(c).edit().putString("services_$widgetId", list.joinToString(",") { it.key }).apply()
        changes.value++
    }

    fun style(c: Context, widgetId: Int): WidgetStyle =
        WidgetStyle.byName(prefs(c).getString("style_$widgetId", null) ?: prefs(c).getString("style", null))

    fun setStyle(c: Context, widgetId: Int, style: WidgetStyle) {
        prefs(c).edit().putString("style_$widgetId", style.name).apply()
        changes.value++
    }

    fun removeStyle(c: Context, widgetId: Int) {
        prefs(c).edit().remove("style_$widgetId").remove("services_$widgetId").apply()
        changes.value++
    }

    /** Debug builds only: draw made-up numbers, to check how the widget looks. */
    fun demo(c: Context): Boolean = prefs(c).getBoolean("demo", false)

    fun demoCount(c: Context): Int = prefs(c).getInt("demoCount", 2)

    fun setDemoCount(c: Context, n: Int) {
        prefs(c).edit().putInt("demoCount", n.coerceIn(1, WidgetStyle.MAX_SERVICES)).apply()
    }

    fun setDemo(c: Context, on: Boolean) {
        prefs(c).edit().putBoolean("demo", on).apply()
        changes.value++
    }

    fun snapshot(c: Context, a: Account): Snapshot? =
        prefs(c).getString("snap_${a.key}", null)?.let(Snapshot::fromJson)

    fun error(c: Context, a: Account): String? = prefs(c).getString("err_${a.key}", null)

    fun save(c: Context, a: Account, snapshot: Snapshot) {
        prefs(c).edit().putString("snap_${a.key}", snapshot.toJson()).remove("err_${a.key}").apply()
        changes.value++
    }

    fun saveError(c: Context, a: Account, message: String) {
        prefs(c).edit().putString("err_${a.key}", message).apply()
        changes.value++
    }

    /** The added accounts of a service (slot numbers; the first account, slot 0, is always there). */
    fun slots(c: Context, p: Provider): List<Int> =
        prefs(c).getString("slots_${p.id}", null)?.split(',')?.mapNotNull { it.toIntOrNull() }?.filter { it > 0 }.orEmpty()

    fun addSlot(c: Context, p: Provider, slot: Int) {
        val now = slots(c, p)
        if (slot !in now) prefs(c).edit().putString("slots_${p.id}", (now + slot).joinToString(",")).apply()
        changes.value++
    }

    /** Forget an added account and everything stored for it. */
    fun removeSlot(c: Context, a: Account) {
        prefs(c).edit().putString("slots_${a.provider.id}", (slots(c, a.provider) - a.slot).joinToString(","))
            .remove("snap_${a.key}").remove("err_${a.key}").remove("in_${a.key}")
            .remove("who_${a.key}").remove("name_${a.key}").apply()
        changes.value++
    }

    /** Added accounts only: signed in (see [Account.signedIn]). */
    fun signedIn(c: Context, a: Account): Boolean = prefs(c).getBoolean("in_${a.key}", false)

    fun setSignedIn(c: Context, a: Account, on: Boolean) {
        prefs(c).edit().putBoolean("in_${a.key}", on).apply()
        changes.value++
    }

    /** Who the site says is signed in (an email or a name), to tell accounts apart. Kept on the phone only. */
    fun who(c: Context, a: Account): String? = prefs(c).getString("who_${a.key}", null)

    fun setWho(c: Context, a: Account, who: String?) {
        if (who.isNullOrBlank() || who == who(c, a)) return
        prefs(c).edit().putString("who_${a.key}", who).apply()
        changes.value++
    }

    /** A short name the owner gave the account ("Work"). Shown in the app and on the widget. */
    fun nickname(c: Context, a: Account): String? = prefs(c).getString("name_${a.key}", null)

    fun setNickname(c: Context, a: Account, name: String?) {
        val clean = name?.trim()?.take(20)
        prefs(c).edit().apply { if (clean.isNullOrEmpty()) remove("name_${a.key}") else putString("name_${a.key}", clean) }.apply()
        changes.value++
    }

    /** Disconnected in the app, even if the site's cookie is still there (Google's is shared). */
    fun disconnected(c: Context, p: Provider): Boolean = prefs(c).getBoolean("off_${p.id}", false)

    fun setDisconnected(c: Context, p: Provider, off: Boolean) {
        prefs(c).edit().putBoolean("off_${p.id}", off).apply()
        changes.value++
    }

    fun clear(c: Context, a: Account) {
        prefs(c).edit().remove("snap_${a.key}").remove("err_${a.key}").apply()
        changes.value++
    }
}
