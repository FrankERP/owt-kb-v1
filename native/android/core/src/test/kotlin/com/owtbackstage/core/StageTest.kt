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

    /** The same song twice in one key: the row that was tapped says which of the two it is. */
    @Test fun aSongRepeatedInTheSetStandsWhereItWasTapped() {
        val twice = listOf(set[0], set[1], set[0], set[2])
        val second = SongSeed.of(twice[2], twice, 2)!!
        assertEquals(2, second.stage().index)
        assertEquals("A", second.following?.serviceKey)
        assertEquals(3, second.following?.place)
        assertEquals("casa-de-luz", SongSeed.of(twice[0], twice, 0)!!.following?.slug)
        // «Sigue» walks into the second one, not back to the first.
        assertEquals(2, SongSeed.of(twice[1], twice, 1)!!.following?.place)
        // The place is only believed when that row is this song in this key.
        assertEquals(1, SongSeed.of(twice[1], twice, 0)!!.place)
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

    /** Larger letters or a turned screen: the page opens on the words it opened on. */
    @Test fun aNewLayoutKeepsTheTopLine() {
        val larger = lines.map { StageLine(it.top * 2 + 56, it.bottom * 2 + 56, it.heading) }
        assertEquals(5, StagePages.lineAt(lines, 150))
        assertEquals(356, StagePages.topOf(larger, StagePages.lineAt(lines, 150)))
        // Dragged to the middle of a line, or to the gap between two.
        assertEquals(5, StagePages.lineAt(lines, 165))
        assertEquals(1, StagePages.lineAt(listOf(StageLine(0, 30), StageLine(40, 70)), 34))
        // At the song's top the dial over the first line stays in view.
        assertEquals(0, StagePages.topOf(larger, StagePages.lineAt(lines, 0)))
        // A song that came back shorter still opens on a whole line.
        assertEquals(30, StagePages.topOf(lines.take(2), 9))
        assertEquals(0, StagePages.topOf(emptyList(), 9))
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
        assertNull(SongReading(store).stageScale)
        assertEquals(1.3f, StageTextScale.opening(411f))
        assertEquals(1.75f, StageTextScale.opening(600f))
        SongReading(store).stageScale = 2.5f
        assertEquals(2.5f, SongReading(store).stageScale)
        assertEquals(1f, SongReading(store).textScale)
        assertNull(StageTextScale.larger(2.5f))
        assertNull(StageTextScale.smaller(1f))
        assertEquals(2.1f, StageTextScale.larger(1.75f))
    }

    @Test fun whereToTapIsSaidTwicePerPhone() {
        val store = MemoryKeyValueStore()
        assertEquals(listOf(true, true, false, false), List(4) { SongReading(store).stageOpens() })
    }

    @Test fun aShortTitleDropsTheOriginalOne() {
        assertEquals("Cordero y León", SongTitle.main("Cordero y León (Lion and The Lamb)"))
        assertEquals("(Live)", SongTitle.main("(Live)"))
        assertEquals("Así eres Tú (Way Maker) [acústica]", SongTitle.main("Así eres Tú (Way Maker) [acústica]"))
        assertEquals("Río claro", SongTitle.main(" Río claro "))
    }
}
