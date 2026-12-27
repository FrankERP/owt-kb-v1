package com.owtbackstage.core

import kotlin.test.Test
import kotlin.test.assertEquals

// The web's tables (`sectionAt.test.ts`, `songParts.test.ts`): a change goes to the three apps. The words are invented.
class SongPartsTest {
    @Test fun `the section being read`() {
        fun at(vararg tops: Int, end: Boolean = false) = sectionAt(tops.map { it.toFloat() }, 240f, end)
        assertEquals(0, at(400, 1200, 1900), "the top of the page")
        assertEquals(1, at(-900, 200, 800), "one that crossed the line")
        assertEquals(0, at(-900, 260, 800), "one that has not")
        assertEquals(2, at(-2000, -900, 100), "several gone by")
        assertEquals(2, at(-900, -100, 700, end = true), "a short last one, at the end of the page")
        assertEquals(0, at(100, 100, 900), "two side by side are the first")
        assertEquals(-1, at(), "none")
    }

    @Test fun `the parts of the words`() {
        fun parts(text: String) = songParts(text).map { it.name to it.first }
        assertEquals(emptyList(), parts(""))
        assertEquals(emptyList(), parts("Una línea\nOtra"))
        assertEquals(emptyList(), parts("# Coro\nUna línea"), "a single part has nowhere to jump")
        assertEquals(listOf("Verso" to "Una línea", "Coro" to "Canta"), parts("# Verso\nUna línea\nOtra\n\n# Coro\n\nCanta"))
        assertEquals(
            listOf("Coro" to "Canta", "Verso 2" to "Otra", "CORO (2)" to "Canta", "Coro (3)" to "Más"),
            parts("# Coro\nCanta\n# Verso 2\nOtra\n# CORO\nCanta\n# Coro\nMás"),
        )
        assertEquals(listOf("Intro" to "", "Verso" to "Una línea x"), parts("# Intro\n[G] [D]\n# Verso\n[G]Una [D/F#]línea  // x\n"))
        assertEquals(listOf("Verso" to "Una línea", "Coro" to ""), parts("# Verso\n**Una** *línea*\r\n# Coro\r\n"))
        assertEquals(listOf("Verso" to "Dos", "Coro" to "Tres"), parts("# \nUna\n# Verso\nDos\n# Coro\nTres"))
    }
}
