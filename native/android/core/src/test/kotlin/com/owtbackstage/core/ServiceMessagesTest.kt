package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// The iPhone's ServiceMessagesTests.swift case for case (A-W2 and «Servicios sin publicar»), plus the sheet's
// controller, the drafts store and the doors on Android.

private const val READ_JSON = """
{
  "service": {"id":"sat-1","kind":"saturday","date":"2026-12-05","title":"Sábado","published":true,"leads":["Luis","Sara"]},
  "open": true,
  "pastorMessage": {"body":"Dios les bendiga","authorName":"Frank","at":"2026-11-28T10:00:00.000Z","editedAt":null,"stamp":"2026-11-28T10:00:00.000Z"},
  "teamNotes": {"text":"Llegar a las 9:00","observed":{"id":"saturdarSongs.x","rev":"r1"}},
  "proposal": {"status":"pending","offeredPastorMessage":"Otro texto"},
  "serviceMessages": [
    {"key":"k1","authorName":"Frank","authorRole":"admin","kind":"admin_change_request","body":"¿Ya tienen el tono?","at":"2026-11-28T11:00:00Z","editedAt":null,"mine":true,"editable":true},
    {"key":"s1","authorName":"Anel","authorRole":"admin","kind":"admin_change_request","body":"Sin llave","at":"2026-11-28T09:00:00Z","editedAt":null,"mine":false,"editable":false}
  ],
  "proposalMessages": [
    {"key":"p1","authorName":"Luis","authorRole":"lead","kind":"lead_note","body":"Sí","at":"2026-11-28T12:00:00Z","editedAt":null,"mine":false,"editable":false}
  ]
}
"""

private const val DRAFTS_JSON = """
{"today":"2026-11-28","services":[
  {"id":"sun-20","kind":"sunday","date":"2026-12-20","time":null,"title":"Domingo","leads":["Luis","Anel"],"bgvs":["Sara"],"chorus":["Iván","Rebeca"]},
  {"id":"spc-24","kind":"special","date":"2026-12-24","time":"19:00","title":"Nochebuena","leads":[]}
]}
"""

private fun read(json: String = READ_JSON): ServiceMessages = BackstageJson.decodeFromString(ServiceMessages.serializer(), json)

private fun message(key: String, body: String, mine: Boolean = true, editable: Boolean? = true) =
    ThreadMessage(key = key, authorName = "Frank", authorRole = "admin", kind = "admin_change_request", body = body, at = null, editedAt = null, mine = mine, editable = editable)

class ServiceMessagesTest {
    /** Each body is the contract's, key for key (`observed: null` sent). */
    @Test fun theWriteBodiesAreExactlyTheContractsBodies() {
        val contract = BackstageJson.parseToJsonElement(File("../../contract/service-message-bodies.json").readText()).jsonObject
        val cases = contract["cases"]!!.jsonArray
        assertEquals(5, cases.size)
        for (c in cases) {
            val name = c.jsonObject["name"]!!.jsonPrimitive.content
            val theirs = c.jsonObject["body"]!!.jsonObject
            val encoded = when (c.jsonObject["door"]!!.jsonPrimitive.content) {
                "post", "edit" -> ProposalMessageBody.encoded(theirs["body"]!!.jsonPrimitive.content)
                "pastor" -> PastorMessageBody(theirs["body"]!!.jsonPrimitive.content, theirs["observed"].let { if (it is JsonNull) null else it!!.jsonPrimitive.content }).encoded()
                "teamNotes" -> {
                    val observed = theirs["observed"]!!.jsonObject
                    TeamNotesBody(theirs["teamNotes"]!!.jsonPrimitive.content, TeamNotesTarget(observed["id"]!!.jsonPrimitive.content, observed["rev"]!!.jsonPrimitive.content)).encoded()
                }
                else -> error("unknown door in $name")
            }
            assertEquals(name, theirs, BackstageJson.parseToJsonElement(encoded.decodeToString()))
        }
    }

