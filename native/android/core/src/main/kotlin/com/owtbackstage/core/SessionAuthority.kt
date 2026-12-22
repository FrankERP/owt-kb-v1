package com.owtbackstage.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.io.IOException

/** What can go wrong with the session, sorted by what the app shows. */
sealed interface SessionError {
    /** No session, or the server ended it: show the sign-in screen. */
    data object SignedOut : SessionError
    /** The member is no longer active: sign-in screen with «Tu acceso está desactivado». */
    data object AccountDisabled : SessionError
    /** The server is briefly unavailable (Sanity, a lost refresh race): keep everything, retry. */
    data object Unavailable : SessionError
    /** No connection. Never retried automatically (a silent retry of a refresh is a reuse). */
    data object Network : SessionError
    /** The server answered something this build does not expect. */
    data class Server(val status: Int) : SessionError
}

class SessionException(val error: SessionError) : Exception(error.toString())

/**
 * The one owner of the tokens. Refreshes are SINGLE-FLIGHT (MOBILE.md): however many requests
 * find the access token stale at once, one refresh runs and every caller waits for it and uses
 * what it stored. A refresh token is presented again only when the server never saw it rotate (a
 * plain 503 or a lost connection); one the server says was superseded is dropped.
 *
 * The state is guarded by a mutex that is NEVER held across a network call, so a slow refresh
 * does not stall a caller that only needs the current token (the iOS app's actor, in Kotlin).
 */
