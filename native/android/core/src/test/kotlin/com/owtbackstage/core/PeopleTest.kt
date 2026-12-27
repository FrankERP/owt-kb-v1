package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// N-PE1 («Personas»), as the iPhone's PeopleTests: the golden the server suite builds from the real doors
// (native/contract/people-bodies.json), the list's rules (D13), the form's diff (D5) and the outcomes (D14); plus the
// controller's sheets and the doors through a scripted transport.

private val peopleBodies: JsonObject by lazy { contract("people-bodies.json") }

private fun peopleEntry(key: String): Pair<Int, ByteArray> {
    val e = peopleBodies[key]!!.jsonObject
    return e["status"]!!.jsonPrimitive.int to e["body"].toString().encodeToByteArray()
}

private fun peopleError(key: String): Pair<Int, ByteArray> {
    val e = peopleBodies["errors"]!!.jsonObject[key]!!.jsonObject
    return e["status"]!!.jsonPrimitive.int to e["body"].toString().encodeToByteArray()
}

private fun goldenPeople(): PeopleRead {
    val (status, body) = peopleEntry("list")
    return (PeopleLoad.from(status, body) as PeopleLoad.Loaded).read
}

private fun teamPerson(
    name: String,
    alias: String? = null,
    email: String = "x@example.com",
    role: String = "member",
    types: List<String> = emptyList(),
    ministries: List<String> = listOf("worship"),
    levels: List<PersonLevel> = emptyList(),
    token: String? = null,
) = TeamPerson(
    token = token ?: name, name = name, alias = alias, email = email, role = role, memberType = types,
    ministries = ministries, ministryRoles = levels,
    emailPrefs = mapOf("emailAssigned" to true, "emailRemoved" to true, "emailRoleChanged" to true, "emailSetlist" to true, "emailProposals" to true),
)

class PeopleWireTest {
    @Test fun goldenListDecodes() {
        val read = goldenPeople()
        assertEquals(listOf("Anel Ruiz", "Frank"), read.people.map { it.name })
        val anel = read.people[0]
        assertEquals("Anita", anel.shownName)
        assertEquals(listOf(PersonLevel("jovenes", "leader", listOf("invencibles"), listOf("invencibles"))), anel.ministryRoles)
        assertEquals(false, anel.emailPrefs["emailAssigned"])
        assertFalse(anel.isSelf)
        assertTrue(read.people[1].isSelf)
        assertNull(read.people[1].alias)
        assertEquals("Editor", read.options.roleWord("content-editor"))
        assertEquals("Líder Dom", read.options.typeWord("sunday_lead"))
        assertEquals(5, read.options.leveled.first().groups.size)
        assertFalse(read.options.prefRows("member").map { it.field }.contains("emailProposals"))
        assertEquals(5, read.options.prefRows("admin").size)
        assertEquals("Alabanza · Jóvenes (Líder de Invencibles)", read.options.ministriesLine(anel))
    }

    @Test fun goldenAnswersDecode() {
        val (cs, cb) = peopleEntry("create")
        val created = PeopleWrite.from(cs, cb, PeopleWrite.decoding<PersonAnswer>()) as PeopleWrite.Saved
        assertNotNull(created.answer.person)
        val (es, eb) = peopleEntry("edit")
        val edited = PeopleWrite.from(es, eb, PeopleWrite.decoding<PersonEditAnswer>()) as PeopleWrite.Saved
        assertEquals(emptyList<String>(), edited.answer.ruleLines)
        val (rs, rb) = peopleEntry("revoke")
        val revoked = PeopleWrite.from(rs, rb, PeopleWrite.decoding<RevokeAnswer>()) as PeopleWrite.Saved
        assertEquals(2, revoked.answer.revoked)
        val (ps, pb) = peopleEntry("password")
        assertEquals(PeopleWrite.Saved(Unit), PeopleWrite.from(ps, pb) { })
        val (ds, db) = peopleEntry("delete")
        assertEquals(PeopleWrite.Saved(Unit), PeopleWrite.from(ds, db) { })
    }

