package com.educms.player.display

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * `display.webpageFit` — the lead's kill switch for the URL overlay's
 * fit-to-width. Exactly a JSON `false` switches it off; everything else
 * leaves it on, so a typo can only fail to switch it off, never add anything.
 */
class DisplayConfigWebpageFitTest {

    private fun block(extra: String) = """{"version":1,"schedules":[]$extra}"""

    @Test
    fun `absent, null config and unreadable config leave the fit on`() {
        assertFalse(DisplayConfigParser.parse(block("")).webpageFitDisabled)
        assertFalse(DisplayConfigParser.parse(null).webpageFitDisabled)
        assertFalse(DisplayConfigParser.parse("not json").webpageFitDisabled)
    }

    @Test
    fun `exactly false switches it off`() {
        assertTrue(DisplayConfigParser.parse(block(""","webpageFit":false""")).webpageFitDisabled)
    }

    @Test
    fun `anything else is not the switch`() {
        for (v in listOf("true", "\"false\"", "0", "\"off\"", "null")) {
            assertFalse(v, DisplayConfigParser.parse(block(""","webpageFit":$v""")).webpageFitDisabled)
        }
    }

    @Test
    fun `the key never changes anything else in the block`() {
        val a = DisplayConfigParser.parse(block(""","vendorBacklight":false"""))
        val b = DisplayConfigParser.parse(block(""","vendorBacklight":false,"webpageFit":false"""))
        assertEquals(a.vendorBacklightDisabled, b.vendorBacklightDisabled)
        assertEquals(a.schedules, b.schedules)
        assertEquals(a.alertWatchWatchdogMode, b.alertWatchWatchdogMode)
    }
}
