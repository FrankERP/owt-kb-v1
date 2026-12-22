package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI
import java.net.URLEncoder

// «Volver a entrar» and «Eliminar mi cuenta», played without a browser or a network.

private class ReentryRig {
    val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
    var me: Me? = Me(id = "m1", name = "Anel", role = "member", ministries = listOf("worship"))
    var who = "m1"
    var exchangeFails = false
    var revokeAnswers = true
    val steps = mutableListOf<String>()
    val candidate = TokenSet("a1", "r1", 0)

    val reentry = Reentry(
        config,
        Reentry.Calls(
            signedIn = { me },
            exchange = { code, _ -> steps += "exchange:$code"; if (exchangeFails) throw SessionException(SessionError.SignedOut); candidate },
            whoIs = { token -> steps += "who:$token"; Me(id = who, role = "member", ministries = emptyList()) },
            adopt = { steps += "adopt:${it.refreshToken}"; "r0" },
            revoke = { steps += "revoke:$it"; revokeAnswers },
            pushAgain = { steps += "push:$it" },
            currentDevice = { "grant-old" },
            revokeDevice = { steps += "device:$it" },
            reloadProfile = { steps += "reload" },
        ),
    )

    /** The callback the page sends back for the re-entry under way. */
    fun callback(request: SignInRequest, code: String = "c1"): String {
        val state = URI(request.url).rawQuery.split('&').first { it.startsWith("state=") }.substringAfter('=')
        val iss = URLEncoder.encode(config.issuer, Charsets.UTF_8)
        return "${config.redirectUri}?code=$code&state=$state&iss=$iss"
    }
}

class ReentryTest {
    @Test fun theSamePersonKeepsTheNewGrantAndPushGoesBeforeTheOldRevoke() = runBlocking {
        val rig = ReentryRig()
        val request = rig.reentry.begin()!!
        assertNull("a second tap opens nothing", rig.reentry.begin())
        assertEquals(ReauthOutcome.Renewed, rig.reentry.finish(rig.callback(request)))
        assertEquals(listOf("exchange:c1", "who:a1", "adopt:r1", "push:m1", "revoke:r0", "reload"), rig.steps)
    }

    @Test fun aFailedOldRevokeTriesTheDevicesDoor() = runBlocking {
        val rig = ReentryRig()
        rig.revokeAnswers = false
        val request = rig.reentry.begin()!!
        assertEquals(ReauthOutcome.Renewed, rig.reentry.finish(rig.callback(request)))
        assertTrue("device:grant-old" in rig.steps)
    }

    @Test fun someoneElseIsNeverStoredAndTheirGrantIsRevoked() = runBlocking {
        val rig = ReentryRig()
        rig.who = "m2"
        val request = rig.reentry.begin()!!
        assertEquals(ReauthOutcome.OtherAccount, rig.reentry.finish(rig.callback(request)))
        assertEquals(listOf("exchange:c1", "who:a1", "revoke:r1"), rig.steps)
    }

    @Test fun aClosedPageAForeignCallbackOrARefusedCodeChangeNothing() = runBlocking {
        val rig = ReentryRig()
        rig.reentry.begin()
        assertEquals(ReauthOutcome.NotCompleted, rig.reentry.finish(null))
        rig.reentry.begin()
        assertEquals(ReauthOutcome.NotCompleted, rig.reentry.finish("${rig.config.redirectUri}?code=x&state=other&iss=x"))
        assertTrue(rig.steps.isEmpty())
        rig.exchangeFails = true
        val request = rig.reentry.begin()!!
        assertEquals(ReauthOutcome.NotCompleted, rig.reentry.finish(rig.callback(request)))
        assertEquals(listOf("exchange:c1"), rig.steps)
    }

    @Test fun nobodySignedInStartsNothing() {
        val rig = ReentryRig()
        rig.me = null
        assertNull(rig.reentry.begin())
    }
}

class CandidateTokensTest {
    private val noon = 1_797_530_400_000L