    @Test fun goldenErrorsMapToTheirOutcomes() {
        fun outcome(key: String): PeopleWrite<Unit> = peopleError(key).let { (s, b) -> PeopleWrite.from(s, b) { } }
        assertEquals(PeopleWrite.ReauthRequired, outcome("reauth"))
        assertEquals(PeopleWrite.Gone, outcome("gone"))
        assertEquals(PeopleWrite.Unknown, outcome("unknown"))
        val refs = (outcome("hasReferences") as PeopleWrite.Refused).refusal
        assertTrue(refs.offerRetire)
        assertFalse(refs.deleted)
        assertTrue((outcome("cleanupFailed") as PeopleWrite.Refused).refusal.deleted)
        assertTrue((outcome("passwordLeaked") as PeopleWrite.Refused).refusal.text.startsWith("Esa contraseña ya apareció en filtraciones"))
        assertEquals("No puedes eliminarte a ti mismo.", (outcome("selfDelete") as PeopleWrite.Refused).refusal.text)
        assertEquals("email_taken", (outcome("writerRefusal") as PeopleWrite.Refused).refusal.code)
        assertEquals(PeopleWrite.Failed, PeopleWrite.from(503, """{"error":"temporarily_unavailable"}""".encodeToByteArray()) { })
        assertEquals(PeopleWrite.Unknown, PeopleWrite.from<Unit>(200, ByteArray(0)) { null })
        // Only the door's own «gone» is «gone»: a bare 404 is never read as a delete that landed.
        val notFound = PeopleWrite.from(404, """{"error":"Miembro no encontrado."}""".encodeToByteArray()) { } as PeopleWrite.Refused
        assertEquals("Miembro no encontrado.", notFound.refusal.text)
        val routeless = PeopleWrite.from(404, "<html>".encodeToByteArray()) { } as PeopleWrite.Refused
        assertEquals(PeopleCopy.NOT_SAVED, routeless.refusal.text)
        assertEquals(PeopleWrite.Refused(PeopleRefusal(PeopleCopy.FORBIDDEN, "forbidden")), PeopleWrite.from(403, "{}".encodeToByteArray()) { })
        assertEquals(PeopleLoad.Forbidden, PeopleLoad.from(403, ByteArray(0)))
        assertEquals(PeopleLoad.Failed, PeopleLoad.from(200, "{}".encodeToByteArray()))
        assertEquals(PeopleLoad.Failed, PeopleLoad.from(503, ByteArray(0)))
    }
}

class PeopleListTest {
    @Test fun scopesSearchFiltersAndLetters() {
        val options = goldenPeople().options
        val people = listOf(
            teamPerson("José Peralta", types = listOf("voz")),
            teamPerson("Ñandú", alias = "Ñ", email = "n@x.mx", types = listOf("instrumento"), ministries = listOf("worship", "jovenes")),
            teamPerson("anel", role = "admin", ministries = listOf("kids")),
            teamPerson("1 Uno"),
        )
        val scopes = PeopleList.scopes(people, options)
        assertEquals(listOf("Alabanza", "Todos", "Oasis Kids", "Jóvenes"), scopes.map { it.label })
        assertEquals(listOf(3, 4, 1, 1), scopes.map { it.count })

        val worship = PeopleList.shown(people, PeopleScope.Ministry("worship"), PeopleFilters(), "")
        assertEquals(listOf("1 Uno", "José Peralta", "Ñandú"), worship.map { it.name })
        assertEquals(listOf("José Peralta"), PeopleList.shown(people, PeopleScope.All, PeopleFilters(), "jose").map { it.name })
        assertEquals(listOf("Ñandú"), PeopleList.shown(people, PeopleScope.All, PeopleFilters(), "N@X").map { it.name })
        assertEquals(listOf("José Peralta"), PeopleList.shown(people, PeopleScope.All, PeopleFilters(type = "voz"), "").map { it.name })
        val filters = PeopleFilters(role = "admin", sort = PeopleOrder.Desc)
        assertEquals(2, filters.count)
        assertEquals(listOf("anel"), PeopleList.shown(people, PeopleScope.All, filters, "").map { it.name })

        val letters = PeopleList.byLetter(PeopleList.shown(people, PeopleScope.All, PeopleFilters(), ""))
        assertEquals(listOf("#", "A", "J", "N"), letters.map { it.letter })
        // Z→A puts «#» first, where the sort puts it.
        val down = PeopleList.byLetter(PeopleList.shown(people, PeopleScope.All, PeopleFilters(sort = PeopleOrder.Desc), ""))
        assertEquals(listOf("N", "J", "A", "#"), down.map { it.letter })
        assertEquals("Voz", PeopleList.facts(people[0], options))
        assertEquals("Admin", PeopleList.status(people[2], options))
        assertNull(PeopleList.status(people[0], options))
        assertEquals(PeopleCopy.NO_ACCESS, PeopleList.status(people[0].copy(disabled = true), options))
    }
}

