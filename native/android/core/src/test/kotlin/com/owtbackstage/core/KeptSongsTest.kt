package com.owtbackstage.core

import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

private const val HOUR = 3_600_000L
private const val CLOCK = 1_795_888_800_000L // 2026-11-28 12:00 in Mexico City
private const val ME = "/api/app/v1/me"
private const val SERVICES = "/api/app/v1/services"

private fun songJson(slug: String, title: String = slug) = """{"song":{"id":"$slug","slug":"$slug","title":"$title","key":"A","lyrics":"Santo"}}"""
private fun door(slug: String) = "/api/app/v1/songs/$slug"
private fun service(id: String, date: String, mine: Boolean = false, vararg slugs: String?) =
    AppService(id = id, date = date, title = "Domingo", seated = mine, songs = slugs.map { AppSong(slug = it, title = it ?: "Sin página") })

class KeptSongsTest {
    @get:Rule val folder = TemporaryFolder()
    private var clock = CLOCK
    private val files = MemorySongFiles()
    private val kept = KeptSongs(files, now = { clock })

    private fun save(vararg slugs: String, member: String = "m1") = slugs.forEach { kept.save(it, member, songJson(it).toByteArray()) }

    @Test fun keepsASongAndReadsItBack() {
        save("santo")
        assertEquals("santo", kept.load("santo", "m1")?.song?.slug)
        assertEquals("Santo", kept.load("santo", "m1")?.lyrics)
        assertNull(kept.load("otra", "m1"))
    }

    @Test fun isFreshForTwelveHours() {
        save("santo")
        clock += 12 * HOUR - 1
        assertTrue(kept.isFresh("santo", "m1"))
        clock += 1
        assertFalse(kept.isFresh("santo", "m1"))
        assertNotNull("old, but still what shows with no signal", kept.load("santo", "m1"))
        clock = CLOCK - HOUR
        assertFalse("a clock set back does not freeze a copy", kept.isFresh("santo", "m1"))
    }

    @Test fun belongsToOnePerson() {
        save("santo")
        assertNull(kept.load("santo", "m2"))
        assertFalse(kept.isFresh("santo", "m2"))
        kept.keepOnlyFor("m1")
        assertNotNull(kept.load("santo", "m1"))
        kept.keepOnlyFor("m2")
        assertEquals(emptySet<String>(), files.names())
        save("santo")
        save("gracia", member = "m2")
        assertNull("another person's first song drops the last one's", kept.load("santo", "m1"))
        assertEquals(2, files.names().size)
    }

    @Test fun aSongOutOfTheNextSetlistsGoesUnlessItWasOpened() {
        kept.plan(listOf("a", "b", "c"), "m1")
        save("a", "b", "c")
        kept.opened("b", "m1")
        kept.plan(listOf("c", "d"), "m1")
        assertNull(kept.load("a", "m1"))
        assertNotNull("opened a while ago", kept.load("b", "m1"))
        assertNotNull("still in a setlist", kept.load("c", "m1"))
        assertEquals("b, c and the index", 3, files.names().size)
    }

    @Test fun keepsThirtyAtMostTheLastOpenedFirst() {
        kept.plan(listOf("setlist"), "m1")
        save("setlist")
        for (i in 1..35) {
            clock += 1
            save("s$i")
            kept.opened("s$i", "m1")
        }
        assertEquals(KeptSongs.MAX_SONGS + 1, files.names().size)
        assertNotNull("the setlist's song is never the one that goes", kept.load("setlist", "m1"))
        assertNull(kept.load("s6", "m1"))
        assertNotNull(kept.load("s7", "m1"))
        assertNotNull(kept.load("s35", "m1"))
    }

    @Test fun aBrokenIndexIsNothingKept() {
        save("santo")
        files.write("index.json", "{".toByteArray())
        assertNull(kept.load("santo", "m1"))
        kept.plan(emptyList(), "m1")
        assertEquals("and nothing of it is left behind", setOf("index.json"), files.names())
    }

