package com.owtbackstage.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A registrar wired to fakes that record what it asked of the phone and the server. */
private class Rig(
    var authorization: PushAuthorization = PushAuthorization.Authorized,
    var token: String = "tok-1",
    var deleteFails: Boolean = false,
    var postAnswer: Boolean = true,
    var testAnswer: PushTestOutcome = PushTestOutcome.Sent(1),
    var testSilenced: String? = null,
) {
    var now = 1_797_530_400_000L
    val posts = mutableListOf<String>()
    val deletes = mutableListOf<String>()
    var tokenDeletes = 0
    var tokenAsks = 0
    /** When set, the next post waits on it (to end the session mid-post). */
    var postGate: CompletableDeferred<Unit>? = null
    val memory = MemoryKeyValueStore()

    val registrar = PushRegistrar(
        PushRegistrar.Calls(
            authorization = { authorization },
            fcmToken = {
                tokenAsks++
                token
            },
            deleteFcmToken = {
                tokenDeletes++
                if (deleteFails) throw java.io.IOException("offline")
            },
            post = { t ->
                postGate?.await()
                posts += t
                postAnswer
            },
            delete = { t -> deletes += t },
            test = { testAnswer },
            now = { now },
            testSilenced = { testSilenced },
        ),
        memory,
        available = true,
    )
}

class PushRegistrarTest {
    @Test fun signedInAndAllowedPostsOnceAndAgainADayLater() = runBlocking {
        val rig = Rig()
        rig.registrar.sessionStarted("m1")
        assertEquals(listOf("tok-1"), rig.posts)
        // Back to the app an hour later: already told the server.
        rig.now += 3_600_000
        rig.registrar.becameActive()
        assertEquals(1, rig.posts.size)
        // A day later: told again, so a server that lost the device gets it back.
        rig.now += PushRegistrar.REPOST_MILLIS
        rig.registrar.becameActive()
        assertEquals(2, rig.posts.size)
    }

    @Test fun nothingIsAskedOrSentBeforeTheyAllowIt() = runBlocking {
        val rig = Rig(authorization = PushAuthorization.NotDetermined)
        rig.registrar.sessionStarted("m1")
        assertEquals(0, rig.tokenAsks)
        assertTrue(rig.posts.isEmpty())
        assertTrue(rig.registrar.state.value.showsInvite(rig.now))
        // «Activar», and the prompt said yes.
        rig.authorization = PushAuthorization.Authorized
        rig.registrar.permissionAnswered()
        assertEquals(listOf("tok-1"), rig.posts)
        assertFalse(rig.registrar.state.value.showsInvite(rig.now))
    }

    @Test fun deniedNeverSendsAndShowsNoInvite() = runBlocking {
        val rig = Rig(authorization = PushAuthorization.Denied)
        rig.registrar.sessionStarted("m1")
        assertTrue(rig.posts.isEmpty())
        assertFalse(rig.registrar.state.value.showsInvite(rig.now))
    }

    @Test fun signedOutNeverSendsEvenWhenAllowed() = runBlocking {
        val rig = Rig()
        rig.registrar.becameActive()
        rig.registrar.tokenRefreshed("tok-2")
        assertTrue(rig.posts.isEmpty())
    }

    @Test fun aSignOutDeletesTheTokenAndTheNextPersonPostsAfresh() = runBlocking {
        val rig = Rig()
        rig.registrar.sessionStarted("m1")
        rig.registrar.forgetOnServer()
        assertEquals(listOf("tok-1"), rig.deletes)
        rig.registrar.signedOut()
        assertEquals(1, rig.tokenDeletes)
        assertNull(rig.memory[PushRegistrar.LAST_POST_MEMBER_KEY])
        // A second sign-out signal does nothing more.
        rig.registrar.signedOut()
        assertEquals(1, rig.tokenDeletes)
        // Firebase hands out a new token; the next person posts it at once.
        rig.token = "tok-2"
        rig.registrar.sessionStarted("m2")
        assertEquals(listOf("tok-1", "tok-2"), rig.posts)
    }

