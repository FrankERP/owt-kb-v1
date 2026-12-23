package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The iPhone's ServicesExtrasTests.swift case for case (N-SV1): both goldens the server suite builds, D5's choosability
// in both directions, D7's outcomes (unknown → one read → landed / not landed / offline) and D11's subtitles; plus the
// sheet's controller, the integrity store and the doors.

private fun side(
    id: String, date: String = "2026-12-20", kind: ServiceKind = ServiceKind.Sunday, rev: String = "r1",
    people: Int = 1, missing: Int = 0, past: Boolean = false, published: Boolean = true, lineup: String = "L",
) = BandSide(
    id = id, rev = rev, kind = kind, date = date, time = null, title = "domingo ${date.takeLast(2)} dic",
    published = published, past = past,
    band = if (people > 0) listOf(BandSeat("Bajo", BandSeat.State.Person, "Luis")) else emptyList(),
    people = people, missing = missing, lineup = lineup,
)

class ServicesExtrasTest {
    private val band: JsonObject = BackstageJson.parseToJsonElement(File("../../contract/band-copy-bodies.json").readText()).jsonObject
    private val integrity: JsonObject = BackstageJson.parseToJsonElement(File("../../contract/service-integrity-bodies.json").readText()).jsonObject

    private fun answer(key: String): ByteArray = band["answers"]!!.jsonObject[key].toString().encodeToByteArray()

    private fun golden(): BandCopyRead = (BandCopyReadOutcome.from(200, band["listAnswer"].toString().encodeToByteArray()) as BandCopyReadOutcome.Loaded).read

    // MARK: The wire

    @Test fun goldenListDecodes() {
        val read = golden()
        assertEquals("sun-1213", read.here.id)
        assertEquals(listOf(BandSeat.State.Person, BandSeat.State.Empty, BandSeat.State.Missing), read.here.band.map { it.state })
        assertEquals("Luis", read.here.band.first().name)
        assertNull(read.here.band[2].name)
        assertEquals(listOf("sun-1206", "sat-1219", "special-1224"), read.others.map { it.id })
        assertEquals(ServiceKind.Special, read.others[2].kind)
        assertEquals("19:00", read.others[2].time)
        assertFalse(read.others[1].published)
        assertTrue(read.others[0].past)
        assertEquals("Bajo: Luis · Guitarra: persona que ya no existe", read.here.bandLine)
        assertEquals("Sin banda", read.others[1].bandLine)
    }

    @Test fun copyBodyIsTheGolden() {
        val body = BandCopyBody(BandCopyBody.Side("sun-1206", "r2"), BandCopyBody.Side("sun-1213", "r1"))
        assertEquals(band["copyBody"], body.json())
    }

    @Test fun everyCopyAnswer() {
        assertEquals(BandCopyOutcome.Copied(3), BandCopyOutcome.from(200, answer("copied")))
        assertEquals(BandCopyOutcome.Changed, BandCopyOutcome.from(409, answer("changed")))
        assertEquals(BandCopyOutcome.Stuck, BandCopyOutcome.from(409, answer("stuck")))
        assertEquals(BandCopyOutcome.Clash(listOf("Anel quedaría en Bajo y en BGV.")), BandCopyOutcome.from(409, answer("clash")))
        assertEquals(BandCopyOutcome.Dangling(1), BandCopyOutcome.from(409, answer("dangling")))
        assertEquals(BandCopyOutcome.Blocked, BandCopyOutcome.from(409, answer("blocked")))
        assertEquals(BandCopyOutcome.Invalid, BandCopyOutcome.from(400, answer("invalid")))
        assertEquals(BandCopyOutcome.NotFound, BandCopyOutcome.from(404, answer("notFound")))
        assertEquals(BandCopyOutcome.Forbidden, BandCopyOutcome.from(403, ByteArray(0)))
        assertEquals(BandCopyOutcome.Unavailable, BandCopyOutcome.from(503, """{"error":"temporarily_unavailable"}""".encodeToByteArray()))
        // D7: anything the app cannot read for sure may have landed.
        assertEquals(BandCopyOutcome.Unknown, BandCopyOutcome.from(500, answer("failed")))
        assertEquals(BandCopyOutcome.Unknown, BandCopyOutcome.from(503, "<html>".encodeToByteArray()))
        assertEquals(BandCopyOutcome.Unknown, BandCopyOutcome.from(502, ByteArray(0)))
        assertEquals(BandCopyOutcome.Unknown, BandCopyOutcome.from(429, ByteArray(0)))
        assertEquals(BandCopyOutcome.Unknown, BandCopyOutcome.from(200, "{}".encodeToByteArray()))
    }