class PeopleFormTest {
    private val leveled = listOf("jovenes")

    @Test fun anUntouchedFormSendsNothing() {
        for (p in goldenPeople().people) assertEquals(p.name, emptyMap<String, PeopleValue>(), PersonDraft.from(p).editBody(p, leveled))
        // A ticked leveled ministry with no stored level reads as «Miembro» on both sides.
        val plain = teamPerson("Beto", ministries = listOf("worship", "jovenes"))
        assertEquals(emptyMap<String, PeopleValue>(), PersonDraft.from(plain).editBody(plain, leveled))
    }

    @Test fun onlyChangedFieldsTravelAndMinistriesGoWithTheirLevels() {
        val anel = goldenPeople().people[0]
        var draft = PersonDraft.from(anel).copy(alias = "  An ", memberType = listOf("voz"))
        assertEquals(mapOf("alias" to PeopleValue.Text("An")), draft.editBody(anel, leveled))
        assertFalse(PeopleAccessKeys.carried(draft.editBody(anel, leveled)))

        draft = draft.toggleLed("jovenes", "invencibles") // a leader with no group left
        val body = draft.editBody(anel, leveled)
        assertEquals(PeopleValue.Texts(listOf("worship", "jovenes")), body["ministries"])
        assertEquals(PeopleValue.Levels(listOf(PersonLevel("jovenes", "leader", listOf("invencibles"), emptyList()))), body["ministryRoles"])
        assertTrue(PeopleAccessKeys.carried(body))
        assertEquals(PeopleCopy.LEADER_WITHOUT_GROUP, draft.problem(body, leveled))

        val prefs = PersonDraft.from(anel).setEmailPref("emailSetlist", false)
        assertEquals(mapOf("emailPrefs" to PeopleValue.Prefs(mapOf("emailSetlist" to false))), prefs.editBody(anel, leveled))
        assertEquals("""{"emailPrefs":{"emailSetlist":false}}""", PeopleBodies.encoded(prefs.editBody(anel, leveled)).decodeToString())
        // Sorted keys at every level, as the iPhone's encoder.
        assertEquals(
            """{"ministries":["worship","jovenes"],"ministryRoles":[{"groups":["invencibles"],"leaderOf":[],"level":"leader","ministry":"jovenes"}]}""",
            PeopleBodies.encoded(body.minus("alias")).decodeToString(),
        )
    }

    @Test fun levelEditsFollowTheWebsRules() {
        var draft = PersonDraft(ministries = listOf("worship", "jovenes"))
        draft = draft.setLevel("jovenes", "leader")
            .toggleGroup("jovenes", "otro-nivel")
            .toggleLed("jovenes", "otro-nivel")
            .toggleLed("jovenes", "guerreras") // not one of its groups: ignored
        assertEquals(listOf("otro-nivel"), draft.level("jovenes").leaderOf)
        draft = draft.toggleGroup("jovenes", "otro-nivel")
        assertEquals(emptyList<String>(), draft.level("jovenes").leaderOf)
        draft = draft.toggleGroup("jovenes", "adrenalin").toggleLed("jovenes", "adrenalin").setLevel("jovenes", "admin")
        assertEquals(PersonDraft.Level("admin", listOf("adrenalin"), emptyList()), draft.level("jovenes"))
        // Unticked, the level is kept but not sent.
        draft = draft.copy(ministries = listOf("worship"))
        assertEquals(emptyList<PersonLevel>(), draft.ministryRoles(leveled))
        assertEquals("admin", draft.level("jovenes").level)
    }

    @Test fun createBodyAndClientChecks() {
        var draft = PersonDraft(name = " Nueva Persona ", email = "nueva@example.com")
        val body = draft.createBody(leveled)
        assertEquals(PeopleValue.Text("Nueva Persona"), body["member_name"])
        assertEquals(PeopleValue.Texts(listOf("worship")), body["ministries"])
        assertNull(body["alias"])
        assertNull(body["emailPrefs"])
        assertNull(draft.problem(body, leveled))

        draft = draft.copy(email = "sin-arroba")
        assertEquals(PeopleCopy.BAD_EMAIL, draft.problem(draft.createBody(leveled), leveled))
        draft = draft.copy(email = "a@b.co", ministries = emptyList())
        assertEquals(PeopleCopy.NO_MINISTRY, draft.problem(draft.createBody(leveled), leveled))
        draft = draft.copy(name = "A")
        assertEquals(PeopleCopy.NAME_SHORT, draft.problem(draft.createBody(leveled), leveled))
        assertFalse(PersonDraft.looksLikeEmail("a@b"))
        assertFalse(PersonDraft.looksLikeEmail("a b@c.mx"))
        assertTrue(PersonDraft.looksLikeEmail("a.b@c.com.mx"))
        // The form's toggles.
        val typed = PersonDraft().toggleType("voz").toggleType("instrumento").toggleInstrument("Keys")
        assertTrue(typed.showsSingsAndPlays)
        assertEquals(listOf("Keys"), typed.toggleType("instrumento").instruments)
        assertTrue(PersonDraft().emailPref("emailAssigned"))
    }

