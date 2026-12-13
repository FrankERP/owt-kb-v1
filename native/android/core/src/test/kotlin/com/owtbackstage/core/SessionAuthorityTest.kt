package com.owtbackstage.core

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

private const val TOKEN_PATH = "/api/app/v1/auth/token"
private const val NOW = 1_000_000_000L

private fun stale(refresh: String = "r0") = TokenSet("a0", refresh, NOW - 10_000)
private fun tokensJson(access: String, refresh: String) =
    """{"access_token":"$access","token_type":"Bearer","expires_in":3600,"refresh_token":"$refresh"}"""

private suspend fun expectSessionError(expected: SessionError, block: suspend () -> Unit) {
    try {
        block()
        fail("expected $expected")
    } catch (e: SessionException) {
        assertEquals(expected, e.error)
    }
}

class SessionAuthorityTest {
    private val config = AppConfig("https://owt-backstage.vercel.app")
    private fun authority(store: TokenStore, transport: HttpTransport) = SessionAuthority(config, store, transport, now = { NOW })

    @Test fun refreshIsSingleFlight() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1"), delayMillis = 100))
        val store = MemoryTokenStore(stale())
        val authority = authority(store, transport)
        val tokens = List(3) { async { authority.accessToken() } }.awaitAll()
        assertEquals(listOf("a1", "a1", "a1"), tokens)
        assertEquals("one refresh for every waiting caller", 1, transport.requests(TOKEN_PATH).size)
        assertEquals("r1", store.load()?.refreshToken)
    }

    @Test fun refreshSendsOnlyTheRefreshGrant() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1")))
        authority(MemoryTokenStore(stale()), transport).accessToken()
        val request = transport.requests(TOKEN_PATH)[0]
        assertEquals(mapOf("grant_type" to "refresh_token", "refresh_token" to "r0", "client_id" to "backstage-android"), formFields(request))
        assertEquals("application/x-www-form-urlencoded", request.headers["Content-Type"])
    }

    @Test fun lostRaceAdoptsTheTokensAnotherFlightStored() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(503, """{"error":"temporarily_unavailable","error_description":"refresh_in_progress"}"""))
        val store = MemoryTokenStore(stale())
        val authority = authority(store, transport)
        authority.restore()
        store.save(TokenSet("a9", "r9", NOW + 3_600_000))
        assertEquals("a9", authority.accessToken())
        assertEquals("the superseded token is never resent", 1, transport.requests(TOKEN_PATH).size)
    }

    @Test fun lostRaceWithNothingNewDropsTheSupersededToken() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(503, """{"error":"temporarily_unavailable","error_description":"refresh_in_progress"}"""))
        val store = MemoryTokenStore(stale())
        expectSessionError(SessionError.SignedOut) { authority(store, transport).accessToken() }
        assertNull("the superseded token is never kept to be presented again", store.load())
    }

    @Test fun plainOutageKeepsTheSessionForALaterRetry() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(
            TOKEN_PATH,
            ScriptedTransport.Reply(503, """{"error":"temporarily_unavailable","error_description":"try again"}""", mapOf("Retry-After" to "1")),
        )
        val store = MemoryTokenStore(stale())
        expectSessionError(SessionError.Unavailable) { authority(store, transport).accessToken() }
        assertEquals("r0", store.load()?.refreshToken)
    }

    @Test fun signOutDuringARefreshNeverBringsTheSessionBack() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1"), delayMillis = 300))
        val store = MemoryTokenStore(stale())
        val authority = authority(store, transport)
        val pending = async { runCatching { authority.accessToken() } }
        delay(80)
        authority.signOut()
        val error = pending.await().exceptionOrNull()
        assertEquals(SessionError.SignedOut, (error as? SessionException)?.error)
        assertNull(store.load())
        assertFalse(authority.restore())
    }

    @Test fun aFailedStoreSaveClearsTheSupersededPair() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1")))
        val store = MemoryTokenStore(stale())
        store.failSaves = true
        assertEquals("this launch keeps working from memory", "a1", authority(store, transport).accessToken())
        assertNull("the old refresh token is not left behind to be a reuse next launch", store.load())
    }

    @Test fun aLockedStoreIsUnavailableNotSignedOut() = runBlocking {
        val store = MemoryTokenStore(stale())
        store.failLoads = true
        val authority = authority(store, ScriptedTransport())
        assertTrue(runCatching { authority.restore() }.isFailure)
        expectSessionError(SessionError.Unavailable) { authority.accessToken() }
        store.failLoads = false
        assertTrue(authority.restore())
    }

    @Test fun goneGrantSignsOutAndDisabledSaysSo() = runBlocking {
        for ((json, expected) in listOf(
            """{"error":"invalid_grant","error_description":"the grant is invalid"}""" to SessionError.SignedOut,
            """{"error":"invalid_grant","error_description":"account_disabled"}""" to SessionError.AccountDisabled,
        )) {
            val transport = ScriptedTransport()
            transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(400, json))
            val store = MemoryTokenStore(stale())
            val authority = authority(store, transport)
            expectSessionError(expected) { authority.accessToken() }
            assertNull(store.load())
            assertFalse(authority.restore())
        }
    }

    @Test fun networkFailureIsNeverRetriedAndKeepsTheSession() = runBlocking {
        val transport = ScriptedTransport()
        val store = MemoryTokenStore(stale())
        expectSessionError(SessionError.Network) { authority(store, transport).accessToken() }
        assertEquals(1, transport.requests(TOKEN_PATH).size)
        assertNotNull(store.load())
    }

    @Test fun exchangeSendsTheExactRedirectAndVerifier() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1")))
        val store = MemoryTokenStore()
        authority(store, transport).exchange(code = "c1", verifier = "v1")
        assertEquals(
            mapOf(
                "grant_type" to "authorization_code",
                "code" to "c1",
                "redirect_uri" to "https://owt-backstage.vercel.app/app/callback/android",
                "client_id" to "backstage-android",
                "code_verifier" to "v1",
            ),
            formFields(transport.requests(TOKEN_PATH)[0]),
        )
        assertEquals("a1", store.load()?.accessToken)
    }

    @Test fun aFailedExchangeIsNeverResent() = runBlocking {
        val transport = ScriptedTransport()
        val store = MemoryTokenStore()
        expectSessionError(SessionError.Network) { authority(store, transport).exchange("c1", "v1") }
        assertEquals(1, transport.requests(TOKEN_PATH).size)
        assertNull(store.load())
    }

    /** Also covers a sign-out before anything read the store: the stored pair is still revoked. */
    @Test fun signOutForgetsLocallyEvenWhenTheRevokeFails() = runBlocking {
        val transport = ScriptedTransport()
        val store = MemoryTokenStore(stale())
        authority(store, transport).signOut()
        assertNull(store.load())
        val revoke = transport.requests("/api/app/v1/auth/revoke").firstOrNull()
        assertNotNull("the stored pair is revoked", revoke)
        assertEquals(mapOf("token" to "r0", "client_id" to "backstage-android"), formFields(revoke!!))
    }
}

