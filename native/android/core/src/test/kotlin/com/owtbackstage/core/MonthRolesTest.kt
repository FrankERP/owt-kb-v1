package com.owtbackstage.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// «Roles del mes», as the iPhone's MonthRolesTests.swift: the read, the cards, the words, and the month on screen.

private const val ROLES_JSON = """
{"today":"2026-12-26","month":"2027-01","services":[
  {"id":"sun-3","kind":"sunday","date":"2027-01-03","time":null,"title":"Domingo","published":true,
   "leads":["Daniela","Marcos"],"bgvs":["Susana"],"chorus":["Iván","Rebeca"],
   "voices":{"lead":[{"name":"Daniela","mine":true,"away":false},{"name":"Marcos","mine":false,"away":false}],
     "bgv":[{"name":"Susana","mine":false,"away":true}],"coro":[{"name":"Iván"},{"name":"Rebeca"}]},
   "band":[{"seat":"Drums","name":"Luis"},{"seat":"Bass","name":"Pablo","away":true},{"seat":"EG","name":"Tomás"},{"seat":"EG","name":"Daniela","mine":true},{"seat":"Keys","name":"Elena"},{"seat":"Sax","name":"Bruno"}],"booth":[{"seat":"Console","name":"Rafa"}]},
  {"id":"sat-9","kind":"saturday","date":"2027-01-09","time":null,"title":"Sábado","published":false,
   "leads":["Marcos"],"bgvs":[],"chorus":[],"band":[],"booth":[]},
  {"id":"spc-15","kind":"vigil","date":"2027-01-15","time":"19:30","title":"Noche de alabanza","published":false,
   "leads":[],"bgvs":[],"chorus":[],"band":[],"booth":[]}
]}
"""

private fun roles(): MonthRolesResponse = BackstageJson.decodeFromString(MonthRolesResponse.serializer(), ROLES_JSON)

class MonthRolesTest {
    @Test fun theMonthDecodesAndAnUnknownKindIsStillAService() {
        val answer = roles()
        assertEquals(listOf("sun-3", "sat-9", "spc-15"), answer.services.map { it.id })
        assertEquals(listOf(true, false, false), answer.services.map { it.published })
        assertEquals(ServiceKind.Unknown, answer.services[2].kind)
        assertEquals("2027 · 3 servicios · 2 sin publicar", answer.countLine)
        assertEquals("2027 · 1 servicio", answer.copy(services = answer.services.take(1)).countLine)
        assertEquals("2027 · Sin servicios", answer.copy(services = emptyList()).countLine)
        assertTrue(answer.mixed)
    }

    /** All unpublished is said once, over the cards; only a mixed month marks each one. */
    @Test fun aWholeMonthUnpublishedIsSaidOnce() {
        val drafts = roles().let { it.copy(services = it.services.drop(1)) }
        assertEquals("2027 · 2 servicios · todos sin publicar", drafts.countLine)
        assertFalse(drafts.mixed)
        assertEquals("2027 · 1 servicio · sin publicar", drafts.copy(services = drafts.services.take(1)).countLine)
    }

    /** Without the key, a service reads as unpublished: a draft is never shown as something the team already sees. */
    @Test fun aServiceWithoutThePublishedKeyIsADraft() {
        val answer = BackstageJson.decodeFromString(MonthRolesResponse.serializer(), """{"services":[{"id":"a","date":"2027-01-03","title":"Domingo"}]}""")
        assertFalse(answer.services.single().published)
    }

    private fun names(places: List<MonthRolesPlace>) = places.associate { it.label to it.people.map { person -> person.name } }

    @Test fun aCardHasEveryVoiceAndTheBandInItsOrder() {
        val (sunday, saturday, special) = roles().services
        assertEquals(mapOf("Líderes" to listOf("Daniela", "Marcos"), "BGVs" to listOf("Susana"), "Coro" to listOf("Iván", "Rebeca")), names(sunday.singers))
        assertEquals(listOf("Batería", "Bajo", "Eléctrica", "Acústica", "Teclas", "Sax", "Console"), sunday.players.map { it.label })
        assertEquals(listOf("Tomás", "Daniela"), names(sunday.players)["Eléctrica"])
        assertEquals("nobody is «Falta», not hidden", emptyList<String>(), names(sunday.players)["Acústica"])
        assertEquals("a Saturday has no Coro", listOf("Líderes", "BGVs"), saturday.singers.map { it.label })
        assertEquals(emptyList<String>(), names(special.singers)["Coro"])
        assertEquals("an empty band is one thing missing", mapOf("Banda" to emptyList<String>()), names(special.players))
        assertTrue(sunday.someoneAway)
        assertFalse(saturday.someoneAway)
    }