    @Test fun theReadDecodesBothThreadsApart() {
        val data = read()
        assertEquals(listOf("Luis", "Sara"), data.service.leads)
        assertEquals("2026-11-28T10:00:00.000Z", data.pastorMessage?.stamp)
        assertEquals(ServiceMessages.TeamNotes.Target("Llegar a las 9:00", TeamNotesTarget("saturdarSongs.x", "r1")), data.teamNotes)
        assertEquals("Otro texto", data.proposal?.offeredPastorMessage)
        assertEquals(listOf("k1", "s1"), data.serviceMessages.map { it.key })
        assertEquals(listOf("p1"), data.proposalMessages.map { it.key })
        assertEquals(listOf("s1", "k1", "p1"), data.conversation.map { it.key })
    }

    @Test fun eachTeamNotesArmDecodes() {
        fun notes(value: String) = read("""{"service":{"id":"a","kind":"sunday","date":"2026-12-06","title":"Domingo","published":true,"leads":[]},"open":true,"pastorMessage":null,"teamNotes":$value,"proposal":null,"serviceMessages":[],"proposalMessages":[]}""").teamNotes
        assertEquals(ServiceMessages.TeamNotes.NoSetlist, notes("null"))
        assertEquals(ServiceMessages.TeamNotes.NoSetlist, read("""{"service":{"id":"a","kind":"sunday","date":"2026-12-06","title":"Domingo","published":true,"leads":[]},"open":true}""").teamNotes)
        assertEquals(ServiceMessages.TeamNotes.Ambiguous, notes("""{"unavailable":"ambiguous"}"""))
        assertEquals(ServiceMessages.TeamNotes.Target("", TeamNotesTarget("featuredSongs.a", "r")), notes("""{"text":"","observed":{"id":"featuredSongs.a","rev":"r"}}"""))
    }

    @Test fun aMissingEditableIsNotEditable() {
        val row = BackstageJson.decodeFromString(ThreadMessage.serializer(), """{"key":"k","authorName":null,"authorRole":"lead","kind":"lead_note","body":"x","at":null,"editedAt":null,"mine":true}""")
        assertNull(row.editable)
        val state = ServiceMessagesState(read())
        assertFalse(state.canModify(row))
        assertTrue(state.canModify(state.data.serviceMessages[0]))
        assertFalse(state.canModify(state.data.serviceMessages[1]))
        state.outboxBusy = true
        assertFalse("never while a message is on its way", state.canModify(state.data.serviceMessages[0]))
    }

    @Test fun theDoorsAnswersReadAsOutcomes() {
        fun from(status: Int, body: String) = ServiceWriteOutcome.from(status, body.encodeToByteArray(), ServiceThreadAnswer.serializer())
        fun issues(i: String) = """{"error":"invalid_request","conflict":false,"details":{"issues":["$i"]}}"""
        assertEquals(ServiceWriteOutcome.Done(ServiceThreadAnswer(null)), from(200, """{"serviceMessages":null}"""))
        assertEquals(ServiceWriteOutcome.Failed, from(200, "nope"))
        assertEquals(ServiceWriteOutcome.Closed, from(400, issues("thread_closed")))
        assertEquals(ServiceWriteOutcome.Full, from(400, issues("messages_full")))
        assertEquals(ServiceWriteOutcome.Invalid, from(400, issues("json")))
        assertEquals(ServiceWriteOutcome.Forbidden, from(403, ""))
        assertEquals(ServiceWriteOutcome.NotFound, from(404, ""))
        assertEquals(ServiceWriteOutcome.Stale, from(409, """{"error":"stale_revision","conflict":true}"""))
        assertEquals(ServiceWriteOutcome.Blocked, from(409, """{"error":"ambiguous_target","conflict":true}"""))
        assertEquals(ServiceWriteOutcome.Failed, from(503, ""))
    }

    @Test fun aPastorConflictWhoseReadShowsTheSentTextIsSaved() {
        val fresh = read()
        assertEquals(ServiceMessageRules.Verdict.Saved, ServiceMessageRules.pastorVerdict("Dios les bendiga\r\n", fresh))
        assertEquals(ServiceMessageRules.Verdict.Stale, ServiceMessageRules.pastorVerdict("Otro", fresh))
        assertEquals("a clear equals no message", ServiceMessageRules.Verdict.Saved, ServiceMessageRules.pastorVerdict("", fresh.copy(pastorMessage = null)))
    }

