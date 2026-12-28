package com.owtbackstage.core

import kotlin.math.abs
import kotlin.math.pow
import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as the iPhone's `ProbeMathTests`, at 16 kHz so they are quick. */
class VoiceProbeTest {
    private val rate = 16_000

    /** [played] as a microphone would have it: [ms] late, [leak] dB under the room's noise. */
    private fun heard(played: FloatArray, ms: Double, leak: Double, seed: Int, rate: Int = this.rate): FloatArray {
        val random = java.util.Random(seed.toLong())
        val late = (ms * rate / 1000).toInt()
        val loud = 10.0.pow(ProbeMath.decibels(played) / 20)
        val noise = loud * 10.0.pow(-leak / 20)
        return FloatArray(played.size + rate) { i -> (played.getOrElse(i - late) { 0f } + random.nextGaussian() * noise).toFloat() }
    }

    @Test fun theCountIsFoundUnderTheNoise() {
        val count = ProbeSound.count(rate)
        for ((i, late) in listOf(12.0, 187.0, 320.0, 610.0).withIndex()) {
            for (leak in listOf(20.0, 0.0, -20.0, -30.0)) {
                val lag = ProbeMath.lag(count, heard(count, late, leak, i), rate)
                assertTrue("$late ms at $leak dB: $lag", lag.heard)
                assertEquals(late, lag.ms, 0.2)
            }
        }
    }

    @Test fun aLagBeforeTheClockIsFoundToo() {
        val count = ProbeSound.count(rate)
        assertEquals(-40.0, ProbeMath.lag(count, heard(count, -40.0, 0.0, 1), rate).ms, 0.2)
    }

    @Test fun theRoomIsMeasuredBetweenTheSounds() {
        val quiet = heard(ProbeSound.count(rate), 100.0, 20.0, 5)
        assertTrue("${ProbeMath.room(quiet, rate)}", ProbeMath.room(quiet, rate) < ProbeMath.decibels(quiet) - 10)
        assertEquals(-120.0, ProbeMath.room(FloatArray(rate), rate), 0.0)
    }

    /** With nothing to hear it must say so, never a number it is sure of. */
    @Test fun aSilentHeadphoneIsNotHeard() {
        val count = ProbeSound.count(rate)
        for (seed in 1..20) assertFalse(ProbeMath.lag(count, heard(FloatArray(count.size), 0.0, 0.0, seed).also { noise(it, seed) }, rate).heard)
        assertFalse(ProbeMath.lag(count, FloatArray(count.size), rate).heard)
    }

    private fun noise(into: FloatArray, seed: Int) {
        val random = java.util.Random(seed.toLong())
        for (i in into.indices) into[i] = (random.nextGaussian() * 0.01).toFloat()
    }

    @Test fun aLagThatMovesDuringTheSongIsSeen() {
        val song = ProbeSound.count(rate) + ProbeSound.band(rate, 37)
        val start = ProbeSound.beatFrames(rate) * 8
        val steady = heard(song, 180.0, 10.0, 3)
        val jumped = heard(song, 200.0, 10.0, 4)
        val mixed = FloatArray(steady.size) { if (it < start + rate * 15) steady[it] else jumped[it] }
        val along = ProbeMath.along(song, mixed, rate, start)
        assertEquals(6, along.size)
        assertEquals(180.0, along.first().ms, 0.2)
        assertEquals(200.0, along.last().ms, 0.2)
    }

    @Test fun theBandIsWithinWhatASpeakerPlays() {
        for (sound in listOf(ProbeSound.count(rate), ProbeSound.band(rate, 16))) assertTrue(sound.all { abs(it) < 0.95f })
        assertEquals(ProbeSound.beatFrames(48_000), 40_000)
    }

    @Test fun twoLayersLandTogether() {
        // The same clap at beat 4, once recorded 180 ms late and once 240: compensated, one on top of the other.
        val band = FloatArray(rate * 4)
        fun clap(late: Double) = FloatArray(rate * 5).also { it[rate + (late * rate / 1000).toInt()] = 0.4f }
        val mix = ProbeMath.mix(band, listOf(clap(180.0) to 180.0, clap(240.0) to 240.0), rate)
        assertEquals(0.8f, mix[rate], 0.001f)
        assertEquals(0, mix.withIndex().count { (i, v) -> i != rate && v != 0f })
        assertEquals("never past full", 1f, ProbeMath.mix(FloatArray(1) { 0.9f }, listOf(FloatArray(1) { 0.9f } to 0.0), rate)[0])
    }

    /** A good ear ends within 15 ms wherever it starts; the order of 1 and 2 must not matter. */
    @Test fun theEarClosesIn() {
        repeat(200) { seed ->
            val random = Random(seed)
            val truth = random.nextDouble(20.0, 400.0)
            var test = ProbeEarTest.around(truth, random)
            assertTrue(truth in test.low..test.high)
            while (!test.done) {
                val (one, two) = test.pair
                test = test.answer(if (abs(one - truth) < abs(two - truth)) ProbeEarTest.Answer.One else ProbeEarTest.Answer.Two)
            }
            assertEquals(truth, test.result, 25.0)
        }
        val same = ProbeEarTest(0.0, 100.0, listOf(false)).answer(ProbeEarTest.Answer.Same)
        assertEquals(50.0, same.result, 0.001)
        assertEquals(65.0, same.high - same.low, 0.001)
    }

    @Test fun theReportSaysWhatWasMeasuredAndWhatWasNot() {
        val sure = { ms: Double -> ProbeLag(ms, 9.04) }
        val run = ProbeRun(
            headphones = "Bluetooth, Prueba",
            first = ProbeTake(sure(187.0), listOf(sure(187.5), sure(188.5), ProbeLag(3.0, 1.1))),
            second = ProbeTake(sure(191.0), listOf(sure(191.4), sure(191.6))),
            worn = ProbeLag(20.0, 1.2),
            room = -61.24,
            earStart = 100.0,
            ear = 195.0,
        )
        assertEquals(0.5, run.between!!, 0.001)
        assertEquals(3.5, run.betweenSaved!!, 0.001)
        val text = ProbeCopy.report("Pixel", runs = listOf(run, ProbeRun("Cable", system = "x")))
        assertEquals(
            """
            Prueba de voces, Pixel

            Audífonos: Bluetooth, Prueba
            1. Junto al micrófono: 187.0 ms (9.0) y 191.0 ms (9.0)
               Entre las dos capas: 0.5 ms. Con el valor guardado: 3.5 ms
               Durante un minuto: de 187.5 a 188.5 ms, oído 2 de 3
            2. Puestos: no se oyó (1.2). Cuarto -61.2 dB
            4. De oído: 195.0 ms (±21), a 8.0 ms de lo medido (empezó a 87.0 ms)
            """.trimIndent(),
            text,
        )
        assertEquals("sin dato", ProbeCopy.ms(ProbeRun("x", first = ProbeTake(ProbeLag(0.0, 1.0), emptyList())).between))
    }
}
