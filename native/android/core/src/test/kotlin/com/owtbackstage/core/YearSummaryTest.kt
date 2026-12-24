package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// «Resumen del año», as the iPhone's YearSummaryTests, against native/contract/year-summary-bodies.json; plus the
// controller and the door.

private val yearBodies: JsonObject by lazy { contract("year-summary-bodies.json") }

private fun yearBytes(key: String): ByteArray = yearBodies[key].toString().encodeToByteArray()

private fun loadedYear(key: String): YearSummary = (YearSummaryLoad.from(200, yearBytes(key)) as YearSummaryLoad.Loaded).summary

class YearSummaryTest {
    @Test fun theAnswerDecodes() {
        val year = loadedYear("answer")
        assertEquals(2026, year.year)
        assertEquals(3, year.services)
        assertEquals("Gracia sublime", year.songs.first().title)
        assertEquals(listOf("Lead", "Voces", "Instrumentos", "Cabina"), year.seats.map { it.label })
        assertEquals(12, year.servicesByMonth.size)
        assertTrue(year.countingNote != null)
        val app = year.app!!
        assertEquals("12 de 20 entraron este mes", YearSummaryCopy.entered(app))
        assertEquals("75% de los avisos se leyeron", YearSummaryCopy.avisosRead(app.avisos))
        assertEquals("2 h tardan en abrir un aviso, a la mitad", YearSummaryCopy.medianWait(app.medianReadWords))
        assertTrue(year.mostInASeat >= 1)
    }

    @Test fun aFailedActivityReadStillShowsTheYear() {
        val year = loadedYear("answerWithoutApp")
        assertNull(year.app)
        assertNull(year.countingNote)
        assertTrue(year.songs.isEmpty())
    }

    @Test fun errorsMapToTheirStates() {
        val errors = yearBodies["errors"] as JsonObject
        assertEquals(YearSummaryLoad.Forbidden, YearSummaryLoad.from(403, errors["forbidden"].toString().encodeToByteArray()))
        assertEquals(YearSummaryLoad.NotOpen, YearSummaryLoad.from(404, errors["notFound"].toString().encodeToByteArray()))
        assertEquals(YearSummaryLoad.Failed, YearSummaryLoad.from(503, errors["unavailable"].toString().encodeToByteArray()))
        assertEquals(YearSummaryLoad.Failed, YearSummaryLoad.from(200, "{}".encodeToByteArray()))
    }

    @Test fun noAvisosSaysNothing() {
        assertNull(YearSummaryCopy.avisosRead(null))
        assertNull(YearSummaryCopy.avisosRead(YearAvisos(0, 0)))
        assertNull(YearSummaryCopy.medianWait(null))
        assertNull(YearSummaryCopy.medianWait(""))
        assertEquals("1 vez", YearSummaryCopy.times(1))
        assertEquals("3 veces", YearSummaryCopy.times(3))
        assertEquals("1 servicio", YearSummaryCopy.serviceCount(1))
        assertEquals("El equipo en 2026", YearSummaryCopy.heading(2026))
    }

    @Test fun onlyAdminsSeeTheRowAndOnlyTheSuperAdminSeesPersonas() {
        fun me(role: String) = Me(id = "m", role = role, ministries = listOf("worship"))
        assertTrue(me("admin").seesYearSummary)
        assertTrue(me("super-admin").seesYearSummary)
        assertFalse(me("content-editor").seesYearSummary)
        assertTrue(me("super-admin").managesPeople)
        assertFalse(me("admin").managesPeople)
    }

    @Test fun onlyAFailedReadKeepsTheSummaryOnScreen() = runBlocking {
        var answer: YearSummaryLoad = YearSummaryLoad.Loaded(loadedYear("answer"))
        var reads = 0
        val controller = YearSummaryController(YearSummaryController.Calls { reads++; answer })
        controller.start()
        controller.start()
        assertEquals(1, reads)
        assertEquals("El equipo en 2026", controller.state.value.heading)
        answer = YearSummaryLoad.Failed
        controller.refresh()
        assertEquals(YearSummaryCopy.FAILED, controller.state.value.banner)
        assertEquals(0, controller.state.value.refreshes)
        assertTrue(controller.state.value.summary != null)
        // A refusal replaces it.
        answer = YearSummaryLoad.NotOpen
        controller.refresh()
        assertEquals(YearSummaryLoad.NotOpen, controller.state.value.load)
        assertEquals(YearSummaryCopy.TITLE, controller.state.value.heading)
    }

    @Test fun theDoorReadsEveryStatus() = runBlocking {
        val noon = 1_797_530_400_000L
        val transport = ScriptedTransport()
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val api = ApiClient(config, SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon }), transport)
        val path = "/api/app/v1/admin/year-summary"
        transport.enqueue(path, ScriptedTransport.Reply(200, yearBodies["answer"].toString()))
        transport.enqueue(path, ScriptedTransport.Reply(404, """{"error":"not_found"}"""))
        assertTrue(api.yearSummary() is YearSummaryLoad.Loaded)
        assertEquals(YearSummaryLoad.NotOpen, api.yearSummary())
        assertEquals(YearSummaryLoad.Failed, api.yearSummary())
    }
}
