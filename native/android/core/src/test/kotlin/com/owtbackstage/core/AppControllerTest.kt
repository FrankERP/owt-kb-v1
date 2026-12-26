package com.owtbackstage.core

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI
import java.net.URLDecoder

private const val ME = "/api/app/v1/me"
private const val SERVICES = "/api/app/v1/services"
private const val TOKEN = "/api/app/v1/auth/token"
// 2026-11-28 18:00 UTC: noon in Mexico City.
private const val CLOCK = 1_795_888_800_000L

private val meJson = """{"id":"m1","name":"Frank Rocha","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"""
private fun fresh() = TokenSet("a0", "r0", CLOCK + 3_600_000)

class AppControllerTest {
    private val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)

    private class Rig(val transport: ScriptedTransport, val store: MemoryTokenStore, val cache: LaunchCache, var now: Long) {
        lateinit var controller: AppController
    }

    private fun rig(tokens: TokenSet? = fresh(), cache: LaunchCache = LaunchCache(MemoryLaunchStorage()), now: Long = CLOCK): Rig {
        val transport = ScriptedTransport()
        val store = MemoryTokenStore(tokens)
        val r = Rig(transport, store, cache, now)
        val authority = SessionAuthority(config, store, transport, now = { r.now })
        r.controller = AppController(config, authority, ApiClient(config, authority, transport), cache, now = { r.now })
        return r
    }

    @Test fun launchWithNoSessionShowsSignIn() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        assertEquals(Phase.SignedOut(null), r.controller.state.value.phase)
    }

    @Test fun launchReadsMeAndServices() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.start()
        val state = r.controller.state.value
        assertEquals("m1", (state.phase as Phase.SignedIn).me.id)
        val loaded = state.services as ServicesState.Loaded
        assertEquals("2026-11-28", loaded.today)
        assertEquals(2, loaded.services.size)
        assertEquals("Bearer a0", r.transport.requests(ME)[0].headers["Authorization"])
        assertNotNull("the launch copy is kept", r.cache.load()?.services)
    }

    @Test fun notInWorshipIsNotAFailure() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(403, """{"error":"forbidden"}"""))
        r.controller.start()
        assertEquals(ServicesState.NotInWorship, r.controller.state.value.services)
        assertTrue(r.cache.load()!!.notInWorship)
    }

    @Test fun launchWithNoSignalOpensOnTheKeptCopy() = runBlocking {
        val cache = LaunchCache(MemoryLaunchStorage())
        cache.saveMe(meJson.toByteArray(), "m1")
        cache.saveServices(servicesJson.toByteArray(), "m1", CLOCK - 7_200_000)
        val r = rig(cache = cache)
        r.controller.start() // nothing queued: every read fails as "no connection"
        val state = r.controller.state.value
        assertEquals("m1", (state.phase as Phase.SignedIn).me.id)
        assertTrue(state.services is ServicesState.Loaded)
        assertEquals(Connection.Offline(CLOCK - 7_200_000), state.connection)
        assertNull("no banner: the strip says it", state.banner)
    }

    @Test fun keptCopyFromAnEarlierDayDropsPassedServices() {
        val cache = LaunchCache(MemoryLaunchStorage())
        cache.saveMe(meJson.toByteArray(), "m1")
        cache.saveServices(servicesJson.toByteArray(), "m1", CLOCK)
        val shown = cache.load()!!.shownServices("2026-12-01")!!
        assertEquals("2026-12-01", shown.first)
        assertEquals(listOf("sp-1"), shown.second.map { it.id })
    }

    @Test fun anotherPersonsMeDropsTheKeptServices() {
        val cache = LaunchCache(MemoryLaunchStorage())
        cache.saveMe(meJson.toByteArray(), "m1")
        cache.saveServices(servicesJson.toByteArray(), "m1", CLOCK)
        cache.saveMe(meJson.replace("\"m1\"", "\"m2\"").toByteArray(), "m2")
        val kept = cache.load()!!
        assertEquals("m2", kept.me.id)
        assertNull(kept.services)
        cache.saveServices(servicesJson.toByteArray(), "m1", CLOCK)
        assertNull("services for someone else are never written", cache.load()!!.services)
    }

    @Test fun launchWithNoSignalAndNothingKeptIsOffline() = runBlocking {
        val r = rig()
        r.controller.start()
        val state = r.controller.state.value
        assertEquals(Phase.Offline, state.phase)
        assertEquals(AppController.NO_CONNECTION, state.banner)
    }

    /** A session with nothing kept waits over the page's skeleton, never on a blank screen; with a copy, it shows at once. */
    @Test fun aSessionWithNothingKeptEntersOverTheSkeleton() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        val phases = mutableListOf<Phase>()
        val watching = launch(Dispatchers.Unconfined) { r.controller.state.collect { if (phases.lastOrNull() != it.phase) phases.add(it.phase) } }
        r.controller.start()
        watching.cancel()
        assertEquals(listOf(Phase.Starting, Phase.Entering), phases.take(2))
        assertTrue(phases[2] is Phase.SignedIn)
        assertEquals(3, phases.size)
    }

    @Test fun lockedStoreIsNotSignedOut() = runBlocking {
        val r = rig()
        r.store.failLoads = true
        r.controller.start()
        assertEquals(Phase.Offline, r.controller.state.value.phase)
        assertEquals(AppController.SESSION_NOT_READY, r.controller.state.value.banner)
    }

    @Test fun disabledAccountGoesToSignInWithWhy() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(401, """{"error":"account_disabled"}"""))
        r.controller.start()
        assertEquals(Phase.SignedOut(AppController.ACCOUNT_DISABLED), r.controller.state.value.phase)
        assertNull(r.store.load())
    }

    @Test fun outageAfterTheListKeepsItAndShowsTheBanner() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.start()
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(503, "{}"))
        r.controller.loadServices()
        val state = r.controller.state.value
        assertTrue(state.services is ServicesState.Loaded)
        assertEquals(AppController.UNAVAILABLE, state.banner)
    }

    @Test fun firstServicesFailureSaysSo() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(500, "{}"))
        r.controller.start()
        assertEquals(ServicesState.Failed(AppController.UNAVAILABLE), r.controller.state.value.services)
    }

    @Test fun signInRoundTrip() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        val request = r.controller.beginSignIn()!!
        assertNull("a second tap starts nothing", r.controller.beginSignIn())
        assertEquals("owt-backstage.vercel.app", request.callbackHost)
        assertEquals("/app/callback/android", request.callbackPath)
        assertNull(request.redirectScheme)
        val query = query(request.url)
        assertEquals("backstage-android", query["client_id"])
        r.transport.enqueue(TOKEN, ScriptedTransport.Reply(200, """{"access_token":"a1","token_type":"Bearer","expires_in":3600,"refresh_token":"r1"}"""))
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.finishSignIn(
            "https://owt-backstage.vercel.app/app/callback/android?code=c1&state=${query["state"]}&iss=https%3A%2F%2Fowt-backstage.vercel.app",
        )
        assertTrue(r.controller.state.value.phase is Phase.SignedIn)
        val exchange = formFields(r.transport.requests(TOKEN)[0])
        assertEquals("c1", exchange["code"])
        assertEquals(Pkce.challenge(exchange.getValue("code_verifier")), query["code_challenge"])
        assertEquals("r1", r.store.load()?.refreshToken)
    }

    @Test fun signInWithWrongStateIsRefused() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        r.controller.beginSignIn()
        r.controller.finishSignIn("https://owt-backstage.vercel.app/app/callback/android?code=c1&state=other&iss=https%3A%2F%2Fowt-backstage.vercel.app")
        assertEquals(Phase.SignedOut(AppController.SIGN_IN_FAILED), r.controller.state.value.phase)
        assertTrue("no code is exchanged", r.transport.requests(TOKEN).isEmpty())
    }

    @Test fun aStrayLinkCannotCancelTheSignIn() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        val query = query(r.controller.beginSignIn()!!.url)
        // Another app sends the activity a callback with a state it cannot know: nothing changes.
        r.controller.linkCallback("https://owt-backstage.vercel.app/app/callback/android?code=evil&state=guess&iss=https%3A%2F%2Fowt-backstage.vercel.app")
        assertEquals(Phase.SigningIn, r.controller.state.value.phase)
        assertTrue(r.transport.requests(TOKEN).isEmpty())
        // The real callback still finishes it.
        r.transport.enqueue(TOKEN, ScriptedTransport.Reply(200, """{"access_token":"a1","token_type":"Bearer","expires_in":3600,"refresh_token":"r1"}"""))
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.linkCallback("https://owt-backstage.vercel.app/app/callback/android?code=c1&state=${query["state"]}&iss=https%3A%2F%2Fowt-backstage.vercel.app")
        assertTrue(r.controller.state.value.phase is Phase.SignedIn)
        assertEquals("c1", formFields(r.transport.requests(TOKEN)[0])["code"])
    }

    @Test fun unverifiedLinkExplainsWhy() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        r.controller.beginSignIn()
        r.controller.signInLinkUnverified()
        assertEquals(Phase.SignedOut(AppController.LINK_UNVERIFIED), r.controller.state.value.phase)
    }

    @Test fun aSignInSurvivesTheProcessEnding() = runBlocking {
        val first = rig(tokens = null)
        first.controller.start()
        val query = query(first.controller.beginSignIn()!!.url)
        val (verifier, state) = first.controller.pendingSignIn()!!
        // A new process: the kept pair comes back before the Auth Tab answers.
        val r = rig(tokens = null)
        r.controller.resumeSignIn(verifier, state)
        r.transport.enqueue(TOKEN, ScriptedTransport.Reply(200, """{"access_token":"a1","token_type":"Bearer","expires_in":3600,"refresh_token":"r1"}"""))
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.finishSignIn("https://owt-backstage.vercel.app/app/callback/android?code=c1&state=${query["state"]}&iss=https%3A%2F%2Fowt-backstage.vercel.app")
        assertTrue(r.controller.state.value.phase is Phase.SignedIn)
        assertEquals(Pkce.challenge(formFields(r.transport.requests(TOKEN)[0]).getValue("code_verifier")), query["code_challenge"])
    }

    @Test fun aFinishedPageWithNothingPendingSaysTryAgain() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        r.controller.finishSignIn("https://owt-backstage.vercel.app/app/callback/android?code=c1&state=s&iss=https%3A%2F%2Fowt-backstage.vercel.app")
        assertEquals(Phase.SignedOut(AppController.SIGN_IN_FAILED), r.controller.state.value.phase)
    }

    @Test fun aCancelledRefreshShowsNoError() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.start()
        val before = r.controller.state.value
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson, delayMillis = 10_000))
        val refresh = async(start = CoroutineStart.UNDISPATCHED) { r.controller.reload() }
        yield()
        refresh.cancel()
        refresh.join()
        assertEquals("leaving the screen mid-refresh is not an outage", before, r.controller.state.value)
    }

    /** The app and the Admin tab can both ask in the same moment: one read, and the kept copy never counts as one. */
    @Test fun anOldListIsReadAgainOnce() = runBlocking {
        val r = rig(tokens = TokenSet("a0", "r0", CLOCK + 36_000_000))
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.start()
        assertEquals(CLOCK, r.controller.state.value.servicesReadAt)
        r.now += AppController.STALE_AFTER_MILLIS
        r.controller.refreshIfStale()
        assertEquals("ten minutes are still fresh", 1, r.transport.requests(SERVICES).size)
        r.now += 1
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson, delayMillis = 20))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        listOf(async { r.controller.refreshIfStale() }, async { r.controller.refreshIfStale() }).awaitAll()
        assertEquals(2, r.transport.requests(ME).size)
        assertEquals(r.now, r.controller.state.value.servicesReadAt)
    }

    @Test fun theKeptCopyRecordsItsVersion() {
        val storage = MemoryLaunchStorage()
        LaunchCache(storage).saveMe(meJson.toByteArray(), "m1")
        assertTrue(storage.read()!!.decodeToString().contains("\"version\":1"))
    }

    @Test fun closingThePageIsQuiet() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        r.controller.beginSignIn()
        r.controller.finishSignIn(null)
        assertEquals(Phase.SignedOut(null), r.controller.state.value.phase)
    }

    @Test fun refusedCodeSaysTryAgain() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        val query = query(r.controller.beginSignIn()!!.url)
        r.transport.enqueue(TOKEN, ScriptedTransport.Reply(400, """{"error":"invalid_grant"}"""))
        r.controller.finishSignIn("https://owt-backstage.vercel.app/app/callback/android?code=c1&state=${query["state"]}&iss=https%3A%2F%2Fowt-backstage.vercel.app")
        assertEquals(Phase.SignedOut(AppController.SIGN_IN_FAILED), r.controller.state.value.phase)
    }

    @Test fun noChromeExplainsWhy() = runBlocking {
        val r = rig(tokens = null)
        r.controller.start()
        r.controller.beginSignIn()
        r.controller.signInUnavailable(AppController.NEEDS_CHROME)
        assertEquals(Phase.SignedOut(AppController.NEEDS_CHROME), r.controller.state.value.phase)
    }

    @Test fun localSignInUsesThePrivateScheme() = runBlocking {
        val transport = ScriptedTransport()
        val local = AppConfig(AppConfig.LOCAL_ORIGIN)
        val authority = SessionAuthority(local, MemoryTokenStore(null), transport)
        val controller = AppController(local, authority, ApiClient(local, authority, transport), LaunchCache(MemoryLaunchStorage()))
        controller.start()
        val request = controller.beginSignIn()!!
        assertEquals(AppConfig.LOCAL_SCHEME, request.redirectScheme)
        assertNull(request.callbackHost)
    }

    @Test fun signOutClearsEverything() = runBlocking {
        val r = rig()
        r.transport.enqueue(ME, ScriptedTransport.Reply(200, meJson))
        r.transport.enqueue(SERVICES, ScriptedTransport.Reply(200, servicesJson))
        r.controller.start()
        r.transport.enqueue("/api/app/v1/auth/revoke", ScriptedTransport.Reply(200, "{}"))
        r.controller.signOut()
        assertEquals(AppState(phase = Phase.SignedOut(null)), r.controller.state.value)
        assertNull(r.cache.load())
        assertNull(r.store.load())
    }

    @Test fun cdmxDayFollowsMexicoCity() {
        // 2026-11-29 03:00 UTC is still the 28th in Mexico City.
        assertEquals("2026-11-28", AppController.cdmxDay(1_795_921_200_000L))
    }

    private fun query(url: String): Map<String, String> =
        URI(url).rawQuery.split('&').associate { pair ->
            val (k, v) = pair.split('=', limit = 2)
            URLDecoder.decode(k, Charsets.UTF_8) to URLDecoder.decode(v, Charsets.UTF_8)
        }
}
