package com.owtbackstage.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.boolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

// «Tu perfil» against the contract the server's tests write (native/contract/profile-bodies.json), so the iPhone and
// Android read the same bodies the same way.

private val contract: JsonObject by lazy {
    BackstageJson.parseToJsonElement(File("../../contract/profile-bodies.json").readText()).jsonObject
}

private fun answer(name: String) = contract["answers"]!!.jsonObject[name]!!.jsonObject

private fun settingsFixture(): ProfileSettings = ProfileSettings.from(answer("settings")["body"]!!)!!

private fun me(role: String = "member", vararg ministries: String) = Me(id = "m1", name = "Anel Luján", role = role, ministries = ministries.toList())

class ProfileWireTest {
    @Test fun decodesTheContractsSettings() {
        val s = settingsFixture()
        assertEquals("Anel", s.alias)
        assertEquals("anel@example.com", s.email)
        assertTrue(s.hasPassword)
        assertEquals(ThemePref.Dark, s.themePref)
        assertFalse(s.emailPref("emailAssigned"))
        assertTrue(s.emailPref("emailRemoved"))
        assertFalse(s.pushPref("reminders"))
        assertTrue(s.pushPref("kidsAssigned"))
        // A key the server did not send reads as on, as its `optedIn` does.
        assertTrue(s.pushPref("aNewCategory"))
        val feed = s.calendar as CalendarFeed.Ready
        assertTrue(feed.urls.googleMine.startsWith("https://calendar.google.com/"))
        assertTrue(feed.intro!!.startsWith("Suscríbete"))
        assertFalse(feed.preview)
        val devices = s.devices!!
        assertEquals(2, devices.size)
        assertTrue(devices[0].current)
        assertEquals("Android", devices[1].platformLabel)
        assertEquals("Desde el 2 de noviembre de 2026 · último uso el 8 de diciembre de 2026", devices[1].dates)
        assertEquals(ProfileDates.millis("2026-12-10T12:08:00.000Z"), s.recentUntilMillis)
    }

    @Test fun anOddBodyNeverFailsTheProfile() {
        val s = ProfileSettings.from(BackstageJson.parseToJsonElement("""{"pushPrefs":"x","emailPrefs":{"a":1,"b":false},"devices":7,"calendar":{"kind":"unavailable"}}"""))!!
        assertTrue(s.pushPrefs.isEmpty())
        assertEquals(mapOf("b" to false), s.emailPrefs)
        // Null, not empty: «no se pudo cargar», never «no devices».
        assertNull(s.devices)
        assertEquals(CalendarFeed.Unavailable(ProfileCopy.CALENDAR_UNAVAILABLE), s.calendar)
        assertEquals(ThemePref.System, s.themePref)
        assertNull(ProfileSettings.from(BackstageJson.parseToJsonElement("[]")))
    }

    @Test fun theEmailRowsAreTheWebsRows() {
        val rows = contract["emailRows"]!!.jsonArray.map { row ->
            val o = row.jsonObject
            PrefRow(o["field"]!!.jsonPrimitive.content, o["label"]!!.jsonPrimitive.content, o["hint"]!!.jsonPrimitive.content, o["adminOnly"]!!.jsonPrimitive.boolean)
        }
        assertEquals(rows, EmailPrefRows.all)
        assertEquals(4, EmailPrefRows.visible("member").size)
        assertEquals(5, EmailPrefRows.visible("admin").size)
    }

    @Test fun everyPushRowIsAKeyTheServerKnows() {
        val keys = answer("pushPrefs")["body"]!!.jsonObject.keys
        val shown = PushPrefRows.sections("super-admin", listOf("worship", "jovenes", "kids")).flatMap { it.rows }.map { it.field }.toSet()
        assertEquals(keys, shown)
    }

