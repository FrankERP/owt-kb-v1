package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SongReadingTest {
    @Test fun stepsStopAtBothEnds() {
        assertEquals(1.15f, SongTextScale.larger(1f))
        assertEquals(0.9f, SongTextScale.smaller(1f))
        assertNull(SongTextScale.larger(1.75f))
        assertNull(SongTextScale.smaller(0.9f))
        var scale = 0.9f
        val seen = mutableListOf(scale)
        while (true) { scale = SongTextScale.larger(scale) ?: break; seen.add(scale) }
        assertEquals(SongTextScale.steps, seen)
    }

    @Test fun isRememberedOnThePhone() {
        val store = MemoryKeyValueStore()
        assertEquals(1f, SongReading(store).textScale)
        assertTrue(SongReading(store).showChords)
        SongReading(store).textScale = 1.3f
        SongReading(store).showChords = false
        assertEquals(1.3f, SongReading(store).textScale)
        assertFalse(SongReading(store).showChords)
        SongReading(store).showChords = true
        assertTrue(SongReading(store).showChords)
    }

    @Test fun aSizeThisBuildDoesNotOfferIsTheNormalOne() {
        assertEquals(1f, SongTextScale.parse("9"))
        assertEquals(1f, SongTextScale.parse("grande"))
        assertEquals(1f, SongTextScale.parse(null))
        assertEquals(1.75f, SongTextScale.parse("1.75"))
    }
}
