package com.owtbackstage.core

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PracticeTest {
    @Test fun beatsInABar() {
        assertEquals(4, Practice.beatsPerBar("4/4"))
        assertEquals(6, Practice.beatsPerBar("6/8"))
        assertEquals(3, Practice.beatsPerBar("3/4"))
        listOf("x", "", "0/4", null).forEach { assertEquals(4, Practice.beatsPerBar(it)) }
    }

    @Test fun theWordsMoveAtTheSongsTempo() {
        assertEquals(20f, Practice.autoscrollSpeed(2400f, 30, 120))
        // No tempo is 80, and the speed stays readable at both ends.
        assertEquals(10f, Practice.autoscrollSpeed(600f, 10, null))
        assertEquals(8f, Practice.autoscrollSpeed(1f, 1000, 40))
        assertEquals(160f, Practice.autoscrollSpeed(100_000f, 1, 240))
        assertEquals(8f, Practice.autoscrollSpeed(500f, 0, 90))
    }

    @Test fun slowerAndFasterStopAtTheEnds() {
        assertEquals(1.25f, Practice.stepAutoscroll(1f, 1))
        assertEquals(0.75f, Practice.stepAutoscroll(1f, -1))
        assertNull(Practice.stepAutoscroll(0.5f, -1))
        assertNull(Practice.stepAutoscroll(2f, 1))
        assertEquals(listOf("0.5×", "0.75×", "1×", "2×"), listOf(0.5f, 0.75f, 1f, 2f).map(Practice::rateLabel))
    }

    @Test fun onlyTheLinesThatArePaintedCount() {
        assertEquals(2, Practice.countLines("# Coro\nLuz\n\n[G]Canta"))
    }

    // The metronome

    /** The whole sound of [seconds], written in blocks of an odd size as the phone does. */
    private fun sound(track: ClickTrack, rate: Int, seconds: Int, block: Int = 1021): ShortArray {
        val out = ShortArray(rate * seconds)
        var from = 0
        while (from < out.size) {
            val chunk = ShortArray(minOf(block, out.size - from))
            track.fill(chunk, from.toLong())
            chunk.copyInto(out, from)
            from += chunk.size
        }
        return out
    }

    /** Sign changes in the click at [at]: twice its pitch over 30 ms. */
    private fun crossings(sound: ShortArray, at: Int, rate: Int): Int =
        (at + 1 until at + rate * 15 / 1000).count { sound[it] > 0 != sound[it - 1] > 0 }

    @Test fun everyClickStandsOnItsOwnSampleAndTheBarStartsHigher() {
        val rate = 44_100
        val track = ClickTrack(bpm = 97, beatsPerBar = 3, sampleRate = rate)
        val sound = sound(track, rate, 10)
        for (beat in 0L until 16L) {
            val at = track.start(beat).toInt()
            assertEquals(beat * 60.0 * rate / 97, at.toDouble(), 0.5)
            // Silence up to it, sound right after.
            if (at > 0) assertTrue((at - 200 until at).all { sound[it].toInt() == 0 })
            assertTrue((at until at + 200).any { abs(sound[it].toInt()) > 5_000 })
            val pitch = crossings(sound, at, rate)
            if (beat % 3 == 0L) assertTrue("beat $beat: $pitch", pitch >= 28) else assertTrue("beat $beat: $pitch", pitch in 20..26)
        }
    }

    @Test fun itNeverDriftsAndTheBlocksDoNotShow() {
        val rate = 48_000
        val track = ClickTrack(bpm = 71, beatsPerBar = 4, sampleRate = rate)
        // An hour later beat 4260 is still an hour later.
        assertEquals(3_600L * rate, track.start(4_260))
        assertEquals(4_260.0, track.beats(3_600L * rate), 1e-9)
        assertTrue(sound(track, rate, 3).contentEquals(sound(track, rate, 3, block = 48_000)))
    }

    @Test fun aSongWithNoTempoStillTicks() {
        assertEquals(36_000L, ClickTrack(bpm = 0, beatsPerBar = 0, sampleRate = 48_000).start(1))
    }
}
