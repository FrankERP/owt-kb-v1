package com.owtbackstage.core

import kotlinx.serialization.Serializable

// Atril: the song on a music stand (ADR-0102, the web's app/utils/stage.ts). What opens, what comes next and where a
// page starts, apart from Compose so a test can hold them.

/** The songs on the stand, in their order, and the one it shows. */
@Serializable
data class Stage(val songs: List<AppSong>, val index: Int = 0)

/** Two keys as the same place in a set: both missing, or one key under any of its names. */
private fun keysAgree(a: String?, b: String?): Boolean =
    if (a.isNullOrBlank() || b.isNullOrBlank()) a.isNullOrBlank() && b.isNullOrBlank() else Transpose.same(a, b)

/**
 * Where this song stands in the set it was opened from, or -1: the row that was tapped, checked by the song AND its key.
 * The same song opened from the Biblioteca (no key), or in another key, is not this set's.
 */
val SongSeed.place: Int
    get() = setIndex?.takeIf { set.getOrNull(it)?.let(::isThis) == true } ?: set.indexOfFirst(::isThis)

private fun SongSeed.isThis(song: AppSong): Boolean = song.slug == slug && keysAgree(song.key, serviceKey)

/**
 * The set's song beside this one, in its key: 1 the next, -1 the one before. One that left the Biblioteca has no page and is
 * passed over. Null at either end and with no set.
 */
fun SongSeed.neighbour(side: Int): SongSeed? {
    var at = place.takeIf { it >= 0 } ?: return null
    while (true) {
        at += side
        val song = set.getOrNull(at) ?: return null
        SongSeed.of(song, set, at)?.let { return it }
    }
}

/** «Sigue»: the set's next song. */
val SongSeed.following: SongSeed? get() = neighbour(1)

/** What «Atril» opens from a song's page: its whole set, standing on it, or the song alone. */
fun SongSeed.stage(): Stage {
    val at = place
    if (at >= 0) return Stage(set, at)
    return Stage(listOf(AppSong(slug = slug, title = title, author = byline, key = serviceKey, songKey = key, bpm = bpm, timeSig = timeSig, cover = cover, coverLarge = coverLarge)))
}

/** One line of the song as it was laid out, in pixels from the song's top. */
data class StageLine(
    val top: Int,
    val bottom: Int,
    /** «Coro»: never left alone at the foot of a page. */
    val heading: Boolean = false,
)

/** Atril's pages: where each starts for a screen [height] tall, standing at a given offset. */
object StagePages {
    /** Rounding: a line a pixel under the edge was read. */
    private const val SLACK = 2

    /**
     * The next page starts at the first line that did not fit whole, so no line is ever cut in two or skipped. Null when
     * the song's last line is already on screen: the next step is the next song.
     */
    fun next(lines: List<StageLine>, top: Int, height: Int): Int? {
        if (height <= 0) return null
        val foot = top + height
        val cut = lines.indexOfFirst { it.bottom > foot + SLACK }
        if (cut < 0) return null
        var start = cut
        while (start > 0 && lines[start - 1].heading && lines[start - 1].top > top + SLACK) start -= 1
        // A line taller than the screen has no whole page to start on: move by the screen.
        return if (lines[start].top <= top + SLACK) foot else lines[start].top
    }

    /** Where the page before starts; null at the top, where back means the song before. */
    fun previous(lines: List<StageLine>, top: Int, height: Int): Int? {
        if (top <= SLACK) return null
        val from = top - height
        if (from <= 0) return 0
        val first = lines.firstOrNull { it.top >= from - SLACK }
        return if (first != null && first.top < top - SLACK) first.top else from
    }

    /** The line the page at [top] starts on; 0 at the song's top, whatever stands above its first line. */
    fun lineAt(lines: List<StageLine>, top: Int): Int {
        if (top <= SLACK) return 0
        val from = lines.indexOfFirst { it.bottom > top + SLACK }
        return if (from < 0) maxOf(0, lines.size - 1) else from
    }

    /** Where that line starts now: after a change of letter size or a turn of the screen the page opens on the same words. */
    fun topOf(lines: List<StageLine>, line: Int): Int = if (line <= 0) 0 else lines.getOrNull(line)?.top ?: lines.lastOrNull()?.top ?: 0

    /** Where the song's last page starts, turning from its top: the song before opens there when it is reached backwards. */
    fun last(lines: List<StageLine>, height: Int): Int {
        var top = 0
        while (true) top = next(lines, top, height) ?: return top
    }
}