    /** A server before the marks (the 1.2.0 answer): the names alone, nobody marked. */
    @Test fun withoutMarksTheNamesAreStillThere() {
        val saturday = roles().services[1]
        assertNull(saturday.voices)
        assertEquals(listOf(MonthRolesPerson("Marcos")), saturday.singers.first().people)
    }

    @Test fun theWords() {
        val (sunday, saturday, special) = roles().services
        assertNull(sunday.heading)
        assertEquals("Noche de alabanza · 19:30", special.heading)
        assertEquals(
            "Domingo 3 de enero. Líderes: Daniela (tú) y Marcos. BGVs: Susana (marcó que no puede). Coro: Iván y Rebeca. " +
                "Batería: Luis. Bajo: Pablo (marcó que no puede). Eléctrica: Tomás y Daniela (tú). Acústica: falta. Teclas: Elena. Sax: Bruno. Console: Rafa",
            sunday.spoken,
        )
        assertEquals("Sábado 9 de enero, sin publicar. Líderes: Marcos. BGVs: falta. Banda: falta", saturday.spoken)
        assertEquals("No hay servicios en marzo.", MonthRolesCopy.empty("2027-03"))
    }

    @Test fun itOpensOnTheMonthBeingPrepared() {
        val drafts = roles().services.filter { !it.published }.map { it.draft }
        assertEquals("2027-01", MonthRolesStore.start(drafts.reversed(), "2026-12-26"))
        assertEquals("2026-12", MonthRolesStore.start(emptyList(), "2026-12-26"))
        assertEquals("2026-12", MonthRolesStore.start(null, "2026-12-26"))
    }

    private fun store(
        services: suspend (String) -> AdminRead<ServicesResponse> = { AdminRead.Failed("") },
        month: suspend (String) -> AdminRead<MonthRolesResponse>,
    ) = MonthRolesStore("2027-01", MonthRolesStore.Calls(month, services))

    @Test fun aFailedReadKeepsTheMonthOnScreen() = runBlocking {
        val answers = ArrayDeque(listOf(AdminRead.Loaded(roles()), AdminRead.Failed(AppController.NO_CONNECTION), AdminRead.Loaded(roles())))
        val store = store { answers.removeFirst() }
        assertTrue(store.load())
        assertFalse(store.load())
        assertEquals(roles(), (store.state.value.load as AdminRead.Loaded).value)
        assertEquals(AppController.NO_CONNECTION, store.state.value.banner)
        assertTrue(store.load())
        assertNull(store.state.value.banner)
    }

    @Test fun aMonthAlreadyReadShowsAtOnce() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        var reads = 0
        val store = store { month ->
            if (++reads == 3) gate.await()
            AdminRead.Loaded(MonthRolesResponse(month = month))
        }
        store.load()
        store.show("2027-02")
        val back = launch { store.show("2027-01") }
        yield()
        assertEquals("2027-01", store.state.value.month)
        assertEquals("2027-01", (store.state.value.load as AdminRead.Loaded).value.month)
        gate.complete(Unit)
        back.join()
    }

    /** Two taps on the arrow: the first month's late answer never lands under the second month's name. */
    @Test fun onlyTheNewestReadLands() = runBlocking {
        val late = CompletableDeferred<Unit>()
        val store = store { month ->
            if (month == "2027-02") late.await()
            AdminRead.Loaded(MonthRolesResponse(month = month))
        }
        val first = launch { store.show("2027-02") }
        yield()
        store.show("2027-03")
        late.complete(Unit)
        first.join()
        assertEquals("2027-03", store.state.value.month)
        assertEquals("2027-03", (store.state.value.load as AdminRead.Loaded).value.month)
    }

    @Test fun anAdminNoMoreSeesNothingOfWhatWasRead() = runBlocking {
        val answers = ArrayDeque(listOf(AdminRead.Loaded(roles()), AdminRead.Forbidden, AdminRead.Failed("")))
        val store = store { answers.removeFirst() }
        store.load()
        store.load()
        assertEquals(AdminRead.Forbidden, store.state.value.load)
        store.show("2027-02")
        assertFalse(store.state.value.load is AdminRead.Loaded)
    }

    @Test fun aPublishedServiceThatCannotBeReadSaysSo() = runBlocking {
        val sunday = roles().services.first()
        val answers = ArrayDeque<AdminRead<ServicesResponse>>(listOf(AdminRead.Failed(""), AdminRead.Loaded(ServicesResponse("2026-12-26", emptyList()))))
        val store = store(services = { answers.removeFirst() }) { AdminRead.Loaded(roles()) }
        store.load()
        repeat(2) {
            assertNull(store.open(sunday))
            assertEquals(MonthRolesCopy.OPEN_FAILED, store.state.value.banner)
            assertNull(store.state.value.opening)
        }
    }
}
