package com.owtbackstage.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

// The numbers of the hidden voice test (docs/VOICE_PROBE.md): the sound it plays, how late the microphone hears it,
// the «which one is in time» questions and the text that is shared at the end. Pure, so it is tested without a phone.
// The iPhone's `VoiceProbe/ProbeMath.swift` is the same thing with the same constants; change both.

/** What the test plays. Made here, note by note: no bought track is ever in it. */
object ProbeSound {
    const val BPM = 72
    const val COUNT_BEATS = 8

    fun beatFrames(rate: Int): Int = (rate * 60.0 / BPM).roundToInt()

    /** The count's own sound: 0.12 s rising from 1.5 to 6.5 kHz. A plain click is ten times harder to find under noise. */
    fun sweep(rate: Int): FloatArray {
        val n = (rate * 0.12).toInt()
        val edge = rate * 0.008
        return FloatArray(n) { i ->
            val t = i.toDouble() / rate
            val gain = min(1.0, min(i / edge, (n - 1 - i) / edge))
            (sin(2 * PI * (1500 * t + 5000 * t * t / 0.24)) * gain * 0.55).toFloat()
        }
    }

    /** Two bars of nothing but the count. */
    fun count(rate: Int): FloatArray = FloatArray(beatFrames(rate) * COUNT_BEATS).also { mark(it, rate, 1f) }

    /** A small band in D: bass, chords and the same mark on every beat, softer. */
    fun band(rate: Int, beats: Int): FloatArray {
        val beat = beatFrames(rate)
        val out = FloatArray(beat * beats)
        // D, A, Bm, G: root and chord, in semitones from D3.
        val roots = intArrayOf(0, -5, -3, -7)
        val chords = arrayOf(intArrayOf(12, 16, 19), intArrayOf(7, 11, 16), intArrayOf(9, 14, 18), intArrayOf(7, 11, 17))
        for (b in 0 until beats) {
            val bar = (b / 4) % 4
            note(out, rate, b * beat, beat, hz(roots[bar]) / 2, 0.16, 3)
            if (b % 2 == 0) chords[bar].forEach { note(out, rate, b * beat, beat * 2, hz(it), 0.05, 5) }
        }
        mark(out, rate, 0.35f)
        return out
    }

    private fun hz(semitones: Int): Double = 146.832 * 2.0.pow(semitones / 12.0)

    private fun note(out: FloatArray, rate: Int, at: Int, frames: Int, hz: Double, gain: Double, partials: Int) {
        for (i in 0 until min(frames, out.size - at)) {
            val t = i.toDouble() / rate
            val shape = min(1.0, t / 0.01) * min(1.0, (frames - i) / (rate * 0.05)) * (0.35 + 0.65 * 2.0.pow(-t * 3))
            var v = 0.0
            for (k in 1..partials) v += sin(2 * PI * hz * k * t) / (k * k)
            out[at + i] += (v * shape * gain).toFloat()
        }
    }

    private fun mark(out: FloatArray, rate: Int, gain: Float) {
        val s = sweep(rate)
        val beat = beatFrames(rate)
        for (at in 0 until out.size step beat) for (i in s.indices) if (at + i < out.size) out[at + i] += s[i] * gain
    }
}

/** How late something was heard. [quality] is how far its peak stands over the next one; under [ProbeMath.SURE] it is a guess. */
data class ProbeLag(val ms: Double, val quality: Double) {
    val heard: Boolean get() = quality >= ProbeMath.SURE
}

object ProbeMath {
    const val SURE = 1.35

    /** The lags looked at. Less than one beat apart (833 ms), or the beat before would answer for this one. */
    const val EARLIEST_MS = -100.0
    const val LATEST_MS = 700.0