    @Test fun aTokenDeleteThatFailedOfflineBlocksRegisteringUntilItLands() = runBlocking {
        val rig = Rig(deleteFails = true)
        rig.registrar.sessionStarted("m1")
        rig.registrar.signedOut()
        assertTrue(rig.registrar.pendingTokenDelete)
        // Still offline at the next sign-in: the old token must die first, so nothing is sent.
        rig.registrar.sessionStarted("m2")
        assertEquals(listOf("tok-1"), rig.posts)
        // Back online: the delete lands, then the new token goes.
        rig.deleteFails = false
        rig.token = "tok-2"
        rig.registrar.becameActive()
        assertFalse(rig.registrar.pendingTokenDelete)
        assertEquals(listOf("tok-1", "tok-2"), rig.posts)
    }

    @Test fun forgetOnServerSendsNothingWithoutAToken() = runBlocking {
        val rig = Rig(authorization = PushAuthorization.Denied)
        rig.registrar.sessionStarted("m1")
        rig.registrar.forgetOnServer()
        assertTrue(rig.deletes.isEmpty())
    }

    @Test fun aNewTokenFromFirebaseIsSentOnce() = runBlocking {
        val rig = Rig()
        rig.registrar.sessionStarted("m1")
        rig.registrar.tokenRefreshed("tok-1")
        rig.registrar.tokenRefreshed("tok-2")
        rig.registrar.tokenRefreshed("tok-2")
        rig.registrar.tokenRefreshed("")
        assertEquals(listOf("tok-1", "tok-2"), rig.posts)
    }

    @Test fun aSessionThatEndsMidPostRecordsNothingForTheNextPerson() = runBlocking {
        val rig = Rig()
        val gate = CompletableDeferred<Unit>()
        rig.postGate = gate
        val started = launch(start = CoroutineStart.UNDISPATCHED) { rig.registrar.sessionStarted("m1") }
        rig.registrar.signedOut()
        gate.complete(Unit)
        started.join()
        assertNull(rig.memory[PushRegistrar.LAST_POST_MEMBER_KEY])
    }

    @Test fun aRefusedPostIsTriedAgainNextTime() = runBlocking {
        val rig = Rig(postAnswer = false)
        rig.registrar.sessionStarted("m1")
        rig.postAnswer = true
        rig.registrar.becameActive()
        assertEquals(listOf("tok-1", "tok-1"), rig.posts)
        assertEquals("m1", rig.memory[PushRegistrar.LAST_POST_MEMBER_KEY])
    }

    @Test fun aFreshSignInPostsEvenATokenAlreadySent() = runBlocking {
        val rig = Rig()
        rig.registrar.sessionStarted("m1")
        rig.registrar.sessionStarted("m1", freshSignIn = true)
        assertEquals(2, rig.posts.size)
    }

    @Test fun notNowHidesTheInviteForThirtyDaysAndIsKept() = runBlocking {
        val rig = Rig(authorization = PushAuthorization.NotDetermined)
        rig.registrar.sessionStarted("m1")
        rig.registrar.snoozeInvite()
        assertFalse(rig.registrar.state.value.showsInvite(rig.now))
        assertTrue(rig.registrar.state.value.showsInvite(rig.now + PushRegistrar.SNOOZE_MILLIS))
        // Kept across launches.
        val again = PushRegistrar(PushRegistrar.Calls.inert, rig.memory, available = true)
        assertEquals(rig.registrar.state.value.snoozedUntil, again.state.value.snoozedUntil)
    }

    @Test fun aBuildWithoutFirebaseShowsNothing() = runBlocking {
        val registrar = PushRegistrar(PushRegistrar.Calls.inert, MemoryKeyValueStore(), available = false)
        registrar.sessionStarted("m1")
        assertFalse(registrar.state.value.showsInvite(0))
    }

