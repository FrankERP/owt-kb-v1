package com.owtbackstage.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import com.owtbackstage.core.ProbeCopy
import com.owtbackstage.core.ProbeEarTest
import com.owtbackstage.core.ProbeLag
import com.owtbackstage.core.ProbeMath
import com.owtbackstage.core.ProbeRun
import com.owtbackstage.core.ProbeSound
import com.owtbackstage.core.ProbeTake
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.min
import kotlin.math.roundToInt

internal enum class ProbeStep { Beside, Worn, Sing, Ear }

/** Where the test is. */
internal sealed interface ProbePhase {
    data object Idle : ProbePhase
    data class Preparing(val step: ProbeStep) : ProbePhase

    /** A take in progress since [since] (`SystemClock.elapsedRealtime`). [entersAt]: when the voice comes in, for a sung layer. */
    data class Live(val step: ProbeStep, val since: Long, val seconds: Double, val entersAt: Double? = null) : ProbePhase
    data class Asking(val test: ProbeEarTest) : ProbePhase
    data class Failed(val words: String) : ProbePhase
}

/**
 * The hidden voice test, step by step (docs/VOICE_PROBE.md); the iPhone's `ProbeController.swift` does the same. The
 * recordings live here, in memory, and go with the screen; only the numbers are kept. Main thread only.
 */
internal class ProbeController(private val context: Context, private val scope: CoroutineScope) {
    var phase by mutableStateOf<ProbePhase>(ProbePhase.Idle)
        private set
    var headphones by mutableStateOf<ProbeHeadphones?>(null)
        private set
    var run by mutableStateOf(ProbeRun(NONE))
        private set

    /** Pairs tested before this one, already in words. */
    var earlier by mutableStateOf<List<String>>(emptyList())
        private set

    /** 1 or 2: which one of the ear test sounds. */
    var sounding by mutableStateOf<Int?>(null)
        private set

    /** Both of a question have been heard. */
    var heardBoth by mutableStateOf(false)
        private set
    var listening by mutableStateOf(false)
        private set
    var layerCount by mutableIntStateOf(0)
        private set

    private class Clip(val band: FloatArray, val voice: FloatArray, val from: Int)

    private val audio = ProbeAudio(context, onCut = {
        // A call or another app: the sound stops by itself, and its button with it.
        sounding = null
        listening = false
    })
    private val kept = context.getSharedPreferences("voice_probe", Context.MODE_PRIVATE)
    private var layers: List<FloatArray> = emptyList()
        set(value) {
            field = value
            layerCount = value.size
        }
    private var clip: Clip? = null
    private val heard = mutableSetOf<Int>()

    init {
        earlier = kept.getString(KEY, null)?.split(BETWEEN)?.filter { it.isNotEmpty() }.orEmpty()
    }

    val busy: Boolean get() = phase is ProbePhase.Preparing || phase is ProbePhase.Live
    val hasResults: Boolean get() = earlier.isNotEmpty() || run.tested
    val report: String get() = ProbeCopy.report(PHONE, earlier, listOf(run))
    val mayRecord: Boolean get() = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    fun refused() {
        phase = ProbePhase.Failed(ProbeFailure.NoMicrophone.words)
    }

    /** Looks at what is connected. */
    fun look() {
        if (!busy) headphones = audio.headphones()
    }

    // MARK: The steps

    fun start(step: ProbeStep) {
        when (step) {
            ProbeStep.Beside -> beside()
            ProbeStep.Worn -> worn()
            ProbeStep.Sing -> sing()
            ProbeStep.Ear -> startEar()
        }
    }

    /** 1. One headphone against the microphone: a minute of band, then a second take, as two layers would be. */
    private fun beside() = take(
        ProbeStep.Beside,
        make = {
            {
                val count = ProbeSound.count(RATE)
                listOf(count + ProbeSound.band(RATE, 72), count + ProbeSound.band(RATE, 12))
            }
        },
    ) { songs, tapes ->
        val from = ProbeSound.beatFrames(RATE) * ProbeSound.COUNT_BEATS
        val takes = songs.zip(tapes) { song, tape ->
            ProbeTake(ProbeMath.lag(song, tape, RATE, frames = from), ProbeMath.along(song, tape, RATE, from))
        }
        fun() { run = run.copy(first = takes[0], second = takes[1]) }
    }