    @Test fun aTeamNotesConflictIsJudgedOnTheReread() {
        val fresh = read()
        assertEquals(ServiceMessageRules.Verdict.Saved, ServiceMessageRules.teamNotesVerdict(" Llegar a las 9:00 ", fresh))
        assertEquals(ServiceMessageRules.Verdict.Stale, ServiceMessageRules.teamNotesVerdict("Otra", fresh))
        assertEquals(ServiceMessageRules.Verdict.NoSetlist, ServiceMessageRules.teamNotesVerdict("Otra", fresh.copy(teamNotes = ServiceMessages.TeamNotes.NoSetlist)))
        assertEquals(ServiceMessageRules.Verdict.Blocked, ServiceMessageRules.teamNotesVerdict("Otra", fresh.copy(teamNotes = ServiceMessages.TeamNotes.Ambiguous)))
    }

    @Test fun aDeletes404IsDoneOnlyOnARetry() {
        assertTrue(ServiceMessageRules.deleteLanded(ServiceWriteOutcome.NotFound, isRetry = true))
        assertFalse(ServiceMessageRules.deleteLanded(ServiceWriteOutcome.NotFound, isRetry = false))
        assertTrue(ServiceMessageRules.deleteLanded(ServiceWriteOutcome.Done(ServiceThreadAnswer()), isRetry = false))
        assertFalse(ServiceMessageRules.deleteLanded(ServiceWriteOutcome.Failed, isRetry = true))
    }

    @Test fun aPostsAnswerReadsAsTheComposersOutcome() {
        val merged = listOf(message("k9", "Hola"))
        assertEquals(ProposalMessageOutcome.Posted(ProposalMessageResponse(messages = merged)), ServiceMessageRules.postOutcome(ServiceWriteOutcome.Done(ServiceThreadAnswer()), merged))
        assertEquals(ProposalMessageOutcome.Posted(ProposalMessageResponse(messages = null)), ServiceMessageRules.postOutcome(ServiceWriteOutcome.Done(ServiceThreadAnswer()), null))
        assertEquals(ProposalMessageOutcome.Failed, ServiceMessageRules.postOutcome(ServiceWriteOutcome.Stale, null))
        assertEquals(ProposalMessageOutcome.Failed, ServiceMessageRules.postOutcome(ServiceWriteOutcome.Failed, null))
        assertEquals(ProposalMessageOutcome.Refused, ServiceMessageRules.postOutcome(ServiceWriteOutcome.NotFound, null))
        assertEquals(ProposalMessageOutcome.Refused, ServiceMessageRules.postOutcome(ServiceWriteOutcome.Blocked, null))
        assertEquals(ProposalMessageOutcome.Closed, ServiceMessageRules.postOutcome(ServiceWriteOutcome.Closed, null))
        assertEquals(ProposalMessageOutcome.Forbidden, ServiceMessageRules.postOutcome(ServiceWriteOutcome.Forbidden, null))
    }

    @Test fun aWriteAnswerReplacesTheServiceThreadAndKeepsEveryProposalRow() {
        val state = ServiceMessagesState(read())
        state.applyThread(listOf(message("k2", "Nuevo")))
        assertEquals(listOf("k2"), state.data.serviceMessages.map { it.key })
        assertEquals(listOf("p1"), state.data.proposalMessages.map { it.key })
        state.applyThread(null)
        assertEquals(listOf("k2"), state.data.serviceMessages.map { it.key })
        assertEquals(listOf("p1"), state.data.proposalMessages.map { it.key })
    }

    @Test fun aNullReadBackAfterAnEditOrDeleteIsAppliedHere() {
        val state = ServiceMessagesState(read())
        state.applyEditLocally("k1", "Corregido", "2026-11-28T13:00:00.000Z")
        assertEquals("Corregido", state.data.serviceMessages[0].body)
        assertEquals("2026-11-28T13:00:00.000Z", state.data.serviceMessages[0].editedAt)
        assertEquals(true, state.data.serviceMessages[0].editable)
        state.applyDeleteLocally("k1")
        assertEquals(listOf("s1"), state.data.serviceMessages.map { it.key })
        assertEquals(listOf("p1"), state.data.proposalMessages.map { it.key })
    }

