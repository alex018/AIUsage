package app.aiusage

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AccountTest {
    @Test fun firstAccountKeepsTheOldKeys() {
        // Numbers and widget choices saved before accounts existed are keyed by the provider id.
        val a = Account(Provider.CLAUDE, 0)
        assertEquals("claude", a.key)
        assertNull(a.profile)
        assertEquals(a, Account.parse("claude"))
    }

    @Test fun addedAccountsHaveTheirOwnKeyAndProfile() {
        val a = Account(Provider.CODEX, 2)
        assertEquals("codex~2", a.key)
        assertEquals("aiusage_codex_2", a.profile)
        assertEquals(a, Account.parse(a.key))
    }

    @Test fun badKeysAreIgnored() {
        assertNull(Account.parse(null))
        assertNull(Account.parse(""))
        assertNull(Account.parse("nope"))
        assertNull(Account.parse("claude~x"))
    }

    @Test fun fittingCountsAntigravityAsTwoRows() {
        val list = listOf(Account(Provider.CLAUDE, 0), Account(Provider.CLAUDE, 1), Account(Provider.ANTIGRAVITY, 0),
            Account(Provider.CODEX, 0), Account(Provider.GEMINI, 0))
        assertEquals(list.take(4), Account.fitting(list))
    }
}