    @Test fun removesOneAndClearsAll() {
        save("a", "b")
        kept.remove("a")
        assertNull(kept.load("a", "m1"))
        assertNotNull(kept.load("b", "m1"))
        kept.clear()
        assertEquals(emptySet<String>(), files.names())
    }

    @Test fun livesInOneFolderWhateverTheSlugSays() {
        val home = java.io.File(folder.root, "songs")
        val onDisk = KeptSongs(FileSongFiles(home))
        onDisk.save("../../otra", "m1", songJson("x").toByteArray())
        assertNotNull(onDisk.load("../../otra", "m1"))
        assertEquals(listOf("songs"), folder.root.list()!!.toList())
        assertEquals(2, home.list()!!.size)
        onDisk.clear()
        assertEquals(0, home.list()!!.size)
    }

    @Test fun wantsTheNextThreeSetlistsWhereThePersonServesFirst() {
        val services = listOf(
            service("past", "2026-11-22", slugs = arrayOf("old")),
            service("sun-1", "2026-11-29", slugs = arrayOf("a", "b", null)),
            service("empty", "2026-12-05", mine = true),
            service("sun-2", "2026-12-06", mine = true, "c", "a"),
            service("sun-3", "2026-12-13", slugs = arrayOf("d")),
            service("sun-4", "2026-12-20", slugs = arrayOf("e")),
        )
        assertEquals(listOf("c", "a", "b", "d"), KeptSongs.wanted(services, "2026-11-28"))
        assertEquals(emptyList<String>(), KeptSongs.wanted(listOf(service("x", "2026-11-29", slugs = arrayOf(null))), "2026-11-28"))
    }
}

/** The whole path over the real doors: Inicio's list, the downloads, a page with no signal, the ways out. */
class OfflineSongsTest {
    private val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
    private val transport = ScriptedTransport()
    private val files = MemorySongFiles()
    private val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", CLOCK + HOUR)), transport, now = { CLOCK })
    private val api = ApiClient(config, authority, transport)
    private val kept = KeptSongs(files, now = { CLOCK })
    private var asked: Pair<String, List<AppService>>? = null
    private val app = AppController(
        config, authority, api, LaunchCache(MemoryLaunchStorage()), now = { CLOCK }, songs = kept,
        onServices = { today, services -> asked = today to services },
    )
    private val library = LibraryStore(LibraryStore.Calls.live(api, app, kept), now = { CLOCK })

    private fun reply(path: String, json: String, status: Int = 200, delayMillis: Long = 0) =
        transport.enqueue(path, ScriptedTransport.Reply(status, json, delayMillis = delayMillis))

    private suspend fun signIn(vararg slugs: String) {
        reply(ME, """{"id":"m1","role":"member","ministries":["worship"]}""")
        val songs = slugs.joinToString(",") { """{"slug":"$it","title":"$it","key":"G","songKey":"A"}""" }
        reply(SERVICES, """{"today":"2026-11-28","services":[{"id":"sun-1","kind":"sunday","date":"2026-11-29","title":"Domingo","songs":[$songs]}]}""")
        app.start()
    }

    private suspend fun keep() = asked!!.let { (today, services) -> library.keepForServices(today, services) }

    @Test fun theNextSetlistOpensWithNoSignal() = runBlocking {
        signIn("a", "b")
        reply(door("a"), songJson("a"))
        reply(door("b"), songJson("b"))
        keep()
        // A new launch: nothing in memory, and every read fails.
        val later = LibraryStore(LibraryStore.Calls.live(api, app, kept))
        assertNull(later.openedSong("a"))
        assertEquals("a", later.keptSong("a")?.song?.slug)
        assertEquals("b", (later.loadSong("b") as SongLoad.Loaded).detail.song.slug)
        assertEquals(SongLoad.Failed(AppController.NO_CONNECTION), later.loadSong("c"))
        assertNotNull("a failure removes nothing", kept.load("a", "m1"))
    }

    @Test fun aSongKeptTodayIsNotDownloadedAgain() = runBlocking {
        signIn("a", "b")
        reply(door("a"), songJson("a"))
        reply(door("b"), songJson("b"))
        keep()
        keep()
        assertEquals(1, transport.requests(door("a")).size)
        assertEquals(1, transport.requests(door("b")).size)
    }