    @Test fun readAnswers() {
        assertEquals(BandCopyReadOutcome.NotFound, BandCopyReadOutcome.from(404, answer("notFound")))
        assertEquals(BandCopyReadOutcome.Ambiguous, BandCopyReadOutcome.from(409, answer("ambiguous")))
        assertEquals(BandCopyReadOutcome.Forbidden, BandCopyReadOutcome.from(403, ByteArray(0)))
        assertEquals(BandCopyReadOutcome.Failed, BandCopyReadOutcome.from(503, """{"error":"temporarily_unavailable"}""".encodeToByteArray()))
        assertEquals(BandCopyReadOutcome.Failed, BandCopyReadOutcome.from(200, "[]".encodeToByteArray()))
    }

    // MARK: D5: what can be chosen

    @Test fun goldenTakeSaysHereOnceAndListsOnlyFutureRows() {
        val read = golden()
        val state = BandCopyState("sun-1213")
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        assertEquals(BandCopyState.Direction.Take, state.direction)
        assertEquals(listOf("sat-1219", "special-1224"), state.rows(read).map { it.id })
        assertEquals(BandCopyCopy.HERE_MISSING, state.hereProblem(read))
        for (row in state.rows(read)) {
            assertNull(state.reason(row, read))
            assertFalse(state.choosable(row, read))
        }
    }

    @Test fun goldenBringJudgesEachRow() {
        val read = golden()
        val state = BandCopyState("sun-1213")
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        state.direction = BandCopyState.Direction.Bring
        assertNull(state.hereProblem(read))
        assertEquals(listOf("sun-1206", "sat-1219", "special-1224"), state.rows(read).map { it.id })
        // Last Sunday's band onto this one: a past SOURCE is fine.
        assertNull(state.reason(read.others[0], read))
        assertTrue(state.choosable(read.others[0], read))
        val pair = state.pair(read.others[0], read)
        assertEquals("sun-1206", pair.source.id)
        assertEquals("sun-1213", pair.target.id)
        assertEquals(BandCopyCopy.NOTHING_TO_COPY, state.reason(read.others[1], read))
        assertEquals(BandCopyCopy.MISSING_HERE, state.reason(read.others[2], read))
    }

    @Test fun takeRules() {
        val here = side("here", lineup = "A")
        val read = BandCopyRead(
            here,
            listOf(side("past", date = "2026-12-06", past = true, lineup = "B"), side("same", lineup = "A"), side("empty", people = 0, lineup = "C"), side("ok", lineup = "D")),
        )
        val state = BandCopyState("here")
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        assertEquals(listOf("same", "empty", "ok"), state.rows(read).map { it.id })
        assertEquals(BandCopyCopy.SAME_BAND, state.reason(read.others[1], read))
        // An empty TARGET is fine: it receives the band.
        assertNull(state.reason(read.others[2], read))
        assertTrue(state.choosable(read.others[3], read))
        // Here with no band: the whole list is unchoosable, said once.
        val bare = BandCopyRead(side("here", people = 0, lineup = "Z"), read.others)
        assertEquals(BandCopyCopy.HERE_EMPTY, state.hereProblem(bare))
        assertFalse(state.choosable(bare.others[3], bare))
    }

