package com.owtbackstage.core

/** The letter sizes «A−» and «A+» step through, over the phone's own text size. */
open class TextScale(val steps: List<Float>, private val normal: Float) {
    /** The next size up, or null at the largest («A+» is then off). */
    fun larger(than: Float): Float? = steps.firstOrNull { it > than + TOLERANCE }

    /** The next size down, or null at the smallest. */
    fun smaller(than: Float): Float? = steps.lastOrNull { it < than - TOLERANCE }

    /** What was kept, if it is one of the steps; anything else is the normal size. */
    fun parse(kept: String?): Float {
        val value = kept?.toFloatOrNull() ?: return normal
        return steps.firstOrNull { kotlin.math.abs(it - value) < TOLERANCE } ?: normal
    }

    private companion object {
        const val TOLERANCE = 0.001f
    }
}

/** A song's page (the same steps on the three apps). */
object SongTextScale : TextScale(listOf(0.9f, 1f, 1.15f, 1.3f, 1.5f, 1.75f), 1f) {
    const val DEFAULT = 1f
}

/** Atril: a stand is read from farther than a phone in the hand, so the page's sizes and two more. */
object StageTextScale : TextScale(SongTextScale.steps.drop(1) + listOf(2.1f, 2.5f), 1.3f) {
    private const val WIDE = 1.75f

    /** The size until the person picks one: a window from 600 dp wide has room for larger letters, and stands farther away. */
    fun opening(width: Float): Float = if (width >= 600f) WIDE else parse(null)
}

/** How this phone reads songs: the letter size (on a song's page and in Atril) and whether the chords show. The phone's, so it outlives a sign-out. */
class SongReading(private val store: KeyValueStore) {
    var textScale: Float
        get() = SongTextScale.parse(store[SCALE])
        set(value) { store[SCALE] = value.toString() }

    var showChords: Boolean
        get() = store[CHORDS] != "0"
        set(value) { store[CHORDS] = if (value) "1" else "0" }

    /** Atril's size, once the person picked one ([StageTextScale.opening] until then). */
    var stageScale: Float?
        get() = store[STAGE]?.let(StageTextScale::parse)
        set(value) { store[STAGE] = value?.toString() }

    /** Atril opens: true the first [HINTS] times on this phone, when it says where to tap. */
    fun stageOpens(): Boolean {
        val seen = store[OPENS]?.toIntOrNull() ?: 0
        if (seen >= HINTS) return false
        store[OPENS] = "${seen + 1}"
        return true
    }

    private companion object {
        const val SCALE = "song.textScale"
        const val STAGE = "stage.textScale"
        const val CHORDS = "song.showChords"
        const val OPENS = "stage.opens"
        const val HINTS = 2
    }
}
