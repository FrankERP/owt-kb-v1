package com.owtbackstage.app.ui

import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.owtbackstage.app.R
import com.owtbackstage.core.ServiceKind

/**
 * The Backstage palette, the iPhone's Theme.swift role for role: every colour has a dark and a
 * light value and follows the phone's setting, so both apps read as the same product. The page is near black and
 * carries no hue of its own, so every colour on it is a role with one job: cyan is what a finger touches, a day has its
 * own colour (a block with its name on it, and the light that block throws), green is «tú», rose the key, sky a
 * chord, lime a tempo.
 */
private fun rgb(r: Int, g: Int, b: Int) = Color(r, g, b)

@Immutable
data class BackstageColors(
    val base: Color,
    val card: Color,
    val raised: Color,
    /** A bottom sheet ([BrandSheet]): a step above [base], so it never looks like the page it covers, and under [card]. */
    val sheet: Color,
    val ink: Color,
    val inkMuted: Color,
    val inkDim: Color,
    val accent: Color,
    /**
     * The brand's cyan as a FILL (a primary button, a chosen value, a switch that is on), the same in both themes: in light
     * [accent] is a navy made for words, and filled with it nothing looked like Backstage. Its words are [onBrand] (9.5:1).
     */
    val brand: Color,
    val onBrand: Color,
    /** Around that fill: on the light page the cyan is only 2:1, its edge 5:1. In dark it is the fill itself (9:1). */
    val brandEdge: Color,
    val warning: Color,
    val info: Color,
    val positive: Color,
    val negative: Color,
    val key: Color,
    /** The chords of a chart, and nothing else: the light theme's accent is so close to its ink that they read as words. */
    val chord: Color,
    /** «Mi disponibilidad»'s orange for fills, dots and borders. As words in the light theme it is too faint (3.3:1). */
    val availability: Color,
    /** Its words on the page or a card, and on its own fill: at least 4.5:1 in both themes. */
    val availabilityInk: Color,
    val availabilityInkOnFill: Color,
    val sheetTitle: Color,
    /** What is loading, and the light that passes over it. */
    val skeleton: Color,
    val skeletonLight: Color,
    val isDark: Boolean,
    // «Bloque con luz»: a day's colour, never a state and never something to touch. `daySaturday`… is for the few WORDS
    // and dots that name it. `dayFill…` is the BLOCK that says which day it is (a date leaf's head, a service's band): one
    // lively value in both themes, always with the dark [onDay] on it. `dayFar…` is the same block where its light is
    // weakest, `dayShade…` the band under the status bar on a service's page (deep in dark, for the phone's white clock),
    // and `dayGlow…` how much of the block's light falls on the card or the page under it.
    /** It is a Saturday. */
    val daySaturday: Color,
    /** It is a Sunday. */
    val daySunday: Color,
    /** It is a special service. */
    val daySpecial: Color,
    /** It belongs to Oasis Kids. */
    val ministryKids: Color,
    /** It belongs to all of Jóvenes (a group has its own colour, `JovenesTone`). */
    val ministryJovenes: Color,
    val dayFillSaturday: Color = rgb(255, 136, 104),
    val dayFillSunday: Color = rgb(88, 140, 255),
    val dayFillSpecial: Color = rgb(238, 150, 255),
    /** The same kind of block for a Jóvenes meeting. */
    val dayFillJovenes: Color = rgb(255, 214, 56),
    /** And for an Oasis Kids Sunday: mint. */
    val dayFillKids: Color = rgb(73, 209, 188),
    val dayFarSaturday: Color,
    val dayFarSunday: Color,
    val dayFarSpecial: Color,
    val dayShadeSaturday: Color,
    val dayShadeSunday: Color,
    val dayShadeSpecial: Color,
    val dayGlowSaturday: Float,
    val dayGlowSunday: Float,
    val dayGlowSpecial: Float,
    /** Words on a block: 5.1:1 or more on every part of it. */
    val onDay: Color = rgb(1, 6, 24),
    /** The key as a block: rose behind, [onKey] on it (9:1), the same in both themes like a day's. */
    val keyFill: Color = rgb(241, 158, 196),
    val onKey: Color = rgb(40, 12, 30),
    /** A song's tempo. */
    val tempo: Color,
    /** The team by section: who sings, who plays, who is in the booth. */
    val voces: Color,
    val banda: Color,
    val cabina: Color,
)


