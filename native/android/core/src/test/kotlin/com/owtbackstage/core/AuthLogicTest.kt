package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI
import java.net.URLDecoder

class PkceTest {
    @Test fun challengeMatchesRfc7636AppendixB() {
        assertEquals("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", Pkce.challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"))
    }

    @Test fun verifierAndStateAreUnreservedAndInRange() {
        val allowed = Regex("^[A-Za-z0-9._~-]{43}$")
        for (value in listOf(Pkce.makeVerifier(), Pkce.makeState())) assertTrue(value, allowed.matches(value))
        assertNotEquals(Pkce.makeVerifier(), Pkce.makeVerifier())
    }
}

class AppConfigTest {
    @Test fun productionUsesTheVerifiedHttpsCallbackExactly() {
        val config = AppConfig("https://owt-backstage.vercel.app/")
        assertEquals("https://owt-backstage.vercel.app", config.origin)
        assertEquals("https://owt-backstage.vercel.app/app/callback/android", config.redirectUri)
        assertEquals("owt-backstage.vercel.app", config.callbackHost)
        assertFalse(config.isLocal)
        assertEquals("https://owt-backstage.vercel.app/api/app/v1/auth/token", config.tokenUrl)
    }

    @Test fun localUsesThePrivateSchemeTheServerAcceptsOnlyOnLocalhost() {
        val config = AppConfig("http://localhost:3000")
        assertTrue(config.isLocal)
        assertNull(config.callbackHost)
        assertEquals("app.vercel.owt-backstage:/oauth/callback/android", config.redirectUri)
    }

    @Test fun authorizeUrlCarriesExactlyWhatTheServerAccepts() {
        val uri = URI(AppConfig("https://owt-backstage.vercel.app").authorizeUrl(challenge = "ch", state = "st"))
        assertEquals("/app/authorize", uri.path)
        val items = uri.rawQuery.split('&').associate {
            val (k, v) = it.split('=', limit = 2)
            k to URLDecoder.decode(v, Charsets.UTF_8)
        }
        assertEquals(
            mapOf(
                "response_type" to "code",
                "client_id" to "backstage-android",
                "redirect_uri" to "https://owt-backstage.vercel.app/app/callback/android",
                "code_challenge" to "ch",
                "code_challenge_method" to "S256",
                "state" to "st",
            ),
            items,
        )
    }
}

class AuthCallbackTest {
    private val iss = "https://owt-backstage.vercel.app"
    private fun url(query: String) = "https://owt-backstage.vercel.app/app/callback/android?$query"
    private fun parse(query: String) = AuthCallback.parse(url(query), expectedState = "s1", expectedIssuer = iss)

    @Test fun codeWithMatchingStateAndIssuer() {
        assertEquals(AuthCallbackResult.Code("abc"), parse("code=abc&state=s1&iss=https%3A%2F%2Fowt-backstage.vercel.app"))
    }

    @Test fun theLocalSchemeCallbackParsesToo() {
        val result = AuthCallback.parse(
            "app.vercel.owt-backstage:/oauth/callback/android?code=abc&state=s1&iss=http%3A%2F%2Flocalhost%3A3000",
            expectedState = "s1",
            expectedIssuer = "http://localhost:3000",
        )
        assertEquals(AuthCallbackResult.Code("abc"), result)
    }

    @Test fun stateMismatchIsNeverRedeemed() {
        assertEquals(AuthCallbackResult.Invalid, parse("code=abc&state=other&iss=$iss"))
    }

    @Test fun issuerMismatchOrMissingIsNeverRedeemed() {
        assertEquals(AuthCallbackResult.Invalid, parse("code=abc&state=s1&iss=https://evil.example"))
        assertEquals(AuthCallbackResult.Invalid, parse("code=abc&state=s1"))
    }

    @Test fun duplicatedParametersAreRefused() {
        assertEquals(AuthCallbackResult.Invalid, parse("code=a&code=b&state=s1&iss=$iss"))
        assertEquals(AuthCallbackResult.Invalid, parse("code=a&state=s1&state=s1&iss=$iss"))
    }