    @Test fun writesReadTheirAnswers() {
        fun body(name: String) = answer(name)["body"]!!.toString().encodeToByteArray()
        assertEquals(
            ProfileWrite.ReauthRequired,
            ProfileWrite.from(403, body("reauth")) { it },
        )
        assertEquals(ProfileWrite.Refused("Para salir de este iPhone usa «Cerrar sesión»."), ProfileWrite.from(400, body("ownRevoke")) { })
        assertEquals(ProfileWrite.Refused("Preferencia no válida."), ProfileWrite.from(400, """{"error":"Preferencia no válida."}""".encodeToByteArray()) { })
        // ADR-0109: the server says why a new password is refused, and every installed build shows it.
        val leaked = """{"error":"Esa contraseña ya apareció en filtraciones de otros sitios y es fácil de adivinar. Elige otra."}"""
        assertEquals(
            ProfileWrite.Refused("Esa contraseña ya apareció en filtraciones de otros sitios y es fácil de adivinar. Elige otra."),
            ProfileWrite.from(400, leaked.encodeToByteArray()) { },
        )
        assertEquals(ProfileWrite.Failed, ProfileWrite.from(500, """{"error":"boom"}""".encodeToByteArray()) { })
        assertEquals(ProfileWrite.Failed, ProfileWrite.from(200, "not json".encodeToByteArray()) { it })
        val theme = ProfileWrite.from(200, body("theme")) { (it as JsonObject)["themePref"]!!.jsonPrimitive.content.let(ThemePref::from) }
        assertEquals(ProfileWrite.Saved(ThemePref.Light), theme)
    }
}

class PushPrefSectionsTest {
    @Test fun aWorshipMemberSeesAlabanzasFourWithNoTitle() {
        val sections = PushPrefRows.sections("member", listOf("worship"))
        assertEquals(1, sections.size)
        assertNull(sections[0].title)
        assertEquals(listOf("assignments", "setlist", "proposals", "reminders"), sections[0].rows.map { it.field })
        assertEquals(PushPrefRows.proposals.hint, sections[0].rows[2].hint)
    }

    @Test fun anAdminGetsTheLongerProposalsHint() {
        assertEquals(PushPrefRows.proposalsAdmin.hint, PushPrefRows.sections("admin", listOf("worship"))[0].rows[2].hint)
    }

    @Test fun moreThanOneGroupShowsTheirNames() {
        val sections = PushPrefRows.sections("member", listOf("worship", "jovenes", "kids"))
        assertEquals(listOf("Alabanza", "Jóvenes", "Oasis Kids"), sections.map { it.title })
        // «Piden música» reaches only super-admins.
        assertFalse(sections[1].rows.any { it.field == "jovenesMusic" })
    }

    @Test fun onlyKidsIsOneUntitledRow() {
        val sections = PushPrefRows.sections("member", listOf("kids"))
        assertEquals(listOf(PrefSection(null, listOf(PushPrefRows.kidsAssigned))), sections)
    }

    @Test fun aSuperAdminOutsideJovenesStillGetsTheMusicRequest() {
        val sections = PushPrefRows.sections("super-admin", emptyList())
        assertEquals(listOf("Alabanza", "Jóvenes"), sections.map { it.title })
        assertEquals(listOf("jovenesMusic"), sections[1].rows.map { it.field })
    }
}

/** A store wired to scripted answers. */
private class ProfileRig {
    var settings: ProfileSettings? = settingsFixture()
    val memory = MemoryKeyValueStore()
    val pushSent = mutableListOf<Map<String, Boolean>>()
    var pushAnswer: suspend (Map<String, Boolean>) -> ProfileWrite<Map<String, Boolean>> = { ProfileWrite.Saved(it) }
    var themeAnswer: suspend (ThemePref) -> ProfileWrite<ThemePref> = { ProfileWrite.Saved(it) }
    var revokeAnswer: ProfileWrite<Unit> = ProfileWrite.Saved(Unit)
    var aliasLanded: String? = "unset"
    var icsAnswer: suspend () -> ByteArray? = { null }

    val store = ProfileStore(
        ProfileStore.Calls(
            settings = { settings },
            saveProfile = { alias, email -> ProfileWrite.Saved(ProfileAnswer(alias, email ?: "anel@example.com")) },
            saveEmailPrefs = { ProfileWrite.Saved(it) },
            savePushPrefs = { pushSent += it; pushAnswer(it) },
            saveTheme = { themeAnswer(it) },
            rotateFeed = { ProfileWrite.Failed },
            revokeDevice = { revokeAnswer },
            aliasLanded = { aliasLanded = it },
            calendarIcs = { icsAnswer() },
        ),
        memory,
    )
}

