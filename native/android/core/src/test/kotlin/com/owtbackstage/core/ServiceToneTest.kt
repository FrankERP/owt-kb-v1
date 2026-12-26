package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The key a song opens in from a setlist: the web's `ChordChart` with a `defaultKey`, chart by chart. */
class ServiceToneTest {
    private fun chords(key: String?) = SongChart(key = key, content = "[G]Santo", chordPro = true)
    private fun plain(key: String?) = SongChart(key = key, content = "G   D", chordPro = false)
    private fun mix(key: String, tone: String?) = SongMix(key = key, label = key, family = "full", familyLabel = "Banda", tone = tone)

    @Test fun theBibliotecaOpensInTheOriginalKey() {
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(listOf(chords("A"), chords("G")), "A", null))
    }

    @Test fun aChartWrittenInTheServicesKeyOpensAsItIs() {
        assertEquals(ServiceTone.Opening(1, 0), ServiceTone.opening(listOf(chords("A"), chords("G")), "A", "G"))
        assertEquals(ServiceTone.Opening(1, 0), ServiceTone.opening(listOf(chords("A"), plain("G")), "A", "G"))
    }

    @Test fun theSamePitchSpelledAnotherWayIsTheSameKey() {
        assertEquals(ServiceTone.Opening(1, 0), ServiceTone.opening(listOf(chords("A"), chords("Db")), "A", "C#"))
        assertEquals(ServiceTone.Opening(1, 0), ServiceTone.opening(listOf(chords("A"), chords("A#")), "A", "Bb"))
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(listOf(chords("G#")), "G#", "Ab"))
    }

    @Test fun otherwiseTheFirstChartThatCanMoveIsMoved() {
        assertEquals(ServiceTone.Opening(0, 10), ServiceTone.opening(listOf(chords("A"), chords("D")), "A", "G"))
        assertEquals("G", Transpose.key("A", ServiceTone.opening(listOf(chords("A")), "A", "G").semitones))
        // Plain text cannot move, so the chart that can goes first even when it is listed later.
        assertEquals(ServiceTone.Opening(1, 3), ServiceTone.opening(listOf(plain("A"), chords("D")), "A", "F"))
        // A minor song keeps its quality.
        assertEquals("Am", Transpose.key("F#m", ServiceTone.opening(listOf(chords("F#m")), "F#m", "Am").semitones))
    }

    @Test fun theWayBackIsTheServicesKeyAndOutsideOfOneTheWrittenKey() {
        assertEquals(9, ServiceTone.home("G", "E"))
        assertEquals("E", Transpose.key("G", ServiceTone.home("G", "E")))
        assertEquals(0, ServiceTone.home("C#", "Db"))
        assertEquals(0, ServiceTone.home("G", null))
        assertEquals(0, ServiceTone.home(null, "E"))
    }

    @Test fun plainTextIsShownAsWritten() {
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(listOf(plain("A"), plain("D")), "A", "G"))
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(emptyList(), "A", "G"))
    }

    @Test fun aChartWithNoKeyIsInTheSongs() {
        assertEquals(ServiceTone.Opening(0, 10), ServiceTone.opening(listOf(chords(null)), "A", "G"))
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(listOf(chords(null)), null, "G"))
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(listOf(chords("?")), "?", "G"))
        assertEquals(ServiceTone.Opening(0, 0), ServiceTone.opening(listOf(chords("A")), "A", "?"))
    }

    @Test fun theOriginalIsSaidOnlyWhenItIsAnotherKey() {
        assertEquals("A", ServiceTone.original("G", "A"))
        assertNull(ServiceTone.original("G", "G"))
        assertNull("the same key, spelled another way", ServiceTone.original("C#", "Db"))
        assertEquals("Am", ServiceTone.original("A", "Am"))
        assertNull(ServiceTone.original(null, "A"))
        assertNull(ServiceTone.original("G", null))
        assertEquals("?", ServiceTone.original("G", "?"))
    }

    @Test fun theMixesFollowTheServiceOnlyWhenOneSoundsInItsKey() {
        val mixes = listOf(mix("a", "A"), mix("db", "Db"))
        assertEquals("C#", ServiceTone.mixKey(mixes, "C#", "A"))
        assertEquals("Db", Mixes.forKey(mixes, ServiceTone.mixKey(mixes, "C#", "A")).tone)
        assertEquals("no mix in G: as from the Biblioteca", "A", ServiceTone.mixKey(mixes, "G", "A"))
        assertEquals("A", ServiceTone.mixKey(mixes, null, "A"))
        assertEquals("A", ServiceTone.mixKey(listOf(mix("x", null)), "G", "A"))
    }

    /** What Atril's head says: the key of the chart on screen, not the service's when that chart cannot be moved to it. */
    @Test fun theKeyThatSoundsIsTheCharts() {
        fun sounding(charts: List<SongChart>, serviceKey: String?) =
            ServiceTone.sounding(charts, "A", ServiceTone.opening(charts, "A", serviceKey))
        assertEquals("G", sounding(listOf(chords("A")), "G"))
        assertEquals("A", sounding(listOf(plain("A")), "G"))
        assertEquals("G", sounding(listOf(plain("A"), plain("G")), "G"))
        assertEquals("a chart with no key of its own is in the song's", "A", sounding(listOf(plain(null)), "G"))
        assertNull(sounding(emptyList(), "G"))
    }

    @Test fun aPickIsKeptBySongAndServiceKey() {
        val charts = listOf(chords("A"), chords("D"))
        val moved = ServiceTone.Opening(1, 3)
        val picks = SongPicks().with("rio-claro", "Db", charts, "A", moved)
        assertEquals(moved, picks.shown("rio-claro", "C#", charts, "A"))
        // Another key, the Biblioteca or another song open as they always did.
        assertEquals(ServiceTone.Opening(0, 10), picks.shown("rio-claro", "G", charts, "A"))
        assertEquals(ServiceTone.Opening(0, 0), picks.shown("rio-claro", null, charts, "A"))
        assertEquals(ServiceTone.Opening(0, 4), picks.shown("casa-de-luz", "Db", charts, "A"))
        // The chart was edited to another key, or is gone: the same half steps would be another key.
        assertEquals(ServiceTone.Opening(0, 4), picks.shown("rio-claro", "Db", listOf(chords("A"), chords("E")), "A"))
        assertEquals(ServiceTone.Opening(0, 4), picks.shown("rio-claro", "Db", listOf(chords("A")), "A"))
        val saved = BackstageJson.encodeToString(SongPicks.serializer(), picks)
        assertEquals(picks, BackstageJson.decodeFromString(SongPicks.serializer(), saved))
    }
}
