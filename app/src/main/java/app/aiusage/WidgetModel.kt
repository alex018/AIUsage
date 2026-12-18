package app.aiusage

import android.content.Context

/** Turns what is stored into what the widget and the look picker draw. */
object WidgetModel {
    private val SHORT = mapOf(Provider.CLAUDE to "Claude", Provider.CODEX to "Codex", Provider.GEMINI to "Gemini")

    /** The rows a service shows in the made-up previews. */
    fun demoNames(p: Provider): List<String> = when (p) {
        Provider.CLAUDE -> listOf("Claude")
        Provider.CODEX -> listOf("Codex")
        Provider.GEMINI -> listOf("Gemini")
        Provider.ANTIGRAVITY -> listOf("AG Gemini", "AG Claude")
    }

    /**
     * How an account is called on the widget: its nickname, else the service's short name, with the account's
     * number when the service has more than one connected account ("Claude 2").
     */
    fun shortName(context: Context, a: Account): String {
        Store.nickname(context, a)?.let { return it }
        val base = SHORT[a.provider] ?: a.provider.title
        val connected = Account.forProvider(context, a.provider).filter { it.signedIn(context) }
        return if (connected.size > 1) "$base ${connected.indexOf(a).coerceAtLeast(0) + 1}" else base
    }

    /** [only]: show just these accounts (empty = all connected ones that fit). */
    fun build(context: Context, now: Long, only: List<Account> = emptyList()): WidgetData {
        val rows = mutableListOf<Row>()
        var oldest: Long? = null
        var anyError = false
        var anyConnected = false
        for (a in Account.all(context)) {
            if (!a.signedIn(context)) continue
            anyConnected = true
            if (only.isNotEmpty() && a !in only) continue
            if (Store.error(context, a) != null) anyError = true
            val snap = Store.snapshot(context, a) ?: continue
            oldest = minOf(oldest ?: snap.fetchedAtMs, snap.fetchedAtMs)
            val short = shortName(context, a)
            if (a.provider == Provider.ANTIGRAVITY) {
                // One row per pool: "AG Gemini" and "AG Claude" (Claude and GPT models). A second account: "AG 2 Gemini".
                val prefix = if (short == "Antigravity") "AG" else if (short.startsWith("Antigravity ")) "AG" + short.removePrefix("Antigravity") else short
                snap.meters.groupBy { it.group ?: "" }.forEach { (group, meters) ->
                    val name = if (group.isEmpty()) short else "$prefix $group"
                    rows += Row(name, Pace.mainMeters(meters).map { Pace.item(name, it, now) })
                }
            } else {
                rows += Row(short, Pace.mainMeters(snap.meters).map { Pace.item(short, it, now) })
            }
        }
        while (rows.size > WidgetStyle.MAX_SERVICES) rows.removeAt(rows.size - 1)
        val requested = Store.refreshRequestedAt(context)
        val refreshing = requested != 0L && now - requested in 0..60_000
        val done = !refreshing && now - Store.refreshDoneAt(context) in 0..4_000
        val state = when {
            refreshing -> RefreshState.REFRESHING
            done -> RefreshState.DONE
            else -> RefreshState.IDLE
        }
        val header = when {
            refreshing -> "Refreshing…"
            done -> "Updated just now"
            anyError -> "Couldn't refresh. Open the app."
            oldest != null -> "Updated ${Format.ago(oldest, now)}"
            else -> ""
        }
        val message = when {
            rows.isNotEmpty() -> null
            !anyConnected -> "Tap here to connect your accounts"
            else -> "Getting your numbers…"
        }
        return WidgetData(rows, header, message, state)
    }

    /**
     * Made-up numbers, to show what a look is like before anything is connected.
     * [names]: which of "Claude", "Codex", "Gemini", "DeepSeek" to include (empty: the first [count]).
     */
    fun demo(now: Long, names: List<String> = emptyList(), count: Int = 2): WidgetData {
        val min = 60_000L
        val day = 24 * 60 * min
        fun row(name: String, a: Meter, b: Meter) = Row(name, listOf(Pace.item(name, a, now), Pace.item(name, b, now)))
        val all = listOf(
            row("Claude", Meter("5-hour", 38.0, now + 130 * min), Meter("Weekly", 66.0, now + 3 * day + 4 * 60 * min)),
            row("Codex", Meter("5-hour", 12.0, now + 45 * min), Meter("Weekly", 86.0, now + 5 * day + 2 * 60 * min)),
            row("Gemini", Meter("5-hour", 24.0, now + 185 * min), Meter("Weekly", 41.0, now + 4 * day + 6 * 60 * min)),
            row("DeepSeek", Meter("5-hour", 55.0, now + 90 * min), Meter("Weekly", 30.0, now + 2 * day + 3 * 60 * min)),
            row("AG Gemini", Meter("5-hour", 6.0, now + 122 * min), Meter("Weekly", 7.0, now + 6 * day)),
            row("AG Claude", Meter("5-hour", 6.0, now + 287 * min), Meter("Weekly", 3.0, now + 6 * day + 23 * 60 * min)),
        )
        val rows = if (names.isEmpty()) all.take(count) else all.filter { it.service in names }.ifEmpty { all.take(count) }
        return WidgetData(rows = rows, header = "Updated 3 min ago")
    }
}
