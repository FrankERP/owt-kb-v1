package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The iPhone's PublicationTests.swift case for case (A-W3): the wire, the card's action rule, the lost-answer rule, the
// confirmation closing on a changed read, and the read tickets; plus the controller and the doors on Android.

internal object PublicationJson {
    const val DRAFT_READY = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":["Luis"]},
      "team": [{"seat":"Líder","names":["Luis"]},{"seat":"Voces","names":["Anel","Sara"]},{"seat":"Bajo","names":["Beto"]}],
      "setlist": "ready",
      "state": "draft",
      "rev": "r1",
      "ready": true,
      "canPublish": true,
      "canOverride": false,
      "canUnpublish": false,
      "workflow": [],
      "hard": [],
      "refusals": [],
      "assignees": 4
    }
    """

    const val DRAFT_OVERRIDE = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":["Luis"]},
      "team": [{"seat":"Líder","names":["Luis"]}],
      "setlist": "incomplete",
      "state": "draft",
      "rev": "r1",
      "ready": false,
      "canPublish": false,
      "canOverride": true,
      "canUnpublish": false,
      "workflow": [{"code":"incomplete_setlist","label":"el setlist está incompleto"},{"code":"missing_seats","label":"faltan lugares por llenar"}],
      "hard": [],
      "refusals": [{"code":"not_ready","label":"no está listo"}],
      "assignees": 1
    }
    """

    const val DRAFT_HARD = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":[]},
      "team": [],
      "setlist": "other",
      "state": "draft",
      "rev": "r1",
      "ready": false,
      "canPublish": false,
      "canOverride": false,
      "canUnpublish": false,
      "workflow": [],
      "hard": [{"code":"duplicate_setlist","label":"tiene un setlist duplicado"}],
      "refusals": [{"code":"hard_integrity_blocker","label":"hay un problema de datos"}],
      "assignees": 0
    }
    """

    const val PUBLISHED = """
    {
      "service": {"id":"sun-1","kind":"sunday","date":"2026-12-06","time":null,"title":"Domingo","leads":["Luis"]},
      "team": [{"seat":"Líder","names":["Luis"]}],
      "setlist": "ready",
      "state": "published",
      "rev": "r2",
      "ready": false,
      "canPublish": false,
      "canOverride": false,
      "canUnpublish": true,
      "workflow": [],
      "hard": [],
      "refusals": [{"code":"already_published","label":"ya está publicado"}],
      "assignees": 1
    }
    """

    fun decode(json: String): Publication = BackstageJson.decodeFromString(Publication.serializer(), json)

    fun variant(json: String, from: String, to: String): Publication {
        check(json.contains(from)) { from }
        return decode(json.replace(from, to))
    }
}

class PublicationTest {
    private fun decode(json: String) = PublicationJson.decode(json)
    private fun variant(json: String, from: String, to: String) = PublicationJson.variant(json, from, to)

    private fun adopted(read: Publication): PublicationState {
        val state = PublicationState()
        assertTrue(state.adopt(read, state.startRead()))
        return state
    }

    // The wire

    @Test fun theReadDecodes() {
        val read = decode(PublicationJson.DRAFT_OVERRIDE)
        assertEquals("Domingo", read.service.title)
        assertNull(read.service.time)
        assertEquals(Publication.State.Draft, read.state)
        assertEquals("r1", read.rev)
        assertEquals(listOf("incomplete_setlist", "missing_seats"), read.workflow.map { it.code })
        assertEquals(listOf(Publication.Seat("Líder", listOf("Luis"))), read.team)
        assertEquals(1, read.assignees)
        assertNull(variant(PublicationJson.PUBLISHED, "\"rev\": \"r2\"", "\"rev\": null").rev)
    }

    /** Each body is the contract's, key for key (no `acknowledgedBlockers: null`). */
    @Test fun theWriteBodiesAreExactlyTheContractsBodies() {
        val contract = BackstageJson.parseToJsonElement(File("../../contract/publication-bodies.json").readText()).jsonObject
        val cases = contract["cases"]!!.jsonArray
        assertEquals(3, cases.size)
        for (c in cases) {
            val name = c.jsonObject["name"]!!.jsonPrimitive.content
            val theirs = c.jsonObject["body"]!!.jsonObject
            val rev = theirs["rev"]!!.jsonPrimitive.content
            val encoded = when (c.jsonObject["door"]!!.jsonPrimitive.content) {
                "publish" -> PublishBody(rev, (theirs["acknowledgedBlockers"] as? JsonArray)?.map { it.jsonPrimitive.content }).encoded()
                "unpublish" -> UnpublishBody(rev).encoded()
                else -> error("unknown door in $name")
            }
            assertEquals(name, theirs, BackstageJson.parseToJsonElement(encoded.decodeToString()))
        }
    }

    @Test fun anAnswerIsReadFromItsStatusAndCodeOnly() {
        fun from(status: Int, body: String) = PublicationWriteOutcome.from(status, body.encodeToByteArray())
        assertEquals(PublicationWriteOutcome.Done, from(200, """{"published":true}"""))
        assertEquals(PublicationWriteOutcome.Done, from(200, """{"unpublished":true}"""))
        assertEquals(PublicationWriteOutcome.Unknown, from(200, "<html>"))
        assertEquals(PublicationWriteOutcome.Refused("stale_revision"), from(409, """{"error":"stale_revision","conflict":true}"""))
        assertEquals(PublicationWriteOutcome.Refused("bootstrap_completed_reload"), from(409, """{"error":"bootstrap_completed_reload"}"""))
        assertEquals(PublicationWriteOutcome.Refused("invalid_request"), from(400, """{"error":"invalid_request"}"""))
        assertEquals(PublicationWriteOutcome.Refused("not_found"), from(404, """{"error":"not_found"}"""))
        assertEquals(PublicationWriteOutcome.Refused("error"), from(409, "nope"))
        assertEquals(PublicationWriteOutcome.Forbidden, from(403, "{}"))
        for (status in listOf(500, 502, 503, 504)) assertEquals("$status", PublicationWriteOutcome.Unknown, from(status, "{}"))
    }

    // The card

    @Test fun theCardOffersOneActionFromTheRead() {
        assertEquals(PublicationRules.Action.Publish, PublicationRules.action(decode(PublicationJson.DRAFT_READY)))
        assertEquals(
            PublicationRules.Action.Override(listOf("el setlist está incompleto", "faltan lugares por llenar")),
            PublicationRules.action(decode(PublicationJson.DRAFT_OVERRIDE)),
        )
        assertEquals(PublicationRules.Action.Blocked(listOf("tiene un setlist duplicado")), PublicationRules.action(decode(PublicationJson.DRAFT_HARD)))
        val refusalsOnly = variant(PublicationJson.DRAFT_HARD, "\"hard\": [{\"code\":\"duplicate_setlist\",\"label\":\"tiene un setlist duplicado\"}]", "\"hard\": []")
        assertEquals(PublicationRules.Action.Blocked(listOf("hay un problema de datos")), PublicationRules.action(refusalsOnly))
        assertEquals(PublicationRules.Action.AlreadyPublished, PublicationRules.action(decode(PublicationJson.PUBLISHED)))
    }

    @Test fun theNotifyLineCountsPeople() {
        assertEquals("Nadie está asignado todavía.", PublicationRules.notifyLine(0))
        assertTrue(PublicationRules.notifyLine(1).startsWith("Se avisa a la persona asignada"))
        assertTrue(PublicationRules.notifyLine(4).startsWith("Se avisa a las 4 personas asignadas"))
    }

    @Test fun refusalLinesByCode() {
        assertTrue(PublicationRules.refusalCopy("stale_revision").startsWith("El servicio cambió"))
        assertTrue(PublicationRules.refusalCopy("ambiguous_target").contains("Revísalo en la web"))
        assertEquals(PublicationRules.MISSING_COPY, PublicationRules.refusalCopy("not_found"))
        assertTrue(PublicationRules.refusalCopy("bootstrap_completed_reload").contains("Vuelve a intentar"))
        assertTrue(PublicationRules.refusalCopy("bootstrap_outcome_unknown").contains("Revísalo en la web"))
        assertEquals("No se pudo. Intenta de nuevo.", PublicationRules.refusalCopy("whatever"))
    }

    // The write and its body

    @Test fun theWriteSendsTheConfirmationsOwnRevisionAndCodes() {
        val state = adopted(decode(PublicationJson.DRAFT_OVERRIDE))
        assertFalse(state.openConfirmation(PublicationWrite.Publish))
        assertTrue(state.openConfirmation(PublicationWrite.Override))
        assertEquals(
            PublicationState.WriteRequest.Publish(PublishBody("r1", listOf("incomplete_setlist", "missing_seats"))),
            state.beginWrite(),
        )
        assertTrue(state.busy)
        assertNull(state.beginWrite())
        state.cancelConfirmation()
        assertNotNull("no cancel while the write is on its way", state.confirming)
    }

    @Test fun aPublishWithoutAcknowledgementsSendsNone() {
        val state = adopted(decode(PublicationJson.DRAFT_READY))
        assertTrue(state.openConfirmation(PublicationWrite.Publish))
        val request = state.beginWrite()
        assertEquals(PublicationState.WriteRequest.Publish(PublishBody("r1")), request)
        assertEquals("""{"rev":"r1"}""", (request as PublicationState.WriteRequest.Publish).body.encoded().decodeToString())
        assertEquals(PublicationState.Settled.Landed(PublicationWrite.Publish), state.answered(PublicationWriteOutcome.Done))
        assertFalse(state.busy)
        assertNull(state.confirming)
    }

    @Test fun nothingIsOfferedWithoutARevision() {
        val state = adopted(variant(PublicationJson.PUBLISHED, "\"rev\": \"r2\"", "\"rev\": null"))
        assertFalse(state.openConfirmation(PublicationWrite.Unpublish))
        assertNull(state.beginWrite())
    }

    @Test fun aRefusalEndsTheWriteWithItsLine() {
        val state = adopted(decode(PublicationJson.PUBLISHED))
        assertTrue(state.openConfirmation(PublicationWrite.Unpublish))
        assertEquals(PublicationState.WriteRequest.Unpublish(UnpublishBody("r2")), state.beginWrite())
        assertEquals(PublicationState.Settled.Stays, state.answered(PublicationWriteOutcome.Refused("stale_revision")))
        assertEquals(PublicationState.Phase.Idle, state.phase)
        assertNull(state.confirming)
        assertEquals(PublicationRules.refusalCopy("stale_revision"), state.notice)
    }

    // The lost answer

    @Test fun aLostAnswerIsSettledByOneReadThatShowsItLanded() {
        val state = adopted(decode(PublicationJson.DRAFT_READY))
        state.openConfirmation(PublicationWrite.Publish)
        state.beginWrite()
        assertEquals(PublicationState.Settled.Check, state.answered(PublicationWriteOutcome.Unknown))
        assertEquals(PublicationState.Phase.Checking(PublicationWrite.Publish), state.phase)
        assertTrue(state.busy)
        assertEquals(PublicationState.Settled.Landed(PublicationWrite.Publish), state.settleCheck(decode(PublicationJson.PUBLISHED)))
        assertEquals(PublicationState.Phase.Idle, state.phase)
    }

    @Test fun aFailedCheckIsUnknownAndOnlyAnotherReadEndsIt() {
        val state = adopted(decode(PublicationJson.DRAFT_READY))
        state.openConfirmation(PublicationWrite.Publish)
        state.beginWrite()
        state.answered(PublicationWriteOutcome.Unknown)
        assertEquals(PublicationState.Settled.Stays, state.settleCheck(null))
        assertEquals(PublicationState.Phase.Unknown(PublicationWrite.Publish), state.phase)
        assertEquals(PublicationRules.UNKNOWN_COPY, state.notice)
        assertFalse(state.busy)
        assertNull(state.beginWrite())
        assertFalse(state.openConfirmation(PublicationWrite.Publish))
        assertFalse(state.adopt(decode(PublicationJson.DRAFT_READY), state.startRead()))
        assertTrue(state.recheck())
        assertEquals(PublicationState.Phase.Checking(PublicationWrite.Publish), state.phase)
    }

    @Test fun theActionComesBackOnlyFromACheckThatShowsTheOldState() {
        val state = adopted(decode(PublicationJson.DRAFT_READY))
        state.openConfirmation(PublicationWrite.Publish)
        state.beginWrite()
        state.answered(PublicationWriteOutcome.Unknown)
        val stillDraft = variant(PublicationJson.DRAFT_READY, "\"rev\": \"r1\"", "\"rev\": \"r3\"")
        assertEquals(PublicationState.Settled.Stays, state.settleCheck(stillDraft))
        assertEquals(PublicationRules.NOT_CONFIRMED_COPY, state.notice)
        assertNull(state.confirming)
        assertTrue(state.openConfirmation(PublicationWrite.Publish))
        assertEquals(PublicationState.WriteRequest.Publish(PublishBody("r3")), state.beginWrite())
    }

    @Test fun anUnpublishLandsWhenTheCheckShowsADraft() {
        val state = adopted(decode(PublicationJson.PUBLISHED))
        state.openConfirmation(PublicationWrite.Unpublish)
        state.beginWrite()
        assertEquals(PublicationState.Settled.Check, state.answered(PublicationWriteOutcome.Unknown))
        assertEquals(PublicationState.Settled.Landed(PublicationWrite.Unpublish), state.settleCheck(decode(PublicationJson.DRAFT_READY)))
    }

    // The confirmation closes on a changed read

    @Test fun aNewerReadThatDiffersClosesTheConfirmation() {
        val base = decode(PublicationJson.DRAFT_OVERRIDE)
        val changes = listOf(
            Triple("rev", "\"rev\": \"r1\"", "\"rev\": \"r9\""),
            Triple("service", "\"date\":\"2026-12-06\"", "\"date\":\"2026-12-13\""),
            Triple("team", "{\"seat\":\"Líder\",\"names\":[\"Luis\"]}]", "{\"seat\":\"Líder\",\"names\":[\"Lucas\"]}]"),
            Triple("workflow", "{\"code\":\"missing_seats\",\"label\":\"faltan lugares por llenar\"}", "{\"code\":\"team_empty\",\"label\":\"faltan lugares por llenar\"}"),
        )
        for ((name, from, to) in changes) {
            val state = adopted(base)
            assertTrue(name, state.openConfirmation(PublicationWrite.Override))
            assertTrue(name, state.adopt(variant(PublicationJson.DRAFT_OVERRIDE, from, to), state.startRead()))
            assertNull(name, state.confirming)
            assertEquals(name, PublicationRules.CHANGED_COPY, state.notice)
        }
        val state = adopted(base)
        state.openConfirmation(PublicationWrite.Override)
        assertTrue(state.adopt(base, state.startRead()))
        assertNotNull(state.confirming)
    }

    @Test fun aCheckThatFindsTheServiceGoneEndsTheWrite() {
        val state = adopted(decode(PublicationJson.DRAFT_READY))
        state.openConfirmation(PublicationWrite.Publish)
        state.beginWrite()
        state.answered(PublicationWriteOutcome.Unknown)
        state.abandonCheck()
        assertEquals(PublicationState.Phase.Idle, state.phase)
        assertFalse(state.busy)
        assertNull(state.confirming)
        assertEquals(PublicationRules.MISSING_COPY, state.notice)
    }

    @Test fun aSetlistOrAudienceChangeAlsoClosesTheConfirmation() {
        val base = decode(PublicationJson.DRAFT_READY)
        for ((from, to) in listOf("\"setlist\": \"ready\"" to "\"setlist\": \"incomplete\"", "\"assignees\": 4" to "\"assignees\": 5")) {
            val state = adopted(base)
            assertTrue(state.openConfirmation(PublicationWrite.Publish))
            assertTrue(state.adopt(variant(PublicationJson.DRAFT_READY, from, to), state.startRead()))
            assertNull(to, state.confirming)
        }
    }

    // The tickets

    @Test fun aReadStartedBeforeAWriteEndedNeverLands() {
        val state = adopted(decode(PublicationJson.DRAFT_READY))
        val early = state.startRead()
        state.openConfirmation(PublicationWrite.Publish)
        state.beginWrite()
        assertFalse(state.adopt(decode(PublicationJson.DRAFT_READY), early))
        state.answered(PublicationWriteOutcome.Refused("stale_revision"))
        assertFalse(state.adopt(decode(PublicationJson.DRAFT_READY), early))
        assertTrue(state.adopt(decode(PublicationJson.DRAFT_OVERRIDE), state.startRead()))
    }

    @Test fun anOlderReadNeverLandsOverANewerOne() {
        val state = PublicationState()
        val first = state.startRead()
        val second = state.startRead()
        assertTrue(state.adopt(decode(PublicationJson.DRAFT_OVERRIDE), second))
        assertFalse(state.adopt(decode(PublicationJson.DRAFT_READY), first))
        assertEquals(true, state.shown?.canOverride)
    }

    @Test fun theScreensWords() {
        val read = decode(PublicationJson.DRAFT_READY)
        assertEquals("domingo 6 de diciembre", PublicationCopy.dateLine(read.service))
        assertEquals("Líder: Luis", PublicationCopy.leads(read.service.leads))
        assertEquals("Sin líder", PublicationCopy.leads(emptyList()))
        assertEquals("Setlist listo", PublicationCopy.setlistLabel("ready"))
        assertEquals("El setlist necesita revisión en la web", PublicationCopy.setlistLabel("weird"))
        assertEquals("Despublicando…", PublicationCopy.busyLabel(PublicationState.Phase.Writing(PublicationWrite.Unpublish)))
        assertEquals("Comprobando…", PublicationCopy.busyLabel(PublicationState.Phase.Checking(PublicationWrite.Publish)))
        assertEquals("¿Publicar de todos modos?", PublicationCopy.question(PublicationWrite.Override))
        assertEquals(AppToast.good("Despublicado"), PublicationCopy.toast(PublicationWrite.Unpublish))
        assertNull(PublicationCopy.toast(PublicationWrite.Publish))
    }

    @Test fun whatWasPublishedAndHowManyAreTold() {
        val service = decode(PublicationJson.DRAFT_READY).service
        assertEquals(PublishedResult("Servicio publicado", "Domingo 6 de diciembre", 12), PublishedResult.service(service, 12, today = "2026-12-01"))
        // The time ends it, and the name goes first only for a special (the iPhone's 10c-publicado).
        assertEquals("Domingo 6 de diciembre · 11:00", PublishedResult.service(service.copy(time = "11:00"), 12, today = "2026-12-01").what)
        val special = service.copy(kind = ServiceKind.Special, title = "Noche de oración", time = "19:00")
        assertEquals("Noche de oración · Domingo 6 de diciembre · 19:00", PublishedResult.service(special, null, today = "2026-12-01").what)
        // A day already past tells nobody, so no number; the day itself still counts.
        assertNull(PublishedResult.service(service, 12, today = "2026-12-07").told)
        assertEquals(12, PublishedResult.service(service, 12, today = "2026-12-06").told)
        // Jóvenes: the empty parts are left out, the time ends it, never a number.
        assertEquals("Sábado 2 de enero", PublishedResult.meeting("Reunión publicada", "  ", "2027-01-02", " ").what)
        assertEquals(PublishedResult("Clase publicada", "Estudio · Sábado 2 de enero · 19:00"), PublishedResult.meeting("Clase publicada", "Estudio", "2027-01-02", "19:00 "))
        fun told(n: Int?) = PublishedResult("x", told = n)
        assertEquals("Se avisa a 12 personas", told(12).toldLine)
        assertEquals("Se avisa a 1 persona", told(1).toldLine)
        assertEquals("Según los avisos que tenga prendidos cada quien.", told(1).toldNote)
        assertEquals("No se avisa a nadie", told(0).toldLine)
        assertNull(told(0).toldNote)
        assertNull("what is not known is not said", told(null).toldLine)
    }
}

/** The page's controller with scripted calls. */
class PublicationControllerTest {
    private companion object {
        /** Noon of 2026-12-01 in Mexico City, before the sample service's day. */
        const val DECEMBER_FIRST = 1_796_148_000_000L
    }

    private class Rig(mode: PublicationController.Mode = PublicationController.Mode.DraftPage) {
        val reads = ArrayDeque<AdminRead<Publication>>()
        val writes = ArrayDeque<PublicationWriteOutcome>()
        val sent = mutableListOf<Any>()
        val landed = mutableListOf<PublicationWrite>()
        var changed = 0
        val controller = PublicationController(
            "sun-1",
            PublicationController.Calls(
                load = { reads.removeFirstOrNull() ?: AdminRead.Failed(AppController.NO_CONNECTION) },
                publish = { _, body -> sent.add(body); writes.removeFirst() },
                unpublish = { _, body -> sent.add(body); writes.removeFirst() },
                landed = { landed.add(it) },
                changed = { changed++ },
            ),
            mode,
            now = { DECEMBER_FIRST },
        )
        val s get() = controller.state.value
    }

    @Test fun aPublishThatLandsLeaves() = runBlocking {
        val r = Rig()
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.DRAFT_READY)))
        assertTrue(r.controller.read())
        assertTrue(r.controller.openConfirmation(PublicationWrite.Publish))
        assertNotNull(r.s.publication.confirming)
        r.writes.add(PublicationWriteOutcome.Done)
        r.controller.run()
        assertEquals(listOf<Any>(PublishBody("r1")), r.sent)
        assertEquals(PublicationWrite.Publish, r.s.left)
        assertEquals(listOf(PublicationWrite.Publish), r.landed)
        assertNull(r.s.publication.confirming)
        assertEquals("the confirmation's own count, as the iPhone says it", PublicationJson.decode(PublicationJson.DRAFT_READY).assignees, r.s.result!!.told)
    }

    @Test fun aServiceWithNoSetlistSaysHowManyAreTold() = runBlocking {
        val r = Rig()
        val draft = PublicationJson.decode(PublicationJson.DRAFT_READY).copy(setlist = "none")
        r.reads.add(AdminRead.Loaded(draft))
        r.controller.read()
        r.controller.openConfirmation(PublicationWrite.Publish)
        r.writes.add(PublicationWriteOutcome.Done)
        r.controller.run()
        assertEquals("the audience of the read it was confirmed on", PublishedResult.service(draft.service, draft.assignees, "2026-12-01"), r.s.result)
    }

    @Test fun aLostAnswerIsCheckedByOneRead() = runBlocking {
        val r = Rig()
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.DRAFT_READY)))
        r.controller.read()
        r.controller.openConfirmation(PublicationWrite.Publish)
        r.writes.add(PublicationWriteOutcome.Unknown)
        // The check read fails: unknown, nothing resent.
        r.controller.run()
        assertEquals(PublicationState.Phase.Unknown(PublicationWrite.Publish), r.s.publication.phase)
        assertEquals(1, r.sent.size)
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.PUBLISHED)))
        assertFalse(r.controller.refresh())
        assertEquals(PublicationWrite.Publish, r.s.left)
        assertEquals(1, r.sent.size)
    }

    @Test fun aRefusalWhoseReadShowsTheStateAskedForIsALanding() = runBlocking {
        val r = Rig()
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.DRAFT_READY)))
        r.controller.read()
        r.controller.openConfirmation(PublicationWrite.Publish)
        r.writes.add(PublicationWriteOutcome.Refused("stale_revision"))
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.PUBLISHED)))
        r.controller.run()
        assertEquals(PublicationWrite.Publish, r.s.left)
        assertNull(r.s.publication.notice)
        assertNull("someone else's publish may be the one: no number", r.s.result!!.told)
    }

    @Test fun aFirstReadThatFailsIsTheProblemAndALaterMissingIsGone() = runBlocking {
        val r = Rig()
        r.reads.add(AdminRead.Forbidden)
        r.controller.read()
        assertEquals(AdminRead.Forbidden, r.s.problem)
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.DRAFT_READY)))
        r.controller.read()
        r.reads.add(AdminRead.Missing)
        r.controller.read()
        assertTrue(r.s.gone)
        assertEquals(1, r.changed)
    }

    @Test fun theUnpublishRowReadsBeforeItConfirms() = runBlocking {
        val r = Rig(PublicationController.Mode.UnpublishRow)
        assertEquals(PublicationCopy.ROW_SUBTITLE, r.s.rowSubtitle)
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.DRAFT_READY)))
        r.controller.tapUnpublish()
        assertEquals(PublicationRules.ALREADY_DRAFT_COPY, r.s.rowSubtitle)
        assertEquals(1, r.changed)
        r.reads.add(AdminRead.Loaded(PublicationJson.decode(PublicationJson.PUBLISHED)))
        r.controller.tapUnpublish()
        assertEquals(PublicationWrite.Unpublish, r.s.publication.confirming?.write)
        r.writes.add(PublicationWriteOutcome.Done)
        r.controller.run()
        assertEquals(listOf<Any>(UnpublishBody("r2")), r.sent)
        assertEquals(PublicationWrite.Unpublish, r.s.left)
        assertNull(r.s.result)
    }

    @Test fun theRowSaysWhyItCannotUnpublish() = runBlocking {
        val r = Rig(PublicationController.Mode.UnpublishRow)
        r.reads.add(AdminRead.Loaded(PublicationJson.variant(PublicationJson.PUBLISHED, "\"rev\": \"r2\"", "\"rev\": null")))
        r.controller.tapUnpublish()
        assertEquals(PublicationRules.UNSAFE_REV_COPY, r.s.rowSubtitle)
        r.controller.tapUnpublish()
        assertEquals(PublicationRules.READ_FAILED_COPY, r.s.rowSubtitle)
    }
}

class PublicationDoorsTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theReadAndTheTwoWrites() = runBlocking {
        val transport = ScriptedTransport()
        val base = "/api/app/v1/admin/publication/sun-1"
        transport.enqueue(base, ScriptedTransport.Reply(200, PublicationJson.DRAFT_OVERRIDE))
        transport.enqueue("$base/publish", ScriptedTransport.Reply(200, """{"published":true}"""))
        transport.enqueue("$base/unpublish", ScriptedTransport.Reply(409, """{"error":"stale_revision"}"""))
        val client = api(transport)
        assertEquals("r1", client.publication("sun-1").rev)
        assertEquals(PublicationWriteOutcome.Done, client.publish("sun-1", PublishBody("r1", listOf("incomplete_setlist"))))
        assertEquals(
            BackstageJson.parseToJsonElement("""{"rev":"r1","acknowledgedBlockers":["incomplete_setlist"]}"""),
            BackstageJson.parseToJsonElement(transport.requests("$base/publish").single().bodyText!!),
        )
        assertEquals(PublicationWriteOutcome.Refused("stale_revision"), client.unpublish("sun-1", UnpublishBody("r2")))
        assertEquals("POST", transport.requests("$base/unpublish").single().method)
        assertEquals("a lost answer is «maybe»", PublicationWriteOutcome.Unknown, client.publish("sun-1", PublishBody("r1")))
        assertTrue(runCatching { client.publication("sun-1") }.exceptionOrNull() is ApiException.Session)
    }
}