    @Test fun oneWriteAtATimeAndNoReadLandsDuringOne() {
        val state = ServiceMessagesState(read())
        val other = read().copy(serviceMessages = emptyList())
        assertTrue(state.beginWrite())
        assertFalse(state.beginWrite())
        assertFalse("a message waits for the edit", state.canPostNow)
        assertFalse(state.adopt(other, state.startRead()))
        assertEquals(2, state.data.serviceMessages.size)
        state.endWrite()
        assertTrue(state.beginPost())
        assertFalse("an edit waits for the message", state.canWrite)
        assertFalse(state.adopt(other, state.startRead()))
        state.endPost()
        state.outboxBusy = true
        assertFalse(state.canWrite)
        assertTrue("the check's read lands", state.adopt(other, state.startRead()))
        assertTrue(state.data.serviceMessages.isEmpty())
    }

    @Test fun aReadStartedBeforeAWriteEndedNeverLands() {
        val state = ServiceMessagesState(read())
        val pulled = state.startRead()
        assertTrue(state.beginPost())
        state.endPost()
        state.applyThread(listOf(message("k1", "¿Ya tienen el tono?"), message("k9", "Nuevo")))
        val older = read().copy(serviceMessages = emptyList())
        assertFalse(state.adopt(older, pulled))
        assertEquals(listOf("k1", "k9"), state.data.serviceMessages.map { it.key })
        assertTrue(state.adopt(older, state.startRead()))
    }

    @Test fun anOlderReadNeverLandsOverANewerOne() {
        val state = ServiceMessagesState(read())
        val slowPull = state.startRead()
        val check = state.startRead()
        assertTrue(state.adopt(read().copy(serviceMessages = listOf(message("k9", "Llegó"))), check))
        assertFalse(state.adopt(read().copy(serviceMessages = emptyList()), slowPull))
        assertEquals(listOf("k9"), state.data.serviceMessages.map { it.key })
    }

    @Test fun aStaleWritesOwnRereadLandsAndEndsIt() {
        val state = ServiceMessagesState(read())
        assertTrue(state.beginWrite())
        state.settle(read().copy(pastorMessage = null))
        assertFalse(state.writing)
        assertNull(state.data.pastorMessage)
    }

    @Test fun theDraftListDecodesNamesOnly() {
        val answer = BackstageJson.decodeFromString(DraftServicesResponse.serializer(), DRAFTS_JSON)
        assertEquals("2026-11-28", answer.today)
        assertEquals(listOf("sun-20", "spc-24"), answer.services.map { it.id })
        assertEquals(ServiceKind.Sunday, answer.services[0].kind)
        assertNull(answer.services[0].time)
        assertEquals(listOf("Luis", "Anel"), answer.services[0].leads)
        assertEquals("19:00", answer.services[1].time)
        assertEquals("Nochebuena", answer.services[1].title)
    }

    @Test fun theWords() {
        assertEquals("Revisar y publicar", DraftServicesCopy.entrySubtitle(null))
        assertEquals("Ninguno por ahora", DraftServicesCopy.entrySubtitle(AdminRead.Loaded(emptyList())))
        val drafts = BackstageJson.decodeFromString(DraftServicesResponse.serializer(), DRAFTS_JSON).services
        assertEquals("2 borradores · revisar y publicar", DraftServicesCopy.entrySubtitle(AdminRead.Loaded(drafts)))
        assertEquals("1 borrador · revisar y publicar", DraftServicesCopy.entrySubtitle(AdminRead.Loaded(drafts.take(1))))
        assertEquals("Luis y Anel", DraftServicesCopy.rowLeads(drafts[0]))
        assertEquals("Sin líder", DraftServicesCopy.rowLeads(drafts[1]))
        assertEquals(listOf("Lead" to "Luis y Anel", "BGV" to "Sara", "Coro" to "Iván y Rebeca"), DraftServicesCopy.rowVoices(drafts[0]))
        // The second has no `bgvs` or `chorus`, as from a server that predates them.
        assertEquals(listOf("Lead" to "Sin líder"), DraftServicesCopy.rowVoices(drafts[1]))
        val data = read()
        assertEquals("Lo guardó Frank", ServiceMessagesCopy.byline(data.pastorMessage!!))
        assertEquals("Guardado · Editado", ServiceMessagesCopy.byline(data.pastorMessage!!.copy(authorName = null, editedAt = "x")))
        assertEquals("Líderes: Luis, Sara", ServiceMessagesCopy.leads(data.service.leads))
        assertEquals("Este servicio aún no tiene líder.", ServiceMessagesCopy.leads(emptyList()))
        assertEquals("Agregar", ServiceMessagesCopy.teamAction(""))
        assertFalse(ServiceMessagesCopy.canSave("  ", canWrite = true, saving = false))
        assertTrue(ServiceMessagesCopy.canSave("Hola", canWrite = true, saving = false))
    }
}

