package com.owtbackstage.core

/** The sizes «A−» and «A+» step through on a song's page, over the phone's own text size (the same on the three apps). */
object SongTextScale {
    const val DEFAULT = 1f
    val steps = listOf(0.9f, 1f, 1.15f, 1.3f, 1.5f, 1.75f)

    /** The next size up, or null at the largest («A+» is then off). */
    fun larger(than: Float): Float? = steps.firstOrNull { it > than + TOLERANCE }

    /** The next size down, or null at the smallest. */
    fun smaller(than: Float): Float? = steps.lastOrNull { it < than - TOLERANCE }

    /** What was kept, if it is one of the steps; anything else is the normal size. */
    fun parse(kept: String?): Float {
        val value = kept?.toFloatOrNull() ?: return DEFAULT
        return steps.firstOrNull { kotlin.math.abs(it - value) < TOLERANCE } ?: DEFAULT
    }

    private const val TOLERANCE = 0.001f
}

/** How this phone reads songs: the letter size and whether the chords show. The phone's, so it outlives a sign-out. */
class SongReading(private val store: KeyValueStore) {
    var textScale: Float
        get() = SongTextScale.parse(store[SCALE])
        set(value) { store[SCALE] = value.toString() }

    var showChords: Boolean
        get() = store[CHORDS] != "0"
        set(value) { store[CHORDS] = if (value) "1" else "0" }

    private companion object {
        const val SCALE = "song.textScale"
        const val CHORDS = "song.showChords"
    }
}
