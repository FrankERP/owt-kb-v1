package com.owtbackstage.core

import kotlinx.coroutines.CancellationException

/**
 * «Volver a entrar» (the iPhone's `reauthenticate`, D3): a second sign-in while signed in, for the changes that hand
 * over the account (the email, the password, «Eliminar mi cuenta»). It never changes the screen: the person stays on
 * the profile, and only the same person's new grant is kept.
 *
 * 1. [begin] makes a new verifier and state and answers the same page as the sign-in.
 * 2. [finish] redeems the code WITHOUT storing it, asks who signed in with that token alone, and
 * 3. for the same person, adopts the new pair in one step, registers push again BEFORE the old grant is revoked (so
 *    the phone is never bound to a revoked grant), revokes the old one (once more through the devices door if that
 *    fails), and reads the profile again. Any other ending revokes the candidate, so no phantom device stays.
 */
class Reentry(private val config: AppConfig, private val calls: Calls) {
    class Calls(
        val signedIn: () -> Me?,
        val exchange: suspend (code: String, verifier: String) -> TokenSet,
        val whoIs: suspend (accessToken: String) -> Me,
        val adopt: suspend (TokenSet) -> String,
        val revoke: suspend (refreshToken: String) -> Boolean,
        /** Push again for the new grant, as after a sign-in. */
        val pushAgain: suspend (memberId: String) -> Unit,
        /** The grant this phone uses now (from «Dispositivos»), to close by hand if its revoke fails. */
        val currentDevice: () -> String?,
        val revokeDevice: suspend (String) -> Unit,
        val reloadProfile: suspend () -> Unit,
    ) {
        companion object {
            fun live(authority: SessionAuthority, api: ApiClient, app: AppController, push: PushRegistrar, profile: ProfileStore): Calls = Calls(
                signedIn = { (app.state.value.phase as? Phase.SignedIn)?.me },
                exchange = { code, verifier -> authority.exchangeCandidate(code, verifier) },
                whoIs = { api.meWithToken(it) },
                adopt = { authority.adoptCandidate(it) },
                revoke = { authority.revoke(it) },
                pushAgain = { push.sessionStarted(it, freshSignIn = true) },
                currentDevice = { profile.state.value.settings?.devices?.firstOrNull { it.current }?.id },
                revokeDevice = { runCatching { api.revokeDevice(it) } },
                reloadProfile = { profile.load() },
            )
        }
    }

    @Volatile private var verifier: String? = null
    @Volatile private var state: String? = null

    /** The page to open, or null while one is already under way (a double tap) or nobody is signed in. */
    fun begin(): SignInRequest? {
        if (verifier != null || calls.signedIn() == null) return null
        val fresh = Pkce.makeVerifier()
        val freshState = Pkce.makeState()
        verifier = fresh
        state = freshState
        return SignInRequest(
            url = config.authorizeUrl(Pkce.challenge(fresh), freshState),
            redirectScheme = if (config.isLocal) AppConfig.LOCAL_SCHEME else null,
            callbackHost = config.callbackHost,
            callbackPath = if (config.isLocal) null else AppConfig.CALLBACK_PATH,
        )
    }

    /** The page could not be opened: the next tap starts over. */
    fun abandon() {
        verifier = null
        state = null
    }

    /** The Auth Tab closed; [callbackUri] is null when the person closed it without finishing. */
    suspend fun finish(callbackUri: String?): ReauthOutcome {
        val spentVerifier = verifier
        val expectedState = state
        abandon()
        val me = calls.signedIn() ?: return ReauthOutcome.NotCompleted
        if (callbackUri == null || spentVerifier == null || expectedState == null) return ReauthOutcome.NotCompleted
        val code = (AuthCallback.parse(callbackUri, expectedState, config.issuer) as? AuthCallbackResult.Code)?.code
            ?: return ReauthOutcome.NotCompleted
        // Read before anything changes: the grant in use now.
        val oldDevice = calls.currentDevice()

        val candidate = attempt { calls.exchange(code, spentVerifier) } ?: return ReauthOutcome.NotCompleted
        val who = attempt { calls.whoIs(candidate.accessToken) }
        if (who == null || who.id != me.id) {
            attempt { calls.revoke(candidate.refreshToken) }
            return if (who == null) ReauthOutcome.NotCompleted else ReauthOutcome.OtherAccount
        }
        val replaced = attempt { calls.adopt(candidate) }
        if (replaced == null) {
            attempt { calls.revoke(candidate.refreshToken) }
            return ReauthOutcome.NotCompleted
        }
        attempt { calls.pushAgain(who.id) }
        if (attempt { calls.revoke(replaced) } != true && oldDevice != null) attempt { calls.revokeDevice(oldDevice) }
        attempt { calls.reloadProfile() }
        return ReauthOutcome.Renewed
    }

    private suspend fun <T> attempt(step: suspend () -> T): T? = try {
        step()
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }
}
