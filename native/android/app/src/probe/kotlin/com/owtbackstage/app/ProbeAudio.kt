package com.owtbackstage.app

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Build
import android.os.Process
import com.owtbackstage.core.ProbeCopy
import com.owtbackstage.core.ProbeMath
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.withContext
import kotlin.concurrent.thread
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/** What is on the person's ears right now. */
internal data class ProbeHeadphones(val name: String, val bluetooth: Boolean) {
    val label: String get() = "${if (bluetooth) "Bluetooth" else "cable"}, $name"
}

internal enum class ProbeFailure(val words: String) {
    NoMicrophone("Backstage no tiene permiso para usar el micrófono. Actívalo en los ajustes del teléfono."),
    NoHeadphones("Conecta unos audífonos, con cable o Bluetooth."),
    Cut("Se cortó el sonido a la mitad. Repite el paso."),
    NoSound("El teléfono no dejó abrir el audio. Cierra otras apps que lo usen y repite."),
}

internal class ProbeException(val failure: ProbeFailure) : Exception(failure.words)

/**
 * The hidden test's sound: plays a made track in the headphones while the phone's own microphone records, and hands back
 * the recording on the track's clock (the same index is the same moment). Nothing is written to disk.
 */
internal class ProbeAudio(context: Context, private val onCut: () -> Unit) {
    private val manager = context.getSystemService(AudioManager::class.java)
    private val media = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build()
    private var focus: AudioFocusRequest? = null
    @Volatile private var playing: Playing? = null

    /** How the phone describes itself, for the shared text. */
    @Volatile var system = ""
        private set

    /** Whether every take of this pair of headphones had the phone's own word for its times, and the gaps of all of them. */
    @Volatile private var exact = true
    @Volatile private var gaps = 0

    /** Another pair of headphones: what the phone said about the one before does not count. */
    fun forget() {
        system = ""
        exact = true
        gaps = 0
    }

    /** One sound on its way out. [cut] is why it ended early, if it did. */
    private class Playing(val track: AudioTrack) {
        @Volatile var stopped = false
        @Volatile var cut = false
    }

