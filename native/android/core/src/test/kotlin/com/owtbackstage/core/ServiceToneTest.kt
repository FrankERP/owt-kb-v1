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
}
