package com.owtbackstage.core

/**
 * A short line just over the bar at the bottom, and what it means. The tone is always named by whoever says it: a line with
 * no tone looked the same whether something was saved or lost.
 */
data class AppToast(val text: String, val tone: Tone) {
    enum class Tone {
        /** What the person asked for is done, and the server said so. */
        Good,
        /** Nothing went wrong and nothing was achieved: it was already so, or part of it is still unknown. */
        Info,
        /** It did not happen, or something was lost. */
        Bad,
    }

    companion object {
        /** How long it stays, the same on the three apps; one with something to press stays longer. */
        const val MILLIS = 4_000L
        const val ACTION_MILLIS = 6_000L

        fun good(text: String) = AppToast(text, Tone.Good)
        fun info(text: String) = AppToast(text, Tone.Info)
        fun bad(text: String) = AppToast(text, Tone.Bad)
    }
}
