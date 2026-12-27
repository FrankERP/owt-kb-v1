package com.owtbackstage.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// The iPhone's table (SongReadingTests.swift `SongColumnRuleTests`): a change goes to both apps.
class SongColumnsTest {
    private val line = ChartLine.Chords(listOf(ChordSegment("G", "Santo")))

    private fun section(name: String, count: Int): List<ChartLine> =
        listOf(ChartLine.Heading(name)) + List(count) { line } + ChartLine.Blank

    @Test fun `cuts at the heading that evens the columns`() {
        val song = section("Verso", 4) + section("Coro", 4) + section("Puente", 4) + section("Coro", 4)
        assertEquals(12, SongColumnRule.split(song), "two sections on each side")
    }

    @Test fun `a short song and one long section keep one column`() {
        assertNull(SongColumnRule.split(section("Verso", 3) + section("Coro", 3)))
        assertNull(SongColumnRule.split(section("Verso", 20)))
        assertNull(SongColumnRule.split(section("Intro", 1) + section("Verso", 20)), "a sliver beside a long column")
        assertNull(SongColumnRule.split(emptyList()))
    }

    @Test fun `with no headings it cuts between stanzas`() {
        val stanza = List(6) { ChartLine.Text("Santo") }
        val song = stanza + ChartLine.Blank + ChartLine.Blank + stanza + ChartLine.Blank + stanza + ChartLine.Blank + stanza
        assertEquals(15, SongColumnRule.split(song))
    }

    @Test fun `a lyric's brackets are not chords`() {
        assertEquals(
            listOf(ChartLine.Heading("Coro"), ChartLine.Text("[x2] Santo"), ChartLine.Blank, ChartLine.Text("Santo")),
            lyricLines("# Coro\n[x2] Santo\n \nSanto"),
        )
    }

    @Test fun `the right column counts the parts before it`() {
        val song = section("Verso", 4) + section("", 2) + section("Coro", 4) + section("Puente", 4)
        val cut = 10
        assertEquals(1, SongPartIndex.count(song.subList(0, cut)), "a heading with no name is no part")
        val right = song.subList(cut, song.size)
        assertEquals(1, SongPartIndex.at(0, right, before = 1))
        assertEquals(2, SongPartIndex.at(6, right, before = 1))
        assertNull(SongPartIndex.at(1, right, before = 1))
    }
}
