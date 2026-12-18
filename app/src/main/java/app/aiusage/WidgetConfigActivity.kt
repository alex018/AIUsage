package app.aiusage

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

/**
 * Opens when you add a widget (and when you tap "Change look"): pick the look of THAT widget.
 * Every widget keeps its own look, so you can have several different ones.
 */
class WidgetConfigActivity : ComponentActivity() {
    private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    @OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        widgetId = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
        // Backing out cancels: the launcher then does not add the widget.
        setResult(Activity.RESULT_CANCELED, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return finish()

        setContent {
            AppTheme {
                val context = LocalContext.current
                val current = remember { Store.style(context, widgetId) }
                // The looks have room for up to four services. Start from what this widget shows, else everything connected.
                val chosen = remember {
                    mutableStateListOf<Account>().apply {
                        val saved = Store.services(context, widgetId)
                        addAll(Account.fitting(saved.ifEmpty {
                            Account.all(context).filter { it.signedIn(context) }
                                .ifEmpty { listOf(Account(Provider.CLAUDE, 0), Account(Provider.CODEX, 0)) }
                        }))
                    }
                }
                val data = remember(chosen.toList()) { previewData(context, chosen.toList()) }
                // Every service's first account, and every other account that is connected.
                val choices = remember { Account.all(context).filter { it.slot == 0 || it.signedIn(context) } }
                Scaffold(
                    modifier = Modifier.fillMaxSize(),
                    topBar = { TopAppBar(title = { Text("Choose a look") }) },
                ) { padding ->
                    Column(
                        Modifier.padding(padding).padding(horizontal = 16.dp).verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(
                            "Tap the look for this widget. The dotted line is your even pace: where you would be if you used the limit evenly.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        if (WidgetModel.build(context, System.currentTimeMillis(), chosen.toList()).message != null) {
                            Text("Previews use sample numbers until you connect an account.", style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                        Text("Show on this widget (saved as you tap; Antigravity takes two of the five rows)", style = MaterialTheme.typography.titleSmall)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            choices.forEach { p ->
                                FilterChip(
                                    selected = p in chosen,
                                    onClick = {
                                        if (p in chosen) { if (chosen.size > 1) chosen.remove(p) }
                                        else {
                                            chosen.add(p)
                                            // Antigravity fills two rows; drop the oldest choices until it all fits.
                                            while (chosen.sumOf { it.rows } > WidgetStyle.MAX_SERVICES) chosen.removeAt(0)
                                        }
                                        // Save straight away: the widget changes even if no look is tapped afterwards.
                                        saveServices(chosen.toList())
                                    },
                                    label = { Text(chipLabel(p, choices)) },
                                )
                            }
                        }
                        WidgetStyle.entries.forEachIndexed { i, style ->
                            LookCard(i + 1, style, data, selected = style == current, onPick = { choose(style, chosen.toList()) })
                        }
                    }
                }
            }
        }
    }

    /** The service, plus which account when the service has more than one to pick from. */
    private fun chipLabel(a: Account, choices: List<Account>): String =
        if (choices.count { it.provider == a.provider } > 1) "${a.provider.title} · ${a.label(this)}" else a.provider.title

    private fun saveServices(services: List<Account>) {
        Store.setServices(this, widgetId, services)
        UsageWidget.update(this, widgetId)
        setResult(Activity.RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        Toast.makeText(this, "Saved. Your widget now shows " + services.joinToString(", ") { WidgetModel.shortName(this, it) }, Toast.LENGTH_SHORT).show()
    }

    private fun choose(style: WidgetStyle, services: List<Account>) {
        Store.setServices(this, widgetId, services)
        Store.setStyle(this, widgetId, style)
        UsageWidget.update(this, widgetId)
        RefreshWorker.schedule(this)
        RefreshWorker.refreshNow(this)
        setResult(Activity.RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId))
        finish()
    }
}
