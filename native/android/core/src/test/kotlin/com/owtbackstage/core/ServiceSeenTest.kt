package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The iPhone's ServiceSeenTests.swift (MA1 «Quién ya lo vio»): the golden the server suite builds
// (native/contract/service-views-bodies.json), every refusal hidden, and the words; plus the door.

class ServiceSeenTest {
    private val bodies: JsonObject by lazy {
        BackstageJson.parseToJsonElement(File("../../contract/service-views-bodies.json").readText()).jsonObject
    }

    private fun load(status: Int, element: Any?): ServiceSeenLoad = ServiceSeenLoad.from(status, element.toString().encodeToByteArray())

    private fun golden(): ServiceSeenRead = (load(200, bodies["answer"]) as ServiceSeenLoad.Loaded).read

    @Test fun goldenDecodes() {
        val read = golden()
        assertEquals(listOf("Anel", "Dan", "Cid"), read.people.map { it.name })
        assertEquals(listOf("Lead · FOH: Console", "Bajo", "BGV"), read.people.map { it.seat })
        assertEquals(listOf("c030f9f519bbcd78", "6a10d627ca32740f", "06a0d0c876fed311"), read.people.map { it.key })
        assertEquals("2026-12-12T10:00:00.000Z", read.people[0].seenAt)
        assertNull(read.people[1].seenAt)
        assertEquals(listOf(true, false, false), read.people.map { it.seen })
        assertEquals(1, read.seenCount)
    }

    @Test fun emptyDecodes() {
        val read = (load(200, bodies["empty"]) as ServiceSeenLoad.Loaded).read
        assertTrue(read.people.isEmpty())
        assertEquals(0, read.seenCount)
    }

    @Test fun everyRefusalHidesTheSection() {
        val errors = bodies["errors"]!!.jsonObject
        assertEquals(ServiceSeenLoad.Hidden, load(403, errors["forbidden"]))
        assertEquals(ServiceSeenLoad.Hidden, load(404, errors["notFound"]))
        assertEquals(ServiceSeenLoad.Hidden, load(503, errors["unavailable"]))
        assertEquals(ServiceSeenLoad.Hidden, load(200, """{"nope":1}"""))
        assertEquals(ServiceSeenLoad.Hidden, load(500, ""))
    }

    @Test fun words() {
        val read = golden()
        assertEquals("Lo vieron 1 de 3", ServiceSeenCopy.count(read))
        // 10:00 UTC is 4:00 in Mexico City.
        val mark = ServiceSeenCopy.mark(read.people[0])
        assertTrue(mark, mark.startsWith("Lo abrió el 12 "))
        assertTrue(mark, mark.endsWith(" a las 4:00"))
        assertFalse(mark, mark.contains("."))
        assertTrue(mark, mark.contains("dic"))
        assertEquals("Aún no lo abre", ServiceSeenCopy.mark(read.people[1]))
        val odd = ServiceSeenPerson(key = "k", name = "N", seat = "Bajo", seenAt = "ayer")
        assertFalse(odd.seen)
        assertEquals("Aún no lo abre", ServiceSeenCopy.mark(odd))
    }

    @Test fun theStoreShowsOnlyALoadWithPeople() = runBlocking {
        val store = ServiceSeenStore("sun-1") { ServiceSeenLoad.Loaded(ServiceSeenRead(emptyList())) }
        store.load()
        assertNull(store.shown)
        val failing = ServiceSeenStore("sun-1") { throw ApiException.Decoding() }
        failing.load()
        assertEquals(ServiceSeenLoad.Hidden, failing.state.value)
        val full = ServiceSeenStore("sun-1") { golden().let { ServiceSeenLoad.Loaded(it) } }
        full.load()
        assertEquals(3, full.shown?.people?.size)
    }

    @Test fun theDoorHidesEveryFailure() = runBlocking {
        val noon = 1_797_530_400_000L
        val transport = ScriptedTransport()
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val client = ApiClient(config, SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon }), transport)
        val path = "/api/app/v1/admin/service-views/sun-1"
        transport.enqueue(path, ScriptedTransport.Reply(200, bodies["answer"].toString()))
        transport.enqueue(path, ScriptedTransport.Reply(403, """{"error":"forbidden"}"""))
        assertEquals(3, (client.serviceViews("sun-1") as ServiceSeenLoad.Loaded).read.people.size)
        assertEquals(ServiceSeenLoad.Hidden, client.serviceViews("sun-1"))
        assertEquals("offline", ServiceSeenLoad.Hidden, client.serviceViews("sun-1"))
        assertEquals("GET", transport.requests(path).first().method)
    }
}
