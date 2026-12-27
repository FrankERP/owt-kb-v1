package com.owtbackstage.core

import kotlin.math.abs

// A song's words in two columns on a wide screen (a tablet, a phone on its side), as the iPad draws them
// (SongReadingViews.swift `SongColumnRule`, `SongPartIndex`): verses on the left, chorus and bridge on the right, with
// the same cut and the same cases in the tests.

/** Where a song's lines are cut into two columns. */
object SongColumnRule {
    /** Shorter than this (about ten lines with chords) there is nothing to gain from a second column. */
    const val MINIMUM = 40

    /**
     * The first line of the right column: the start of a section (a stanza, in a song with no headings) that leaves both
     * sides closest in height. Null keeps one column: a short song, or one long section with little beside it.
     */
    fun split(lines: List<ChartLine>): Int? {
        val total = lines.sumOf(::height)
        if (total < MINIMUM) return null
        var starts = lines.indices.filter { it > 0 && lines[it] is ChartLine.Heading }
        if (starts.isEmpty()) starts = lines.indices.filter { it > 0 && lines[it - 1] == ChartLine.Blank && lines[it] != ChartLine.Blank }
        var best: Int? = null
        var bestGap = Int.MAX_VALUE
        var left = 0
        for (index in lines.indices) {
            if (index in starts) {
                val gap = abs(total - 2 * left)
                // A tie goes to the taller left side.
                if (best == null || gap <= bestGap) {
                    best = index
                    bestGap = gap
                }
            }
            left += height(lines[index])
        }
        // A gap over half the song means one side holds less than a quarter of it.
        return best?.takeIf { bestGap * 2 <= total }
    }

    /** How tall a line is drawn, roughly: words with chords over them are two lines of text. */
    private fun height(line: ChartLine): Int = when (line) {
        ChartLine.Blank -> 1
        is ChartLine.Text -> 2
        is ChartLine.Heading -> 3
        is ChartLine.Chords -> 4
    }
}

/** Which of the words' parts ([SongPart], the page's menu) a line opens. */
object SongPartIndex {
    fun isPart(line: ChartLine): Boolean = line is ChartLine.Heading && line.text.isNotBlank()

    fun count(lines: List<ChartLine>): Int = lines.count(::isPart)

    /** Null for a line that opens none. [before]: the parts in an earlier column. */
    fun at(index: Int, lines: List<ChartLine>, before: Int): Int? =
        if (isPart(lines[index])) before + count(lines.subList(0, index)) else null
}

/** A lyric in the editor's plain format as lines. Never [ChartLine.Chords]: a bracket in a lyric is a bracket. */
fun lyricLines(text: String): List<ChartLine> = text.replace("\r\n", "\n").split("\n").map { line ->
    when {
        line.startsWith("# ") -> ChartLine.Heading(line.drop(2))
        line.isBlank() -> ChartLine.Blank
        else -> ChartLine.Text(line)
    }
}