val DarkColors = BackstageColors(
    base = rgb(9, 11, 15),
    card = rgb(20, 24, 31),
    raised = rgb(30, 35, 44),
    sheet = rgb(14, 17, 22),
    ink = rgb(236, 240, 245),
    inkMuted = rgb(204, 211, 221),
    inkDim = rgb(160, 169, 183),
    accent = rgb(0, 191, 255),
    brand = rgb(0, 191, 255),
    onBrand = rgb(1, 6, 24),
    brandEdge = rgb(0, 191, 255),
    warning = rgb(248, 176, 10),
    info = rgb(150, 160, 255),
    positive = rgb(55, 245, 138),
    negative = rgb(255, 104, 126),
    key = rgb(241, 158, 196),
    chord = rgb(150, 216, 255),
    availability = rgb(249, 115, 22),
    availabilityInk = rgb(249, 115, 22),
    availabilityInkOnFill = rgb(249, 115, 22),
    sheetTitle = rgb(204, 211, 221).copy(alpha = 0.74f),
    skeleton = rgb(236, 240, 245).copy(alpha = 0.10f),
    skeletonLight = rgb(236, 240, 245).copy(alpha = 0.10f),
    isDark = true,
    daySaturday = rgb(255, 136, 104),
    daySunday = rgb(88, 140, 255),
    daySpecial = rgb(238, 150, 255),
    ministryKids = rgb(73, 209, 188),
    ministryJovenes = rgb(255, 214, 56),
    dayFarSaturday = rgb(232, 102, 70),
    dayFarSunday = rgb(74, 122, 240),
    dayFarSpecial = rgb(214, 120, 236),
    dayShadeSaturday = rgb(161, 50, 17),
    dayShadeSunday = rgb(27, 77, 206),
    dayShadeSpecial = rgb(142, 41, 161),
    dayGlowSaturday = 0.30f,
    dayGlowSunday = 0.32f,
    dayGlowSpecial = 0.26f,
    tempo = rgb(199, 222, 120),
    voces = rgb(190, 176, 255),
    banda = rgb(134, 220, 204),
    cabina = rgb(227, 193, 138),
)

val LightColors = BackstageColors(
    base = rgb(245, 246, 248),
    card = Color.White,
    raised = Color.White,
    sheet = rgb(250, 251, 252),
    ink = rgb(17, 21, 28),
    inkMuted = rgb(45, 54, 68),
    inkDim = rgb(82, 92, 108),
    accent = rgb(0, 60, 112),
    brand = rgb(0, 191, 255),
    onBrand = rgb(1, 6, 24),
    brandEdge = rgb(0, 110, 170),
    warning = rgb(116, 54, 0),
    info = rgb(62, 58, 168),
    positive = rgb(10, 98, 60),
    negative = rgb(172, 10, 66),
    key = rgb(170, 52, 116),
    chord = rgb(0, 110, 170),
    availability = rgb(234, 88, 12),
    availabilityInk = rgb(194, 65, 12),
    availabilityInkOnFill = rgb(154, 52, 18),
    sheetTitle = rgb(45, 54, 68).copy(alpha = 0.78f),
    skeleton = rgb(17, 21, 28).copy(alpha = 0.10f),
    skeletonLight = Color.White.copy(alpha = 0.55f),
    isDark = false,
    daySaturday = rgb(182, 58, 8),
    daySunday = rgb(29, 85, 227),
    daySpecial = rgb(151, 41, 177),
    ministryKids = rgb(6, 107, 121),
    ministryJovenes = rgb(116, 92, 0),
    dayFarSaturday = rgb(244, 116, 84),
    dayFarSunday = rgb(76, 126, 246),
    dayFarSpecial = rgb(224, 132, 244),
    dayShadeSaturday = rgb(255, 136, 104),
    dayShadeSunday = rgb(88, 140, 255),
    dayShadeSpecial = rgb(238, 150, 255),
    dayGlowSaturday = 0.30f,
    dayGlowSunday = 0.26f,
    dayGlowSpecial = 0.30f,
    tempo = rgb(82, 100, 8),
    voces = rgb(104, 72, 195),
    banda = rgb(0, 109, 89),
    cabina = rgb(126, 85, 23),
)

val LocalBackstageColors = staticCompositionLocalOf { DarkColors }

/** The palette in effect: `BS.ink`, `BS.accent`… as on the iPhone. */
val BS: BackstageColors
    @Composable get() = LocalBackstageColors.current