class ApiClientTest {
    private val config = AppConfig("https://owt-backstage.vercel.app")
    private val mePath = "/api/app/v1/me"
    private val meJson = """{"id":"m1","name":"Anel","alias":null,"photoUrl":null,"role":"member","ministries":["worship"],"platform":"android"}"""
    private fun fresh(access: String = "a0") = TokenSet(access, "r0", System.currentTimeMillis() + 3_600_000)

    @Test fun invalidTokenRefreshesOnceAndRetries() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(401, """{"error":"invalid_token"}"""))
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1")))
        transport.enqueue(mePath, ScriptedTransport.Reply(200, meJson))
        val authority = SessionAuthority(config, MemoryTokenStore(fresh()), transport)
        val api = ApiClient(config, authority, transport)
        assertEquals("Anel", api.me().displayName)
        assertEquals(listOf("Bearer a0", "Bearer a1"), transport.requests(mePath).map { it.headers["Authorization"] })
    }

    @Test fun aSecond401EndsTheSession() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(401, """{"error":"invalid_token"}"""))
        transport.enqueue(TOKEN_PATH, ScriptedTransport.Reply(200, tokensJson("a1", "r1")))
        transport.enqueue(mePath, ScriptedTransport.Reply(401, """{"error":"invalid_token"}"""))
        val store = MemoryTokenStore(fresh())
        val api = ApiClient(config, SessionAuthority(config, store, transport), transport)
        val error = runCatching { api.me() }.exceptionOrNull()
        assertEquals(SessionError.SignedOut, (error as? ApiException.Session)?.error)
        assertNull(store.load())
    }

    @Test fun accountDisabledEndsTheSession() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(401, """{"error":"account_disabled"}"""))
        val store = MemoryTokenStore(fresh())
        val api = ApiClient(config, SessionAuthority(config, store, transport), transport)
        val error = runCatching { api.me() }.exceptionOrNull()
        assertEquals(SessionError.AccountDisabled, (error as? ApiException.Session)?.error)
        assertNull(store.load())
    }

    @Test fun outageKeepsTheSession() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(503, """{"error":"temporarily_unavailable"}"""))
        val store = MemoryTokenStore(fresh())
        val api = ApiClient(config, SessionAuthority(config, store, transport), transport)
        val error = runCatching { api.me() }.exceptionOrNull()
        assertEquals(SessionError.Unavailable, (error as? ApiException.Session)?.error)
        assertNotNull(store.load())
    }

    @Test fun forbiddenAndUnreadableAnswersAreTheirOwnErrors() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(mePath, ScriptedTransport.Reply(403, "{}"))
        transport.enqueue(mePath, ScriptedTransport.Reply(200, """{"id":1}"""))
        val api = ApiClient(config, SessionAuthority(config, MemoryTokenStore(fresh()), transport), transport)
        assertTrue(runCatching { api.me() }.exceptionOrNull() is ApiException.Forbidden)
        assertTrue(runCatching { api.me() }.exceptionOrNull() is ApiException.Decoding)
    }
}
