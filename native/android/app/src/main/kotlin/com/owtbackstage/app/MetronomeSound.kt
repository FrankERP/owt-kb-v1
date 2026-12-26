package com.owtbackstage.app

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.os.Process
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.owtbackstage.core.ClickTrack
import com.owtbackstage.core.Practice
import kotlin.concurrent.thread

/**
 * The one click of the app: starting one ends whichever was sounding, because two tempos at once is noise. Main thread
 * only.
 */
internal object Metronome {
    /** What sounds now; null = silence. Whoever started it compares it with its own. */
    var sounding by mutableStateOf<MetronomeSound?>(null)
        private set

    /** Null when the phone gives it no audio: then nothing rings and nothing pretends to. */
    fun start(bpm: Int, timeSig: String?): MetronomeSound? {
        stop()
        sounding = MetronomeSound.open(bpm, Practice.beatsPerBar(timeSig), ended = ::stop)
        return sounding
    }

    fun stop() {
        sounding?.stop()
        sounding = null
    }

    /** Ends [sound], and only it: a page that leaves late never silences the next one's click. */
    fun stop(sound: MetronomeSound) {
        if (sound === sounding) stop()
    }
}

/**
 * [ClickTrack]'s samples on their way to the speaker. The beats are placed by their sample in one unbroken stream, not
 * by a timer, so they cannot jitter. It never asks for the audio focus: a mix that plays keeps playing under it, which
 * is the point of practising with both.
 */
internal class MetronomeSound private constructor(private val track: AudioTrack, private val clicks: ClickTrack, private val ended: (MetronomeSound) -> Unit) {
    @Volatile private var stopped = false

    /** Beats heard so far (2.5 is halfway through the third), by the stream's own clock: what the pulse is drawn from. */
    fun beats(): Double {
        if (stopped) return 0.0
        // The head counts samples in 32 bits, unsigned.
        val head = runCatching { track.playbackHeadPosition }.getOrDefault(0)
        return clicks.beats(head.toLong() and 0xFFFFFFFFL)
    }

    fun stop() {
        stopped = true
        // Silence at once, whatever is already written. The writing thread lets the track go.
        runCatching {
            track.pause()
            track.flush()
        }
    }

    private fun write() {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val block = ShortArray(BLOCK)
        var at = 0L
        while (!stopped) {
            clicks.fill(block, at)
            // Waits until there is room for the block, which is what paces this loop.
            val written = track.write(block, 0, block.size)
            if (written < 0) break
            at += written
        }
        track.release()
        // The phone took the audio away: say so, or the pill would keep ringing in silence.
        if (!stopped) Handler(Looper.getMainLooper()).post { ended(this) }
    }

    companion object {
        private const val BLOCK = 512

        fun open(bpm: Int, beatsPerBar: Int, ended: (MetronomeSound) -> Unit): MetronomeSound? = runCatching {
            val rate = AudioTrack.getNativeOutputSampleRate(AudioManager.STREAM_MUSIC)
            val least = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val track = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                .setAudioFormat(AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                // A tenth of a second: enough that a busy phone never runs dry, short enough to stop on the tap.
                .setBufferSizeInBytes(maxOf(least, rate / 10 * 2))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
            track.play()
            MetronomeSound(track, ClickTrack(bpm, beatsPerBar, rate), ended).also { sound -> thread(name = "metronome") { sound.write() } }
        }.getOrNull()
    }
}