    /** 2. The headphones worn as for singing: does the count reach the microphone by itself? */
    private fun worn() = take(ProbeStep.Worn, make = { { listOf(ProbeSound.count(RATE)) } }) { songs, tapes ->
        val lag = ProbeMath.lag(songs[0], tapes[0], RATE)
        val room = ProbeMath.room(tapes[0], RATE)
        fun() { run = run.copy(worn = lag, room = room) }
    }

    /** 3. A sung layer over the band, and over the first layer if there is one. */
    private fun sing() {
        if (busy) return
        if (layers.size >= 2) forgetLayers()
        take(
            ProbeStep.Sing,
            make = {
                // Read once the headphones are known: another pair starts without the layers of the one before.
                val before = layers
                val lates = run.sung.map(::late)
                fun(): List<FloatArray> {
                    val gain = before.firstOrNull()?.let(ProbeMath::voiceGain) ?: 1f
                    return listOf(ProbeSound.count(RATE) + ProbeMath.mix(ProbeSound.band(RATE, SUNG_BEATS), before.zip(lates), RATE, gain))
                }
            },
        ) { _, tapes ->
            // The count is what was played there, whatever sounded after it.
            val from = ProbeSound.beatFrames(RATE) * ProbeSound.COUNT_BEATS
            val lag = ProbeMath.lag(ProbeSound.count(RATE), tapes[0], RATE)
            val voice = tapes[0].copyOfRange(from, tapes[0].size)
            fun() {
                layers = layers + voice
                run = run.copy(sung = run.sung + lag, inTime = null)
            }
        }
    }

    private fun forgetLayers() {
        hush()
        layers = emptyList()
        run = run.copy(sung = emptyList(), inTime = null)
    }

    /** The lag to take off a layer: its own count's if it was heard, else what the first step measured. */
    private fun late(lag: ProbeLag): Double = if (lag.heard) lag.ms else run.measured ?: 0.0

    /** The two layers with the band, over and over. */
    fun listen() {
        if (listening) return hush()
        if (busy || layers.isEmpty() || !opened()) return
        val layers = layers
        // Another pair of headphones has none yet.
        if (layers.isEmpty()) return
        val lates = run.sung.map(::late)
        listening = true
        scope.launch {
            val sound = withContext(Dispatchers.Default) {
                val band = ProbeSound.band(RATE, SUNG_BEATS).also { for (i in it.indices) it[i] *= 0.6f }
                ProbeMath.mix(band, layers.zip(lates), RATE, ProbeMath.voiceGain(layers[0]))
            }
            if (listening) sound(sound)
        }
    }

    fun say(inTime: Boolean) {
        hush()
        run = run.copy(inTime = inTime)
        save()
    }

    // MARK: 4. The ear

    private fun startEar() {
        if (busy || layers.isEmpty() || !opened()) return
        hush()
        // Another pair of headphones has none yet.
        val voice = layers.firstOrNull() ?: return
        val mine = ProbePhase.Preparing(ProbeStep.Ear)
        phase = mine
        scope.launch {
            val cut = withContext(Dispatchers.Default) {
                val beat = ProbeSound.beatFrames(RATE)
                val frames = beat * 4
                // From the bar where the voice comes in, on a beat, so it repeats in time.
                val from = min(ProbeMath.loudest(voice, frames, beat * 4, RATE) / beat * beat, beat * (SUNG_BEATS - 4))
                val band = ProbeSound.band(RATE, SUNG_BEATS).copyOfRange(from, from + frames)
                for (i in band.indices) band[i] *= 0.7f
                Clip(band, voice, from)
            }
            if (phase !== mine) return@launch
            clip = cut
            // With nothing measured, around what Bluetooth usually takes.
            val test = ProbeEarTest.around(run.measured ?: if (headphones?.bluetooth == true) 180.0 else 20.0)
            run = run.copy(earStart = test.result, ear = null)
            heard.clear()
            heardBoth = false
            phase = ProbePhase.Asking(test)
        }
    }

    fun hear(which: Int) {
        val test = (phase as? ProbePhase.Asking)?.test ?: return
        val clip = clip ?: return
        if (sounding == which) return hush()
        val late = if (which == 1) test.pair.first else test.pair.second
        val shift = clip.from + (late * RATE / 1000).roundToInt()
        val cut = FloatArray(clip.band.size) { i -> clip.voice.getOrElse(shift + i) { 0f } }
        hush()
        if (!sound(ProbeMath.mix(clip.band, listOf(cut to 0.0), RATE, ProbeMath.voiceGain(clip.voice)))) return
        sounding = which
        heard += which
        heardBoth = heard.size == 2
    }

