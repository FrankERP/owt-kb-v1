package com.owtbackstage.app

import android.net.Uri
import android.os.Looper
import androidx.media3.common.C
import com.owtbackstage.core.MixPlayer
import kotlinx.coroutines.MainScope
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.DataOutputStream
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/** «Ensayar el setlist» over the real ExoPlayer, with short silent files in place of the mixes. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MixRunTest {
    private val asked = CopyOnWriteArrayList<String>()
    private lateinit var audio: MixAudio

    /** One second of silence. */
    private fun silence(name: String): Uri {
        val file = File.createTempFile(name, ".wav")
        val rate = 8_000
        DataOutputStream(file.outputStream()).use { out ->
            fun int(v: Int) = out.writeInt(Integer.reverseBytes(v))
            fun short(v: Int) = out.writeShort(java.lang.Short.reverseBytes(v.toShort()).toInt())
            out.writeBytes("RIFF"); int(36 + rate * 2); out.writeBytes("WAVEfmt "); int(16)
            short(1); short(1); int(rate); int(rate * 2); short(2); short(16)
            out.writeBytes("data"); int(rate * 2); out.write(ByteArray(rate * 2))
        }
        return Uri.fromFile(file)
    }

    private fun player(gone: Set<String> = emptySet()): MixPlayer {
        val address: suspend (String, String) -> MixPlayer.Source = { slug, _ ->
            asked += slug
            if (slug in gone) MixPlayer.Source.Failed(MixPlayer.GONE, gone = true) else MixPlayer.Source.Url(silence(slug).toString())
        }
        lateinit var player: MixPlayer
        audio = MixAudio(RuntimeEnvironment.getApplication(), address) { player.events }
        player = MixPlayer(MainScope(), address).also { it.engine = audio }
        return player
    }

    private val set = listOf("rio", "canto", "alba").map { MixPlayer.Track(it, "full", it, "Banda completa") }

    private fun MixPlayer.waitUntil(what: String, done: (MixPlayer.State) -> Boolean) {
        repeat(600) {
            shadowOf(Looper.getMainLooper()).idleFor(20, TimeUnit.MILLISECONDS)
            if (done(state.value)) return
            Thread.sleep(5)
        }
        fail("$what: ${state.value}")
    }

    @After fun release() { audio.player?.release() }

    @Test fun theSetPlaysToItsLastSongByItself() {
        val player = player()
        player.play(set)
        // Nothing comes out of a test's loudspeaker, so its clock never moves: without sound the player keeps its own.
        audio.player!!.let { it.trackSelectionParameters = it.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_AUDIO, true).build() }
        player.waitUntil("the second song") { it.run?.index == 1 }
        player.waitUntil("the last song") { it.run?.index == 2 }
        player.waitUntil("the end") { it.status == MixPlayer.Status.Paused }
        assertEquals("each address asked for once, in order", listOf("rio", "canto", "alba"), asked)
    }

    @Test fun aSongThatIsGoneIsLeftOut() {
        val player = player(gone = setOf("rio", "canto"))
        player.play(set)
        player.waitUntil("the one that is there") { it.run?.index == 2 && !it.isFailure && it.duration > 0 }
        assertEquals(setOf(0, 1), player.state.value.run?.missed)
    }

    @Test fun thePhonesOwnNextMovesTheApp() {
        val player = player()
        player.play(set)
        player.waitUntil("a length") { it.duration > 0 }
        audio.player!!.seekToNext()
        player.waitUntil("the second song") { it.run?.index == 1 && it.track == set[1] }
        player.jump(0)
        player.waitUntil("back") { it.run?.index == 0 && it.duration > 0 }
    }
}
