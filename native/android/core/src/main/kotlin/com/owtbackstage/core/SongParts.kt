package com.owtbackstage.core

// The menu over a song's page: which section is being read, and the parts of its words to jump to. Copies of the web's
// `app/utils/sectionAt.ts` and `app/utils/songParts.ts`, with the same tables of cases.

/**
 * The last section that starts above [line]; the last one of all at the end of the page, since a short last section
 * never climbs to the line. Two that start side by side are the first.
 */
fun sectionAt(tops: List<Float>, line: Float, atEnd: Boolean): Int {
    if (tops.isEmpty()) return -1
    if (atEnd) return tops.lastIndex
    var at = 0
    for (i in 1..tops.lastIndex) if (tops[i] <= line && tops[i] > tops[at]) at = i
    return at
}

/** One part of a song's words. [name]: «Coro», and «Coro (2)» the second time. [first]: its first words, or empty. */
data class SongPart(val name: String, val first: String)

private val brackets = Regex("\\[[^\\]]*]")
private val marks = Regex("\\*|//")
private val spaces = Regex("\\s+")

/** The parts in the order they are sung. None for a song with fewer than two: there is nowhere to jump. */
fun songParts(text: String): List<SongPart> {
    val parts = mutableListOf<SongPart>()
    val seen = mutableMapOf<String, Int>()
    var waiting = false
    for (line in text.replace("\r\n", "\n").split("\n")) {
        if (line.startsWith("# ")) {
            val heading = line.drop(2).trim()
            waiting = false
            if (heading.isEmpty()) continue
            val times = (seen[heading.lowercase()] ?: 0) + 1
            seen[heading.lowercase()] = times
            parts += SongPart(if (times > 1) "$heading ($times)" else heading, "")
            waiting = true
        } else if (waiting) {
            val words = line.replace(brackets, "").replace(marks, "").replace(spaces, " ").trim()
            if (words.isEmpty()) continue
            parts[parts.lastIndex] = parts.last().copy(first = words)
            waiting = false
        }
    }
    return if (parts.size > 1) parts else emptyList()
}