    @Test fun noSignalEndsTheRoundAndTheNextOneGoesOn() = runBlocking {
        signIn("a", "b", "c")
        reply(door("a"), songJson("a"))
        keep()
        assertEquals("stopped at the first one with no answer", 0, transport.requests(door("c")).size)
        reply(door("b"), songJson("b"))
        reply(door("c"), songJson("c"))
        keep()
        assertNotNull(kept.load("c", "m1"))
        assertEquals(1, transport.requests(door("a")).size)
    }

    @Test fun oneUnreadableSongDoesNotHoldBackTheRest() = runBlocking {
        signIn("a", "b")
        reply(door("a"), """{"song":{}}""")
        reply(door("b"), songJson("b"))
        keep()
        assertNull(kept.load("a", "m1"))
        assertNotNull(kept.load("b", "m1"))
    }

    @Test fun onlyA404RemovesACopy() = runBlocking {
        signIn("a")
        reply(door("a"), songJson("a"))
        keep()
        reply(door("a"), "{}", status = 500)
        assertTrue(library.loadSong("a") is SongLoad.Loaded)
        assertNotNull(kept.load("a", "m1"))
        reply(door("a"), "{}", status = 404)
        assertSame(SongLoad.Missing, library.loadSong("a"))
        assertNull(kept.load("a", "m1"))
        assertNull(library.keptSong("a"))
    }

    @Test fun anOpenedSongIsKeptToo() = runBlocking {
        signIn("a")
        reply(door("z"), songJson("z"))
        library.loadSong("z")
        keep()
        assertNotNull(kept.load("z", "m1"))
    }

    @Test fun aNewerListTakesOverARoundUnderWay() = runBlocking {
        signIn("a", "b")
        reply(door("a"), songJson("a"), delayMillis = 50)
        reply(door("c"), songJson("c"))
        val round = async(start = CoroutineStart.UNDISPATCHED) { keep() }
        library.keepForServices("2026-11-28", listOf(service("sun-1", "2026-11-29", slugs = arrayOf("c"))))
        round.await()
        assertEquals(0, transport.requests(door("b")).size)
        assertNotNull(kept.load("c", "m1"))
        assertNull(kept.load("a", "m1"))
    }

    @Test fun signingOutLeavesNoSong() = runBlocking {
        signIn("a")
        reply(door("a"), songJson("a"))
        keep()
        app.signOut()
        assertEquals(emptySet<String>(), files.names())
    }

    @Test fun anAnswerAfterTheSignOutIsDropped() = runBlocking {
        signIn("a")
        reply(door("a"), songJson("a"), delayMillis = 50)
        val page = async(start = CoroutineStart.UNDISPATCHED) { library.loadSong("a") }
        app.signOut()
        assertEquals(SongLoad.Failed(""), page.await())
        assertNull(library.openedSong("a"))
        assertEquals(emptySet<String>(), files.names())
    }

    @Test fun aDisabledAccountLeavesNoSong() = runBlocking {
        signIn("a", "b")
        reply(door("a"), songJson("a"))
        reply(door("b"), """{"error":"account_disabled"}""", status = 401)
        keep()
        assertEquals(Phase.SignedOut(AppController.ACCOUNT_DISABLED), app.state.value.phase)
        assertEquals(emptySet<String>(), files.names())
    }

    @Test fun leavingAlabanzaLeavesNoSong() = runBlocking {
        signIn("a")
        reply(door("a"), songJson("a"))
        keep()
        reply(SERVICES, """{"error":"forbidden"}""", status = 403)
        app.loadServices()
        assertEquals(emptySet<String>(), files.names())
    }

    @Test fun anotherPersonsSignInDropsTheSongs() = runBlocking {
        kept.save("a", "m0", songJson("a").toByteArray())
        signIn("b")
        assertEquals(emptySet<String>(), files.names())
    }

    @Test fun theKeptListAloneAsksForNothing() = runBlocking {
        app.start() // no signal and nothing kept
        assertNull(asked)
    }
}
