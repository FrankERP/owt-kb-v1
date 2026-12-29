package com.owtbackstage.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import com.owtbackstage.core.JovenesAudience
import com.owtbackstage.core.JovenesCopy
import com.owtbackstage.core.JovenesMeeting

// A Jóvenes group's colour (the iPhone's `JovenesTone`, JovenesViews.swift), shared by a member's meeting cards and the
// three planners, so a group wears the same hue everywhere. A colour is identity only (rail, date leaf band, chip dots),
// never a state.

/** brand.css' `--group-*` hues: the dark value in dark, the light one in light. */
internal object JovenesTone {
    private val groups: Map<String, Pair<Color, Color>> = mapOf(
        "otro-nivel" to (Color(106, 168, 255) to Color(29, 95, 191)),
        "invencibles" to (Color(177, 140, 255) to Color(109, 63, 209)),
        "emprendedores" to (Color(45, 212, 191) to Color(8, 105, 96)),
        "adrenalin" to (Color(255, 138, 76) to Color(168, 62, 10)),
        "guerreras" to (Color(244, 114, 182) to Color(185, 28, 105)),
    )

    /** The whole ministry in the accent, a known group in its hue, anything else neutral. */
    @Composable
    fun color(key: String): Color {
        if (key == "ministry") return BS.accent
        val pair = groups[key] ?: return BS.inkDim
        return if (BS.isDark) pair.first else pair.second
    }

    /**
     * The same as a BLOCK (a date leaf's head, the light on its card): yellow for all of Jóvenes, a group's lively hue,
     * the same in both themes, always with [BackstageColors.onDay] on it. Null for a key this build does not know.
     */
    @Composable
    fun fill(key: String): Color? = if (key == "ministry") BS.dayFillJovenes else groups[key]?.first

    @Composable
    fun leadFill(meeting: JovenesMeeting): Color? = fill(meeting.audience.firstOrNull()?.key ?: "none")

    /** The meeting's leading colour (the date leaf's band): its first audience's. */
    @Composable
    fun lead(meeting: JovenesMeeting): Color = color(meeting.audience.firstOrNull()?.key ?: "none")
}

/** The planners' name for the same table (JovenesPlannerScreens.kt, JovenesClassesScreens.kt). */
internal typealias PlannerTone = JovenesTone

/** A member's meeting card: the card's surface with the light of its leaf in the corner, weaker on [muted] (a meeting held). No rail. */
@Composable
internal fun Modifier.jovenesCard(meeting: JovenesMeeting, muted: Boolean = false): Modifier =
    litSurface(JovenesTone.leadFill(meeting), if (muted) 0.5f else 1f)

/** A planner's date leaf for the group [key]: the same solid head as a member's card. */
@Composable
internal fun PlannerLeaf(date: String, key: String) {
    val fill = JovenesTone.fill(key)
    if (fill != null) SolidLeaf(date, fill) else ToneLeaf(date, JovenesTone.color(key))
}

/** The light a planner's card has in its corner: its first group's block, or its quiet colour when the group is not known. */
@Composable
internal fun plannerLight(key: String?): List<Color> = key?.let { listOf(JovenesTone.fill(it) ?: JovenesTone.color(it)) }.orEmpty()

/** A meeting's date leaf: the head a solid block in its first audience's colour; a group this build does not know, the quiet leaf. */
@Composable
internal fun MeetingLeaf(meeting: JovenesMeeting) {
    val fill = JovenesTone.leadFill(meeting)
    if (fill != null) SolidLeaf(meeting.date, fill) else ToneLeaf(meeting.date, JovenesTone.lead(meeting))
}

/** Who a meeting is for, one chip each: a dot in its colour, the monogram beside the name («ON · Otro Nivel», ADR-0086). */
@Composable
internal fun AudienceChip(audience: JovenesAudience) {
    PlannerChip(JovenesCopy.audience(audience), JovenesTone.color(audience.key))
}