/** The sheet's controller and the drafts store, with scripted calls. */
class ServiceMessagesControllerTest {
    private class Rig {
        val reads = ArrayDeque<AdminRead<ServiceMessages>>()
        val posts = ArrayDeque<ServiceWriteOutcome<ServiceThreadAnswer>>()
        val edits = ArrayDeque<ServiceWriteOutcome<ServiceThreadAnswer>>()
        val deletes = ArrayDeque<ServiceWriteOutcome<ServiceThreadAnswer>>()
        val pastors = ArrayDeque<ServiceWriteOutcome<PastorAnswer>>()
        val notes = ArrayDeque<ServiceWriteOutcome<TeamNotesAnswer>>()
        val sentPastor = mutableListOf<PastorMessageBody>()
        val sentNotes = mutableListOf<TeamNotesBody>()
        var cards = 0
        val controller = ServiceMessagesController(
            "sat-1",
            ServiceMessagesController.Calls(
                load = { reads.removeFirstOrNull() ?: AdminRead.Failed(AppController.NO_CONNECTION) },
                post = { _, _ -> posts.removeFirst() },
                edit = { _, _, _ -> edits.removeFirst() },
                delete = { _, _ -> deletes.removeFirst() },
                setPastor = { _, body -> sentPastor.add(body); pastors.removeFirst() },
                saveTeamNotes = { _, body -> sentNotes.add(body); notes.removeFirst() },
                cardChanged = { cards++ },
            ),
            now = { 1_795_000_000_000L },
        )
        val s get() = controller.state.value
    }

    private suspend fun loaded(): Rig = Rig().also {
        it.reads.add(AdminRead.Loaded(read()))
        it.controller.reload(explicit = true)
    }

    @Test fun theFirstReadAndItsFailures() = runBlocking {
        val r = Rig()
        r.reads.add(AdminRead.Missing)
        r.controller.reload(explicit = true)
        assertEquals(ServiceMessagesController.Phase.Missing, r.s.phase)
        r.controller.reload(explicit = true)
        assertEquals(ServiceMessagesController.Phase.Failed(AppController.NO_CONNECTION), r.s.phase)
        r.reads.add(AdminRead.Loaded(read()))
        r.controller.reload(explicit = true)
        assertEquals(ServiceMessagesController.Phase.Ready, r.s.phase)
        assertEquals(2, r.s.sheet?.data?.serviceMessages?.size)
        r.controller.reload(explicit = false)
        assertEquals("a later failure keeps the sheet and says so", AppController.NO_CONNECTION, r.s.threadNotice)
    }

    @Test fun aPostReplacesTheServiceThreadAndAnswersTheComposer() = runBlocking {
        val r = loaded()
        r.posts.add(ServiceWriteOutcome.Done(ServiceThreadAnswer(listOf(message("k1", "x"), message("k9", "Hola")))))
        val outcome = r.controller.post("Hola")
        val merged = (outcome as ProposalMessageOutcome.Posted).answer.messages!!
        assertEquals(listOf("k1", "k9", "p1"), merged.map { it.key })
        assertEquals(listOf("k1", "k9"), r.s.sheet!!.data.serviceMessages.map { it.key })
    }

