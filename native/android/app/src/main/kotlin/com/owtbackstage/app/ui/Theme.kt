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
 * light value and follows the phone's setting, so both apps read as the same product.
 */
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
)

private fun rgb(r: Int, g: Int, b: Int) = Color(r, g, b)

val DarkColors = BackstageColors(
    base = rgb(1, 11, 23),
    card = rgb(10, 25, 41),
    raised = rgb(13, 34, 52),
    sheet = rgb(6, 18, 32),
    ink = rgb(215, 231, 246),
    inkMuted = rgb(200, 216, 235),
    inkDim = rgb(127, 148, 168),
    accent = rgb(0, 191, 255),
    brand = rgb(0, 191, 255),
    onBrand = rgb(1, 6, 24),
    brandEdge = rgb(0, 191, 255),
    warning = rgb(245, 158, 11),
    info = rgb(167, 139, 250),
    positive = rgb(55, 245, 138),
    negative = rgb(248, 113, 113),
    key = rgb(227, 155, 198),
    chord = rgb(0, 191, 255),
    availability = rgb(249, 115, 22),
    availabilityInk = rgb(249, 115, 22),
    availabilityInkOnFill = rgb(249, 115, 22),
    sheetTitle = rgb(200, 216, 235).copy(alpha = 0.5f),
    skeleton = rgb(0, 53, 114).copy(alpha = 0.35f),
    skeletonLight = rgb(0, 191, 255).copy(alpha = 0.14f),
    isDark = true,
)

val LightColors = BackstageColors(
    base = rgb(245, 247, 250),
    card = Color.White,
    raised = Color.White,
    sheet = rgb(251, 252, 254),
    ink = rgb(10, 25, 41),
    inkMuted = rgb(31, 50, 71),
    inkDim = rgb(74, 92, 114),
    accent = rgb(0, 53, 114),
    brand = rgb(0, 191, 255),
    onBrand = rgb(1, 6, 24),
    brandEdge = rgb(0, 110, 170),
    warning = rgb(120, 53, 15),
    info = rgb(76, 29, 149),
    positive = rgb(15, 107, 52),
    negative = rgb(161, 27, 27),
    key = rgb(163, 63, 117),
    chord = rgb(0, 110, 170),
    availability = rgb(234, 88, 12),
    availabilityInk = rgb(194, 65, 12),
    availabilityInkOnFill = rgb(154, 52, 18),
    sheetTitle = rgb(31, 50, 71).copy(alpha = 0.7f),
    skeleton = rgb(0, 31, 63).copy(alpha = 0.10f),
    skeletonLight = rgb(0, 53, 114).copy(alpha = 0.18f),
    isDark = false,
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

/** The day's colour: Sunday accent, Saturday warning, special info (ServiceTone). */
@Composable
fun toneColor(kind: ServiceKind?): Color = when (kind) {
    ServiceKind.Sunday -> BS.accent
    ServiceKind.Saturday -> BS.warning
    // A kind this build does not know is drawn like a special service (Fable review 2026-12-23).
    ServiceKind.Special, ServiceKind.Unknown -> BS.info
    null -> BS.ink.copy(alpha = 0f)
}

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