    /**
     * How late [heard] has what [played] sent between [from] and [from] + [frames]. Both count frames on one clock: the
     * same index is the same moment.
     */
    fun lag(played: FloatArray, heard: FloatArray, rate: Int, from: Int = 0, frames: Int = played.size - from): ProbeLag {
        val before = (-EARLIEST_MS / 1000 * rate).toInt()
        val span = ((LATEST_MS - EARLIEST_MS) / 1000 * rate).toInt()
        var n = 1
        while (n < frames + span) n *= 2
        val pr = DoubleArray(n)
        val pi = DoubleArray(n)
        val hr = DoubleArray(n)
        val hi = DoubleArray(n)
        for (i in 0 until frames) pr[i] = played.getOrElse(from + i) { 0f }.toDouble()
        for (i in 0 until min(n, frames + span)) hr[i] = heard.getOrElse(from - before + i) { 0f }.toDouble()
        fft(pr, pi, inverse = false)
        fft(hr, hi, inverse = false)
        var top = 0.0
        for (k in 0 until n) top = max(top, sqrt(pr[k] * pr[k] + pi[k] * pi[k]))
        if (top == 0.0) return ProbeLag(0.0, 0.0)
        val low = (1500.0 * n / rate).toInt()
        val high = (6500.0 * n / rate).toInt()
        for (k in 0 until n) {
            val bin = if (k <= n / 2) k else n - k
            if (bin < low || bin > high) {
                hr[k] = 0.0
                hi[k] = 0.0
                continue
            }
            // The played sound's own colour is taken out, so a loud note never outweighs the mark.
            val flat = sqrt(pr[k] * pr[k] + pi[k] * pi[k]) + 0.01 * top
            val re = (hr[k] * pr[k] + hi[k] * pi[k]) / flat
            val im = (hi[k] * pr[k] - hr[k] * pi[k]) / flat
            hr[k] = re
            hi[k] = im
        }
        fft(hr, hi, inverse = true)
        var at = 0
        for (i in 0 until span) if (abs(hr[i]) > abs(hr[at])) at = i
        val near = (0.00375 * rate).toInt()
        var next = 0.0
        for (i in 0 until span) if (abs(i - at) > near) next = max(next, abs(hr[i]))
        if (next == 0.0) return ProbeLag(0.0, 0.0)
        return ProbeLag((at - before) * 1000.0 / rate, abs(hr[at]) / next)
    }

    /** The lag again every [seconds], to see whether it moves during a song. */
    fun along(played: FloatArray, heard: FloatArray, rate: Int, from: Int, seconds: Int = 5): List<ProbeLag> {
        val step = seconds * rate
        val out = mutableListOf<ProbeLag>()
        var at = from
        while (at + step <= played.size) {
            out += lag(played, heard, rate, at, step)
            at += step
        }
        return out
    }

    fun median(values: List<Double>): Double? = values.sorted().let { s -> if (s.isEmpty()) null else (s[(s.size - 1) / 2] + s[s.size / 2]) / 2 }

    /** Loudness against the loudest a phone can record: 0 is full, a quiet room is around -60. */
    fun decibels(samples: FloatArray, from: Int = 0, until: Int = samples.size): Double {
        var sum = 0.0
        val end = min(until, samples.size)
        for (i in from until end) sum += samples[i].toDouble() * samples[i]
        return if (end <= from || sum == 0.0) -120.0 else max(-120.0, 10 * log10(sum / (end - from)))
    }

    /** The room between the count's sounds: its quietest quarter of a second. */
    fun room(samples: FloatArray, rate: Int): Double {
        val piece = rate / 4
        val levels = (0..samples.size - piece step piece).map { decibels(samples, it, it + piece) }
        // Stretches the microphone never filled are not silence.
        return levels.filter { it > -120 }.minOrNull() ?: -120.0
    }

    /** The voices laid over [band], each moved its own milliseconds earlier; each sample kept inside what a speaker can play. */
    fun mix(band: FloatArray, voices: List<Pair<FloatArray, Double>>, rate: Int, voiceGain: Float = 1f): FloatArray {
        val moved = voices.map { (samples, late) -> samples to (late * rate / 1000).roundToInt() }
        return FloatArray(band.size) { i ->
            var v = band[i]
            for ((samples, shift) in moved) v += samples.getOrElse(i + shift) { 0f } * voiceGain
            v.coerceIn(-1f, 1f)
        }
    }

