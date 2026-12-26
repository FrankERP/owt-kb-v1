package com.owtbackstage.core

import java.io.File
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
    }

    @Test fun noScreenWritesItsOwnMotion() = assertNone(
        """\btween\((?!Motion\.)|\bspring\(|\bfade(In|Out)\(\)|animateContentSize\(\)|AnimatedVisibility\(\w+\) \{""",
        setOf("Motion.kt"),
        "use Motion",
    )

    @Test fun noScreenWritesItsOwnHaptic() = assertNone("""performHapticFeedback|LocalHapticFeedback""", setOf("Haptics.kt"), "use Haptic")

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
