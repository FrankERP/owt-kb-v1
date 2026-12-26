package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StageTest {
    private val set = listOf(
        AppSong(slug = "rio-claro", title = "Río claro", key = "G", songKey = "A"),
        AppSong(slug = "casa-de-luz", title = "Casa de luz", key = "Db"),
        AppSong(slug = "rio-claro", title = "Río claro", key = "A"),
        AppSong(title = "Sin ficha", key = "C"),
    )

    private fun seed(slug: String, key: String?) = SongSeed(slug, "x", serviceKey = key, set = set)

    @Test fun sigueIsTheNextSongInItsKey() {
        val next = SongSeed.of(set[0], set)!!.following!!
        assertEquals("casa-de-luz", next.slug)
        assertEquals("Db", next.serviceKey)
        // The set travels on, and one key has two names.
        assertEquals("A", next.following?.serviceKey)
        assertEquals("A", seed("casa-de-luz", "C#").following?.serviceKey)
    }

    @Test fun thereIsNoSigueOffTheSet() {
        assertNull(seed("rio-claro", null).following)
        assertNull(seed("casa-de-luz", "D").following)
        assertNull(SongSeed("casa-de-luz", "x", serviceKey = "Db").following)
        // The next one left the Biblioteca, and the last has none.
        assertNull(seed("rio-claro", "A").following)
    }

    @Test fun atrilOpensTheSetOnThisSongOrTheSongAlone() {
        assertEquals(Stage(set, 2), seed("rio-claro", "A").stage())
        val alone = SongSeed("rio-claro", "Río claro", key = "A", set = set).stage()
        assertEquals(listOf("rio-claro"), alone.songs.map { it.slug })
        assertEquals(0, alone.index)
        assertNull(alone.songs[0].key)
        assertEquals("A", alone.songs[0].songKey)
    }

    @Test fun theSetSurvivesTheSavedState() {
        val seed = SongSeed.of(set[1], set)!!
        val saved = BackstageJson.encodeToString(SongSeed.serializer(), seed)
        assertEquals(seed, BackstageJson.decodeFromString(SongSeed.serializer(), saved))
        val stage = Stage(set, 3)
        assertEquals(stage, BackstageJson.decodeFromString(Stage.serializer(), BackstageJson.encodeToString(Stage.serializer(), stage)))
    }

    // Twelve lines of 30 with two headings, on a screen that holds five and a half.
    private val lines = (0 until 12).map { StageLine(it * 30, it * 30 + 30, heading = it == 5 || it == 10) }
    private val height = 165

    @Test fun aPageStartsOnTheFirstLineThatDidNotFit() {
        assertEquals(150, StagePages.next(lines.map { it.copy(heading = false) }, 0, height))
        // Line 6 is the one cut; the heading above it goes with its words.
        assertEquals(150, StagePages.next(lines, 0, 185))
    }

    @Test fun theWholeSongIsWalkedWithNoLineSkipped() {
        val seen = mutableSetOf<Int>()
        var at: Int? = 0
        var last = 0
        while (at != null) {
            val top: Int = at
            last = top
            lines.forEachIndexed { i, l -> if (l.top >= top - 2 && l.bottom <= top + height + 2) seen += i }
            at = StagePages.next(lines, top, height)
        }
        assertEquals(12, seen.size)
        assertEquals(last, StagePages.last(lines, height))
        assertTrue(lines.any { it.top == last })
    }

    @Test fun aLineTallerThanTheScreenIsReadByScreens() {
        val tall = listOf(StageLine(0, 400), StageLine(400, 430))
        assertEquals(150, StagePages.next(tall, 0, 150))
        assertEquals(300, StagePages.next(tall, 150, 150))
        assertEquals(300, StagePages.last(tall, 150))
    }

    @Test fun backIsAPageThenTheTopThenTheSongBefore() {
        assertEquals(150, StagePages.previous(lines, 300, height))
        assertEquals(0, StagePages.previous(lines, 150, height))
        assertNull(StagePages.previous(lines, 0, height))
    }

    @Test fun aSongThatIsNotThereNeverBlocksTheTurn() {
        assertNull(StagePages.next(emptyList(), 0, height))
        assertNull(StagePages.previous(emptyList(), 0, height))
        assertEquals(0, StagePages.last(emptyList(), height))
        // Before the first layout the screen has no height: not an endless song.
        assertEquals(0, StagePages.last(lines, 0))
    }

    @Test fun atrilKeepsItsOwnLetterSize() {
        val store = MemoryKeyValueStore()
        assertEquals(1.3f, SongReading(store).stageScale)
        SongReading(store).stageScale = 2.5f
        assertEquals(2.5f, SongReading(store).stageScale)
        assertEquals(1f, SongReading(store).textScale)
        assertNull(StageTextScale.larger(2.5f))
        assertNull(StageTextScale.smaller(1f))
        assertEquals(2.1f, StageTextScale.larger(1.75f))
    }
}