    @Test fun words() {
        assertEquals("Miembro actualizado.", PeopleCopy.updated(emptyList(), emptyList()))
        assertEquals("Miembro actualizado; 2 reglas cambiaron de nombre. Ojo.", PeopleCopy.updated(listOf("a", "b"), listOf("Ojo.")))
        assertEquals("Miembro actualizado; 1 regla cambió de nombre.", PeopleCopy.updated(listOf("a"), emptyList()))
        assertEquals("No tenía sesiones abiertas.", PeopleCopy.revoked(0))
        assertEquals("Se cerró 1 sesión.", PeopleCopy.revoked(1))
        assertEquals("Se cerraron 3 sesiones.", PeopleCopy.revoked(3))
        assertEquals("1 persona", PeopleCopy.people(1))
        assertEquals("Sin resultados para «x»", PeopleCopy.emptyFor("x"))
    }
}

class PeopleControllerTest {
    private class Rig(var load: PeopleLoad = PeopleLoad.Loaded(goldenPeople())) {
        var reads = 0
        val passwords = mutableListOf<String>()
        var edit: PeopleWrite<PersonEditAnswer> = PeopleWrite.Unknown
        var create: PeopleWrite<PersonAnswer> = PeopleWrite.Unknown
        var delete: PeopleWrite<Unit> = PeopleWrite.Unknown
        var access: PeopleWrite<PersonAnswer> = PeopleWrite.Unknown
        var password: PeopleWrite<Unit> = PeopleWrite.Unknown
        var revoke: PeopleWrite<RevokeAnswer> = PeopleWrite.Unknown
        val sent = mutableListOf<PeopleBody>()
        val controller = PeopleController(
            PeopleController.Calls(
                read = { reads++; load },
                create = { sent += it; create },
                edit = { _, body -> sent += body; edit },
                delete = { delete },
                setAccess = { _, _ -> access },
                setPassword = { _, p -> passwords += p; password },
                uploadPhoto = { _, _ -> PeopleWrite.Saved(PersonPhotoAnswer("https://x/y.jpg")) },
                revoke = { revoke },
            ),
        )
    }

    private val anel get() = goldenPeople().people[0]

    @Test fun aFailedRefreshKeepsTheListAndAFirstFailureIsItsOwnState() = runBlocking {
        val rig = Rig(PeopleLoad.Failed)
        assertFalse(rig.controller.reload())
        assertEquals(PeopleLoad.Failed, rig.controller.state.value.load)
        rig.load = PeopleLoad.Loaded(goldenPeople())
        rig.controller.refresh()
        rig.load = PeopleLoad.Failed
        rig.controller.refresh()
        assertNotNull(rig.controller.state.value.read)
        assertEquals(PeopleCopy.FAILED, rig.controller.state.value.banner)
        // Alabanza first, then search narrows.
        rig.controller.setQuery("anita")
        assertEquals(listOf("Anel Ruiz"), rig.controller.state.value.shown.map { it.name })
        assertTrue(rig.controller.state.value.searching)
    }

