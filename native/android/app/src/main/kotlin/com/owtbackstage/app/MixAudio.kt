package com.owtbackstage.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.core.net.toUri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import com.owtbackstage.core.MixPlayer
import kotlinx.coroutines.runBlocking
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap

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
 *
 * «Ensayar el setlist» is ExoPlayer's own list, not one mix loaded after another: with the phone locked Android would not
 * let the app start its service again between two songs, and the list gives the lock screen, the headphones and the car
 * their «siguiente» and «anterior». Its items hold no address: each is a [RUN] name that [address] answers for when the
 * player opens it, a little before its turn.
 */
@OptIn(UnstableApi::class)
class MixAudio(
    private val context: Context,
    /** Where a mix lives, asked to the server with the person's session. Called off the main thread. */
    private val address: suspend (slug: String, mixKey: String) -> MixPlayer.Source,
    private val events: () -> MixPlayer.EngineEvents,
) : MixPlayer.Engine {
    private val main = Handler(Looper.getMainLooper())

    /** Made on first use: opening the app never starts an audio pipeline nobody asked for. */
    var player: ExoPlayer? = null
        private set

    /** A mix is in the player: what it reports belongs to the player's [MixPlayer]. */
    private var loaded = false

    /** Kept here too: it can be picked while the first mix is still being asked for, before there is a player. */
    private var speed = 1f

    /** The run's addresses already answered: moving inside a song opens it again, and the answer is still good. */
    private val answered = ConcurrentHashMap<Uri, Pair<String, Long>>()

    private fun player(): ExoPlayer = player ?: ExoPlayer.Builder(context)
        .setMediaSourceFactory(
            DefaultMediaSourceFactory(ResolvingDataSource.Factory(DefaultDataSource.Factory(context), ::resolved)),
        )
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
        loaded = true
        exo.setMediaItem(item(track, Uri.parse(url)))
        exo.prepare()
        exo.play()
        startSessionService()
    }

    override fun loadRun(tracks: List<MixPlayer.Track>, index: Int) {
        val exo = player()
        answered.clear()
        loaded = true
        exo.setMediaItems(tracks.map { item(it, runUri(it)) }, index, 0L)
        exo.prepare()
        exo.play()
        startSessionService()
    }

    override fun skipTo(index: Int, play: Boolean) {
        val exo = player ?: return
        if (index !in 0 until exo.mediaItemCount) return
        exo.seekTo(index, 0L)
        // After a failure the player stands idle until it is asked again.
        if (exo.playbackState == Player.STATE_IDLE) exo.prepare()
        if (play) exo.play()
        startSessionService()
    }

    private fun item(track: MixPlayer.Track, uri: Uri): MediaItem {
        val words = MediaMetadata.Builder()
            .setTitle(track.title)
            .setArtist(track.label)
            .setAlbumTitle(track.artist)
            .setArtworkUri(track.cover?.let(Uri::parse))
            .build()
        return MediaItem.Builder()
            .setMediaId("${track.slug}/${track.mixKey}")
            .setUri(uri)
            .setMediaMetadata(words)
            .build()
    }

    private fun runUri(track: MixPlayer.Track): Uri = "$RUN://mix".toUri().buildUpon()
        .appendQueryParameter(SLUG, track.slug)
        .appendQueryParameter(KEY, track.mixKey)
        .build()

    /** ExoPlayer opens an item: a [RUN] name becomes the address the server answers now. On its loading thread. */
    private fun resolved(spec: DataSpec): DataSpec {
        val name = spec.uri
        if (name.scheme != RUN) return spec
        val slug = name.getQueryParameter(SLUG).orEmpty()
        val key = name.getQueryParameter(KEY).orEmpty()
        answered[name]?.takeIf { (_, at) -> SystemClock.elapsedRealtime() - at < ANSWER_MS }?.let { (url, _) -> return spec.withUri(Uri.parse(url)) }
        val answer = try {
            runBlocking { address(slug, key) }
        } catch (e: InterruptedException) {
            // The person moved on to another song while this one was being asked for.
            throw InterruptedIOException()
        }
        return when (answer) {
            is MixPlayer.Source.Url -> {
                answered[name] = answer.url to SystemClock.elapsedRealtime()
                spec.withUri(Uri.parse(answer.url))
            }
            // A connection that failed is worth another try, which ExoPlayer makes by itself; a refusal is not.
            is MixPlayer.Source.Failed -> throw if (answer.isRefusal) MixRefused(answer, "$slug/$key") else MixUnanswered(answer)
        }
    }

    private val MixPlayer.Source.Failed.isRefusal get() = gone || message.isEmpty() || message == MixPlayer.NOT_IN_WORSHIP

    /** The server's no. ExoPlayer never retries a [FileNotFoundException]. */
    private class MixRefused(val why: MixPlayer.Source.Failed, val id: String) : FileNotFoundException(why.message)

    /** No answer, or a server in trouble: retried, and its words are kept for when that is not enough. */
    private class MixUnanswered(val why: MixPlayer.Source.Failed) : IOException(why.message)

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

        /** The run went on: by itself at the end of a song, or from the lock screen, the headphones or the car. */
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            val exo = player ?: return
            if (!loaded || reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED) return
            events().moved(exo.currentMediaItemIndex)
            if (exo.playbackState == Player.STATE_IDLE) exo.prepare()
        }

        /** The lock screen and the headphones start a player that had failed without asking [MixPlayer]. */
        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            if (loaded && playWhenReady) events().restarted()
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
            val causes = generateSequence(error as Throwable) { it.cause }
            val refused = causes.filterIsInstance<MixRefused>().firstOrNull()
            val unanswered = causes.filterIsInstance<MixUnanswered>().firstOrNull()
            // Paused by the person, a call or the headphones while it loaded: whatever comes next waits in silence too.
            val sounding = player?.playWhenReady == true
            when {
                refused != null -> events().failed(refused.why, placeOf(refused.id), sounding)
                unanswered != null -> events().failed(unanswered.why)
                (player?.mediaItemCount ?: 0) < 2 -> events().failed()
                // The file itself: another song may well play.
                error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS ||
                    error.errorCode in PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED..PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED ->
                    events().failed(MixPlayer.Source.Failed(MixPlayer.COULD_NOT_PLAY, gone = true), sounding = sounding)
                else -> events().failed()
            }
        }
    }

    /** The item [id] from the one sounding on: the player asks for the next before its turn, and a set may repeat a song. */
    private fun placeOf(id: String): Int? {
        val exo = player ?: return null
        return (exo.currentMediaItemIndex until exo.mediaItemCount).firstOrNull { exo.getMediaItemAt(it).mediaId == id }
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
        const val RUN = "backstage-mix"
        const val SLUG = "slug"
        const val KEY = "key"
        const val ANSWER_MS = 600_000L
    }
}