    /** The headphones the music comes out of; null for the phone's own speaker or anything that is not worn. */
    fun headphones(): ProbeHeadphones? {
        val out = if (Build.VERSION.SDK_INT >= 33) {
            manager.getAudioDevicesForAttributes(media).firstOrNull()
        } else {
            // Older phones do not say which one sounds: Bluetooth wins over a cable, as the system's own media does.
            manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS).filter { it.type in BLUETOOTH || it.type in WIRED }.maxByOrNull { it.type in BLUETOOTH }
        } ?: return null
        val bluetooth = out.type in BLUETOOTH
        if (!bluetooth && out.type !in WIRED) return null
        return ProbeHeadphones(out.productName?.toString().orEmpty().ifEmpty { "audífonos" }, bluetooth)
    }

    /** Takes the phone's sound for the test: whatever was playing stops. */
    fun open() {
        if (headphones() == null) throw ProbeException(ProbeFailure.NoHeadphones)
        if (focus != null) return
        val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(media)
            .setOnAudioFocusChangeListener { change -> if (change < 0) lost() }
            .build()
        if (manager.requestAudioFocus(request) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) throw ProbeException(ProbeFailure.NoSound)
        focus = request
    }

    private fun lost() {
        playing?.cut = true
        silence()
        focus = null
        onCut()
    }

    fun silence() {
        val now = playing ?: return
        playing = null
        now.stopped = true
        // Silence at once; the thread that writes lets the track go.
        runCatching {
            now.track.pause()
            now.track.flush()
        }
    }

    fun close() {
        silence()
        focus?.let { manager.abandonAudioFocusRequest(it) }
        focus = null
    }

    /** Plays [sound] over and over until [silence]. */
    fun loop(sound: FloatArray) {
        silence()
        val now = Playing(track())
        playing = now
        now.track.play()
        thread(name = "voice-probe") {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            var at = 0
            while (!now.stopped) {
                val wrote = now.track.write(sound, at, min(BLOCK, sound.size - at), AudioTrack.WRITE_BLOCKING)
                if (wrote < 0) break
                at = (at + wrote) % sound.size
            }
            now.track.release()
        }
    }

    /** Plays [song] once and answers with what the microphone heard from its first sample to 0.9 s after its last. */
    suspend fun record(song: FloatArray): FloatArray = coroutineScope {
        silence()
        val now = Playing(track())
        val recorder = try {
            recorder()
        } catch (e: ProbeException) {
            now.track.release()
            throw e
        }
        playing = now
        val ready = CompletableDeferred<Unit>()
        var work: List<Job> = emptyList()
        try {
            recorder.startRecording()
            if (recorder.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw ProbeException(ProbeFailure.NoSound)
            val began = System.nanoTime()
            val tape = async(Dispatchers.IO) { listen(recorder, now, began, song.size + LEAD + TAIL + RATE, ready) }
            val sent = async(Dispatchers.IO) {
                ready.await()
                send(song, now)
            }
            work = listOf(tape, sent)
            val out = sent.await()
            val heard = tape.await()
            if (now.cut) throw ProbeException(ProbeFailure.Cut)
            describe(recorder, now.track, out, heard)
            withContext(Dispatchers.Default) { heard.aligned(out.start + LEAD * NANOS / RATE, song.size + TAIL) }
        } finally {
            now.stopped = true
            if (playing === now) playing = null
            ready.complete(Unit)
            runCatching { now.track.pause() }
            runCatching { recorder.stop() }
            // The two threads let go before what they use does, even when the screen is already gone.
            withContext(NonCancellable) { work.joinAll() }
            recorder.release()
            now.track.release()
        }
    }

    /** When the first sample went by, on the phone's clock, and whether the phone itself said so. */
    private class Clock(private val began: Long) {
        private val seen = mutableListOf<Double>()
        private val stamp = AudioTimestamp()

        fun look(read: (AudioTimestamp) -> Boolean) {
            // Only the count's seconds: the two clocks of a phone drift apart by some millionths, and the lag is taken there.
            if (seen.size < 300 && read(stamp) && stamp.framePosition > 0) seen += stamp.nanoTime - stamp.framePosition * NANOS / RATE.toDouble()
        }

        val exact get() = seen.size >= 5
        val start get() = if (exact) ProbeMath.median(seen)!!.toLong() else began
    }

    private class Sent(val start: Long, val exact: Boolean, val underruns: Int)

    private class Tape(val samples: FloatArray, val count: Int, val start: Long, val exact: Boolean) {
        /** The recording from [from] on, sample by sample; what was not recorded is silence. */
        fun aligned(from: Long, frames: Int): FloatArray {
            val offset = (from - start) * RATE / NANOS.toDouble()
            val whole = floor(offset).toInt()
            val part = (offset - whole).toFloat()
            return FloatArray(frames) { i ->
                val at = whole + i
                if (at >= 0 && at + 1 < count) samples[at] * (1 - part) + samples[at + 1] * part else 0f
            }
        }
    }

    private fun send(song: FloatArray, now: Playing): Sent {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val track = now.track
        // Some silence first, so the headphones are awake when the first sound leaves, and enough after it to hear them end.
        val whole = FloatArray(LEAD + song.size + TAIL + RATE / 2)
        song.copyInto(whole, LEAD)
        track.play()
        val clock = Clock(System.nanoTime())
        var at = 0
        var device: Int? = null
        while (at < whole.size && !now.stopped) {
            val wrote = track.write(whole, at, min(BLOCK, whole.size - at), AudioTrack.WRITE_BLOCKING)
            if (wrote < 0) {
                now.cut = true
                break
            }
            at += wrote
            clock.look(track::getTimestamp)
            // Headphones that come and go: the take is no good.
            val here = track.routedDevice?.id
            if (device == null) device = here else if (here != null && here != device) {
                now.cut = true
                break
            }
        }
        val sent = Sent(clock.start, clock.exact, track.underrunCount)
        now.stopped = true
        return sent
    }

    private fun listen(recorder: AudioRecord, now: Playing, began: Long, frames: Int, ready: CompletableDeferred<Unit>): Tape {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        val samples = FloatArray(frames)
        val clock = Clock(began)
        var at = 0
        while (at < frames && !now.stopped) {
            val read = recorder.read(samples, at, min(BLOCK, frames - at), AudioRecord.READ_BLOCKING)
            if (read <= 0) {
                now.cut = true
                now.stopped = true
                break
            }
            at += read
            clock.look { recorder.getTimestamp(it, AudioTimestamp.TIMEBASE_MONOTONIC) == AudioRecord.SUCCESS }
            // The track starts once the microphone is really giving sound.
            ready.complete(Unit)
        }
        ready.complete(Unit)
        return Tape(samples, at, clock.start, clock.exact)
    }

    private fun track(): AudioTrack {
        val format = AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
        val least = AudioTrack.getMinBufferSize(RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT)
        val track = runCatching {
            AudioTrack.Builder().setAudioAttributes(media).setAudioFormat(format).setBufferSizeInBytes(max(least * 2, BLOCK * 16)).build()
        }.getOrNull()
        if (track == null || track.state != AudioTrack.STATE_INITIALIZED) throw ProbeException(ProbeFailure.NoSound)
        return track
    }

    /**
     * Always the phone's own microphone: a headphone's drops Bluetooth to the quality of a call. Raw where the phone
     * offers it; the voice recognition source, which leaves the sound alone too, where it does not.
     */
    @SuppressLint("MissingPermission")
    private fun recorder(): AudioRecord {
        val format = AudioFormat.Builder().setSampleRate(RATE).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
        val least = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT)
        val raw = manager.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED) == "true"
        val sources = listOfNotNull(MediaRecorder.AudioSource.UNPROCESSED.takeIf { raw }, MediaRecorder.AudioSource.VOICE_RECOGNITION)
        for (source in sources) {
            val made = runCatching {
                AudioRecord.Builder().setAudioSource(source).setAudioFormat(format).setBufferSizeInBytes(max(least * 2, BLOCK * 32)).build()
            }.getOrNull() ?: continue
            if (made.state == AudioRecord.STATE_INITIALIZED) {
                manager.getDevices(AudioManager.GET_DEVICES_INPUTS).firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }?.let { made.preferredDevice = it }
                return made
            }
            made.release()
        }
        throw ProbeException(ProbeFailure.NoSound)
    }

    private fun describe(recorder: AudioRecord, track: AudioTrack, out: Sent, tape: Tape) {
        val mic = recorder.routedDevice?.type
        exact = exact && out.exact && tape.exact
        gaps += out.underruns
        system = listOf(
            "${track.sampleRate} Hz",
            when (mic) {
                AudioDeviceInfo.TYPE_BUILTIN_MIC -> "micrófono del teléfono"
                null -> "micrófono sin nombre"
                else -> "otro micrófono"
            },
            if (recorder.audioSource == MediaRecorder.AudioSource.UNPROCESSED) "sin proceso" else "modo voz",
            // Without the phone's own word for when each sample went by, the numbers of two takes are not comparable.
            if (exact) "reloj exacto" else "reloj aproximado",
            "salida empezó ${ProbeCopy.ms((out.start - tape.start) / 1e6)} después",
            "cortes $gaps",
        ).joinToString(", ")
    }

    companion object {
        const val RATE = 48_000
        private const val NANOS = 1_000_000_000L
        private const val BLOCK = 1_024
        private const val LEAD = 28_800
        private const val TAIL = 43_200

        private val BLUETOOTH = setOf(
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_HEARING_AID,
        )
        private val WIRED = setOf(AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET)
    }
}