class SessionAuthority(
    private val config: AppConfig,
    private val store: TokenStore,
    private val transport: HttpTransport,
    private val now: () -> Long = System::currentTimeMillis,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
) {
    private val mutex = Mutex()
    private var tokens: TokenSet? = null
    private var loaded = false
    private var refreshFlight: Deferred<TokenSet>? = null

    /**
     * Bumped by every sign-out. A token answer that arrives for an older generation is thrown
     * away, so a refresh in flight when the person signs out cannot bring the session back.
     */
    private var generation = 0

    /** Reads the store once. Throws when the store cannot answer: that is «try again», never «signed out». */
    suspend fun restore(): Boolean = mutex.withLock {
        ensureLoaded()
        tokens != null
    }

    private fun ensureLoaded() {
        if (loaded) return
        tokens = store.load()
        loaded = true
    }

    // Sign-in

    /**
     * Redeems the code of a callback this app started. Called once per code: a failed exchange
     * means signing in again, never resending the same code.
     */
    suspend fun exchange(code: String, verifier: String) {
        val started = mutex.withLock { generation }
        val outcome = postToken(
            mapOf(
                "grant_type" to "authorization_code",
                "code" to code,
                "redirect_uri" to config.redirectUri,
                "client_id" to AppConfig.CLIENT_ID,
                "code_verifier" to verifier,
            ),
            started,
        )
        when (outcome) {
            is TokenEndpointOutcome.Tokens -> mutex.withLock {
                if (generation != started) throw SessionException(SessionError.SignedOut)
                adopt(outcome.tokens)
            }
            TokenEndpointOutcome.AccountDisabled -> throw SessionException(SessionError.AccountDisabled)
            TokenEndpointOutcome.InvalidGrant -> throw SessionException(SessionError.SignedOut)
            is TokenEndpointOutcome.Unavailable, TokenEndpointOutcome.RefreshInProgress ->
                throw SessionException(SessionError.Unavailable)
            is TokenEndpointOutcome.Failure -> throw SessionException(SessionError.Server(outcome.status))
        }
    }

    // «Volver a entrar» (the iPhone's D3): a second sign-in while signed in, for the changes that hand over the account.

    /**
     * Redeems a re-entry's code WITHOUT storing it: the session in use is untouched until [adoptCandidate]. Throws on
     * any refusal or a sign-out meanwhile; the caller says «no se completó».
     */
    suspend fun exchangeCandidate(code: String, verifier: String): TokenSet {
        val started = mutex.withLock { generation }
        val outcome = postToken(
            mapOf(
                "grant_type" to "authorization_code",
                "code" to code,
                "redirect_uri" to config.redirectUri,
                "client_id" to AppConfig.CLIENT_ID,
                "code_verifier" to verifier,
            ),
            started,
        )
        return when (outcome) {
            is TokenEndpointOutcome.Tokens -> outcome.tokens
            TokenEndpointOutcome.AccountDisabled -> throw SessionException(SessionError.AccountDisabled)
            TokenEndpointOutcome.InvalidGrant -> throw SessionException(SessionError.SignedOut)
            is TokenEndpointOutcome.Unavailable, TokenEndpointOutcome.RefreshInProgress -> throw SessionException(SessionError.Unavailable)
            is TokenEndpointOutcome.Failure -> throw SessionException(SessionError.Server(outcome.status))
        }
    }

    /**
     * The same person signed in again: their new pair replaces the one in use, in one step. Answers the refresh token
     * it replaced, for the caller to revoke. A refresh of the old pair still in flight finds the pair changed and
     * hands back the new one (see [performRefresh]). Throws when the session ended meanwhile.
     */
    suspend fun adoptCandidate(candidate: TokenSet): String = mutex.withLock {
        val replaced = tokens?.refreshToken ?: throw SessionException(SessionError.SignedOut)
        adopt(candidate)
        replaced
    }

    /**
     * Tells the server to end the grant behind [refreshToken] (RFC 7009). True only on its `200`;
     * the server answers `200` for a token it no longer knows too.
     */
    suspend fun revoke(refreshToken: String): Boolean {
        val request = HttpRequest(
            url = config.revokeUrl,
            method = "POST",
            headers = mapOf("Content-Type" to "application/x-www-form-urlencoded"),
            body = formBody(mapOf("token" to refreshToken, "client_id" to AppConfig.CLIENT_ID)),
        )
        return try {
            transport.send(request).status == 200
        } catch (e: IOException) {
            false
        }
    }

    /**
     * Forgets the session here at once, then tells the server (best effort: a failed revoke still
     * signs this phone out; the person can close the grant from «Apps conectadas»).
     */
    suspend fun signOut() {
        val refreshToken = mutex.withLock {
            runCatching { ensureLoaded() }
            val token = tokens?.refreshToken
            endLocked()
            token
        } ?: return
        revoke(refreshToken)
    }

    /** Drops the tokens without calling the server (the server already ended the session). */
    suspend fun end() = mutex.withLock { endLocked() }

    private fun endLocked() {
        generation += 1
        refreshFlight = null
        tokens = null
        loaded = true
        store.clear()
    }

    /**
     * Keeps a new pair. If the store refuses it, the stored pair is now superseded and would be a
     * reuse on the next launch, so it is cleared: this launch keeps working from memory.
     */
    private fun adopt(fresh: TokenSet) {
        try {
            store.save(fresh)
        } catch (e: Exception) {
            store.clear()
        }
        tokens = fresh
        loaded = true
    }

    // Access tokens

    /** A usable access token, refreshing first if it is about to lapse. */
    suspend fun accessToken(): String {
        val current = mutex.withLock {
            loadOrUnavailable()
            tokens ?: throw SessionException(SessionError.SignedOut)
        }
        if (current.accessIsFresh(now())) return current.accessToken
        return refreshed().accessToken
    }

    /**
     * After a `401 invalid_token` on [rejected]: if another call already refreshed, use its token;
     * otherwise refresh once.
     */
    suspend fun accessTokenReplacing(rejected: String): String {
        val current = mutex.withLock {
            loadOrUnavailable()
            tokens ?: throw SessionException(SessionError.SignedOut)
        }
        if (current.accessToken != rejected) return current.accessToken
        return refreshed().accessToken
    }

    private fun loadOrUnavailable() {
        try {
            ensureLoaded()
        } catch (e: Exception) {
            throw SessionException(SessionError.Unavailable)
        }
    }

    private suspend fun refreshed(): TokenSet {
        val flight = mutex.withLock {
            refreshFlight ?: run {
                val presented = tokens?.refreshToken ?: throw SessionException(SessionError.SignedOut)
                val started = generation
                scope.async(start = CoroutineStart.LAZY) { performRefresh(presented, started) }
                    .also { refreshFlight = it }
            }
        }
        flight.start()
        try {
            return flight.await()
        } finally {
            mutex.withLock { if (refreshFlight === flight) refreshFlight = null }
        }
    }

    private suspend fun performRefresh(refreshToken: String, started: Int): TokenSet {
        val outcome = postToken(
            mapOf(
                "grant_type" to "refresh_token",
                "refresh_token" to refreshToken,
                "client_id" to AppConfig.CLIENT_ID,
            ),
            started,
        )
        return mutex.withLock {
            // Superseded while in flight: signed out, nothing to return.
            if (generation != started) throw SessionException(SessionError.SignedOut)
            val current = tokens ?: throw SessionException(SessionError.SignedOut)
            if (current.refreshToken != refreshToken) return@withLock current
            when (outcome) {
                is TokenEndpointOutcome.Tokens -> {
                    adopt(outcome.tokens)
                    outcome.tokens
                }
                TokenEndpointOutcome.RefreshInProgress -> {
                    // The server already rotated this token for another request. Adopt the pair
                    // that request stored if there is one; otherwise presenting this token again
                    // would be a reuse that revokes the grant, so the session ends here.
                    val stored = runCatching { store.load() }.getOrNull()
                    if (stored != null && stored.refreshToken != refreshToken) {
                        tokens = stored
                        stored
                    } else {
                        endLocked()
                        throw SessionException(SessionError.SignedOut)
                    }
                }
                is TokenEndpointOutcome.Unavailable -> {
                    // The server did not rotate: the same token may be presented later. A pair
                    // stored meanwhile still wins.
                    val stored = runCatching { store.load() }.getOrNull()
                    if (stored != null && stored.refreshToken != refreshToken) {
                        tokens = stored
                        stored
                    } else {
                        throw SessionException(SessionError.Unavailable)
                    }
                }
                TokenEndpointOutcome.AccountDisabled -> {
                    endLocked()
                    throw SessionException(SessionError.AccountDisabled)
                }
                TokenEndpointOutcome.InvalidGrant -> {
                    endLocked()
                    throw SessionException(SessionError.SignedOut)
                }
                is TokenEndpointOutcome.Failure -> throw SessionException(SessionError.Server(outcome.status))
            }
        }
    }

    /**
     * One token POST, never retried. If the person signed out while it was in flight, whatever
     * came back, an answer or an error, belongs to a session they ended: it is reported as
     * SignedOut and nothing is stored.
     */
    private suspend fun postToken(fields: Map<String, String>, started: Int): TokenEndpointOutcome {
        val request = HttpRequest(
            url = config.tokenUrl,
            method = "POST",
            headers = mapOf(
                "Content-Type" to "application/x-www-form-urlencoded",
                "Accept" to "application/json",
            ),
            body = formBody(fields),
        )
        val response = try {
            transport.send(request)
        } catch (e: IOException) {
            val same = mutex.withLock { generation == started }
            throw SessionException(if (same) SessionError.Network else SessionError.SignedOut)
        }
        if (mutex.withLock { generation != started }) throw SessionException(SessionError.SignedOut)
        return TokenEndpoint.classify(response.status, response.body, response.header("Retry-After"), now())
    }
}