class ProfileStoreTest {
    @Test fun aFailedFirstReadSaysSoAndALaterFailureKeepsTheScreen() = runBlocking {
        val rig = ProfileRig()
        rig.settings = null
        rig.store.load()
        assertEquals(ProfileState.Phase.Failed(ProfileCopy.LOAD_FAILED), rig.store.state.value.phase)
        rig.settings = settingsFixture()
        rig.store.load()
        assertEquals(ProfileState.Phase.Ready, rig.store.state.value.phase)
        rig.settings = null
        rig.store.load()
        assertEquals(ProfileState.Phase.Ready, rig.store.state.value.phase)
        assertEquals("Anel", rig.store.state.value.settings?.alias)
    }

    @Test fun thePushSwitchSendsOnlyItsKeyAndGoesBackOnFailure() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        rig.store.setPushPref("reminders", true)
        assertEquals(listOf(mapOf("reminders" to true)), rig.pushSent)
        assertTrue(rig.store.state.value.settings!!.pushPref("reminders"))
        assertNull(rig.store.state.value.pushLine)

        rig.pushAnswer = { ProfileWrite.Failed }
        rig.store.setPushPref("reminders", false)
        assertTrue(rig.store.state.value.settings!!.pushPref("reminders"))
        assertEquals(ProfileCopy.NOT_SAVED, rig.store.state.value.pushLine)
        assertTrue(rig.store.state.value.savingPrefs.isEmpty())
    }

    @Test fun aSwitchMovesAtOnceAndIgnoresASecondTapWhileSaving() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        val gate = CompletableDeferred<Unit>()
        rig.pushAnswer = { gate.await(); ProfileWrite.Saved(mapOf("setlist" to true, "reminders" to true)) }
        val job = launch(start = CoroutineStart.UNDISPATCHED) { rig.store.setPushPref("setlist", true) }
        assertTrue(rig.store.state.value.settings!!.pushPref("setlist"))
        assertTrue("setlist" in rig.store.state.value.savingPrefs)
        rig.store.setPushPref("setlist", false)
        assertEquals(1, rig.pushSent.size)
        gate.complete(Unit)
        job.join()
        // Only this switch takes the answer: «reminders» stays as it was on screen.
        assertFalse(rig.store.state.value.settings!!.pushPref("reminders"))
    }

    @Test fun aFailedThemeGoesBackToWhatTheServerLastSaid() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        assertEquals(ThemePref.Dark, rig.store.state.value.theme)
        assertEquals("dark", rig.memory[ProfileStore.THEME_KEY])
        rig.themeAnswer = { ProfileWrite.Failed }
        rig.store.chooseTheme(ThemePref.Light)
        assertEquals(ThemePref.Dark, rig.store.state.value.theme)
        assertEquals(ProfileCopy.NOT_SAVED, rig.store.state.value.themeLine)
        rig.themeAnswer = { ProfileWrite.Saved(it) }
        rig.store.chooseTheme(ThemePref.Light)
        assertEquals(ThemePref.Light, rig.store.state.value.theme)
        assertEquals("light", rig.memory[ProfileStore.THEME_KEY])
    }

    @Test fun theKeptThemePaintsTheNextLaunchAndSignOutForgetsIt() {
        val memory = MemoryKeyValueStore()
        memory[ProfileStore.THEME_KEY] = "light"
        val store = ProfileStore(ProfileStore.Calls.inert, memory)
        assertEquals(ThemePref.Light, store.state.value.theme)
        store.reset()
        assertEquals(ThemePref.System, store.state.value.theme)
        assertNull(memory[ProfileStore.THEME_KEY])
    }

    @Test fun thisPhoneCannotBeClosedFromTheListAndAnotherGoesOnlyWhenTheServerSaysSo() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        val devices = rig.store.state.value.settings!!.devices!!
        assertFalse(rig.store.closeDevice(devices[0].id))
        rig.revokeAnswer = ProfileWrite.Failed
        assertFalse(rig.store.closeDevice(devices[1].id))
        assertEquals(2, rig.store.state.value.settings!!.devices!!.size)
        assertEquals(ProfileCopy.DEVICE_FAILED, rig.store.state.value.deviceLine)
        rig.revokeAnswer = ProfileWrite.Saved(Unit)
        assertTrue(rig.store.closeDevice(devices[1].id))
        assertEquals(listOf(devices[0]), rig.store.state.value.settings!!.devices)
    }

    @Test fun aNewAliasReachesTheSignedInPerson() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        assertTrue(rig.store.saveAlias("Anita") is ProfileWrite.Saved)
        assertEquals("Anita", rig.store.state.value.settings!!.alias)
        assertEquals("Anita", rig.aliasLanded)
    }

    @Test fun anAnswerAfterSignOutLandsNowhere() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        val gate = CompletableDeferred<Unit>()
        rig.pushAnswer = { gate.await(); ProfileWrite.Failed }
        val job = launch(start = CoroutineStart.UNDISPATCHED) { rig.store.setPushPref("setlist", true) }
        rig.store.reset()
        gate.complete(Unit)
        job.join()
        assertNull(rig.store.state.value.settings)
        assertNull(rig.store.state.value.pushLine)
    }
}

