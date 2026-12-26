package com.owtbackstage.core

import java.io.File
import kotlin.math.pow
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The grammar the three apps share (native/android/README.md, «How the app answers»): one place writes durations, one
 * talks to the finger, one press. The screens' sources are read as text, so a new one cannot start its own; it runs here
 * because these are the tests that need no Android.
 */
class GrammarTest {
    private class Line(val file: String, val number: Int, val text: String)

    private val files: List<File> = File("../app/src/main/kotlin").walkTopDown().filter { it.extension == "kt" }.toList()

    private fun lines(): List<Line> = files.flatMap { file ->
        file.readLines().mapIndexed { i, text -> Line(file.name, i + 1, text) }
            .filterNot { it.text.trimStart().startsWith("//") || it.text.trimStart().startsWith("*") || it.text.startsWith("import ") }
    }

    private fun assertNone(pattern: String, except: Set<String>, why: String) {
        val found = lines().filter { it.file !in except && Regex(pattern).containsMatchIn(it.text) }
        assertEquals(why, emptyList<String>(), found.map { "${it.file}:${it.number}" })
    }

    @Test fun theSourcesAreThere() = assertTrue("${files.size} files", files.size > 40)

    /** `app/brand.css`: --motion-fast, --motion-base, --motion-slow, --motion-reveal, --motion-shimmer. */
    @Test fun theTimesAreTheWebs() {
        val motion = files.single { it.name == "Motion.kt" }.readText()
        for ((name, millis) in listOf("FAST" to "120", "BASE" to "200", "SLOW" to "320", "REVEAL" to "480", "SHIMMER" to "1_600")) {
            assertTrue(name, motion.contains("const val $name = $millis\n"))
        }
        assertEquals(listOf(4_000L, 6_000L), listOf(AppToast.MILLIS, AppToast.ACTION_MILLIS))
    }

    @Test fun noScreenWritesItsOwnMotion() = assertNone(
        """\btween\((?!Motion\.)|\bspring\(|\bfade(In|Out)\(\)|animateContentSize\(\)|AnimatedVisibility\(\w+\) \{""",
        setOf("Motion.kt"),
        "use Motion",
    )

    @Test fun noScreenWritesItsOwnHaptic() = assertNone("""performHapticFeedback|LocalHapticFeedback""", setOf("Haptics.kt"), "use Haptic")

    @Test fun thereIsOneToast() = assertNone("""android\.widget\.Toast|Toast\.makeText""", emptySet(), "use AppToast")

    @Test fun thereIsOneSwitch() = assertNone("""(?<!\w)Switch\(""", setOf("Components.kt"), "use BrandSwitch")

    @Test fun thereIsOneSheet() = assertNone("""(?<!\w)ModalBottomSheet\(""", setOf("Controls.kt"), "use BrandSheet")

    /** Words on the brand's cyan at 4.5:1 or more, and its edge at 3:1 or more against the page and a card, in both themes. */
    @Test fun theBrandsFillCanBeReadAndSeen() {
        for (palette in listOf("DarkColors", "LightColors")) {
            val block = roles(palette)
            fun light(role: String) = light(block, role)
            fun contrast(a: String, b: String) = (maxOf(light(a), light(b)) + 0.05) / (minOf(light(a), light(b)) + 0.05)
            assertTrue("$palette words", contrast("onBrand", "brand") >= 4.5)
            assertTrue("$palette edge on the page", contrast("brandEdge", "base") >= 3)
            assertTrue("$palette edge on a card", contrast("brandEdge", "card") >= 3)
        }
    }

    /** A sheet never looks like the page it covers, and a card still stands on it. */
    @Test fun aSheetStandsAboveThePage() {
        for (palette in listOf("DarkColors", "LightColors")) {
            val block = roles(palette)
            assertTrue("$palette sheet over the page", light(block, "sheet") > light(block, "base"))
            assertTrue("$palette card over the sheet", light(block, "card") > light(block, "sheet"))
        }
    }

    private fun roles(name: String): String =
        files.single { it.name == "Theme.kt" }.readText().substringAfter("val $name = BackstageColors(").substringBefore("\n)")

    private fun light(block: String, role: String): Double {
        val value = Regex("""\b$role = (Color\.White|rgb\((\d+), (\d+), (\d+)\))""").find(block) ?: error(role)
        val parts = if (value.groupValues[1] == "Color.White") listOf(255, 255, 255) else value.groupValues.drop(2).map { it.toInt() }
        val (r, g, b) = parts.map { it / 255.0 }.map { if (it <= 0.03928) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }

    /** The press moves what is written after `clickable`: with the card before it, only its words would sink. */
    @Test fun everyPressMovesTheWholeControl() {
        val paints = Regex("""^\s*\.(background|border|cardSurface|railSurface|dashedBorder|shadow)\(""")
        val taps = Regex("""^\s*\.(clickable|combinedClickable)\b""")
        val found = files.flatMap { file ->
            var painted = false
            file.readLines().mapIndexedNotNull { i, text ->
                when {
                    paints.containsMatchIn(text) -> painted = true
                    taps.containsMatchIn(text) -> if (painted) return@mapIndexedNotNull "${file.name}:${i + 1}"
                    !text.trimStart().startsWith(".") && !text.trimStart().startsWith("//") -> painted = false
                }
                null
            }
        }
        assertEquals("write clickable before clip, background and border", emptyList<String>(), found)
    }
}
