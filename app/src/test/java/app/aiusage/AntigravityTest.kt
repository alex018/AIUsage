package app.aiusage

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.ZoneId

class AntigravityTest {
    private val zone = ZoneId.of("UTC")
    private val now = 1_800_000_000_000L
    private val min = 60_000L

    // Shape of antigravity.google.com Settings > Models & Usage (December 2026), with made-up numbers.
    private val page = listOf(
        "Settings", "General", "Appearance", "Shortcuts", "Models",
        "Models & Usage", "Manage your model quota and credits.",
        "Plan", "Your plan: Google AI Pro", "You can upgrade to a Google AI Ultra plan to receive higher rate limits.", "Upgrade to AI Ultra",
        "Gemini Models",
        "Weekly Limit Remaining", "You have used some of your weekly limit, it will fully refresh in 6 days.", "93%",
        "Five Hour Limit Remaining", "You have used some of your 5-hour limit, it will fully refresh in 2 hours, 2 minutes.", "94%",
        "Claude and GPT models",
        "Weekly Limit Remaining", "You have used some of your weekly limit, it will fully refresh in 6 days, 23 hours.", "97%",
        "Five Hour Limit Remaining", "You have used some of your 5-hour limit, it will fully refresh in 4 hours, 47 minutes.", "94%",
    ).joinToString("\n")

    @Test fun twoPoolsTwoLimitsEach() {
        val s = Parsers.antigravity(JSONObject().put("page", page).toString(), now, zone)
        assertEquals("AI Pro", s.plan)
        assertEquals(listOf("Gemini", "Gemini", "Claude", "Claude"), s.meters.map { it.group })
        // 5-hour first in each pool, like the other services
        assertEquals(listOf("5-hour", "Weekly", "5-hour", "Weekly"), s.meters.map { it.label })
        // the page shows what is left; we keep what is used
        assertEquals(listOf(6.0, 7.0, 6.0, 3.0), s.meters.map { it.percent })
        assertEquals(now + 122 * min, s.meters[0].resetsAtMs)
        assertEquals(now + 6 * 24 * 60 * min, s.meters[1].resetsAtMs)
        assertEquals(now + 287 * min, s.meters[2].resetsAtMs)
        assertEquals(now + (6 * 24 * 60 + 23 * 60) * min, s.meters[3].resetsAtMs)
    }

    @Test fun meterGroupSurvivesStorage() {
        val s = Snapshot("antigravity", "AI Pro", listOf(Meter("Weekly", 7.0, 5L, "Gemini")), emptyList(), 1L)
        assertEquals("Gemini", Snapshot.fromJson(s.toJson())!!.meters.single().group)
    }

    @Test fun allFourServicesFitInFiveRows() {
        val all = listOf(Provider.CLAUDE, Provider.CODEX, Provider.GEMINI, Provider.ANTIGRAVITY)
        assertEquals(all, Provider.fitting(all))
        assertEquals(5, all.sumOf { it.rows })
    }
}