    /** What to multiply a voice by so it stands beside the band, never past eight times. */
    fun voiceGain(voice: FloatArray): Float {
        val db = decibels(voice)
        return if (db <= -100) 1f else 10.0.pow((-20 - db) / 20).coerceIn(1.0, 8.0).toFloat()
    }

    /** Where the loudest [frames] of [voice] start, looked for every quarter of a second. */
    fun loudest(voice: FloatArray, frames: Int, from: Int, rate: Int): Int {
        var best = from
        var top = -200.0
        var at = from
        while (at + frames <= voice.size) {
            val db = decibels(voice, at, at + frames)
            if (db > top) {
                top = db
                best = at
            }
            at += rate / 4
        }
        return best
    }

    private fun fft(re: DoubleArray, im: DoubleArray, inverse: Boolean) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j xor bit
            if (i < j) {
                val r = re[i]; re[i] = re[j]; re[j] = r
                val m = im[i]; im[i] = im[j]; im[j] = m
            }
        }
        val sign = if (inverse) 1.0 else -1.0
        val half = n / 2
        val cosines = DoubleArray(max(half, 1)) { cos(2 * PI * it / n) }
        val sines = DoubleArray(max(half, 1)) { sign * sin(2 * PI * it / n) }
        var length = 2
        while (length <= n) {
            val step = n / length
            val middle = length / 2
            var start = 0
            while (start < n) {
                for (k in 0 until middle) {
                    val a = start + k
                    val b = a + middle
                    val wr = cosines[k * step]
                    val wi = sines[k * step]
                    val tr = re[b] * wr - im[b] * wi
                    val ti = re[b] * wi + im[b] * wr
                    re[b] = re[a] - tr
                    im[b] = im[a] - ti
                    re[a] += tr
                    im[a] += ti
                }
                start += length
            }
            length *= 2
        }
    }
}

/**
 * «¿En cuál vas a tiempo?»: two takes of the same voice, moved by different amounts, and the ear says which one is
 * together with the band. Five answers close in on the lag without the microphone.
 */
data class ProbeEarTest(val low: Double, val high: Double, val swaps: List<Boolean>, val asked: Int = 0) {
    enum class Answer { One, Two, Same }

    val done: Boolean get() = asked >= QUESTIONS
    val result: Double get() = (low + high) / 2

    private val quarter get() = (high - low) / 4

    /** The lag taken off in 1 and in 2. Which of the two is the smaller changes from question to question. */
    val pair: Pair<Double, Double>
        get() = if (swaps[asked % swaps.size]) (high - quarter) to (low + quarter) else (low + quarter) to (high - quarter)

    fun answer(answer: Answer): ProbeEarTest {
        val width = high - low
        val smaller = when (answer) {
            Answer.Same -> return copy(low = low + width * 0.175, high = high - width * 0.175, asked = asked + 1)
            Answer.One -> pair.first < pair.second
            Answer.Two -> pair.second < pair.first
        }
        return if (smaller) copy(high = low + width * 0.65, asked = asked + 1) else copy(low = high - width * 0.65, asked = asked + 1)
    }

    companion object {
        const val QUESTIONS = 5
        const val REACH = 180.0

        /** What five answers leave open, to each side: [REACH] times 0.65 five times. */
        const val MARGIN = 21

        /** Starts somewhere around [measured], off by up to 120 ms, so the person cannot just agree with the machine. */
        fun around(measured: Double, random: Random = Random.Default): ProbeEarTest {
            val start = measured + random.nextDouble(-120.0, 120.0)
            return ProbeEarTest(start - REACH, start + REACH, List(QUESTIONS) { random.nextBoolean() })
        }
    }
}

/** What one take next to the microphone said: the count's lag and the lag every few seconds after it. */
data class ProbeTake(val count: ProbeLag, val after: List<ProbeLag>) {
    val heard: List<Double> get() = after.filter { it.heard }.map { it.ms }

    /** What is left out of place after taking the count's lag off. */
    val residual: Double? get() = ProbeMath.median(heard)?.takeIf { count.heard }?.let { it - count.ms }
}

