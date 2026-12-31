package com.owtbackstage.core

import kotlin.math.abs

// Changing songs inside the set they were opened from, by the finger, by the bar's arrows or by «Sigue» (ADR-0113). The
// numbers are the iPhone's (`SongTurnMath`) and the web's (`songTurn.ts`): one hand knows the three. In dp, and dp a second.

object SongTurns {
    /** Between two songs while they pass. */
    const val GAP = 16f

    /** This much of the page, and never more than a hand's drag on a tablet. */
    private const val SHARE = 1f / 3f
    private const val FARTHEST = 200f

    /** A flick lands however short it was, and one the other way takes it back. */
    private const val FLICK = 500f

    /** Where there is no other song the page gives this much of the finger, up to [MOST]. */
    private const val GIVE = 0.3f
    private const val MOST = 56f

    /** With the phone's animations off nothing follows the finger, so it has to be this clear. */
    private const val CLEAR = 60f

    /** The neighbour a drag asks for: 1 the next song (the finger goes left), -1 the one before. */
    fun side(travel: Float): Int = if (travel < 0) 1 else -1

    fun lands(travel: Float, velocity: Float, width: Float): Boolean {
        if (travel == 0f || width <= 0f) return false
        val along = if (travel < 0) -velocity else velocity
        if (along <= -FLICK) return false
        return along >= FLICK || abs(travel) >= minOf(width * SHARE, FARTHEST)
    }

    fun isClear(travel: Float): Boolean = abs(travel) >= CLEAR

    fun resisted(travel: Float): Float = (travel * GIVE).coerceIn(-MOST, MOST)
}

/** Where a song stands among the ones of its set that open, and the ones beside it. */
data class SetSteps(val index: Int, val total: Int, val before: SongSeed?, val after: SongSeed?) {
    fun beside(side: Int): SongSeed? = if (side > 0) after else before
}

/** Null for a song from the Biblioteca or a past day's, and for a set of one: there is nowhere to go. */
val SongSeed.steps: SetSteps?
    get() {
        val at = place.takeIf { it >= 0 } ?: return null
        val open = set.indices.filter { !set[it].slug.isNullOrEmpty() }
        if (open.size < 2) return null
        return SetSteps(open.indexOf(at), open.size, neighbour(-1), neighbour(1))
    }
