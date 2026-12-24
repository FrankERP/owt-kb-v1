package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// «Actualiza Backstage» (Fable review 2026-12-23): every call says which build it is, and a 426 from any door
// raises the screen without touching the session.
class AppUpgradeTest {
    private val config = AppConfig("https://owt-backstage.vercel.app")
    private val mePath = "/api/app/v1/me"
    private val upgradeJson =
        """{"error":"Hay una versión nueva de Backstage. Actualízala para seguir usándola.","code":"upgrade_required"}"""
    private val meJson = """{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"]}"""
    private fun fresh() = TokenSet("a0", "r0", System.currentTimeMillis() + 3_600_000)

    @Test fun everyCallSendsTheBuild() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(200, meJson))
        transport.enqueue("/api/app/v1/me/activity", ScriptedTransport.Reply(200, "{}"))
        val api = ApiClient(config, SessionAuthority(config, MemoryTokenStore(fresh()), transport), transport, appBuild = "42")
        api.me()
        api.recordActivity(null)
        assertEquals("42", transport.requests(mePath).single().headers[ApiClient.APP_BUILD_HEADER])
        assertEquals("42", transport.requests("/api/app/v1/me/activity").single().headers[ApiClient.APP_BUILD_HEADER])
    }

    @Test fun noBuildSendsNoHeader() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(200, meJson))
        val api = ApiClient(config, SessionAuthority(config, MemoryTokenStore(fresh()), transport), transport)
        api.me()
        assertNull(transport.requests(mePath).single().headers[ApiClient.APP_BUILD_HEADER])
    }

    @Test fun a426RaisesTheScreenAndKeepsTheSession() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(426, upgradeJson))
        val store = MemoryTokenStore(fresh())
        val api = ApiClient(config, SessionAuthority(config, store, transport), transport, appBuild = "1")
        assertNull(api.upgradeRequired.value)
        val error = runCatching { api.me() }.exceptionOrNull()
        assertEquals(SessionError.Server(426), (error as? ApiException.Session)?.error)
        assertEquals("Hay una versión nueva de Backstage. Actualízala para seguir usándola.", api.upgradeRequired.value)
        assertNotNull(store.load())
    }

    @Test fun a426OnADoorThatReadsTheStatusStillRaisesIt() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/me/activity", ScriptedTransport.Reply(426, upgradeJson))
        val store = MemoryTokenStore(fresh())
        val api = ApiClient(config, SessionAuthority(config, store, transport), transport, appBuild = "1")
        api.recordActivity(null)
        assertTrue(api.upgradeRequired.value != null)
        assertNotNull(store.load())
    }

    @Test fun onlyTheServersOwnCodeCounts() {
        // A proxy's or captive portal's 426 must not tell anyone to update (as on iOS).
        assertTrue(AppUpgrade.isUpgrade(upgradeJson.encodeToByteArray()))
        assertTrue(!AppUpgrade.isUpgrade("<html>Upgrade Required</html>".encodeToByteArray()))
        assertTrue(!AppUpgrade.isUpgrade("""{"error":"x"}""".encodeToByteArray()))
    }

    @Test fun anUnreadableBodyFallsBackToTheAppsOwnWords() {
        assertEquals(AppUpgrade.MESSAGE, AppUpgrade.message("<html>".encodeToByteArray()))
        assertEquals(AppUpgrade.MESSAGE, AppUpgrade.message("""{"error":""}""".encodeToByteArray()))
        assertEquals("Otra", AppUpgrade.message("""{"error":"Otra"}""".encodeToByteArray()))
    }
}