/** One pair of headphones, tested. A step not done yet is null. */
data class ProbeRun(
    val headphones: String,
    val system: String = "",
    val first: ProbeTake? = null,
    val second: ProbeTake? = null,
    val worn: ProbeLag? = null,
    val room: Double? = null,
    val sung: List<ProbeLag> = emptyList(),
    val earStart: Double? = null,
    val ear: Double? = null,
    val inTime: Boolean? = null,
) {
    val tested: Boolean get() = first != null || worn != null || sung.isNotEmpty() || ear != null

    /** The lag everything else is compared with: the first take's count, or the second's. */
    val measured: Double? get() = listOfNotNull(first?.count, second?.count, worn).firstOrNull { it.heard }?.ms

    /** How far apart two layers recorded one after the other end up. */
    val between: Double? get() = first?.residual?.let { a -> second?.residual?.let { b -> abs(a - b) } }

    /** The same if the second had used the first one's lag, as a saved value would. */
    val betweenSaved: Double? get() {
        val a = first?.takeIf { it.count.heard } ?: return null
        val b = second?.let { ProbeMath.median(it.heard) } ?: return null
        return abs(b - a.count.ms - (a.residual ?: return null))
    }

    val lines: List<String> get() = buildList {
        add("Audífonos: $headphones")
        if (first != null) {
            add("1. Junto al micrófono: ${ProbeCopy.lag(first.count)}" + (second?.let { " y ${ProbeCopy.lag(it.count)}" } ?: ""))
            add("   Entre las dos capas: ${ProbeCopy.ms(between)}. Con el valor guardado: ${ProbeCopy.ms(betweenSaved)}")
            val moved = first.heard
            val range = if (moved.isEmpty()) "no se oyó" else "de ${ProbeCopy.n(moved.min())} a ${ProbeCopy.n(moved.max())} ms"
            add("   Durante un minuto: $range, oído ${moved.size} de ${first.after.size}")
        }
        if (worn != null) {
            val off = measured?.takeIf { worn.heard && first?.count?.heard == true }?.let { ", a ${ProbeCopy.ms(abs(worn.ms - it))} del paso 1" } ?: ""
            add("2. Puestos: ${ProbeCopy.lag(worn)}$off. Cuarto ${ProbeCopy.n(room ?: -120.0)} dB")
        }
        if (sung.isNotEmpty()) add("3. Cantadas: ${sung.joinToString(" y ") { ProbeCopy.lag(it) }}. " + when (inTime) { true -> "Suenan juntas"; false -> "Suenan corridas"; null -> "Sin contestar" })
        if (ear != null) {
            val off = measured?.let { ", a ${ProbeCopy.ms(abs(ear - it))} de lo medido (empezó a ${ProbeCopy.ms(earStart?.let { s -> abs(s - it) })})" } ?: ""
            add("4. De oído: ${ProbeCopy.n(ear)} ms (±${ProbeEarTest.MARGIN})$off")
        }
        if (system.isNotEmpty()) add("Teléfono: $system")
    }
}

object ProbeCopy {
    const val ENTRY = "Prueba de voces"
    const val ENTRY_SUBTITLE = "Solo la ves tú"

    fun n(value: Double): String = ((value * 10).roundToInt() / 10.0).toString()
    fun ms(value: Double?): String = if (value == null) "sin dato" else "${n(value)} ms"
    fun lag(lag: ProbeLag): String = if (lag.heard) "${n(lag.ms)} ms (${n(lag.quality)})" else "no se oyó (${n(lag.quality)})"

    /** What «Compartir» sends: one block per pair of headphones, [earlier] the ones from other days. */
    fun report(phone: String, earlier: List<String> = emptyList(), runs: List<ProbeRun>): String =
        (listOf("Prueba de voces, $phone") + earlier + runs.mapNotNull(::block)).joinToString("\n\n")

    /** One pair's lines, or nothing while none of its steps is done. */
    fun block(run: ProbeRun): String? = if (run.tested) run.lines.joinToString("\n") else null
}
