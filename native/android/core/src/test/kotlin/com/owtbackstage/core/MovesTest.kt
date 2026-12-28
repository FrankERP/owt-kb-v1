package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MovesTest {
    @Test fun cardsComeInOneAfterAnother() {
        fun at(millis: Float, index: Int) = Moves.arrived(millis, index, step = 40, each = 200)
        assertEquals(0f, at(0f, 0), 0f)
        assertEquals(0.5f, at(100f, 0), 0.001f)
        assertEquals("the second waits for its turn", 0f, at(40f, 1), 0f)
        assertEquals("past the last one, together", at(300f, Moves.ARRIVING), at(300f, 25), 0f)
    }

    @Test fun everyCardEndsWholeInItsPlace() {
        val end = Moves.arriving(step = 40, each = 200)
        assertEquals(440, end)
        for (index in 0..60) assertEquals("card $index", 1f, Moves.arrived(end.toFloat(), index, 40, 200), 0f)
    }

    @Test fun aLongListChangesAtOnce() {
        assertTrue(Moves.slides(0))
        assertTrue(Moves.slides(40))
        assertFalse(Moves.slides(41))
    }

    @Test fun aTitleIsWholeUntilItsTopReachesTheBar() {
        assertEquals("not measured yet", 0f, Moves.under(-Float.MAX_VALUE, 0f), 0f)
        assertEquals(0f, Moves.under(-12f, 100f), 0f)
        assertEquals(0f, Moves.under(0f, 100f), 0f)
        assertEquals(0.5f, Moves.under(50f, 100f), 0f)
        assertEquals(1f, Moves.under(400f, 100f), 0f)
    }

    @Test fun theLightIsOutAtBothEnds() {
        assertEquals(0f, Moves.lit(0f), 0f)
        assertEquals(1f, Moves.lit(0.1f), 0.001f)
        assertEquals(1f, Moves.lit(0.5f), 0f)
        assertEquals(0f, Moves.lit(1f), 0f)
    }

    @Test fun theBeamsStopsAreAlwaysInOrder() {
        for (step in 0..200) {
            val turn = -1.25f + step / 160f
            val stops = Moves.beam(turn)
            assertEquals("starts at $turn", 0f, stops.first().first, 0f)
            assertEquals("ends at $turn", 1f, stops.last().first, 0f)
            assertEquals("in order at $turn", stops.map { it.first }.distinct().sorted(), stops.map { it.first })
            assertTrue("strengths at $turn", stops.all { it.second in 0f..1f })
            assertEquals("the seam does not show at $turn", stops.first().second, stops.last().second, 0.001f)
            assertEquals("one bright spot at $turn", 1f, stops.maxOf { it.second }, 0.001f)
        }
    }

    @Test fun theBeamIsTheWebs() {
        val stops = Moves.beam(0f)
        assertEquals(listOf(0f, 0.78f, 0.92f, 1f), stops.map { it.first })
        assertEquals(listOf(0f, 0f, 1f, 0f), stops.map { it.second })
    }
}