    /** With only «Alabanza» off the phone still allows notifications, and the test would say «Enviada» with nothing on screen. */
    @Test fun aTestOnASilencedChannelSaysSo() = runBlocking {
        val rig = Rig(testSilenced = "Alabanza")
        rig.registrar.sessionStarted("m1")
        rig.registrar.test()
        val outcome = rig.registrar.state.value.testOutcome
        assertEquals(PushTestOutcome.Silenced("Alabanza"), outcome)
        assertFalse(outcome!!.delivered)
        assertEquals("Se envió, pero «Alabanza» está apagado en los ajustes del teléfono", outcome.line)
        // Back from the settings: still off, still said; turned on, the line goes.
        rig.registrar.becameActive()
        assertEquals(outcome, rig.registrar.state.value.testOutcome)
        rig.testSilenced = null
        rig.registrar.becameActive()
        assertNull(rig.registrar.state.value.testOutcome)
        // What the server could not send is said as it is.
        rig.testSilenced = "Alabanza"
        rig.testAnswer = PushTestOutcome.Failed
        rig.registrar.test()
        assertEquals(PushTestOutcome.Failed, rig.registrar.state.value.testOutcome)
    }

    @Test fun theTestShowsItsAnswer() = runBlocking {
        val rig = Rig()
        rig.registrar.sessionStarted("m1")
        rig.registrar.test()
        assertEquals(PushTestOutcome.Sent(1), rig.registrar.state.value.testOutcome)
        assertFalse(rig.registrar.state.value.testing)
        // Signing out clears it, so the next person never sees it.
        rig.registrar.signedOut()
        assertNull(rig.registrar.state.value.testOutcome)
    }
}

class PushWireTest {
    private fun outcome(status: Int, json: String) = PushTestOutcome.from(status, json.toByteArray())

    @Test fun readsTheTestDoorsAnswers() {
        assertEquals(PushTestOutcome.Sent(2), outcome(200, """{"ok":true,"sent":2}"""))
        assertEquals(PushTestOutcome.NotSent(null, listOf("a", "b")), outcome(200, """{"ok":true,"sent":0,"failures":{"b":1,"a":2}}"""))
        assertEquals(PushTestOutcome.NotSent("no_device", emptyList()), outcome(200, """{"ok":false,"problem":"no_device"}"""))
        assertEquals(PushTestOutcome.Failed, outcome(503, """{"ok":true,"sent":1}"""))
        assertEquals(PushTestOutcome.Failed, outcome(200, "not json"))
        assertEquals(PushTestOutcome.Failed, outcome(200, """{"sent":1}"""))
    }

    @Test fun eachAnswerHasItsLine() {
        assertEquals(PushCopy.SENT, PushTestOutcome.Sent(1).line)
        assertTrue(PushTestOutcome.Sent(1).delivered)
        assertEquals(PushCopy.NOT_SENT, PushTestOutcome.Sent(0).line)
        assertEquals(PushCopy.NO_DEVICE, PushTestOutcome.NotSent("no_device", emptyList()).line)
        assertNull(PushTestOutcome.NotSent("no_device", emptyList()).detail)
        assertEquals(PushCopy.NOT_CONFIGURED, PushTestOutcome.NotSent("not_configured", emptyList()).line)
        assertEquals("blocked", PushTestOutcome.NotSent("blocked", emptyList()).detail)
        assertEquals("a, b", PushTestOutcome.NotSent(null, listOf("a", "b")).detail)
        assertEquals(PushCopy.NOT_SENT, PushTestOutcome.Failed.line)
    }
}

class PushDoorTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun registersAsAnAndroidPhoneAndForgetsWithTheTokenAlone() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/push-device", ScriptedTransport.Reply(200, """{"ok":true}"""))
        transport.enqueue("/api/app/v1/me/push-device", ScriptedTransport.Reply(503, """{}"""))
        transport.enqueue("/api/app/v1/me/push-device", ScriptedTransport.Reply(200, """{"ok":true}"""))
        val door = api(transport)
        assertTrue(door.registerPushDevice("abc:DEF"))
        assertFalse(door.registerPushDevice("abc:DEF"))
        door.unregisterPushDevice("abc:DEF")
        // No network: not registered, and nothing thrown.
        assertFalse(door.registerPushDevice("abc:DEF"))
        val sent = transport.requests("/api/app/v1/me/push-device")
        assertEquals("POST", sent[0].method)
        assertEquals("""{"token":"abc:DEF","platform":"android"}""", sent[0].bodyText)
        assertEquals("DELETE", sent[2].method)
        assertEquals("""{"token":"abc:DEF"}""", sent[2].bodyText)
        assertEquals(5_000L, sent[2].timeoutMillis)
    }

    @Test fun theTestDoorAnswersAnOutcome() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/push-test", ScriptedTransport.Reply(200, """{"ok":true,"sent":1}"""))
        val door = api(transport)
        assertEquals(PushTestOutcome.Sent(1), door.pushTest())
        assertEquals(PushTestOutcome.Failed, door.pushTest())
        assertEquals("POST", transport.requests("/api/app/v1/me/push-test").first().method)
    }
}

/** N-N2: anyone in a ministry is asked for push, as on the iPhone. */
class PushAskTest {
    private fun me(role: String = "member", vararg ministries: String) = Me(id = "m", role = role, ministries = ministries.toList())

    @Test fun everyMinistryIsAsked() {
        assertTrue(me("member", "worship").asksForNotifications)
        assertTrue(me("member", "jovenes").asksForNotifications)
        assertTrue(me("member", "kids").asksForNotifications)
        assertTrue(me("super-admin").asksForNotifications)
        assertFalse(me("member").asksForNotifications)
    }

    // Channels

    @Test
    fun aPersonGetsTheChannelsOfTheirMinistriesAndAlwaysTheFirstOne() {
        fun of(role: String, vararg ministries: String, manages: List<String> = emptyList()) =
            PushChannel.of(Me("m", role = role, ministries = ministries.toList(), managesMinistries = manages)).map { it.id to it.name }

        // The id every push has used so far keeps its place, so nobody loses what they chose for it.
        assertEquals(listOf("avisos" to "Alabanza"), of("member", "worship"))
        assertEquals(listOf("avisos" to "Alabanza", "avisos_jovenes" to "Jóvenes"), of("member", "worship", "jovenes"))
        assertEquals(listOf("avisos" to "Alabanza", "avisos_kids" to "Kids", "avisos_jovenes" to "Jóvenes"), of("super-admin"))
        // Outside Alabanza the first one is there for whatever names no channel, and does not claim a ministry they lack.
        assertEquals(listOf("avisos" to "Avisos", "avisos_kids" to "Kids"), of("member", "kids"))
        assertEquals(listOf("avisos" to "Avisos", "avisos_kids" to "Kids"), of("member", manages = listOf("kids")))
        assertEquals(listOf("avisos" to "Avisos"), of("member"))
        assertEquals(PushChannel.IDS, PushChannel.of(Me("m", role = "super-admin", ministries = emptyList())).map { it.id })
    }

    /** Android's numbers: 0 off, 2 silent, 3 the usual, 4 loud. */
    @Test
    fun aNewChannelStartsNoLouderThanTheOneItCameFrom() {
        assertEquals("«Avisos» was off", 0, PushChannel.startsAt(main = 0, usual = 3))
        assertEquals(2, PushChannel.startsAt(main = 2, usual = 3))
        assertEquals("louder is only the first one's", 3, PushChannel.startsAt(main = 4, usual = 3))
        assertEquals(3, PushChannel.startsAt(main = null, usual = 3))
    }

    /** The manifest's channel is where a push lands on a phone without the one the server named: it has to be the one always made. */
    @Test
    fun theManifestFallsBackToTheChannelThatAlwaysExists() {
        val manifest = java.io.File("../app/src/main/AndroidManifest.xml").readText()
        val fallback = manifest.substringAfter("default_notification_channel_id\"").substringAfter("android:value=\"").substringBefore("\"")
        assertEquals(PushChannel.MAIN, fallback)
    }
}