    @Test fun anEditWithNoReadBackIsAppliedHere() = runBlocking {
        val r = loaded()
        r.edits.add(ServiceWriteOutcome.Done(ServiceThreadAnswer(null)))
        assertEquals(ServiceWriteResult.Saved, r.controller.edit("k1", "  Corregido \n"))
        val edited = r.s.sheet!!.data.serviceMessages.first { it.key == "k1" }
        assertEquals("Corregido", edited.body)
        assertTrue(edited.editedAt!!.endsWith("Z"))
        r.edits.add(ServiceWriteOutcome.Stale)
        assertEquals(ServiceWriteResult.Problem(ServiceMessageRules.FAILED_COPY), r.controller.edit("k1", "Otro"))
    }

    @Test fun aLostDeleteIsDoneWhenItsRetryFindsNothing() = runBlocking {
        val r = loaded()
        val k1 = r.s.sheet!!.data.serviceMessages.first()
        r.deletes.add(ServiceWriteOutcome.Failed)
        r.controller.delete(k1)
        assertEquals(ServiceMessagesCopy.DELETE_FAILED_RETRY, r.s.threadNotice)
        r.deletes.add(ServiceWriteOutcome.NotFound)
        r.controller.delete(k1)
        assertNull(r.s.threadNotice)
        assertEquals(listOf("s1"), r.s.sheet!!.data.serviceMessages.map { it.key })
    }

    @Test fun aStalePastorSaveWhoseRereadShowsOurTextIsSaved() = runBlocking {
        val r = loaded()
        r.pastors.add(ServiceWriteOutcome.Stale)
        r.reads.add(AdminRead.Loaded(read()))
        assertEquals(ServiceWriteResult.Saved, r.controller.savePastor("Dios les bendiga", "old-stamp"))
        assertEquals(PastorMessageBody("Dios les bendiga", "old-stamp"), r.sentPastor.single())
        assertFalse(r.s.sheet!!.writing)
        r.pastors.add(ServiceWriteOutcome.Stale)
        r.reads.add(AdminRead.Loaded(read()))
        assertEquals(ServiceWriteResult.Stale, r.controller.savePastor("Otro", null))
    }

    @Test fun aMoveSavesThePastorThenClearsTheNote() = runBlocking {
        val r = loaded()
        val target = TeamNotesTarget("saturdarSongs.x", "r1")
        r.pastors.add(ServiceWriteOutcome.Done(PastorAnswer(ServiceMessages.PastorMessage("Llegar a las 9:00", stamp = "s2"))))
        r.notes.add(ServiceWriteOutcome.Done(TeamNotesAnswer("", TeamNotesTarget("saturdarSongs.x", "r2"))))
        assertEquals(ServiceWriteResult.Saved, r.controller.move("Llegar a las 9:00", target))
        assertEquals(PastorMessageBody("Llegar a las 9:00", null), r.sentPastor.single())
        assertEquals(TeamNotesBody("", target), r.sentNotes.single())
        assertEquals(ServiceMessages.TeamNotes.Target("", TeamNotesTarget("saturdarSongs.x", "r2")), r.s.sheet!!.data.teamNotes)
        assertTrue(r.cards >= 2)
        r.pastors.add(ServiceWriteOutcome.Done(PastorAnswer(null)))
        r.notes.add(ServiceWriteOutcome.Failed)
        assertEquals(ServiceWriteResult.Problem(ServiceMessageRules.MOVED_BUT_KEPT_COPY), r.controller.move("x", target))
    }

    @Test fun oneWriteAtATime() = runBlocking {
        val r = loaded()
        r.controller.outboxChanged(busy = true)
        assertEquals(ServiceWriteResult.Problem(ServiceMessagesCopy.WAIT), r.controller.savePastor("x", null))
        assertFalse(r.controller.canModify(r.s.sheet!!.data.serviceMessages.first()))
    }

