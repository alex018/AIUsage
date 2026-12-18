package app.aiusage

import android.content.Context
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext

object Repo {
    val refreshing = MutableStateFlow(false)
    private val lock = Mutex()

    /** Asks every connected account of every service, stores the answers, redraws the widget. Overlapping calls are skipped. */
    suspend fun refreshAll(context: Context) {
        if (!lock.tryLock()) return
        refreshing.value = true
        val requested = Store.refreshRequestedAt(context)
        try {
            for (a in Account.all(context)) {
                if (!a.signedIn(context)) {
                    Store.clear(context, a)
                    continue
                }
                try {
                    val got = a.provider.fetch(context, a)
                    Store.save(context, a, got.snapshot)
                    Store.setWho(context, a, got.who)
                } catch (e: NotSignedIn) {
                    Store.clear(context, a)
                    withContext(Dispatchers.Main) { a.signOut(context) }
                    Store.saveError(context, a, "Signed out. Connect again.")
                } catch (e: CancellationException) {
                    throw e // a newer refresh replaced this one: not an error to show
                } catch (e: Exception) {
                    // Keep the old numbers on screen; just say what went wrong.
                    Diag.log("refresh ${a.key} failed: ${e.message}")
                    Store.saveError(context, a, e.message ?: "Failed")
                }
            }
            if (requested != 0L) {
                // Keep "Refreshing..." on screen long enough to be noticed, then show a green tick for a few seconds.
                val wait = 1500 - (System.currentTimeMillis() - requested)
                if (wait > 0) delay(wait)
                Store.setRefreshRequestedAt(context, 0L)
                Store.setRefreshDoneAt(context, System.currentTimeMillis())
                UsageWidget.updateAll(context)
                delay(3000)
                Store.setRefreshDoneAt(context, 0L)
            } else {
                Store.setRefreshRequestedAt(context, 0L)
            }
            UsageWidget.updateAll(context)
        } finally {
            refreshing.value = false
            lock.unlock()
        }
    }
}