class CalendarDownloadTest {
    private val file = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR".encodeToByteArray()

    @Test fun aFileWaitsOnceForThePlaceThePersonPicks() = runBlocking {
        val rig = ProfileRig()
        rig.store.load()
        rig.icsAnswer = { file }
        assertTrue(rig.store.downloadIcs())
        assertFalse(rig.store.state.value.icsBusy)
        assertNull(rig.store.state.value.icsLine)
        assertTrue(file.contentEquals(rig.store.takeIcs()))
        assertNull(rig.store.takeIcs())
        rig.store.icsSaved(true)
        assertEquals(ProfileCopy.ICS_SAVED, rig.store.state.value.icsLine)
        rig.store.icsSaved(false)
        assertEquals(ProfileCopy.ICS_FAILED, rig.store.state.value.icsLine)
    }

    @Test fun aFailureOrACalendarWithNothingInItAsksForNoPlace() = runBlocking {
        val rig = ProfileRig()
        assertFalse(rig.store.downloadIcs())
        assertEquals(ProfileCopy.ICS_FAILED, rig.store.state.value.icsLine)
        rig.icsAnswer = { "BEGIN:VCALENDAR\r\nEND:VCALENDAR".encodeToByteArray() }
        assertFalse(rig.store.downloadIcs())
        assertEquals(ProfileCopy.ICS_EMPTY, rig.store.state.value.icsLine)
        assertNull(rig.store.takeIcs())
    }

    @Test fun aFileThatLandsAfterSigningOutIsNobodys() = runBlocking {
        val rig = ProfileRig()
        val gate = CompletableDeferred<Unit>()
        rig.icsAnswer = { gate.await(); file }
        val job = launch(start = CoroutineStart.UNDISPATCHED) { assertFalse(rig.store.downloadIcs()) }
        assertTrue(rig.store.state.value.icsBusy)
        rig.store.reset()
        gate.complete(Unit)
        job.join()
        assertNull(rig.store.takeIcs())

        rig.icsAnswer = { file }
        assertTrue(rig.store.downloadIcs())
        rig.store.reset()
        assertNull(rig.store.takeIcs())
        // The next person never reads how this one's file went.
        rig.store.icsSaved(false)
        assertNull(rig.store.state.value.icsLine)
    }
}

class ProfileDoorTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun readsTheSettingsAndPostsOneSwitch() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/settings", ScriptedTransport.Reply(200, answer("settings")["body"].toString()))
        transport.enqueue("/api/app/v1/me/push-prefs", ScriptedTransport.Reply(200, answer("pushPrefs")["body"].toString()))
        val client = api(transport)
        assertEquals("Anel", client.profileSettings().alias)
        val saved = client.savePushPrefs(mapOf("reminders" to false)) as ProfileWrite.Saved
        assertFalse(saved.answer["reminders"]!!)
        val sent = transport.requests("/api/app/v1/me/push-prefs").single()
        assertEquals("POST", sent.method)
        assertEquals("""{"reminders":false}""", sent.bodyText)
    }

    @Test fun onlyACalendarIsACalendar() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/calendar.ics", ScriptedTransport.Reply(200, "BEGIN:VCALENDAR\r\nEND:VCALENDAR"))
        transport.enqueue("/api/app/v1/me/calendar.ics", ScriptedTransport.Reply(200, "<html>"))
        transport.enqueue("/api/app/v1/me/calendar.ics", ScriptedTransport.Reply(503, "BEGIN:VCALENDAR"))
        val client = api(transport)
        assertTrue(client.calendarIcs()!!.decodeToString().startsWith("BEGIN:VCALENDAR"))
        assertNull(client.calendarIcs())
        assertNull(client.calendarIcs())
    }

    @Test fun aLostAnswerIsAFailureNotASignOut() = runBlocking {
        val client = api(ScriptedTransport())
        assertEquals(ProfileWrite.Failed, client.saveTheme(ThemePref.Light))
    }

    @Test fun theThemeAndTheAliasGoAsTheWebSendsThem() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/theme", ScriptedTransport.Reply(200, """{"themePref":"light"}"""))
        transport.enqueue("/api/app/v1/me/profile", ScriptedTransport.Reply(200, answer("profile")["body"].toString()))
        val client = api(transport)
        assertEquals(ProfileWrite.Saved(ThemePref.Light), client.saveTheme(ThemePref.Light))
        assertEquals(ProfileWrite.Saved(ProfileAnswer("Anel", "anel@example.com")), client.saveProfile("Anel", null))
        assertEquals("""{"theme":"light"}""", transport.requests("/api/app/v1/me/theme").single().bodyText)
        assertEquals("""{"alias":"Anel"}""", transport.requests("/api/app/v1/me/profile").single().bodyText)
    }
}

class MemberActivityTest {
    @Test fun theDayPingGoesOncePerCdmxDayAndAgainAfterAFailure() = runBlocking {
        var now = 1_797_530_400_000L // 2026-12-15 18:00 CDMX
        val sent = mutableListOf<String?>()
        var answer = MemberActivityOutcome.Failed
        val activity = MemberActivity({ sent += it; answer }, { now })
        val anel = me("member", "worship")
        activity.activeDay(anel)
        activity.activeDay(anel)
        assertEquals(listOf<String?>(null, null), sent)
        answer = MemberActivityOutcome.Recorded
        activity.activeDay(anel)
        assertEquals(3, sent.size)
        now += 60_000
        activity.activeDay(anel)
        assertEquals(3, sent.size)
        now += 24 * 3_600_000L
        activity.activeDay(anel)
        assertEquals(4, sent.size)
    }

    @Test fun openedGoesOncePerServiceEveryHalfHour() = runBlocking {
        var now = 1_797_530_400_000L
        val sent = mutableListOf<String?>()
        val activity = MemberActivity({ sent += it; MemberActivityOutcome.Recorded }, { now })
        val anel = me("member", "worship")
        activity.serviceOpened(anel, "role-1")
        activity.serviceOpened(anel, "role-1")
        activity.serviceOpened(anel, "role-2")
        now += MemberActivityThrottle.OPENED_WINDOW_MILLIS
        activity.serviceOpened(anel, "role-1")
        assertEquals(listOf<String?>("role-1", "role-2", "role-1"), sent)
    }

    @Test fun onlyAlabanzasPeopleAreTrackedAndA403StopsTheLaunch() = runBlocking {
        val sent = mutableListOf<String?>()
        val activity = MemberActivity({ sent += it; MemberActivityOutcome.NotInWorship })
        activity.serviceOpened(me("member", "kids"), "role-1")
        assertTrue(sent.isEmpty())
        activity.serviceOpened(me("super-admin"), "role-1")
        activity.serviceOpened(me("super-admin"), "role-2")
        activity.activeDay(me("super-admin"))
        assertEquals(listOf<String?>("role-1"), sent)
    }

    @Test fun theBodiesAreTheIphones() {
        assertEquals("{}", MemberActivityBody.encoded(null).decodeToString())
        assertEquals("""{"opened":"role-1"}""", MemberActivityBody.encoded("role-1").decodeToString())
    }
}
