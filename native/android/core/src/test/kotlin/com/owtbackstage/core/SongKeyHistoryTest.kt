package com.owtbackstage.core

import java.io.File
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// «Ver tonos»: the server's answer read whole, and every word the web writes about it
// (native/contract/song-key-history.json, built by app/utils/__tests__/songKeyHistory.test.ts).
class SongKeyHistoryTest {
    private val contract: JsonObject by lazy { BackstageJson.parseToJsonElement(File("../../contract/song-key-history.json").readText()).jsonObject }
    private val answer: Map<String, SongKeyHistory> by lazy {
        BackstageJson.decodeFromJsonElement(MapSerializer(String.serializer(), SongKeyHistory.serializer()), contract["answer"]!!)
    }

    private fun JsonElement?.text(): String? = if (this == null || this == JsonNull) null else jsonPrimitive.content

    @Test fun readsTheAnswer() {
        val rio = answer.getValue("rio")
        assertEquals("rio-slug", rio.slug)
        assertEquals(29, rio.total)
        assertEquals(listOf("C" to 21, "Db" to 6, "D" to 2), rio.keys.map { it.key to it.count })
        assertEquals(SongKeyHistory.Play("Db", "2098-11-15", listOf("Ximena")), rio.mine.plays.first())
        assertEquals("Beto", rio.partners.single().name)
        assertEquals(SongKeyHistory.Apart("Db", "Beto", "C"), rio.apart)
        assertEquals(0, answer.getValue("nueva").total)
        assertNull(answer.getValue("canto").apart)
    }

    @Test fun writesTheWebsWords() {
        val words = contract["words"]!!.jsonObject
        assertEquals(answer.keys, words.keys)
        for ((id, h) in answer) {
            val w = words[id]!!.jsonObject
            val original = w["original"].text()!!
            assertEquals(id, w["times"].text(), SongKeyHistoryCopy.times(h.total))
            assertEquals(id, w["title"].text(), SongKeyHistoryCopy.title(h))
            assertEquals(id, w["tags"]!!.jsonArray.map { it.text() }, h.keys.map { SongKeyHistoryCopy.tag(it.run, Transpose.same(it.key, original)) })
            assertEquals(id, w["unkeyed"].text(), SongKeyHistoryCopy.unkeyed(h))
            assertEquals(id, w["mine"]!!.jsonArray.map { it.text() }, h.mine.plays.map(SongKeyHistoryCopy::play))
            assertEquals(id, w["more"].text(), SongKeyHistoryCopy.more(h.mine.more))
            assertEquals(id, w["notMine"].text(), SongKeyHistoryCopy.notMine(h))
            assertEquals(id, w["partners"]!!.jsonArray.map { p -> p.jsonArray.map { it.text() } }, h.partners.map { it.plays.map(SongKeyHistoryCopy::play) })
            assertEquals(id, w["foot"].text(), SongKeyHistoryCopy.foot(h))
        }
    }

    @Test fun namesItsPartsAsTheWeb() {
        val fixed = contract["fixed"]!!.jsonObject
        assertEquals(fixed["button"].text(), SongKeyHistoryCopy.BUTTON)
        assertEquals(fixed["never"].text(), SongKeyHistoryCopy.NEVER)
        assertEquals(fixed["mine"].text(), "${SongKeyHistoryCopy.MINE} ${SongKeyHistoryCopy.YOU}")
        assertEquals(fixed["partner"].text(), SongKeyHistoryCopy.partner("Beto"))
        assertEquals(fixed["apart"]!!.jsonArray.map { it.text() }, SongKeyHistoryCopy.apart("Beto"))
        assertEquals(fixed["openPlays"].text(), SongKeyHistoryCopy.PLAYS)
        assertEquals(fixed["done"].text(), SongKeyHistoryCopy.DONE)
    }

    @Test fun countsWhatIsLeftOut() {
        assertEquals("y 1 vez más", SongKeyHistoryCopy.more(1))
        assertEquals("y 3 veces más", SongKeyHistoryCopy.more(3))
        val one = answer.getValue("vieja").copy(total = 2, unkeyed = 2, known = 1)
        assertEquals("No apareces en la vez que sabemos quién dirigió. De la otra no hay dato.", SongKeyHistoryCopy.notMine(one))
        assertEquals("2 veces no tienen tono guardado.", SongKeyHistoryCopy.unkeyed(one))
    }
}