    @Test fun anEditSendsOnlyTheDiffAndTellsThePersonSheet() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.controller.openEdit()
        assertFalse(rig.controller.state.value.canSaveForm) // untouched
        rig.controller.editDraft { it.copy(alias = "Ani") }
        assertTrue(rig.controller.state.value.formLocked)
        rig.edit = PeopleWrite.Saved(PersonEditAnswer(anel.copy(alias = "Ani"), listOf("r"), emptyList()))
        rig.controller.saveForm()
        assertEquals(listOf(mapOf("alias" to PeopleValue.Text("Ani"))), rig.sent)
        val s = rig.controller.state.value
        assertNull(s.form)
        assertEquals(PeopleController.Line("Miembro actualizado; 1 regla cambió de nombre.", true), s.panel?.line)
        assertEquals(2, rig.reads)
    }

    @Test fun aClientProblemStopsTheSaveAndReauthKeepsWhatWasTyped() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.openAdd()
        assertFalse("an empty «Agregar miembro» closes without asking", rig.controller.state.value.formDirty)
        rig.controller.editDraft { it.copy(name = "A", email = "a@b.co") }
        // What was typed on a new person asks «¿Descartar los cambios?» too, not only an edit.
        assertTrue(rig.controller.state.value.formDirty)
        assertTrue(rig.controller.state.value.formLocked)
        rig.controller.saveForm()
        assertTrue(rig.sent.isEmpty())
        assertEquals(PeopleCopy.NAME_SHORT, rig.controller.state.value.form?.line?.text)
        rig.controller.editDraft { it.copy(name = "Anel Nueva") }
        rig.create = PeopleWrite.ReauthRequired
        rig.controller.saveForm()
        val form = rig.controller.state.value.form!!
        assertTrue(form.needsReauth)
        assertEquals("Anel Nueva", form.draft.name)
        rig.controller.renewed()
        assertFalse(rig.controller.state.value.form!!.needsReauth)
        rig.create = PeopleWrite.Saved(PersonAnswer(teamPerson("Anel Nueva", email = "a@b.co")))
        rig.load = PeopleLoad.Failed // the read after it fails: the adopted answer stays
        rig.controller.saveForm()
        assertNull(rig.controller.state.value.form)
        assertEquals(AppToast.good(PeopleCopy.ADDED), rig.controller.state.value.toast)
        assertNotNull(rig.controller.state.value.person("Anel Nueva"))
    }

    @Test fun anUnknownWriteIsNeverRepeatedAndReadsTheListAgain() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.controller.revoke()
        assertEquals(PeopleCopy.UNKNOWN, rig.controller.state.value.panel?.line?.text)
        assertEquals(2, rig.reads)
        rig.revoke = PeopleWrite.Saved(RevokeAnswer(3))
        rig.controller.revoke()
        assertEquals(PeopleController.Line("Se cerraron 3 sesiones.", true), rig.controller.state.value.panel?.line)
        assertNull(rig.controller.state.value.panel?.busy)
    }

    @Test fun aDeleteThatWasGoneIsDoneAndAReferencedOneOffersRetire() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.delete = PeopleError.refused("hasReferences")
        rig.controller.delete()
        assertTrue(rig.controller.state.value.panel!!.refusal!!.offerRetire)
        rig.delete = PeopleWrite.Gone
        rig.controller.delete()
        val s = rig.controller.state.value
        assertNull(s.panel)
        assertEquals(AppToast.good(PeopleCopy.DELETED), s.toast)
    }

    @Test fun aCleanupFailureReadsTheListWhenTheSheetCloses() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.delete = PeopleError.refused("cleanupFailed")
        rig.controller.delete()
        val reads = rig.reads
        rig.controller.closePanel()
        assertEquals(reads + 1, rig.reads)
    }

    @Test fun theAccessSwitchAdoptsTheAnswer() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.access = PeopleWrite.Saved(PersonAnswer(anel.copy(disabled = true)))
        rig.load = PeopleLoad.Failed // the read after it fails: the adopted person stays
        rig.controller.setAccess(disabled = true)
        assertTrue(rig.controller.state.value.panelPerson!!.disabled)
        assertEquals(PeopleCopy.ACCESS_OFF, rig.controller.state.value.panel?.line?.text)
    }

    @Test fun thePasswordIsCheckedSentOnceAndNeverKept() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.controller.openPassword()
        assertEquals("Anita", rig.controller.state.value.password?.name)
        rig.controller.savePassword("corta", "corta")
        assertEquals(PeopleCopy.PASSWORD_SHORT, rig.controller.state.value.password?.line?.text)
        rig.controller.savePassword("larga-de-verdad", "otra-cosa-123")
        assertEquals(PeopleCopy.PASSWORD_MISMATCH, rig.controller.state.value.password?.line?.text)
        assertTrue(rig.passwords.isEmpty())
        rig.password = PeopleWrite.ReauthRequired
        rig.controller.savePassword("larga-de-verdad", "larga-de-verdad")
        assertTrue(rig.controller.state.value.password!!.needsReauth)
        rig.controller.renewed()
        assertEquals(1, rig.controller.state.value.password!!.cleared)
        rig.password = PeopleWrite.Saved(Unit)
        rig.controller.savePassword("larga-de-verdad", "larga-de-verdad")
        assertEquals(listOf("larga-de-verdad", "larga-de-verdad"), rig.passwords)
        assertNull(rig.controller.state.value.password)
        assertEquals(PeopleCopy.PASSWORD_SET, rig.controller.state.value.panel?.line?.text)
        assertFalse(rig.controller.state.value.toString().contains("larga-de-verdad"))
    }

    @Test fun aGoneAnswerClosesTheSheetAndSaysSo() = runBlocking {
        val rig = Rig()
        rig.controller.reload()
        rig.controller.open(anel.token)
        rig.revoke = PeopleWrite.Gone
        rig.controller.revoke()
        assertNull(rig.controller.state.value.panel)
        assertEquals(AppToast.bad(PeopleCopy.GONE), rig.controller.state.value.toast)
    }
}