    @Test fun theDraftsKeepTheirListOnAFailedRefreshAndReadAgainAfterAPublication() = runBlocking {
        val answers = ArrayDeque<AdminRead<List<DraftService>>>()
        var services = 0
        val store = DraftServicesStore(DraftServicesStore.Calls(list = { answers.removeFirstOrNull() ?: AdminRead.Failed(AppController.NO_CONNECTION) }, servicesChanged = { services++ }))
        val drafts = BackstageJson.decodeFromString(DraftServicesResponse.serializer(), DRAFTS_JSON).services
        answers.add(AdminRead.Loaded(drafts))
        assertTrue(store.load())
        assertFalse(store.load())
        assertEquals(drafts, (store.state.value.load as AdminRead.Loaded).value)
        assertEquals(AppController.NO_CONNECTION, store.state.value.banner)
        answers.add(AdminRead.Loaded(drafts.take(1)))
        store.publicationLanded(PublicationWrite.Publish)
        assertNull("a publish says it in its own sheet", store.state.value.toast)
        assertEquals(1, services)
        assertEquals(1, (store.state.value.load as AdminRead.Loaded).value.size)
        assertEquals(1, store.state.value.seenChanges)
        store.loadIfNeeded()
        assertTrue("no new read needed", answers.isEmpty())
    }
}

class ServiceMessagesDoorsTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun everyDoorAndItsMethod() = runBlocking {
        val transport = ScriptedTransport()
        val base = "/api/app/v1/admin/service-threads/sat-1"
        transport.enqueue(base, ScriptedTransport.Reply(200, READ_JSON))
        transport.enqueue("$base/messages", ScriptedTransport.Reply(200, """{"serviceMessages":[]}"""))
        transport.enqueue("$base/messages/k1", ScriptedTransport.Reply(200, """{"serviceMessages":null}"""))
        transport.enqueue("$base/messages/k1", ScriptedTransport.Reply(404, """{"error":"not_found"}"""))
        transport.enqueue("$base/pastor-message", ScriptedTransport.Reply(200, """{"pastorMessage":null}"""))
        transport.enqueue("$base/team-notes", ScriptedTransport.Reply(409, """{"error":"stale_revision"}"""))
        transport.enqueue("/api/app/v1/admin/draft-services", ScriptedTransport.Reply(200, DRAFTS_JSON))
        transport.enqueue("/api/app/v1/admin/month-roles", ScriptedTransport.Reply(200, """{"today":"2026-12-26","month":"2027-01","services":[]}"""))
        val client = api(transport)
        assertEquals("sat-1", client.serviceMessages("sat-1").service.id)
        assertEquals(ServiceWriteOutcome.Done(ServiceThreadAnswer(emptyList())), client.postServiceMessage("sat-1", "Hola"))
        assertEquals(ServiceWriteOutcome.Done(ServiceThreadAnswer(null)), client.editServiceMessage("sat-1", "k1", "Otro"))
        assertEquals(ServiceWriteOutcome.NotFound, client.deleteServiceMessage("sat-1", "k1"))
        assertEquals(ServiceWriteOutcome.Done(PastorAnswer(null)), client.setPastorMessage("sat-1", PastorMessageBody("", "stamp")))
        assertEquals(ServiceWriteOutcome.Stale, client.saveTeamNotes("sat-1", TeamNotesBody("x", TeamNotesTarget("a", "r"))))
        assertEquals(2, client.draftServices().services.size)
        assertEquals("2027-01", client.monthRoles("2027-01").month)
        assertTrue(transport.requests("/api/app/v1/admin/month-roles").single().url.endsWith("/admin/month-roles?month=2027-01"))
        assertEquals("POST", transport.requests("$base/messages").single().method)
        assertEquals(listOf("PATCH", "DELETE"), transport.requests("$base/messages/k1").map { it.method })
        assertNull("a delete sends no body", transport.requests("$base/messages/k1")[1].body)
        val pastor = transport.requests("$base/pastor-message").single()
        assertEquals("PUT", pastor.method)
        assertEquals(BackstageJson.parseToJsonElement("""{"body":"","observed":"stamp"}"""), BackstageJson.parseToJsonElement(pastor.bodyText!!))
        assertEquals("PUT", transport.requests("$base/team-notes").single().method)
        assertEquals("a lost answer is «maybe»", ServiceWriteOutcome.Failed, client.postServiceMessage("sat-1", "Hola"))
    }
}
