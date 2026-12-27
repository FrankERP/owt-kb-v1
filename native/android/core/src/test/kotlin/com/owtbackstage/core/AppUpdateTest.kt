package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// «Hay una versión nueva de Backstage» (ADR-0107): the /android page's JSON against the running build, once a day.
class AppUpdateTest {
    private val config = AppConfig("https://owt-backstage.vercel.app")
    private val path = AppUpdate.LATEST_PATH
    private val day = AppUpdate.EVERY_MILLIS

    @Test fun parsesTheRoutesAnswer() {
        val body = """{"versionCode":13,"versionName":"1.1.1","url":"https://owt-backstage.vercel.app/android"}"""
        assertEquals(AppRelease(13, "1.1.1"), AppUpdate.parse(body.encodeToByteArray()))
    }

    @Test fun anythingElseIsNothing() {
        for (body in listOf(
            "",
            "<html>",
            "[]",
            """{"versionCode":"13","versionName":"1.1.1"}""",
            """{"versionCode":13}""",
            """{"versionCode":0,"versionName":"1.1.1"}""",
            """{"versionCode":-4,"versionName":"1.1.1"}""",
            """{"versionCode":13,"versionName":"  "}""",
            """{"versionCode":13,"versionName":"${"x".repeat(33)}"}""",
        )) assertNull(body, AppUpdate.parse(body.encodeToByteArray()))
    }

    @Test fun newerIsAHigherVersionCode() {
        assertTrue(AppUpdate.isNewer(AppRelease(13, "1.1.1"), 12))
        assertFalse(AppUpdate.isNewer(AppRelease(12, "1.1.0"), 12))
        assertFalse(AppUpdate.isNewer(AppRelease(11, "1.1.0"), 12))
        assertFalse(AppUpdate.isNewer(null, 12))
    }

    @Test fun looksOnceADay() {
        assertTrue(AppUpdate.due(null, 1_000))
        assertFalse(AppUpdate.due(1_000, 1_000 + day - 1))
        assertTrue(AppUpdate.due(1_000, 1_000 + day))
        // A clock set back would otherwise wait for a «tomorrow» that never comes.
        assertTrue(AppUpdate.due(5_000, 1_000))
    }

    @Test fun theCopy() {
        assertEquals("Hay una versión nueva de Backstage", AppUpdateCopy.TITLE)
        assertEquals("Descárgala para tener lo último.", AppUpdateCopy.DETAIL)
        assertEquals("Hay una versión nueva de Backstage (1.1.1). Descárgala para tener lo último.", AppUpdateCopy.line(AppRelease(13, "1.1.1")))
        assertEquals("Versión 1.1.0 (12)", AppUpdateCopy.version("1.1.0", 12))
        assertEquals("Descargar la versión nueva", AppUpgrade.DOWNLOAD)
        assertFalse("nobody has to ask Frank any more", AppUpgrade.HOW.contains("Frank"))
    }

    private class Clock(var now: Long)

    private fun checker(transport: ScriptedTransport, store: KeyValueStore, clock: Clock, current: Int = 12, origin: AppConfig = config) =
        AppUpdateChecker(origin, transport, store, current) { clock.now }

    @Test fun offersANewerReleaseAndOpensItsOwnPage() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":13,"versionName":"1.1.1","url":"https://elsewhere.example/x"}"""))
        val c = checker(transport, MemoryKeyValueStore(), Clock(10 * day))
        assertEquals(AppRelease(13, "1.1.1"), c.check())
        // The answer's url is never used: the button opens the app's own origin.
        assertEquals("https://owt-backstage.vercel.app/android", c.pageUrl)
        assertEquals("application/json", transport.requests(path).single().headers["Accept"])
    }

    @Test fun theSameBuildOffersNothing() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":12,"versionName":"1.1.0"}"""))
        assertNull(checker(transport, MemoryKeyValueStore(), Clock(10 * day)).check())
    }

    @Test fun asksTheNetworkAtMostOnceADayAndRemembersWhatItSaw() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":13,"versionName":"1.1.1"}"""))
        val store = MemoryKeyValueStore()
        val clock = Clock(10 * day)
        assertEquals(AppRelease(13, "1.1.1"), checker(transport, store, clock).check())
        clock.now += day / 2
        // A new launch the same day: no request, and the strip still knows.
        assertEquals(AppRelease(13, "1.1.1"), checker(transport, store, clock).check())
        assertEquals(1, transport.requests(path).size)
        clock.now += day
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":14,"versionName":"1.1.2"}"""))
        assertEquals(AppRelease(14, "1.1.2"), checker(transport, store, clock).check())
        assertEquals(2, transport.requests(path).size)
    }

    @Test fun aFailedLookIsSilentAndWaitsForTomorrow() = runBlocking {
        val transport = ScriptedTransport() // nothing queued: every send throws, as with no signal
        val store = MemoryKeyValueStore()
        val clock = Clock(10 * day)
        assertNull(checker(transport, store, clock).check())
        clock.now += 60_000
        assertNull(checker(transport, store, clock).check())
        assertEquals(1, transport.requests(path).size)
    }

    @Test fun aServerErrorKeepsWhatItSawBefore() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":13,"versionName":"1.1.1"}"""))
        transport.enqueue(path, ScriptedTransport.Reply(500, """{"error":"x"}"""))
        val store = MemoryKeyValueStore()
        val clock = Clock(10 * day)
        checker(transport, store, clock).check()
        clock.now += day
        assertEquals(AppRelease(13, "1.1.1"), checker(transport, store, clock).check())
    }

    @Test fun noReleaseForgetsTheOldOne() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":13,"versionName":"1.1.1"}"""))
        transport.enqueue(path, ScriptedTransport.Reply(204, ""))
        val store = MemoryKeyValueStore()
        val clock = Clock(10 * day)
        checker(transport, store, clock).check()
        clock.now += day
        assertNull(checker(transport, store, clock).check())
    }

    @Test fun putOffHidesThisReleaseUntilANewerOne() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":13,"versionName":"1.1.1"}"""))
        val store = MemoryKeyValueStore()
        val clock = Clock(10 * day)
        val c = checker(transport, store, clock)
        c.putOff(c.check()!!)
        assertNull(c.offer())
        clock.now += day
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":14,"versionName":"1.1.2"}"""))
        assertEquals(AppRelease(14, "1.1.2"), checker(transport, store, clock).check())
    }

    @Test fun installingTheNewOneEndsTheStrip() = runBlocking {
        val transport = ScriptedTransport()
        transport.enqueue(path, ScriptedTransport.Reply(200, """{"versionCode":13,"versionName":"1.1.1"}"""))
        val store = MemoryKeyValueStore()
        val clock = Clock(10 * day)
        checker(transport, store, clock, current = 12).check()
        assertNull(checker(transport, store, clock, current = 13).offer())
    }

    @Test fun aDebugBuildNeverAsks() = runBlocking {
        val transport = ScriptedTransport()
        assertNull(checker(transport, MemoryKeyValueStore(), Clock(10 * day), current = 1, origin = AppConfig(AppConfig.LOCAL_ORIGIN)).check())
        assertTrue(transport.requests(path).isEmpty())
    }
}