    @Test fun bringRefusesAPastTargetAndAPastSourceWithAMissingPerson() {
        val read = BandCopyRead(side("here", past = true, lineup = "A"), listOf(side("old", date = "2026-12-06", missing = 1, past = true, lineup = "B"), side("new", lineup = "C")))
        val state = BandCopyState("here")
        state.direction = BandCopyState.Direction.Bring
        assertEquals(BandCopyCopy.MISSING_PAST, state.reason(read.others[0], read))
        assertEquals(BandCopyCopy.PAST_DAY, state.reason(read.others[1], read))
    }

    // MARK: D7: the write

    private fun clean(): Pair<BandCopyState, BandCopyRead> {
        val read = BandCopyRead(side("here", rev = "h1", lineup = "A"), listOf(side("there", rev = "t1", lineup = "B")))
        val state = BandCopyState("here")
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        return state to read
    }

    @Test fun theSheetLocksWhileSending() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        assertTrue(state.busy)
        assertFalse(state.choosable(read.others[0], read))
        assertTrue(state.sendingTo(read.others[0]))
        assertEquals(BandCopyState.Next.Close(2), state.answer(BandCopyOutcome.Copied(2), pair))
        // Landed: still locked until the sheet closes (the lists read first).
        assertTrue(state.busy)
        assertFalse(state.choosable(read.others[0], read))
    }

    @Test fun changedReadsAgain() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        assertEquals(BandCopyState.Next.Reread, state.answer(BandCopyOutcome.Changed, pair))
        assertEquals(BandCopyCopy.CHANGED, state.message?.text)
    }

    @Test fun blockedPairIsNotOfferedUntilNewRevisions() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        assertEquals(BandCopyState.Next.Reread, state.answer(BandCopyOutcome.Blocked, pair))
        assertEquals(BandCopyCopy.BLOCKED, state.message?.text)
        state.beginRead()
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        assertEquals(BandCopyCopy.BLOCKED_ROW, state.reason(read.others[0], read))
        val fresh = BandCopyRead(side("here", rev = "h2", lineup = "A"), listOf(side("there", rev = "t2", lineup = "B")))
        state.readLanded(BandCopyReadOutcome.Loaded(fresh))
        assertTrue(state.choosable(fresh.others[0], fresh))
    }

    @Test fun stuckIsRefusedToo() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        assertEquals(BandCopyState.Next.Reread, state.answer(BandCopyOutcome.Stuck, pair))
        assertEquals(BandCopyState.Tone.Danger, state.message?.tone)
        assertFalse(state.choosable(read.others[0], read))
    }

    @Test fun clashStaysWithTheServerSentences() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        assertEquals(BandCopyState.Next.Stay, state.answer(BandCopyOutcome.Clash(listOf("Anel quedaría en Bajo y en BGV.")), pair))
        assertEquals("Anel quedaría en Bajo y en BGV. " + BandCopyCopy.CLASH_FIX, state.message?.text)
    }

    @Test fun unknownLandedWhenTheLineupsMatchInOneRead() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        assertEquals(BandCopyState.Next.Settle, state.answer(BandCopyOutcome.Unknown, pair))
        state.beginRead()
        assertTrue(state.busy)
        val after = BandCopyRead(side("here", rev = "h1", lineup = "A"), listOf(side("there", rev = "t9", lineup = "A")))
        assertTrue(state.settle(BandCopyReadOutcome.Loaded(after), pair))
        assertTrue(state.busy)
    }

    @Test fun unknownNotLandedOffersNewRevisions() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        state.answer(BandCopyOutcome.Unknown, pair)
        val after = BandCopyRead(side("here", rev = "h3", lineup = "A"), listOf(side("there", rev = "t3", lineup = "B")))
        assertFalse(state.settle(BandCopyReadOutcome.Loaded(after), pair))
        assertEquals(BandCopyCopy.UNCONFIRMED, state.message?.text)
        assertTrue(state.choosable(after.others[0], after))
        assertEquals("t3", state.pair(after.others[0], after).target.rev)
    }

    @Test fun unknownOfflineLocksUntilARead() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        state.answer(BandCopyOutcome.Unknown, pair)
        assertFalse(state.settle(BandCopyReadOutcome.Failed, pair))
        assertTrue(state.unsettled)
        assertEquals(BandCopyCopy.OFFLINE, state.message?.text)
        assertFalse(state.choosable(read.others[0], read))
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        assertTrue(state.choosable(read.others[0], read))
    }

    @Test fun firstReadFailuresHaveTheirOwnState() {
        for ((outcome, problem) in listOf(
            BandCopyReadOutcome.NotFound to BandCopyState.Problem.NotFound,
            BandCopyReadOutcome.Ambiguous to BandCopyState.Problem.Ambiguous,
            BandCopyReadOutcome.Failed to BandCopyState.Problem.Failed,
        )) {
            val state = BandCopyState("x")
            state.readLanded(outcome)
            assertEquals(problem, state.problem)
        }
    }

    @Test fun askedForReadClearsTheMessageAnAnswerReadKeepsIt() {
        val (state, read) = clean()
        val pair = state.pair(read.others[0], read)
        state.begin(pair)
        state.answer(BandCopyOutcome.Changed, pair)
        state.beginRead()
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        assertEquals(BandCopyCopy.CHANGED, state.message?.text)
        state.beginRead(clearing = true)
        state.readLanded(BandCopyReadOutcome.Loaded(read))
        assertNull(state.message)
    }

    @Test fun laterFailedReadKeepsTheList() {
        val (state, _) = clean()
        state.readLanded(BandCopyReadOutcome.Failed)
        assertNotNull(state.read)
        assertNull(state.problem)
        assertEquals(BandCopyCopy.LOAD_FAILED, state.message?.text)
    }

    @Test fun words() {
        val source = side("a", date = "2026-12-12", kind = ServiceKind.Saturday)
        val target = BandSide(
            id = "b", rev = "r", kind = ServiceKind.Sunday, date = "2026-12-13", time = null, title = "domingo 13 dic",
            published = true, past = false, band = listOf(BandSeat("Batería", BandSeat.State.Person, "Anel")), people = 1, missing = 0, lineup = "x",
        )
        assertEquals("Domingo 13 dic pierde su banda: Batería: Anel.", BandCopyCopy.loses(target))
        assertEquals("Copiar la banda del domingo 12 dic al domingo 13 dic", BandCopyCopy.confirmTitle(source, target))
        assertEquals("Domingo 13 dic pierde su banda: Batería: Anel.\n" + BandCopyCopy.NOTIFIES, BandCopyCopy.confirmation(BandCopyState.Pair(source, target)))
        assertEquals("Domingo 12 dic pierde su banda: Bajo: Luis.", BandCopyCopy.confirmation(BandCopyState.Pair(target, source.copy(published = false))))
    }

    @Test fun weeksRunMondayToSunday() {
        val rows = listOf(
            side("sat", date = "2026-12-12", kind = ServiceKind.Saturday),
            side("sun", date = "2026-12-13"),
            side("eve", date = "2026-12-24", kind = ServiceKind.Special),
            side("sun2", date = "2026-12-27"),
        )
        assertEquals("2026-12-07", BandCopyWeeks.monday("2026-12-13"))
        assertEquals("2026-12-07", BandCopyWeeks.monday("2026-12-07"))
        val weeks = BandCopyWeeks.group(rows)
        assertEquals(listOf("2026-12-07", "2026-12-21"), weeks.map { it.id })
        assertEquals(listOf(listOf("sat", "sun"), listOf("eve", "sun2")), weeks.map { week -> week.rows.map { it.id } })
        assertEquals("Semana del 7 dic", weeks[0].label)
    }

    // MARK: «Datos de servicios»

    private fun integrityLoad(key: String): IntegrityLoad = IntegrityLoad.from(200, integrity[key].toString().encodeToByteArray())

    @Test fun integrityGoldens() {
        val issues = (integrityLoad("issues") as IntegrityLoad.Loaded).answer
        assertFalse(issues.clean)
        assertEquals(2, issues.total)
        assertEquals("2 problemas", issues.summary)
        assertEquals(listOf("sun-a", "sun-b"), issues.general.first().ids)
        assertNull(issues.general.first().brokenRefs)
        assertEquals("sun-1213", issues.inServices.first().service.id)
        assertEquals(ServiceKind.Sunday, issues.inServices.first().service.kind)
        assertEquals(1, issues.inServices.first().entries.first().brokenRefs)

        val clean = integrityLoad("clean") as IntegrityLoad.Loaded
        assertTrue(clean.answer.clean)
        assertEquals("Todo en orden", IntegrityCopy.subtitle(clean))

        val incomplete = integrityLoad("incomplete") as IntegrityLoad.Loaded
        assertTrue(incomplete.answer.incomplete)
        assertEquals("1 problema · puede haber más", IntegrityCopy.subtitle(incomplete))
    }

    @Test fun integrityFailureIsNeverClean() {
        assertEquals(IntegrityLoad.Failed, IntegrityLoad.from(503, """{"error":"temporarily_unavailable"}""".encodeToByteArray()))
        assertEquals(IntegrityLoad.Failed, IntegrityLoad.from(200, "{}".encodeToByteArray()))
        assertEquals(IntegrityLoad.Forbidden, IntegrityLoad.from(403, ByteArray(0)))
        assertEquals("No se pudo revisar", IntegrityCopy.subtitle(IntegrityLoad.Failed))
        assertEquals("Revisando…", IntegrityCopy.subtitle(null))
        assertEquals("2 referencias a personas que ya no existen", IntegrityCopy.brokenRefs(2))
        assertEquals("a\nb", IntegrityCopy.clipboard(listOf("a", "b")))
    }

    /** The closed row warns only for what its rows flag: an unfinished «Generar mes» and integrity problems. */
    @Test fun optionsFoldWarnsOnlyForWhatNeedsALook() {
        val issues = integrityLoad("issues")
        val clean = integrityLoad("clean")
        assertNull(AdminOptionsCopy.attention(false, clean))
        assertNull(AdminOptionsCopy.attention(false, null))
        assertNull(AdminOptionsCopy.attention(false, IntegrityLoad.Failed))
        assertNull(AdminOptionsCopy.attention(false, IntegrityLoad.Forbidden))
        assertEquals("Datos de servicios con avisos", AdminOptionsCopy.attention(false, issues))
        assertEquals("Creación sin terminar", AdminOptionsCopy.attention(true, clean))
        assertEquals("Creación sin terminar · Datos de servicios con avisos", AdminOptionsCopy.attention(true, issues))
    }
}