val PanelRadius = 16.dp

/** The three faces the app ships (OFL), the same files as the iPhone. */
object BackstageFonts {
    val display = FontFamily(Font(R.font.advent_pro_semibold))
    val body = FontFamily(Font(R.font.urbanist_regular))
    val bodySemibold = FontFamily(Font(R.font.urbanist_semibold))
    val bodyExtrabold = FontFamily(Font(R.font.urbanist_extrabold))
    val label = FontFamily(Font(R.font.jura_semibold))
}

enum class BodyWeight { Regular, Semibold, Extrabold }

/** Advent Pro: titles and the big numbers. */
fun bsDisplay(size: Int, tracking: TextUnit = TextUnit.Unspecified) =
    TextStyle(fontFamily = BackstageFonts.display, fontSize = size.sp, letterSpacing = tracking, lineHeight = (size * 1.08).sp)

/** Urbanist: everything people read. */
fun bsBody(size: Int, weight: BodyWeight = BodyWeight.Regular) = TextStyle(
    fontFamily = when (weight) {
        BodyWeight.Regular -> BackstageFonts.body
        BodyWeight.Semibold -> BackstageFonts.bodySemibold
        BodyWeight.Extrabold -> BackstageFonts.bodyExtrabold
    },
    fontSize = size.sp,
    lineHeight = (size * 1.3).sp,
)

/** Jura in capitals: the small labels. `tracking` in em (0.22 is the sheet titles' spacing). */
fun bsLabel(size: Int, tracking: Float = 0.08f) =
    TextStyle(fontFamily = BackstageFonts.label, fontSize = size.sp, letterSpacing = tracking.em, lineHeight = (size * 1.25).sp)

/** The day's colour for the few words and dots that name it: coral the Saturday, blue the Sunday, orchid a special service. */
@Composable
fun toneColor(kind: ServiceKind?): Color = when (kind) {
    ServiceKind.Sunday -> BS.daySunday
    ServiceKind.Saturday -> BS.daySaturday
    // A kind this build does not know is drawn like a special service (Fable review 2026-12-23).
    ServiceKind.Special, ServiceKind.Unknown -> BS.daySpecial
    null -> BS.ink.copy(alpha = 0f)
}

/** The day's solid block (a date leaf's head, a service's band); its words are [BackstageColors.onDay]. */
@Composable
fun toneFill(kind: ServiceKind): Color = when (kind) {
    ServiceKind.Sunday -> BS.dayFillSunday
    ServiceKind.Saturday -> BS.dayFillSaturday
    ServiceKind.Special, ServiceKind.Unknown -> BS.dayFillSpecial
}

/** The block at the end its light reaches least. */
@Composable
fun toneFar(kind: ServiceKind): Color = when (kind) {
    ServiceKind.Sunday -> BS.dayFarSunday
    ServiceKind.Saturday -> BS.dayFarSaturday
    ServiceKind.Special, ServiceKind.Unknown -> BS.dayFarSpecial
}

/** The block under the status bar on a service's own page. */
@Composable
fun toneShade(kind: ServiceKind): Color = when (kind) {
    ServiceKind.Sunday -> BS.dayShadeSunday
    ServiceKind.Saturday -> BS.dayShadeSaturday
    ServiceKind.Special, ServiceKind.Unknown -> BS.dayShadeSpecial
}

/** The light the block throws on what is around it: its colour with its strength in it. */
@Composable
fun toneGlow(kind: ServiceKind): Color = when (kind) {
    ServiceKind.Sunday -> BS.dayFillSunday.copy(alpha = BS.dayGlowSunday)
    ServiceKind.Saturday -> BS.dayFillSaturday.copy(alpha = BS.dayGlowSaturday)
    ServiceKind.Special, ServiceKind.Unknown -> BS.dayFillSpecial.copy(alpha = BS.dayGlowSpecial)
}

/** The block from side to side: lit from the number's side, weakest at the far end. */
@Composable
fun toneAcross(kind: ServiceKind): Brush = Brush.horizontalGradient(0.25f to toneFill(kind), 1f to toneFar(kind))

/** [toneAcross] going from the colour it had to this day's (Inicio, from Saturday to Sunday): the same block, never two. */
@Composable
fun toneAcrossSettling(kind: ServiceKind): Brush =
    Brush.horizontalGradient(0.25f to settling(toneFill(kind)), 1f to settling(toneFar(kind)))

