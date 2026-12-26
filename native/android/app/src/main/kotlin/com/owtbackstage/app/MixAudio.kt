package com.owtbackstage.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import com.owtbackstage.core.MixPlayer

/**
 * The phone's side of the rehearsal player: one ExoPlayer for the life of the app, made the first time a mix
 * plays. Everything here runs on the main thread, as ExoPlayer wants; the [MixPlayer] decides what plays and
 * this only makes the sound and says what happened.
 *
 * Why ExoPlayer (Media3) and not Android's plain MediaPlayer: a mix must keep sounding with the screen off
 * and show its controls on the lock screen, in the notification shade and on headphones, like any music
 * app. Media3 gives all of that through one MediaSession ([MixService]) around this same player, and it
 * also handles audio focus (a call or a voice note pauses the mix) and unplugged headphones (the mix
 * pauses instead of sounding on the speaker in the middle of practice).
 */
@OptIn(UnstableApi::class)
class MixAudio(private val context: Context, private val events: () -> MixPlayer.EngineEvents) : MixPlayer.Engine {
    private val main = Handler(Looper.getMainLooper())

    /** Made on first use: opening the app never starts an audio pipeline nobody asked for. */
    var player: ExoPlayer? = null
        private set

    /** A mix is in the player: what it reports belongs to the player's [MixPlayer]. */
    private var loaded = false

    /** Kept here too: it can be picked while the first mix is still being asked for, before there is a player. */
    private var speed = 1f

    private fun player(): ExoPlayer = player ?: ExoPlayer.Builder(context)
        .setLoadControl(
            DefaultLoadControl.Builder()
                // What already sounded stays: a part repeated for ten minutes is downloaded once, not on every pass.
                .setBackBuffer(BACK_BUFFER_MS, true)
                // By time and not by size, or two minutes of a heavy file would leave no room for what comes next.
                .setPrioritizeTimeOverSizeThresholds(true)
                .build(),
        )
        // Music, with focus: another app's sound or a call pauses the mix.
        .setAudioAttributes(
            AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
            true,
        )
        // Headphones out: pause, never the phone's speaker in the middle of a rehearsal.
        .setHandleAudioBecomingNoisy(true)
        // The lock screen's back and forward buttons move 15 seconds, like the full player's.
        .setSeekBackIncrementMs(JUMP_MS)
        .setSeekForwardIncrementMs(JUMP_MS)
        // The mix streams: keep the Wi-Fi and the processor awake while it plays with the screen off.
        .setWakeMode(C.WAKE_MODE_NETWORK)
        .build()
        .also {
            it.addListener(listener)
            it.setPlaybackSpeed(speed)
            player = it
        }

    override fun load(url: String, track: MixPlayer.Track) {
        val exo = player()
        val words = MediaMetadata.Builder()
            .setTitle(track.title)
            .setArtist(track.label)
            .setAlbumTitle(track.artist)
            .setArtworkUri(track.cover?.let(Uri::parse))
            .build()
        val item = MediaItem.Builder()
            .setMediaId("${track.slug}/${track.mixKey}")
            .setUri(url)
            .setMediaMetadata(words)
            .build()
        loaded = true
        exo.setMediaItem(item)
        exo.prepare()
        exo.play()
        startSessionService()
    }

    override fun play() {
        val exo = player ?: return
        // Back at the start after the mix ended: play from there.
        if (exo.playbackState == Player.STATE_ENDED) exo.seekTo(0)
        exo.play()
        // Fable review 2026-12-23: the system may have stopped MixService while the mix sat paused (or the
        // notification was dismissed), and a resumed mix then played with no lock-screen controls and no
        // foreground service, so it died with the screen off. The person tapped play, so the app is in front and
        // the start is allowed; starting a running service again is harmless.
        if (loaded) startSessionService()
    }

    override fun pause() {
        player?.pause()
    }

    override fun seekTo(seconds: Double) {
        player?.seekTo((seconds * 1000).toLong().coerceAtLeast(0))
        report()
    }

    /** ExoPlayer stretches the sound and leaves its pitch alone, and keeps the speed for the next mix. */
    override fun setRate(rate: Float) {
        speed = rate
        player?.setPlaybackSpeed(rate)
    }

    override fun position(): Double? = if (loaded) player?.let { it.currentPosition / 1000.0 } else null

    override fun clear() {
        loaded = false
        main.removeCallbacks(tick)
        player?.let {
            it.stop()
            it.clearMediaItems()
        }
        runCatching { context.stopService(Intent(context, MixService::class.java)) }
    }

    /**
     * The service holds the lock-screen controls and keeps the app alive while the screen is off. A failed start is
     * logged, never swallowed in silence (Fable review 2026-12-23): Android refuses it from the background, and that
     * is the first thing to look for when a mix stops with the screen off.
     */
    private fun startSessionService() {
        try {
            context.startService(Intent(context, MixService::class.java))
        } catch (e: Exception) {
            Log.w(TAG, "MixService did not start", e)
        }
    }

    private val listener = object : Player.Listener {
        /**
         * The lock screen, the headphones and the car move this player without asking [MixPlayer]: their ±15 s and
         * «anterior» leave a repeated part by the same rule as the app's. Runs before [onEvents] reports the new place.
         */
        override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
            if (loaded && reason == Player.DISCONTINUITY_REASON_SEEK) events().sought(newPosition.positionMs / 1000.0)
        }

        override fun onEvents(player: Player, changes: Player.Events) {
            if (!loaded || player.playerError != null) return
            if (changes.contains(Player.EVENT_PLAYBACK_STATE_CHANGED) && player.playbackState == Player.STATE_ENDED) {
                main.removeCallbacks(tick)
                events().ended()
                return
            }
            report()
        }

        override fun onPlayerError(error: PlaybackException) {
            if (!loaded) return
            main.removeCallbacks(tick)
            events().failed()
        }
    }

    /** Says where the player is now: its status, its length and the playhead. Read live, so a late call is still true. */
    private fun report() {
        val exo = player ?: return
        if (!loaded || exo.playerError != null) return
        val out = events()
        val length = exo.duration
        if (length != C.TIME_UNSET && length > 0) out.length(length / 1000.0)
        when {
            exo.isPlaying -> out.playing()
            // Asked to play and waiting for audio (the first seconds, or a weak signal).
            exo.playWhenReady && (exo.playbackState == Player.STATE_BUFFERING || exo.playbackState == Player.STATE_IDLE) -> out.buffering()
            else -> out.paused()
        }
        out.position(exo.currentPosition / 1000.0)
        main.removeCallbacks(tick)
        if (exo.isPlaying) main.postDelayed(tick, TICK_MS)
    }

    /** While it plays, the playhead moves four times a second: enough for the clock and the waveform. */
    private val tick = Runnable { report() }

    private companion object {
        const val TAG = "MixAudio"
        const val JUMP_MS = 15_000L
        const val BACK_BUFFER_MS = 120_000
        const val TICK_MS = 250L
    }
}
