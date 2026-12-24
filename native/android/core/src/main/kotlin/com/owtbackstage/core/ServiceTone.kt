package com.owtbackstage.core

/**
 * The key a song's page opens in when it is opened from a setlist: the service's, not the catalogue's (the web's
 * `SongSheet` handing `ChordChart` its `defaultKey`). Keys are compared by pitch, so `Db` and `C#` are the same one.
 */
object ServiceTone {
    /** Which chart shows first and how many semitones up it is moved. */
    data class Opening(val chart: Int = 0, val semitones: Int = 0)

    /**
     * A chart already written in [serviceKey] opens as it is; else the first one whose chords can move is moved to it.
     * A song with only plain-text charts opens as written, because its chords cannot be moved. A chart with no key of
     * its own is in [songKey], as the page shows it.
     */
    fun opening(charts: List<SongChart>, songKey: String?, serviceKey: String?): Opening {
        val target = serviceKey?.let(Transpose::rootIndex) ?: return Opening()
        fun root(chart: SongChart): Int? = (chart.key ?: songKey)?.let(Transpose::rootIndex)
        val written = charts.indexOfFirst { root(it) == target }
        if (written >= 0) return Opening(written)
        val movable = charts.indexOfFirst { it.chordPro && root(it) != null }
        if (movable < 0) return Opening()
        val from = root(charts[movable]) ?: return Opening()
        return Opening(movable, ((target - from) % 12 + 12) % 12)
    }

    /** The song's own key, for «orig. A» beside the service's; null when they are the same key or one is missing. */
    fun original(serviceKey: String?, songKey: String?): String? {
        if (serviceKey == null || songKey == null || serviceKey == songKey) return null
        val service = Transpose.rootIndex(serviceKey)
        // `Am` beside `A` is still worth saying; `Db` beside `C#` is not.
        val sameSuffix = suffix(serviceKey) == suffix(songKey)
        return if (service != null && service == Transpose.rootIndex(songKey) && sameSuffix) null else songKey
    }

    private fun suffix(key: String): String = key.drop(1).trimStart('b', '#').trim()

    /** The key the rehearsal mixes are chosen by: the service's when a mix sounds in it, else the song's, as from the Biblioteca. */
    fun mixKey(mixes: List<SongMix>, serviceKey: String?, songKey: String?): String? {
        val selection = Mixes.forKey(mixes, serviceKey)
        return if (selection.tone != null && selection.exact) serviceKey else songKey
    }
}
