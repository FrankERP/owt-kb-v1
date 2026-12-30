package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A set's songs passing from one to another (ADR-0113), in the iPhone's own cases. */
class SongTurnTest {
    private val set = listOf(
        AppSong(slug = "rio-claro", title = "Río claro", key = "G", songKey = "A"),
        AppSong(title = "Sin ficha", key = "C"),
        AppSong(slug = "casa-de-luz", title = "Casa de luz", key = "Db"),
        AppSong(slug = "rio-claro", title = "Río claro", key = "G"),
    )

    @Test fun aThirdOfThePageOrAFlickLands() {
        assertFalse(SongTurns.lands(-100f, 0f, 390f))
        assertTrue(SongTurns.lands(-131f, 0f, 390f))
        assertTrue(SongTurns.lands(-20f, -600f, 390f))
        assertFalse("thrown back", SongTurns.lands(-200f, 600f, 390f))
        assertTrue("a tablet does not ask for half its screen", SongTurns.lands(210f, 0f, 1_194f))
        assertFalse(SongTurns.lands(0f, 900f, 390f))
        assertEquals(1, SongTurns.side(-1f))
        assertEquals(-30f, SongTurns.resisted(-100f), 0.01f)
        assertEquals(56f, SongTurns.resisted(900f), 0.01f)
    }

    @Test fun theNeighboursAreTheSongsThatOpen() {
        val first = SongSeed.of(set[0], set, 0)!!
        val second = first.neighbour(1)!!
        assertEquals("casa-de-luz", second.slug)
        assertEquals("in its own key", "Db", second.serviceKey)
        assertEquals("«Sigue» is the same step", second, first.following)
        assertEquals(first.slug, second.neighbour(-1)?.slug)
        assertNull(first.neighbour(-1))
        assertEquals(3, second.neighbour(1)?.setIndex)
        assertNull(second.neighbour(1)?.neighbour(1))
    }

    @Test fun whereASongStandsCountsOnlyTheOnesThatOpen() {
        val steps = SongSeed.of(set[2], set, 2)!!.steps!!
        assertEquals(1, steps.index)
        assertEquals(3, steps.total)
        assertEquals(0, steps.beside(-1)?.setIndex)
        assertNull("from the Biblioteca", SongSeed("rio-claro", "Río claro").steps)
        assertNull("a set of one", SongSeed.of(set[0], set.take(2), 0)!!.steps)
    }
}