class ServicesExtrasControllersTest {
    private val read = BandCopyRead(side("here", rev = "h1", lineup = "A"), listOf(side("there", rev = "t1", lineup = "B")))

    @Test fun aCopyWhoseAnswerWasLostIsSettledByOneReadNeverResent() = runBlocking {
        val reads = ArrayDeque<BandCopyReadOutcome>(listOf(BandCopyReadOutcome.Loaded(read)))
        val copies = mutableListOf<BandCopyBody>()
        var copied = 0
        val refused = mutableSetOf<String>()
        val controller = BandCopyController(
            "here",
            BandCopyController.Calls(
                read = { reads.removeFirstOrNull() ?: BandCopyReadOutcome.Failed },
                copy = { copies.add(it); BandCopyOutcome.Unknown },
                copied = { copied++ },
            ),
            refused,
        )
        controller.open()
        assertNotNull(controller.state.value.band.read)
        controller.choose(read.others[0])
        assertEquals("here", controller.state.value.confirming?.source?.id)
        reads.add(BandCopyReadOutcome.Loaded(BandCopyRead(side("here", rev = "h1", lineup = "A"), listOf(side("there", rev = "t2", lineup = "A")))))
        controller.copy()
        assertEquals(1, copies.size)
        assertEquals(BandCopyBody(BandCopyBody.Side("here", "h1"), BandCopyBody.Side("there", "t1")), copies[0])
        assertEquals(1, controller.state.value.copies)
        assertEquals(1, copied)
        assertFalse(controller.state.value.canClose)
    }

