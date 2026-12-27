package com.owtbackstage.core

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** «Ensayar el setlist»: the answer the server suite builds decodes, and the words said about it. */
class RehearsalTest {
    private val contract: JsonObject by lazy { BackstageJson.parseToJsonElement(File("../../contract/rehearsal.json").readText()).jsonObject }
    private fun answer(name: String) = BackstageJson.decodeFromJsonElement(RehearsalResponse.serializer(), contract[name]!!).rehearsal

    @Test fun theServersAnswerDecodes() {
        val set = answer("answer")
        assertEquals(4, set.songs)
        assertEquals(listOf("rio-d", "canto-bb", "alba-g"), set.full.tracks.map { it.key })
        assertEquals("Guitarra eléctrica", set.mine?.label)
        assertEquals(60, set.mine!!.tracks[0].bars.size)
        assertEquals(3, set.letras?.count)
        assertTrue(set.musica!!.url.startsWith("https://www.youtube.com/watch_videos?video_ids="))
        assertNull(answer("watching").mine)
        assertEquals(MixPlayer.Track("rio-slug", "rio-d", "Río de gracia", "Banda completa", "Banda Prueba", tone = "D"), set.full.tracks[0].mix())
    }

    @Test fun theWords() {
        val set = answer("answer")
        assertEquals("3 de 4 canciones", RehearsalCopy.full(set.full, set.songs))
        assertEquals("1 canción", RehearsalCopy.count(1, 1))
        assertEquals("6 canciones", RehearsalCopy.count(6, 6))
        assertEquals("Sin mezcla, se salta: Canción nueva.", RehearsalCopy.skipped(set.full.skipped))
        assertEquals("Sin mezcla, se saltan: A, B y C.", RehearsalCopy.skipped(listOf("A", "B", "C")))
        assertNull(RehearsalCopy.skipped(emptyList()))
        assertEquals("En otro tono: Tu nombre es mi canto (B♭ en vez de B).", RehearsalCopy.otherKeys(set.full))
        assertNull(RehearsalCopy.otherKeys(RehearsalRun(set.full.tracks.take(1))))
        val tracks = set.full.tracks.map { it.mix() }
        val now = MixPlayer.State(track = tracks[1], run = MixPlayer.Run(tracks, 1))
        assertEquals("2 de 3 · Banda completa", RehearsalCopy.caption(now))
        assertEquals("2 de 3 · Banda completa", RehearsalCopy.fullCaption(now))
        assertEquals("Banda completa · Banda Prueba", RehearsalCopy.fullCaption(now.copy(run = null)))
        assertEquals("Banda completa", RehearsalCopy.caption(now.copy(run = null)))
    }
}
