package com.owtbackstage.core

import java.io.File
import kotlin.math.pow
import kotlin.math.sqrt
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
        // `brand-lit-pass`, and the step between two `[data-reveal]`.
        for ((name, millis) in listOf("LIT" to "900", "STEP" to "40")) assertTrue(name, motion.contains("const val $name = $millis\n"))
        assertEquals(listOf(4_000L, 6_000L), listOf(AppToast.MILLIS, AppToast.ACTION_MILLIS))
    }

    @Test fun noScreenWritesItsOwnMotion() = assertNone(
        """\btween\((?!Motion\.)|\bspring\(|\bfade(In|Out)\(\)|animateContentSize\(\)|AnimatedVisibility\(\w+\) \{""",
        setOf("Motion.kt"),
        "use Motion",
    )

    /** `motionPresets.ts`: SPRINGS.pop is stiffness 520 and damping 30, which is this ratio for a mass of 1. */
    @Test fun thePopIsTheWebs() {
        val motion = files.single { it.name == "Motion.kt" }.readText()
        val (ratio, stiffness) = Regex("""dampingRatio = ([\d.]+)f, stiffness = ([\d.]+)f""").find(motion)!!.destructured
        assertEquals(520.0, stiffness.toDouble(), 0.0)
        assertEquals(30 / (2 * sqrt(520.0)), ratio.toDouble(), 0.005)
    }

    /** An arrow that turns at once says nothing of what it opened. */
    @Test fun everyArrowTurns() = assertNone("""\brotate\(if \(|chevronUp else LineIcons\.chevronDown""", emptySet(), "use turned")

    /** The light means «this comes next»: one card of Inicio and one of Jóvenes, and another place is a decision first. */
    @Test fun onlyTwoCardsAreLit() =
        assertEquals(listOf("MinistryScreens.kt", "Screens.kt"), lines().filter { ".litOnce(" in it.text && "fun Modifier" !in it.text }.map { it.file }.sorted())

    /** Whatever moves or hides something asks whether the phone's animations are on: with them off it is simply there. */
    @Test fun whatMayHideAsksThePhoneFirst() {
        for ((file, name) in listOf("Motion.kt" to "rememberArrival", "PageScroll.kt" to "Modifier.leavesUnderBar", "Components.kt" to "Modifier.litOnce", "LibraryScreen.kt" to "Modifier.makesRoom")) {
            val body = files.single { it.name == file }.readText().substringAfter("fun $name(").substringBefore("\n}\n")
            assertTrue("$name with the animations off", "areAnimatorsEnabled()" in body)
        }
    }

    @Test fun noScreenWritesItsOwnHaptic() = assertNone("""performHapticFeedback|LocalHapticFeedback""", setOf("Haptics.kt"), "use Haptic")

    @Test fun thereIsOneToast() = assertNone("""android\.widget\.Toast|Toast\.makeText""", emptySet(), "use AppToast")

    @Test fun thereIsOneSwitch() = assertNone("""(?<!\w)Switch\(""", setOf("Components.kt"), "use BrandSwitch")

    @Test fun thereIsOneSheet() = assertNone("""(?<!\w)ModalBottomSheet\(""", setOf("Controls.kt"), "use BrandSheet")

    /**
     * Android gives the same tap to two with one number, whatever each one opens: the widget's went to the mix's notification.
     * The widgets' share one, and each carries its path as the intent's identifier (`HomeWidgets.open`).
     */
    @Test fun everyTapFromOutsideHasItsOwnNumber() {
        val numbers = files.flatMap { file -> Regex("""PendingIntent\.getActivity\(\s*\w+,\s*(\w+),""").findAll(file.readText()).map { it.groupValues[1] } }
        assertEquals("the widget's, the mix's and a push's", 3, numbers.size)
        assertEquals("each its own", numbers.distinct(), numbers)
    }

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
        assertEquals("write clickable before clip, background and border", emptyList<String>(), files.flatMap { file -> paintedFirst(file.readLines()).map { "${file.name}:$it" } })
    }

    @Test fun aPressWrittenAfterItsPaintIsFound() {
        fun found(code: String) = paintedFirst(code.lines())
        assertEquals(listOf(4), found("Box(\n    Modifier\n        .background(x)\n        .clickable { go() },"))
        assertEquals(listOf(3), found("    modifier\n        .brandFill(CircleShape)\n        .clickable(onClick = go)"))
        assertEquals(listOf(3), found("    Modifier\n        .chosen(on)\n        .toggleable(on) { }"))
        assertEquals("on one line", listOf(1), found("Box(Modifier.size(4.dp).clip(CircleShape).background(x).clickable { go() })"))
        assertEquals("half on the line it starts in", listOf(2), found("    modifier = Modifier.clip(shape).background(x)\n        .clickable { go() },"))
        assertEquals("a step of the same chain", listOf(1), found("Box(Modifier.background(x).then(if (on) Modifier.clickable { go() } else Modifier))"))
        assertEquals("two things on one line", emptyList<Int>(), found("Box(Modifier.background(x)) { Box(Modifier.clickable { go() }) }"))
        assertEquals("the paint is the child's", emptyList<Int>(), found("Box(Modifier.size(a).clickable { go() }.background(x)) { Text(b) }"))
    }

    /** The lines where a press comes after something painted in the same chain, whether the chain takes one line or many. */
    private fun paintedFirst(lines: List<String>): List<Int> {
        val step = Regex("""\b[Mm]odifier\b|\.(background|border|cardSurface|railSurface|plannerRail|dashedBorder|shadow|brandFill|chosen)\(|\.(clickable|combinedClickable|toggleable|selectable)\b""")
        val found = mutableListOf<Int>()
        var painted = false
        lines.forEachIndexed { i, text ->
            val code = text.trimStart()
            if (code.startsWith("//") || code.startsWith("*") || code.startsWith("import ")) return@forEachIndexed
            if (!code.startsWith(".")) painted = false
            for (match in step.findAll(code)) {
                when {
                    match.groupValues[1].isNotEmpty() -> painted = true
                    match.groupValues[2].isNotEmpty() -> if (painted) found += i + 1
                    // A chain of its own, unless it is a step of this one: what was painted before is something else's.
                    else -> if (!insideThen(code.substring(0, match.range.first))) painted = false
                }
            }
        }
        return found
    }

    private fun insideThen(before: String): Boolean {
        val step = before.substringAfterLast(".then(", "")
        return ".then(" in before && step.count { it == '(' } >= step.count { it == ')' }
    }

    /** A control that is off is dimmed by the one modifier that does it, never by a number of its own. */
    @Test fun thereIsOneLookForWhatIsOff() = assertNone(
        """alpha( = |\()if \(!?((\w+\.)*(enabled|can[A-Z]\w*|busy|sending)|disabled)\b""",
        emptySet(),
        "use enabledLook",
    )

    /** A toast comes and goes by its host; its card alone would be there at once. */
    @Test fun aToastIsOnlyDrawnByItsHost() = assertNone("""(?<!\w)ToastCard\(""", setOf("Controls.kt"), "use ToastHost")
}