@Composable
fun toneWash(kind: ServiceKind): Color =
    toneColor(kind).copy(alpha = if (kind == ServiceKind.Special || kind == ServiceKind.Unknown) 0.16f else 0.14f)

/**
 * Material's own roles in the app's colours, so what the system's components draw by themselves (a menu, a dialog, a date
 * picker, a text field, a pull to refresh) looks like the rest. Material fills with `primary` AND writes with it, so here it
 * is the [BackstageColors.accent] made for words; what should be the brand's cyan (`BrandButton`, `BrandSwitch`, the day
 * picked in a calendar) says so itself.
 */
private fun materialColors(c: BackstageColors): ColorScheme {
    fun wash(tone: Color, alpha: Float) = tone.copy(alpha = alpha).compositeOver(c.raised)
    val onTone = if (c.isDark) c.onBrand else Color.White
    return (if (c.isDark) darkColorScheme() else lightColorScheme()).copy(
        primary = c.accent,
        onPrimary = onTone,
        primaryContainer = c.brand,
        onPrimaryContainer = c.onBrand,
        inversePrimary = (if (c.isDark) LightColors else DarkColors).accent,
        secondary = c.inkMuted,
        onSecondary = c.base,
        secondaryContainer = wash(c.accent, 0.14f),
        onSecondaryContainer = c.ink,
        tertiary = c.info,
        onTertiary = onTone,
        tertiaryContainer = wash(c.info, 0.14f),
        onTertiaryContainer = c.ink,
        error = c.negative,
        onError = onTone,
        errorContainer = wash(c.negative, 0.14f),
        onErrorContainer = c.ink,
        background = c.base,
        onBackground = c.ink,
        surface = c.base,
        onSurface = c.ink,
        surfaceVariant = wash(c.ink, 0.08f),
        onSurfaceVariant = c.inkMuted,
        surfaceDim = c.base,
        surfaceBright = c.raised,
        surfaceContainerLowest = c.base,
        surfaceContainerLow = c.sheet,
        surfaceContainer = c.raised,
        surfaceContainerHigh = c.raised,
        surfaceContainerHighest = wash(c.ink, 0.08f),
        // What Material mixes into a surface it lifts: the app lifts with [BackstageColors.raised] and never tints.
        surfaceTint = c.raised,
        inverseSurface = c.ink,
        inverseOnSurface = c.base,
        outline = wash(c.ink, 0.45f),
        outlineVariant = wash(c.ink, 0.14f),
        scrim = Color.Black,
    )
}

/** The words Material writes by itself (a date picker's days, a menu's rows) in the app's own letters. */
private val MaterialWords: Typography = Typography().run {
    fun TextStyle.inBody() = copy(fontFamily = BackstageFonts.body)
    fun TextStyle.inDisplay() = copy(fontFamily = BackstageFonts.display)
    copy(
        displayLarge = displayLarge.inDisplay(),
        displayMedium = displayMedium.inDisplay(),
        displaySmall = displaySmall.inDisplay(),
        headlineLarge = headlineLarge.inDisplay(),
        headlineMedium = headlineMedium.inDisplay(),
        headlineSmall = headlineSmall.inDisplay(),
        titleLarge = titleLarge.inBody(),
        titleMedium = titleMedium.inBody(),
        titleSmall = titleSmall.inBody(),
        bodyLarge = bodyLarge.inBody(),
        bodyMedium = bodyMedium.inBody(),
        bodySmall = bodySmall.inBody(),
        labelLarge = labelLarge.inBody(),
        labelMedium = labelMedium.inBody(),
        labelSmall = labelSmall.inBody(),
    )
}

@Composable
fun BackstageTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors = if (dark) DarkColors else LightColors
    val scheme = remember(colors) { materialColors(colors) }
    // Selected text on the brand's light, the same in both themes; its handles in the accent, which a light page shows.
    val selection = remember(colors) { TextSelectionColors(handleColor = colors.accent, backgroundColor = colors.brand.copy(alpha = 0.30f)) }
    CompositionLocalProvider(LocalBackstageColors provides colors) {
        MaterialTheme(colorScheme = scheme, typography = MaterialWords) {
            // Inside: `MaterialTheme` puts its ripple and its own selection there itself.
            CompositionLocalProvider(LocalIndication provides PressIndication, LocalTextSelectionColors provides selection, content = content)
        }
    }
}
