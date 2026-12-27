package com.owtbackstage.core

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class MixPlayerTest {
    private class FakeEngine : MixPlayer.Engine {
        val calls = mutableListOf<String>()
        override fun load(url: String, track: MixPlayer.Track) { calls += "load $url" }
        override fun play() { calls += "play" }
        override fun pause() { calls += "pause" }
        override fun seekTo(seconds: Double) { calls += "seek $seconds" }
        override fun setRate(rate: Float) { calls += "rate $rate" }
        override fun loadRun(tracks: List<MixPlayer.Track>, index: Int) { calls += "run ${tracks.size} from $index" }
        override fun skipTo(index: Int, play: Boolean) { calls += if (play) "skip $index" else "skip $index in silence" }
        override fun clear() { calls += "clear" }
    }

    private val band = MixPlayer.Track("santo", "full", "Santo", "Banda completa")
    private val bass = MixPlayer.Track("santo", "bass", "Santo", "Bajo")
    private val url = "https://cdn.sanity.io/files/x/production/a.mp3"

    private fun player(scope: CoroutineScope, answer: suspend (String, String) -> MixPlayer.Source = { _, _ -> MixPlayer.Source.Url(url) }) =
        MixPlayer(scope, answer).also { it.engine = FakeEngine() }

    private val MixPlayer.fake get() = engine as FakeEngine

    @Test fun aTapAsksWhereTheMixLivesThenPlaysIt() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        assertEquals(MixPlayer.Status.Loading, player.state.value.status)
        scope.runCurrent()
        assertEquals(listOf("clear", "load $url"), player.fake.calls)
        player.events.playing()
        assertEquals(MixPlayer.Status.Playing, player.state.value.status)
    }

    @Test fun theSameRowPausesAndResumes() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.events.playing()
        player.toggle(band)
        player.events.paused()
        player.toggle(band)
        assertEquals(listOf("clear", "load $url", "pause", "play"), player.fake.calls)
    }

    @Test fun aLateAnswerForAnEarlierMixIsDropped() {
        val scope = TestScope(StandardTestDispatcher())
        val first = CompletableDeferred<MixPlayer.Source>()
        val player = player(scope) { _, key -> if (key == "full") first.await() else MixPlayer.Source.Url(url) }
        player.toggle(band)
        scope.runCurrent()
        player.toggle(bass)
        scope.runCurrent()
        first.complete(MixPlayer.Source.Url("https://cdn.sanity.io/old.mp3"))
        scope.runCurrent()
        assertEquals(bass, player.state.value.track)
        assertEquals(listOf("clear", "clear", "load $url"), player.fake.calls)
    }

    @Test fun aTapWhileAskingTakesItBack() {
        val scope = TestScope(StandardTestDispatcher())
        val never = CompletableDeferred<MixPlayer.Source>()
        val player = player(scope) { _, _ -> never.await() }
        player.toggle(band)
        scope.runCurrent()
        player.toggle(band)
        assertNull(player.state.value.track)
    }

    @Test fun bufferingMidSongIsAPauseNotAStop() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.events.length(240.0)
        player.events.position(42.0)
        player.events.buffering()
        player.toggle(band)
        assertEquals(band, player.state.value.track)
        assertEquals("pause", player.fake.calls.last())
        assertEquals(42.0, player.state.value.elapsed, 0.0)
    }

    @Test fun aRefusalShowsItsWordsAndAnEmptyOneEndsQuietly() {
        val scope = TestScope(StandardTestDispatcher())
        var answer: MixPlayer.Source = MixPlayer.Source.Failed(MixPlayer.NOT_IN_WORSHIP)
        val player = player(scope) { _, _ -> answer }
        player.toggle(band)
        scope.runCurrent()
        assertEquals(MixPlayer.Status.Failed(MixPlayer.NOT_IN_WORSHIP), player.state.value.status)
        answer = MixPlayer.Source.Failed("")
        player.toggle(band)
        scope.runCurrent()
        assertNull(player.state.value.track)
    }

    @Test fun theEndRewindsAndKeepsItLoaded() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.events.length(200.0)
        player.events.playing()
        player.events.position(199.0)
        player.events.ended()
        val state = player.state.value
        assertEquals(band, state.track)
        assertEquals(MixPlayer.Status.Paused, state.status)
        assertEquals(0.0, state.elapsed, 0.0)
        assertEquals(listOf("pause", "seek 0.0"), player.fake.calls.takeLast(2))
    }

    @Test fun seeksStayInsideTheMix() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.seekTo(30.0)
        assertEquals("load $url", player.fake.calls.last()) // no length yet: nothing to move through
        player.events.length(100.0)
        player.seekTo(130.0)
        assertEquals(100.0, player.state.value.elapsed, 0.0)
        player.seekToFraction(-1.0)
        assertEquals(0.0, player.state.value.elapsed, 0.0)
        player.seekToFraction(0.5)
        assertEquals(0.5, player.state.value.progress, 0.0)
    }

    @Test fun aFailureStopsTheEngineAndSaysCheckTheConnection() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.events.failed()
        player.events.playing() // a late report after the failure changes nothing
        assertEquals(MixPlayer.Status.Failed(MixPlayer.CHECK_CONNECTION), player.state.value.status)
        assertTrue(player.state.value.isFailure)
    }

    @Test fun reportsAfterAStopAreDropped() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.stop()
        player.events.playing()
        player.events.position(10.0)
        assertEquals(MixPlayer.State(), player.state.value)
    }

    @Test fun onlySanitysCdnOverHttpsIsPlayed() {
        assertTrue(MixPlayer.playable(url))
        assertFalse(MixPlayer.playable("http://cdn.sanity.io/files/a.mp3"))
        assertFalse(MixPlayer.playable("https://cdn.sanity.io.evil.example/a.mp3"))
        assertFalse(MixPlayer.playable("https://evil.example/a.mp3"))
        assertFalse(MixPlayer.playable("https://user@cdn.sanity.io/a.mp3"))
        assertFalse(MixPlayer.playable("not a url"))
    }

    @Test fun withNoEngineItSaysItCouldNotPlay() {
        val scope = TestScope(StandardTestDispatcher())
        val player = MixPlayer(scope) { _, _ -> MixPlayer.Source.Url(url) }
        player.toggle(band)
        scope.runCurrent()
        assertEquals(MixPlayer.Status.Failed(MixPlayer.COULD_NOT_PLAY), player.state.value.status)
    }

    // Practising

    /** A mix of 100 seconds, playing at 10. */
    private fun practising(): MixPlayer {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.events.length(100.0)
        player.events.playing()
        player.events.position(10.0)
        return player
    }

    private fun MixPlayer.markAt(seconds: Double) {
        events.position(seconds)
        markLoop()
    }

    @Test fun theSpeedGoesRoundAndStaysUntilThePlayerCloses() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.toggle(band)
        scope.runCurrent()
        player.nextRate()
        assertEquals(0.75f, player.state.value.rate)
        assertEquals("rate 0.75", player.fake.calls.last())
        player.toggle(bass)
        assertEquals(0.75f, player.state.value.rate)
        player.stop()
        assertEquals(1f, player.state.value.rate)
        assertEquals("rate 1.0", player.fake.calls.last())
        repeat(3) { player.nextRate() }
        assertEquals(1f, player.state.value.rate)
    }

    @Test fun aPartIsTwoTapsAndComesBackToItsStart() {
        val player = practising()
        player.markLoop()
        assertEquals(MixPlayer.Loop(10.0), player.state.value.loop)
        player.markAt(18.0)
        assertEquals(MixPlayer.Loop(10.0, 18.0), player.state.value.loop)
        assertEquals("seek 10.0", player.fake.calls.last())
        player.events.position(17.9)
        assertEquals(17.9, player.state.value.elapsed, 0.0)
        val before = player.fake.calls.size
        player.events.position(18.1)
        assertEquals(listOf("seek 10.0"), player.fake.calls.drop(before))
        assertEquals(10.0, player.state.value.elapsed, 0.0)
        // A third tap starts another part.
        player.markAt(12.0)
        assertEquals(MixPlayer.Loop(12.0), player.state.value.loop)
        player.clearLoop()
        assertNull(player.state.value.loop)
    }

    @Test fun marksAreTakenInEitherOrderAndADoubleTapIsNoPart() {
        val player = practising()
        player.markAt(30.0)
        player.markAt(30.6)
        assertEquals(MixPlayer.Loop(30.0), player.state.value.loop)
        player.markAt(20.0)
        assertEquals(MixPlayer.Loop(20.0, 30.0), player.state.value.loop)
    }

    /** The end was heard first: marked there, then back on the wave to where the part begins. */
    @Test fun goingBackToFindTheOtherEndKeepsTheFirstMark() {
        val player = practising()
        player.markAt(30.0)
        player.seekTo(20.0)
        assertEquals(MixPlayer.Loop(30.0), player.state.value.loop)
        player.markLoop()
        assertEquals(MixPlayer.Loop(20.0, 30.0), player.state.value.loop)
    }

    /** The lock screen's ±15 s and «anterior» move the sound without asking this player. */
    @Test fun thePhonesOwnControlsLeaveThePartByTheSameRule() {
        for ((to, stays) in listOf(25.0 to true, 20.0 to true, 5.0 to false, 45.0 to false, 0.0 to false)) {
            val player = practising()
            player.markAt(20.0)
            player.markAt(30.0)
            player.events.sought(to)
            player.events.position(to)
            assertEquals("$to", stays, player.state.value.loop != null)
            assertEquals("the playhead stays where it was sent", to, player.state.value.elapsed, 0.0)
        }
        val marking = practising()
        marking.markAt(30.0)
        marking.events.sought(15.0)
        assertEquals(MixPlayer.Loop(30.0), marking.state.value.loop)
    }

    @Test fun seekingOutsideThePartEndsIt() {
        for ((to, stays) in listOf(25.0 to true, 19.6 to true, 19.0 to false, 30.0 to false, 60.0 to false)) {
            val player = practising()
            player.markAt(20.0)
            player.markAt(30.0)
            player.seekTo(to)
            assertEquals("$to", stays, player.state.value.loop != null)
        }
    }

    @Test fun anotherMixEndsThePart() {
        val player = practising()
        player.markLoop()
        player.markAt(20.0)
        player.toggle(bass)
        assertNull(player.state.value.loop)
    }

    @Test fun aPartUpToTheEndRepeatsToo() {
        val player = practising()
        player.markAt(90.0)
        player.markAt(100.0)
        player.events.ended()
        assertEquals(listOf("seek 90.0", "play"), player.fake.calls.takeLast(2))
        assertEquals(MixPlayer.Status.Playing, player.state.value.status)
        // With only its start marked the mix ends as always.
        player.markAt(95.0)
        player.events.ended()
        assertEquals("seek 0.0", player.fake.calls.last())
    }

    // «Ensayar el setlist»

    private val set = listOf("rio", "canto", "alba").map { MixPlayer.Track(it, "$it-full", it, "Banda completa") }

    /** The set, playing its first song at ten seconds of a hundred. */
    private fun rehearsing(from: Int = 0): MixPlayer {
        val player = player(TestScope(StandardTestDispatcher()))
        player.play(set, from)
        player.sounds()
        return player
    }

    private fun MixPlayer.sounds(at: Double = 10.0) {
        events.length(100.0)
        events.playing()
        events.position(at)
    }

    private val MixPlayer.place get() = state.value.run?.index

    @Test fun aRunGoesOnByItselfFromSongToSong() {
        val player = rehearsing()
        assertEquals(listOf("run 3 from 0"), player.fake.calls)
        assertEquals("1 de 3", player.state.value.run?.place)
        player.events.moved(1)
        val now = player.state.value
        assertEquals(set[1], now.track)
        assertEquals("nothing of the last song stays", listOf(0.0, 0.0), listOf(now.elapsed, now.duration))
        assertEquals("the engine moved by itself: nobody asks it again", listOf("run 3 from 0"), player.fake.calls)
        player.events.moved(1)
        assertEquals(now, player.state.value)
    }

    @Test fun theLastSongEndsAsAnyMix() {
        val player = rehearsing(2)
        player.events.ended()
        assertEquals(MixPlayer.Status.Paused, player.state.value.status)
        assertEquals(2, player.place)
        assertEquals(listOf("pause", "seek 0.0"), player.fake.calls.takeLast(2))
    }

    @Test fun nextAndPreviousAsEveryPlayer() {
        val player = rehearsing()
        player.next()
        assertEquals("skip 1" to 1, player.fake.calls.last() to player.place)
        player.sounds(at = 2.0)
        player.previous()
        assertEquals("skip 0" to 0, player.fake.calls.last() to player.place)
        player.sounds(at = 2.0)
        player.previous()
        assertEquals("the first has none before", "seek 0.0", player.fake.calls.last())
        player.jump(2)
        player.sounds(at = 30.0)
        player.previous()
        assertEquals("well into a song: its start", "seek 0.0" to 2, player.fake.calls.last() to player.place)
        val calls = player.fake.calls.size
        player.next()
        player.jump(9)
        assertEquals("nothing after the last", calls, player.fake.calls.size)
    }

    @Test fun aSlowSpeedAndAPartBelongToTheirSong() {
        val player = rehearsing()
        player.nextRate()
        player.markLoop()
        player.markAt(20.0)
        player.events.moved(1)
        assertEquals(1f, player.state.value.rate)
        assertEquals("rate 1.0", player.fake.calls.last())
        assertNull(player.state.value.loop)
        // Two mixes of one song are one song.
        val twice = player(TestScope(StandardTestDispatcher()))
        twice.play(listOf(band, bass))
        twice.nextRate()
        twice.events.moved(1)
        assertEquals(0.75f, twice.state.value.rate)
    }

    @Test fun aNewRunStartsAtItsOwnSpeed() {
        val player = practising()
        player.nextRate()
        player.play(set)
        assertEquals(1f, player.state.value.rate)
        assertEquals(listOf("rate 1.0", "run 3 from 0"), player.fake.calls.takeLast(2))
    }

    @Test fun aPartUpToTheEndTurnsBackBeforeTheNextSongComesIn() {
        val player = rehearsing()
        player.markAt(90.0)
        player.markAt(100.0)
        assertEquals(MixPlayer.Loop(90.0, 99.5), player.state.value.loop)
        val last = rehearsing(2)
        last.markAt(90.0)
        last.markAt(100.0)
        assertEquals(MixPlayer.Loop(90.0, 100.0), last.state.value.loop)
    }

    @Test fun aMixThatIsGoneIsLeftOutAndTheRunGoesOn() {
        val gone = MixPlayer.Source.Failed(MixPlayer.GONE, gone = true)
        val player = rehearsing()
        player.events.failed(gone)
        assertEquals("skip 1" to 1, player.fake.calls.last() to player.place)
        assertEquals(setOf(0), player.state.value.run?.missed)
        // Asked for ahead of time, while the second still sounded: it goes to the one after the missing one, if there is one.
        player.events.failed(gone, index = 2)
        assertEquals(2, player.place)
        assertEquals(MixPlayer.Status.Failed(MixPlayer.GONE), player.state.value.status)
        assertEquals(setOf(0, 2), player.state.value.run?.missed)
        // A tap asks for that one again.
        player.toggle(set[2])
        assertEquals("skip 2", player.fake.calls.last())
        assertEquals(setOf(0), player.state.value.run?.missed)
        assertEquals(MixPlayer.Status.Loading, player.state.value.status)
    }

    @Test fun withNoSignalTheRunWaitsWhereItIs() {
        val player = rehearsing()
        player.events.failed()
        assertEquals(MixPlayer.Status.Failed(MixPlayer.CHECK_CONNECTION), player.state.value.status)
        assertEquals(0, player.place)
        assertFalse(player.fake.calls.any { it.startsWith("skip") })
        player.toggle(set[0])
        assertEquals("skip 0", player.fake.calls.last())
        assertTrue("still the run", player.state.value.run != null)
    }

    @Test fun aRunLeftOnPauseGoesPastAMissingMixInSilence() {
        val player = rehearsing()
        player.events.failed(MixPlayer.Source.Failed(MixPlayer.GONE, gone = true), sounding = false)
        assertEquals("skip 1 in silence" to 1, player.fake.calls.last() to player.place)
    }

    /** The lock screen starts the sound by itself: what is on screen may not go on saying that it failed. */
    @Test fun theLockScreenPlaysAgainAfterAFailure() {
        val player = rehearsing()
        player.events.failed()
        player.events.playing()
        assertTrue("a late word changes nothing", player.state.value.isFailure)
        player.events.restarted()
        player.events.playing()
        assertEquals(MixPlayer.Status.Playing, player.state.value.status)
        player.events.failed()
        player.events.moved(1)
        assertEquals("skip 1" to 1, player.fake.calls.last() to player.place)
        assertEquals(MixPlayer.Status.Loading, player.state.value.status)
    }

    @Test fun aSessionThatEndedClosesTheRunInSilence() {
        val player = rehearsing()
        player.events.failed(MixPlayer.Source.Failed(""))
        assertEquals(MixPlayer.State(), player.state.value)
    }

    @Test fun oneMixPlayedOnItsOwnEndsTheRunAndItsOwnRowDoesNot() {
        val scope = TestScope(StandardTestDispatcher())
        val player = player(scope)
        player.play(set)
        player.sounds()
        player.toggle(set[0])
        assertEquals("pause" to 0, player.fake.calls.last() to player.place)
        player.toggle(bass)
        scope.runCurrent()
        assertNull(player.state.value.run)
        assertEquals(bass, player.state.value.track)
        player.events.moved(1)
        assertEquals("a late report of the run", bass, player.state.value.track)
    }

    @Test fun anEmptyRunIsNothingAndNoEngineSaysSo() {
        val player = player(TestScope(StandardTestDispatcher()))
        player.play(emptyList())
        assertEquals(MixPlayer.State(), player.state.value)
        val silent = MixPlayer(TestScope(StandardTestDispatcher())) { _, _ -> MixPlayer.Source.Url(url) }
        silent.play(set)
        assertEquals(MixPlayer.Status.Failed(MixPlayer.COULD_NOT_PLAY), silent.state.value.status)
    }
}
