package com.educms.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume
import org.junit.Test
import java.io.File

/**
 * The URL overlay's remote-control shim (`SpatialNavigation`).
 *
 * The behaviour itself — OK on a keypress-only control, a click-only element,
 * the accessible click + Enter-keydown pattern, native controls, a checkbox, a
 * select, a text field, D-pad scrolling and the fit — is proven in Chromium and
 * WebKit by `apps/web/tests/e2e/remote-ok-page-controls.spec.ts`, which runs
 * this file's `SHIM_JS` verbatim. Here: the kill switch and the source facts
 * that keep the two shims one behaviour.
 */
class SpatialNavigationScriptTest {

    private val begin = "/*VOS-REMOTE-OK-CORE:BEGIN*/"
    private val end = "/*VOS-REMOTE-OK-CORE:END*/"

    private fun count(hay: String, needle: String) = hay.windowed(needle.length, 1).count { it == needle }

    @Test
    fun `the fit flag appears exactly once and the switch flips only it`() {
        val on = SpatialNavigation.script(fitEnabled = true)
        val off = SpatialNavigation.script(fitEnabled = false)
        assertEquals(1, count(on, SpatialNavigation.FIT_ON_TOKEN))
        assertEquals(0, count(off, SpatialNavigation.FIT_ON_TOKEN))
        assertEquals(1, count(off, SpatialNavigation.FIT_OFF_TOKEN))
        assertEquals(on, off.replace(SpatialNavigation.FIT_OFF_TOKEN, SpatialNavigation.FIT_ON_TOKEN))
    }

    @Test
    fun `the fit runs only behind the flag`() {
        val js = SpatialNavigation.script(fitEnabled = true)
        assertEquals(1, count(js, "fitAll(1)"))
        assertEquals(1, count(js, "fitAll(2)"))
        val guarded = js.substringAfter("if (FIT_ON) {").substringBefore("}")
        assertTrue(guarded.contains("fitAll(1)"))
        assertTrue(js.substringAfter("if (FIT_ON) {").substringBefore("\n    }").contains("fitAll(2)"))
    }

    @Test
    fun `the OK core is present once and installed`() {
        val js = SpatialNavigation.SHIM_JS
        assertEquals(1, count(js, begin))
        assertEquals(1, count(js, end))
        assertTrue(js.contains("vosOk.install();"))
        // The shim's own key listener never clicks: OK on a focused control is the core's.
        val listener = js.substringAfter("document.addEventListener('keydown'").substringBefore("}, true);")
        assertFalse(listener.contains(".click()"))
    }

    @Test
    fun `the OK core is byte-identical to the proxy shim's copy`() {
        val proxy = locate("apps/api/src/proxy/spatial-nav-shim.ts")
        Assume.assumeTrue("proxy shim not on disk", proxy != null)
        val theirs = proxy!!.readText().substringAfter(begin).substringBefore(end)
        val ours = SpatialNavigation.SHIM_JS.substringAfter(begin).substringBefore(end)
        assertEquals(theirs.lines().map { it.trim() }, ours.lines().map { it.trim() })
    }

    @Test
    fun `the shim stays ES5 and free of Kotlin templates`() {
        val js = SpatialNavigation.SHIM_JS
        assertFalse(js.contains("=>"))
        assertFalse(js.contains("`"))
        assertFalse(Regex("""\b(const|let)\s""").containsMatchIn(js.lines().filterNot { it.trim().startsWith("//") }.joinToString("\n")))
    }

    private fun locate(repoRelative: String): File? {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val f = File(dir, repoRelative)
            if (f.isFile) return f
            dir = dir.parentFile
        }
        return null
    }
}
