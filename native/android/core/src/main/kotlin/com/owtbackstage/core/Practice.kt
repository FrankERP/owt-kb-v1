package com.owtbackstage.core

import kotlin.math.PI
import kotlin.math.floor
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlin.math.sin

// Practising alone (the web's app/utils/practice.ts and components/song/metronome.ts): the words' own speed and the
// metronome's click. The same numbers on the three apps.

object Practice {
    private const val DEFAULT_BPM = 80
    private const val BEATS_PER_LINE = 8
    private const val AUTOSCROLL_MIN = 8f
    private const val AUTOSCROLL_MAX = 160f

    /** The autoscroll's speeds, as multiples of the song's own tempo. */
    val autoscrollRates = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f)

    fun tempo(bpm: Int?): Int = bpm?.takeIf { it > 0 } ?: DEFAULT_BPM

    /** Beats in one bar: the numerator of «6/8». Anything unreadable is four. */
    fun beatsPerBar(timeSig: String?): Int = timeSig.orEmpty().substringBefore('/').trim().toIntOrNull()?.takeIf { it > 0 } ?: 4

    /** How fast the words move, in dp a second, for a section [height] dp tall with [lines] lines at [bpm]. */
    fun autoscrollSpeed(height: Float, lines: Int, bpm: Int?): Float {
        val seconds = lines * BEATS_PER_LINE * 60f / tempo(bpm)
        val speed = if (seconds > 0) height / seconds else 0f
        return speed.coerceIn(AUTOSCROLL_MIN, AUTOSCROLL_MAX)
    }

    /** One step faster (+1) or slower (-1); null at the end of the scale. */
    fun stepAutoscroll(rate: Float, by: Int): Float? = autoscrollRates.getOrNull(autoscrollRates.indexOf(rate) + by)

    /** The lines a lyric or a chart paints: not the blank ones, not the headings. */
    fun countLines(text: String): Int = text.split("\n").count { it.isNotBlank() && !it.startsWith("# ") }

    /** «0.75×», «1×». */
    fun rateLabel(rate: Float): String = "${rate.toString().removeSuffix(".0")}×"
}

/**
 * The metronome's sound, written sample by sample: beat n starts on the sample its time falls on, counted from the
 * first one, so nothing adds up and a tempo that is not a whole number of samples still never drifts. The phone plays
 * it as one stream (`MetronomeSound`), and the stream's own clock says which beat is being heard.
 */
class ClickTrack(bpm: Int, beatsPerBar: Int, private val sampleRate: Int) {
    private val beatFrames = sampleRate * 60.0 / Practice.tempo(bpm)
    private val bar = beatsPerBar.coerceAtLeast(1)
    private val accent = click(ACCENT_HZ)
    private val plain = click(BEAT_HZ)

    /** The sample beat [n] starts on. */
    fun start(n: Long): Long = (n * beatFrames).roundToLong()

    /** Beats since the first one at sample [frame]: 2.5 is halfway through the third. */
    fun beats(frame: Long): Double = frame / beatFrames

    /** Fills [out] with the sound from sample [from] on. */
    fun fill(out: ShortArray, from: Long) {
        out.fill(0)
        val end = from + out.size
        // One beat early: a click that began before this block may still be ringing in it.
        var beat = (floor(from / beatFrames).toLong() - 1).coerceAtLeast(0)
        while (start(beat) < end) {
            val sound = if (beat % bar == 0L) accent else plain
            val at = start(beat) - from
            for (i in sound.indices) {
                val index = at + i
                if (index in out.indices) out[index.toInt()] = sound[i]
            }
            beat += 1
        }
    }

    /** A short sine that dies away: a tick with no edge on it, under a band rehearsing. */
    private fun click(hz: Double) = ShortArray((sampleRate * CLICK_SECONDS).toInt()) { i ->
        val level = LEVEL * (SILENCE / LEVEL).pow(i / (sampleRate * CLICK_SECONDS))
        (sin(2 * PI * hz * i / sampleRate) * level * Short.MAX_VALUE).toInt().toShort()
    }

    private companion object {
        /** Beat 1 of the bar sounds higher. */
        const val ACCENT_HZ = 1000.0
        const val BEAT_HZ = 800.0
        const val CLICK_SECONDS = 0.03
        const val LEVEL = 0.5
        const val SILENCE = 0.0001
    }
}