    @Test fun aBlockedPairIsRememberedForTheSession() = runBlocking {
        val refused = mutableSetOf<String>()
        fun controller() = BandCopyController(
            "here",
            BandCopyController.Calls(read = { BandCopyReadOutcome.Loaded(read) }, copy = { BandCopyOutcome.Blocked }, copied = {}),
            refused,
        )
        val first = controller()
        first.open()
        first.choose(read.others[0])
        first.copy()
        assertEquals(BandCopyCopy.BLOCKED, first.state.value.band.message?.text)
        assertEquals(1, refused.size)
        // The sheet opened again: the same pair is still not offered.
        val second = controller()
        second.open()
        assertEquals(BandCopyCopy.BLOCKED_ROW, second.state.value.band.reason(read.others[0], read))
        second.choose(read.others[0])
        assertNull(second.state.value.confirming)
    }

    @Test fun theIntegrityStoreReadsAtMostEveryFiveMinutesAndAFailureNeverReadsClean() = runBlocking {
        var now = 0L
        val answers = ArrayDeque<IntegrityLoad>()
        var reads = 0
        val clean = IntegrityLoad.Loaded(IntegrityAnswer(clean = true, summary = "Todo en orden"))
        val store = ServiceIntegrityStore(ServiceIntegrityStore.Calls { reads++; answers.removeFirstOrNull() ?: IntegrityLoad.Failed }, now = { now })
        answers.add(clean)
        store.loadIfNeeded()
        assertEquals(clean, store.state.value.entry)
        now += 60_000
        store.loadIfNeeded()
        assertEquals("fresh: no read", 1, reads)
        now += ServiceIntegrityStore.FRESH_MILLIS
        store.loadIfNeeded()
        assertEquals(2, reads)
        assertEquals("the list stays", clean, store.state.value.load)
        assertEquals("the entry says it could not check", IntegrityLoad.Failed, store.state.value.entry)
        assertEquals(IntegrityCopy.FAILED, store.state.value.banner)
        store.loadIfNeeded()
        assertEquals("a stale list reads again on the next visit", 3, reads)
    }

