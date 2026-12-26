package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PanesTest {
    @Test
    fun aPhoneUprightKeepsItsBarAndItsOnePage() {
        for (width in listOf(320f, 360f, 411f, 480f, 599f)) {
            assertFalse(Panes.rail(width))
            assertFalse(Panes.two(width, 891f))
            assertFalse(Panes.library(width))
        }
    }

    /** Lying down it has the tabs on the left, and the Biblioteca's two sides when the song keeps a phone's width. */
    @Test
    fun aPhoneOnItsSideIsNotATablet() {
        assertTrue(Panes.rail(891f))
        assertFalse(Panes.two(891f, 411f))
        for (width in listOf(780f, 844f, 891f)) assertTrue("$width", Panes.library(width))
        for (width in listOf(640f, 667f, 720f)) assertFalse("$width", Panes.library(width))
    }

    @Test
    fun aTabletHasTwoSidesBothWaysUp() {
        for ((width, height) in listOf(800f to 1280f, 1280f to 800f, 1024f to 768f)) {
            assertTrue("$width", Panes.rail(width) && Panes.two(width, height) && Panes.library(width))
        }
    }

    /** A small tablet upright, or a phone unfolded: the rail fits, and a second side would leave neither of them a phone's width. */
    @Test
    fun wideEnoughForTheRailIsNotWideEnoughForTwo() {
        for (width in listOf(600f, 673f, 760f)) {
            assertTrue(Panes.rail(width))
            assertFalse(Panes.two(width, 900f))
        }
        assertFalse(Panes.library(600f) || Panes.library(673f))
        // Where two fit, each has at least what a small phone has.
        var width = 600f
        while (!Panes.two(width, 900f)) width += 1
        assertTrue(Panes.list(width) >= 360)
    }

    /** One rule for a tablet, an unfolded phone and one on its side: wherever a song stands beside its list, it has 340 dp. */
    @Test
    fun aSongIsNeverNarrowerThanASmallPhone() {
        for (width in 320..1600) {
            val w = width.toFloat()
            if (Panes.library(w) || Panes.two(w, 900f)) assertTrue("$width", w - 81 - Panes.list(w) >= 340)
            if (Panes.two(w, 900f)) assertTrue("$width", Panes.library(w))
        }
    }

    @Test
    fun theListGrowsWithTheWindowUpToALimit() = assertEquals(listOf(320f, 360f, 400f, 460f), listOf(640f, 800f, 1000f, 1600f).map(Panes::list))
}
