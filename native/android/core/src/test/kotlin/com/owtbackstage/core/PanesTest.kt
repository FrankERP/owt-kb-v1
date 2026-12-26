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
            assertFalse(Panes.library(width, 891f))
        }
    }

    /** Lying down it has what it had: the tabs on the left and the Biblioteca's two sides, and nothing new. */
    @Test
    fun aPhoneOnItsSideIsNotATablet() {
        assertTrue(Panes.rail(891f))
        assertFalse(Panes.two(891f, 411f))
        assertTrue(Panes.library(891f, 411f))
        assertTrue(Panes.library(640f, 360f))
    }

    @Test
    fun aTabletHasTwoSidesBothWaysUp() {
        for ((width, height) in listOf(800f to 1280f, 1280f to 800f, 1024f to 768f)) {
            assertTrue("$width", Panes.rail(width) && Panes.two(width, height) && Panes.library(width, height))
        }
    }

    /** A small tablet upright, or a phone unfolded: the rail fits, a second side would leave neither of them a phone's width. */
    @Test
    fun wideEnoughForTheRailIsNotWideEnoughForTwo() {
        for (width in listOf(600f, 673f, 760f)) {
            assertTrue(Panes.rail(width))
            assertFalse(Panes.two(width, 900f))
            assertFalse(Panes.library(width, 900f))
        }
        // Where two fit, each has at least what a small phone has.
        var width = 600f
        while (!Panes.two(width, 900f)) width += 1
        assertTrue(Panes.list(width) >= 360 && width - 81 - Panes.list(width) >= 340)
    }

    @Test
    fun theListGrowsWithTheWindowUpToALimit() = assertEquals(listOf(320f, 360f, 400f, 460f), listOf(640f, 800f, 1000f, 1600f).map(Panes::list))
}