    @Test fun theDoors() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/admin/band-copy/sun-1213", ScriptedTransport.Reply(409, """{"error":"ambiguous"}"""))
        transport.enqueue("/api/app/v1/admin/band-copy", ScriptedTransport.Reply(200, """{"status":"copied","copied":2}"""))
        transport.enqueue("/api/app/v1/admin/service-integrity", ScriptedTransport.Reply(403, "{}"))
        val client = adminApi(transport)
        assertEquals(BandCopyReadOutcome.Ambiguous, client.bandCopyRead("sun-1213"))
        val body = BandCopyBody(BandCopyBody.Side("a", "1"), BandCopyBody.Side("b", "2"))
        assertEquals(BandCopyOutcome.Copied(2), client.bandCopy(body))
        val post = transport.requests("/api/app/v1/admin/band-copy").single()
        assertEquals("POST", post.method)
        assertEquals(body.json(), BackstageJson.parseToJsonElement(post.bodyText!!))
        assertEquals(IntegrityLoad.Forbidden, client.serviceIntegrity())
        assertEquals("a lost copy may have landed", BandCopyOutcome.Unknown, client.bandCopy(body))
        assertEquals(BandCopyReadOutcome.Failed, client.bandCopyRead("sun-1213"))
        assertEquals(IntegrityLoad.Failed, client.serviceIntegrity())
    }
}