    @Test fun aCandidateIsRedeemedWithoutTouchingTheSessionAndAdoptedInOneStep() = runBlocking {
        val transport = ScriptedTransport()
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val store = MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000))
        val authority = SessionAuthority(config, store, transport, now = { noon })
        transport.enqueue(
            URI(config.tokenUrl).path,
            ScriptedTransport.Reply(200, """{"access_token":"a1","refresh_token":"r1","expires_in":3600,"token_type":"Bearer"}"""),
        )
        val candidate = authority.exchangeCandidate("c1", "v1")
        assertEquals("a1", candidate.accessToken)
        assertEquals("a0", authority.accessToken())
        assertEquals("r0", authority.adoptCandidate(candidate))
        assertEquals("a1", authority.accessToken())
        assertEquals("r1", store.load()?.refreshToken)
    }

    @Test fun adoptingAfterSignOutIsRefused() = runBlocking {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(null), ScriptedTransport(), now = { noon })
        val refused = runCatching { authority.adoptCandidate(TokenSet("a1", "r1", noon)) }.exceptionOrNull()
        assertTrue(refused is SessionException)
    }
}

class AccountDeletionTest {
    @Test fun theAnswersReadAsOnTheIphone() {
        fun read(status: Int, body: String) = AccountDeletion.from(status, body.encodeToByteArray())
        assertEquals(AccountDeletion.Deleted, read(200, """{"ok":true}"""))
        assertEquals(AccountDeletion.ReauthRequired, read(403, """{"error":"x","code":"reauth_required"}"""))
        assertEquals(AccountDeletion.Refused("Un super admin no puede."), read(403, """{"error":"Un super admin no puede.","code":"super_admin"}"""))
        assertEquals(AccountDeletion.Refused(AccountDeletionCopy.NOT_DELETED), read(409, "{}"))
        assertEquals(AccountDeletion.Unavailable(AccountDeletionCopy.UNAVAILABLE), read(503, ""))
        assertEquals(AccountDeletion.Failed, read(500, """{"error":"boom"}"""))
    }

    private fun store(answer: AccountDeletion) = ProfileStore(
        ProfileStore.Calls(
            settings = { ProfileSettings() },
            saveProfile = { _, _ -> ProfileWrite.Failed },
            saveEmailPrefs = { ProfileWrite.Failed },
            savePushPrefs = { ProfileWrite.Failed },
            saveTheme = { ProfileWrite.Failed },
            rotateFeed = { ProfileWrite.Failed },
            revokeDevice = { ProfileWrite.Failed },
            aliasLanded = {},
            deleteAccount = { answer },
        ),
        MemoryKeyValueStore(),
    )

    @Test fun theScreenSendsNothingUntilTheQuestionIsAnswered() = runBlocking {
        val profile = store(AccountDeletion.Failed)
        profile.askToDelete()
        assertTrue(profile.state.value.deletion.confirming)
        profile.cancelDelete()
        assertFalse(profile.state.value.deletion.confirming)
        profile.confirmDelete()
        val d = profile.state.value.deletion
        assertEquals(AccountDeletionCopy.NO_ANSWER, d.line)
        assertTrue(d.offersRetry)
        assertFalse(d.sending)
    }

    @Test fun reentryBringsTheQuestionBack() = runBlocking {
        val profile = store(AccountDeletion.ReauthRequired)
        profile.confirmDelete()
        assertTrue(profile.state.value.deletion.needsReauth)
        profile.askToDelete()
        assertFalse("no question while it needs the re-entry", profile.state.value.deletion.confirming)
        profile.deleteReauthRenewed()
        assertTrue(profile.state.value.deletion.confirming)
        profile.deletionClosed()
        assertEquals(DeletionState(), profile.state.value.deletion)
    }

    @Test fun theSignInScreenSaysTheAccountWentAfterADeletion() = runBlocking {
        val noon = 1_797_530_400_000L
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val transport = ScriptedTransport()
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        val app = AppController(config, authority, ApiClient(config, authority, transport), LaunchCache(MemoryLaunchStorage()))
        app.accountDeleted()
        assertEquals(Phase.SignedOut(AccountDeletionCopy.SIGNED_OUT), app.state.value.phase)
        assertNotNull(app.state.value)
    }
}
