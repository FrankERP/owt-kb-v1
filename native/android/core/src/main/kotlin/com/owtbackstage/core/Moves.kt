package com.owtbackstage.core

import kotlin.math.floor

/**
 * The arithmetic of the movements the screens draw, kept here so it is tested without Android. Its times live in
 * `ui/Motion.kt`; every function ends at «simply there», so nothing it answers can leave a page half drawn.
 */
object Moves {
    /** Past this many cards the rest come in together: a page that takes longer than half a second feels slow. */
    const val ARRIVING = 6

    /** A list longer than this changes at once, and only what is on screen is built. A search or a filter mostly leaves fewer. */
    const val SLIDING = 40

    /** How far card [index] is on its own way in, 0 to 1, [millis] after its page had it: each starts [step] after the last and takes [each]. */
    fun arrived(millis: Float, index: Int, step: Int, each: Int): Float =
        ((millis - index.coerceIn(0, ARRIVING) * step) / each).coerceIn(0f, 1f)

    /** When the last card is in its place. */
    fun arriving(step: Int, each: Int): Int = ARRIVING * step + each

    fun slides(rows: Int): Boolean = rows <= SLIDING

    /** How much of something [height] tall is already under the bar, 0 to 1, once its page scrolled [past] its top edge. */
    fun under(past: Float, height: Float): Float = if (height <= 0f) 0f else (past / height).coerceIn(0f, 1f)

    /** How bright the light around a card is [at] a point of its pass: in and out in its first and last tenth, dark at both ends. */
    fun lit(at: Float): Float = (minOf(at, 1f - at) / EDGE).coerceIn(0f, 1f)

    /**
     * The light around a card as the stops of a sweep, place to strength, [turn] turns on from where it starts: the web's
     * `conic-gradient(transparent 0 78%, light 92%, transparent)`. The stops move instead of the drawing, which would take
     * the card's corners with it. Always in order, from 0 to 1.
     */
    fun beam(turn: Float): List<Pair<Float, Float>> {
        fun around(place: Float) = place - floor(place)
        fun strength(place: Float) = when {
            place <= DARK -> 0f
            place <= PEAK -> (place - DARK) / (PEAK - DARK)
            else -> (1f - place) / (1f - PEAK)
        }
        return (listOf(0f, DARK, PEAK).map { around(it + turn) } + 0f + 1f).distinct().sorted().map { it to strength(around(it - turn)) }
    }

    private const val EDGE = 0.1f
    private const val DARK = 0.78f
    private const val PEAK = 0.92f
}
