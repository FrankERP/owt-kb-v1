package com.owtbackstage.core

import kotlin.math.abs
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ReorderTest {
    /** The web's own cases (`reorderTilt`): 2° at 1.2 a millisecond, never more, and it leans the way it goes. */
    @Test fun leansWithTheSpeedAndTwoDegreesAtMost() {
        assertEquals(0f, Reorder.tilt(0f), 0f)
        assertEquals(1f, Reorder.tilt(0.6f), 0.001f)
        assertEquals(2f, Reorder.tilt(1.2f), 0.001f)
        assertEquals(2f, Reorder.tilt(9f), 0f)
        assertEquals(-2f, Reorder.tilt(-9f), 0f)
    }

    @Test fun aSuddenPullNeverPassesTheMost() {
        var lean = 0f
        repeat(200) { i ->
            lean = Reorder.lean(lean, if (i % 50 < 25) 400f else -400f, 16)
            assertTrue("$lean", abs(lean) <= Reorder.TILT)
        }
    }

    @Test fun aHandThatStopsStraightensTheRow() {
        var lean = 2f
        repeat(30) { lean = Reorder.lean(lean, 0f, 16) }
        assertEquals(0f, lean, 0.01f)
    }

    @Test fun theSameDragLeansTheSameAtAnyRefresh() {
        var slow = 0f
        repeat(10) { slow = Reorder.lean(slow, 16f, 16) }
        var fast = 0f
        repeat(20) { fast = Reorder.lean(fast, 8f, 8) }
        assertEquals(slow, fast, 0.001f)
    }

    /** Two frames with the same time (a test clock) are no speed at all, not an endless one. */
    @Test fun noTimeIsNoSpeed() = assertEquals(1f, Reorder.lean(1f, 50f, 0), 0f)
}