    fun answer(answer: ProbeEarTest.Answer) {
        val test = (phase as? ProbePhase.Asking)?.test?.answer(answer) ?: return
        hush()
        heard.clear()
        heardBoth = false
        if (test.done) {
            run = run.copy(ear = test.result)
            save()
        }
        phase = if (test.done) ProbePhase.Idle else ProbePhase.Asking(test)
    }

    // MARK: The rest

    /** Forgets every number, this phone's earlier pairs too. */
    fun clear() {
        stop()
        close(headphones?.label ?: NONE)
        earlier = emptyList()
        kept.edit { remove(KEY) }
    }

    /** The screen goes: silence, no recordings, and the pair's numbers join the ones from before. */
    fun leave() {
        stop()
        close(run.headphones)
    }

    /** Whatever was going on ends here. The app going to the background too: the numbers so far are kept. */
    fun stop() {
        phase = ProbePhase.Idle
        hush()
        audio.close()
        save()
    }

    /** This pair is over; [next] starts with nothing. */
    private fun close(next: String) {
        ProbeCopy.block(run)?.let { earlier = earlier + it }
        layers = emptyList()
        clip = null
        run = ProbeRun(next)
        audio.forget()
        save()
    }

    /** Writes down every pair, the one in hand too: the phone may close the app at any moment. */
    private fun save() {
        val blocks = earlier + listOfNotNull(ProbeCopy.block(run))
        if (blocks.isNotEmpty()) kept.edit { putString(KEY, blocks.joinToString(BETWEEN)) }
    }

    private fun hush() {
        audio.silence()
        sounding = null
        listening = false
    }

    private fun fail(error: Exception) {
        hush()
        phase = ProbePhase.Failed(((error as? ProbeException)?.failure ?: ProbeFailure.NoSound).words)
    }

    private fun sound(samples: FloatArray): Boolean = try {
        audio.open()
        audio.loop(samples)
        true
    } catch (e: ProbeException) {
        fail(e)
        false
    }

    /** Headphones on, and the run of the pair that is on. */
    private fun opened(): Boolean {
        if (!mayRecord) {
            refused()
            return false
        }
        try {
            audio.open()
        } catch (e: ProbeException) {
            fail(e)
            headphones = audio.headphones()
            return false
        }
        headphones = audio.headphones()
        val label = headphones?.label ?: NONE
        if (label != run.headphones) close(label)
        return true
    }

    /**
     * Plays and records each song [make] gives, then works out what [keep] writes down. The sums run off the main
     * thread, and what they answer is written on it.
     */
    private fun take(step: ProbeStep, make: () -> (() -> List<FloatArray>), keep: (List<FloatArray>, List<FloatArray>) -> (() -> Unit)) {
        if (busy) return
        hush()
        if (!opened()) return
        val mine = ProbePhase.Preparing(step)
        phase = mine
        val compose = make()
        scope.launch {
            try {
                val songs = withContext(Dispatchers.Default) { compose() }
                // Stopped by the person: nothing to say, here and below.
                if (phase !== mine) return@launch
                val enters = if (step == ProbeStep.Sing) 0.6 + ProbeSound.beatFrames(RATE) * (ProbeSound.COUNT_BEATS + 4.0) / RATE else null
                val live = ProbePhase.Live(step, SystemClock.elapsedRealtime(), songs.sumOf { it.size.toDouble() / RATE + 2.0 }, enters)
                phase = live
                val tapes = songs.map { song -> audio.record(song).also { if (phase !== live) return@launch } }
                val sums = ProbePhase.Preparing(step)
                phase = sums
                val write = withContext(Dispatchers.Default) { keep(songs, tapes) }
                if (phase !== sums) return@launch
                run = run.copy(system = audio.system)
                write()
                save()
                phase = ProbePhase.Idle
            } catch (e: ProbeException) {
                if (phase != ProbePhase.Idle) fail(e)
            }
        }
    }

    private companion object {
        const val RATE = ProbeAudio.RATE
        const val SUNG_BEATS = 28
        const val NONE = "sin audífonos"
        const val KEY = "earlier"
        const val BETWEEN = "\n\n"
        val PHONE = "${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}, Backstage ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})"
    }
}