private object PeopleError {
    fun refused(key: String): PeopleWrite<Unit> = peopleError(key).let { (s, b) -> PeopleWrite.from(s, b) { } }
}

class PeopleDoorTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theDoorsGoWhereTheIphoneSendsThem() = runBlocking {
        val transport = ScriptedTransport()
        val token = "PXLvFZhGRRuBxWPXjr9wzA"
        val root = "/api/app/v1/admin/people"
        transport.enqueue(root, ScriptedTransport.Reply(200, peopleBodies["list"]!!.jsonObject["body"].toString()))
        transport.enqueue("$root/$token", ScriptedTransport.Reply(200, peopleBodies["edit"]!!.jsonObject["body"].toString()))
        transport.enqueue("$root/$token/access", ScriptedTransport.Reply(200, peopleBodies["access"]!!.jsonObject["body"].toString()))
        transport.enqueue("$root/$token/password", ScriptedTransport.Reply(200, """{"ok":true}"""))
        transport.enqueue("$root/$token/app-sessions/revoke", ScriptedTransport.Reply(200, """{"ok":true,"revoked":2}"""))
        transport.enqueue("$root/$token/photo", ScriptedTransport.Reply(200, """{"photoUrl":"https://x/y.jpg"}"""))
        transport.enqueue("$root/$token", ScriptedTransport.Reply(404, """{"error":"Esta persona ya no existe.","code":"gone"}"""))
        val client = api(transport)

        assertTrue(client.people() is PeopleLoad.Loaded)
        assertTrue(client.editPerson(token, mapOf("alias" to PeopleValue.Text("Ani"))) is PeopleWrite.Saved)
        val patch = transport.requests("$root/$token").single()
        assertEquals("PATCH", patch.method)
        assertEquals("""{"alias":"Ani"}""", patch.bodyText)
        assertTrue(client.setPersonAccess(token, disabled = true) is PeopleWrite.Saved)
        assertEquals("""{"disabled":true}""", transport.requests("$root/$token/access").single().bodyText)
        assertEquals(PeopleWrite.Saved(Unit), client.setPersonPassword(token, "larga-de-verdad"))
        assertEquals("""{"password":"larga-de-verdad"}""", transport.requests("$root/$token/password").single().bodyText)
        assertEquals(PeopleWrite.Saved(RevokeAnswer(2)), client.revokePersonSessions(token))
        assertNull(transport.requests("$root/$token/app-sessions/revoke").single().body)
        assertEquals(PeopleWrite.Saved(PersonPhotoAnswer("https://x/y.jpg")), client.uploadPersonPhoto(token, byteArrayOf(1, 2, 3)))
        val photo = transport.requests("$root/$token/photo").single()
        assertTrue(photo.headers["Content-Type"]!!.startsWith("multipart/form-data; boundary=Backstage-"))
        assertTrue(photo.bodyText!!.contains("name=\"photo\"; filename=\"foto.jpg\""))
        assertEquals(PeopleWrite.Gone, client.deletePerson(token))
        assertEquals("DELETE", transport.requests("$root/$token").last().method)
    }

    @Test fun aLostWriteIsUnknownAndALostReadIsFailed() = runBlocking {
        val client = api(ScriptedTransport())
        assertEquals(PeopleWrite.Unknown, client.createPerson(PersonDraft(name = "Anel", email = "a@b.co").createBody(emptyList())))
        assertEquals(PeopleLoad.Failed, client.people())
    }
}
