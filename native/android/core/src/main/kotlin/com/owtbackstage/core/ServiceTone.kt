package com.owtbackstage.core

import kotlinx.serialization.Serializable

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

    /** How far a chart is moved to be back where ↺ takes it: the service's key, or the written one outside of a service. */
    fun home(written: String?, serviceKey: String?): Int {
        val from = written?.let(Transpose::rootIndex) ?: return 0
        val to = serviceKey?.let(Transpose::rootIndex) ?: return 0
        return (to - from).mod(12)
    }

    /** The key a chart is heard in, moved as [opening] says: a chart in plain text cannot move and sounds as written. Null with no chart or no key. */
    fun sounding(charts: List<SongChart>, songKey: String?, opening: Opening): String? {
        val chart = charts.getOrNull(opening.chart) ?: return null
        val written = (chart.key ?: songKey)?.takeIf(String::isNotBlank) ?: return null
        return if (chart.chordPro) Transpose.key(written, opening.semitones) else written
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

/**
 * The chart and the key a person picked on each song, for as long as the app stays open: its page and Atril read the same
 * one, so a key moved in one shows in the other (the iPhone's `SongKeyMemory`). Filed by the song AND the key it was opened
 * to be played in: in another service, or from the Biblioteca, the song opens in its own.
 */
@Serializable
data class SongPicks(private val picked: Map<String, Pick> = emptyMap()) {
    /** [written]: the chart's own key when it was picked. A chart edited since is another one, and the pick is let go. */
    @Serializable
    data class Pick(val chart: Int, val semitones: Int, val written: String? = null)

    /** What the song shows: the pick, or what it opens on ([ServiceTone.opening]). */
    fun shown(slug: String, serviceKey: String?, charts: List<SongChart>, songKey: String?): ServiceTone.Opening {
        val pick = picked[place(slug, serviceKey)]
        if (pick != null && pick.chart in charts.indices && written(charts[pick.chart], songKey) == pick.written) {
            return ServiceTone.Opening(pick.chart, pick.semitones)
        }
        return ServiceTone.opening(charts, songKey, serviceKey)
    }

    fun with(slug: String, serviceKey: String?, charts: List<SongChart>, songKey: String?, shown: ServiceTone.Opening): SongPicks {
        val chart = charts.getOrNull(shown.chart) ?: return this
        return SongPicks(picked + (place(slug, serviceKey) to Pick(shown.chart, shown.semitones, written(chart, songKey))))
    }

    private fun written(chart: SongChart, songKey: String?): String? = chart.key ?: songKey

    /** The service's key by its pitch, so `Db` and `C#` are one place. */
    private fun place(slug: String, serviceKey: String?): String =
        "$slug|${serviceKey?.takeIf(String::isNotBlank)?.let { Transpose.rootIndex(it) ?: it } ?: ""}"
}