    @Test fun cancelIsDeniedAndOtherErrorsAreInvalid() {
        assertEquals(AuthCallbackResult.Denied, parse("error=access_denied&state=s1&iss=$iss"))
        assertEquals(AuthCallbackResult.Invalid, parse("error=invalid_request&state=s1&iss=$iss"))
        assertEquals(AuthCallbackResult.Invalid, parse("error=access_denied&error=x&state=s1&iss=$iss"))
    }

    @Test fun noQueryIsInvalid() {
        assertEquals(AuthCallbackResult.Invalid, AuthCallback.parse("https://owt-backstage.vercel.app/app/callback/android", "s1", iss))
    }
}

class TokenEndpointTest {
    private val now = 1_000_000_000L
    private fun classify(status: Int, json: String, retryAfter: String? = null) =
        TokenEndpoint.classify(status, json.toByteArray(), retryAfter, now)

    @Test fun success() {
        assertEquals(
            TokenEndpointOutcome.Tokens(TokenSet("a", "r", now + 3_600_000)),
            classify(200, """{"access_token":"a","token_type":"Bearer","expires_in":3600,"refresh_token":"r"}"""),
        )
    }

    @Test fun successWithAnotherTokenTypeIsRefused() {
        assertEquals(
            TokenEndpointOutcome.Failure(200),
            classify(200, """{"access_token":"a","token_type":"mac","expires_in":3600,"refresh_token":"r"}"""),
        )
    }

    @Test fun accountDisabledIsDistinctFromAGoneGrant() {
        assertEquals(TokenEndpointOutcome.AccountDisabled, classify(400, """{"error":"invalid_grant","error_description":"account_disabled"}"""))
        assertEquals(TokenEndpointOutcome.InvalidGrant, classify(400, """{"error":"invalid_grant","error_description":"the grant is invalid"}"""))
    }

    @Test fun lostRefreshRaceIsNotAnOutage() {
        assertEquals(
            TokenEndpointOutcome.RefreshInProgress,
            classify(503, """{"error":"temporarily_unavailable","error_description":"refresh_in_progress"}"""),
        )
        assertEquals(
            TokenEndpointOutcome.Unavailable(1.0),
            classify(503, """{"error":"temporarily_unavailable","error_description":"try again"}""", retryAfter = "1"),
        )
    }

    @Test fun otherAnswersKeepTheTokens() {
        assertEquals(TokenEndpointOutcome.Failure(500), classify(500, """{"error":"server_error"}"""))
        assertEquals(TokenEndpointOutcome.Failure(400), classify(400, """{"error":"invalid_request"}"""))
        assertEquals(TokenEndpointOutcome.Failure(502), classify(502, "<html>bad gateway</html>"))
    }

    @Test fun unauthorizedBodies() {
        assertEquals(ApiUnauthorized.AccountDisabled, ApiUnauthorized.classify("""{"error":"account_disabled"}""".toByteArray()))
        assertEquals(ApiUnauthorized.InvalidToken, ApiUnauthorized.classify("""{"error":"invalid_token"}""".toByteArray()))
        assertEquals(ApiUnauthorized.InvalidToken, ApiUnauthorized.classify(ByteArray(0)))
    }

    @Test fun formEncodingIsSortedAndEscaped() {
        assertEquals(
            "a=https%3A%2F%2Fh%2Fp%3Fq%3D1%26r&b=x%20y&c=%C3%B1",
            formBody(mapOf("b" to "x y", "a" to "https://h/p?q=1&r", "c" to "ñ")).decodeToString(),
        )
    }
}

class MeTest {
    @Test fun displayNamePrefersAlias() {
        val json = """{"id":"m1","name":"Francisco","alias":"Frank","photoUrl":null,"role":"super-admin","ministries":["worship","jovenes"],"platform":"android"}"""
        val me = BackstageJson.decodeFromString<Me>(json)
        assertEquals("Frank", me.displayName)
        assertEquals("Super admin", me.roleLabel)
        assertEquals(listOf("Alabanza", "Jóvenes"), me.ministryLabels)
        assertEquals(emptyList<String>(), me.managesMinistries)
    }

    @Test fun displayNameFallsBackToNameWhenAliasIsBlank() {
        val json = """{"id":"m1","name":"Anel","alias":"  ","photoUrl":null,"role":"member","ministries":[]}"""
        assertEquals("Anel", BackstageJson.decodeFromString<Me>(json).displayName)
    }
}
