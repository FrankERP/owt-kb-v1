package com.owtbackstage.core

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * The app's one audio player, as on the iPhone's `MixPlayer.swift`: one rehearsal mix at a time, app-wide,
 * so a mix keeps sounding when its song's page closes, when another app comes forward and when the phone
 * locks. This is the decision half: what a tap does, which answer belongs to which mix, when a mix is over.
 * The sound itself is an [Engine] (Media3 on the phone, a fake in the tests), which reports back through
 * [EngineEvents].
 *
 * It never holds an address of its own: each play asks `resolve` (the server, with the person's session)
 * where that mix lives, so someone who left Alabanza stops being answered.
 */
class MixPlayer(
    private val scope: CoroutineScope,
    private val resolve: suspend (slug: String, mixKey: String) -> Source,
) {
    /** What is loaded: which mix of which song, and the words the lock screen shows. */
    data class Track(
        val slug: String,
        val mixKey: String,
        /** The song's title. */
        val title: String,
        /** «Banda completa», «Bajo»… */
        val label: String,
        val artist: String? = null,
        val cover: String? = null,
        /** The mix's waveform (bar heights, 0–100), for the full player; empty when it has none. */
        val bars: List<Int> = emptyList(),
    ) {
        /** The same mix of the same song, whatever words came with it. */
        fun isSameMix(other: Track?) = other != null && other.slug == slug && other.mixKey == mixKey
    }

    sealed interface Status {
        /** Asking for the address, or buffering. */
        data object Loading : Status
        data object Playing : Status
        data object Paused : Status
        /** Could not play; the words say why. */
        data class Failed(val message: String) : Status
    }

    /** `resolve`'s answer. An empty failure means the session ended: nothing to say here. */
    sealed interface Source {
        data class Url(val url: String) : Source
        data class Failed(val message: String) : Source
    }

    data class State(
        val track: Track? = null,
        val status: Status = Status.Paused,
        /** Seconds played and the mix's length (0 until the engine knows it). */
        val elapsed: Double = 0.0,
        val duration: Double = 0.0,
    ) {
        val progress: Double get() = if (duration > 0) (elapsed / duration).coerceIn(0.0, 1.0) else 0.0
        val isFailure: Boolean get() = status is Status.Failed
    }

    /** What makes the sound. Every call comes from the player; the engine answers through [events]. */
    interface Engine {
        fun load(url: String, track: Track)
        fun play()
        fun pause()
        fun seekTo(seconds: Double)
        /** Nothing loaded, nothing on the lock screen. */
        fun clear()
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** Set once the phone's engine exists; a drawing test has none and plays nothing. */
    var engine: Engine? = null

    /** Bumped on every start and stop: a late answer for an earlier mix is dropped. */
    private var generation = 0

    /**
     * True from the moment a mix's audio is handed to the engine until the next start or stop: what the
     * engine reports in between belongs to the loaded mix.
     */
    private var hasItem = false

    // What a tap does

    /** The row's one control: play this mix, or pause and resume it when it is the loaded one. */
    fun toggle(wanted: Track) {
        val now = _state.value
        if (!wanted.isSameMix(now.track)) {
            start(wanted)
            return
        }
        when (now.status) {
            Status.Playing -> pause()
            Status.Paused -> resume()
            // Still asking where the mix lives: the tap takes it back. Buffering mid-song on a weak
            // signal: the tap is a pause, and the place in the mix is kept.
            Status.Loading -> if (hasItem) pause() else stop()
            is Status.Failed -> start(wanted)
        }
    }

    fun pause() {
        engine?.pause()
    }

    fun resume() {
        if (_state.value.track == null || !hasItem) return
        engine?.play()
    }

    /** Moves the playhead to a fraction of the mix. */
    fun seekToFraction(fraction: Double) {
        val duration = _state.value.duration
        if (duration <= 0) return
        seekTo(fraction.coerceIn(0.0, 1.0) * duration)
    }

    fun seekTo(seconds: Double) {
        val now = _state.value
        if (!hasItem || now.duration <= 0 || !seconds.isFinite()) return
        val target = seconds.coerceIn(0.0, now.duration)
        _state.value = now.copy(elapsed = target)
        engine?.seekTo(target)
    }

    /** Ends the session: nothing loaded, nothing on the lock screen. */
    fun stop() {
        generation += 1
        hasItem = false
        engine?.clear()
        _state.value = State()
    }

    // Loading a mix

    private fun start(wanted: Track) {
        generation += 1
        val mine = generation
        hasItem = false
        engine?.clear()
        _state.value = State(track = wanted, status = Status.Loading)
        scope.launch {
            val source = try {
                resolve(wanted.slug, wanted.mixKey)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Source.Failed(COULD_NOT_PLAY)
            }
            if (mine != generation) return@launch
            when (source) {
                is Source.Url -> {
                    val engine = engine
                    if (engine == null) {
                        _state.value = _state.value.copy(status = Status.Failed(COULD_NOT_PLAY))
                    } else {
                        hasItem = true
                        engine.load(source.url, wanted)
                    }
                }
                is Source.Failed ->
                    if (source.message.isEmpty()) stop() else _state.value = _state.value.copy(status = Status.Failed(source.message))
            }
        }
    }

    // What the engine reports. Each call is about the mix that is loaded now; one that arrives after a
    // stop or a new start is dropped.

    val events: EngineEvents = object : EngineEvents {
        override fun playing() = statusFromEngine(Status.Playing)
        override fun paused() = statusFromEngine(Status.Paused)
        override fun buffering() = statusFromEngine(Status.Loading)

        override fun length(seconds: Double) {
            if (!hasItem || !seconds.isFinite() || seconds <= 0) return
            _state.value = _state.value.copy(duration = seconds)
        }

        override fun position(seconds: Double) {
            val now = _state.value
            if (now.track == null || !hasItem || !seconds.isFinite() || seconds < 0 || now.isFailure) return
            _state.value = now.copy(elapsed = if (now.duration > 0) minOf(seconds, now.duration) else seconds)
        }

        /** The mix ran out: back to its start, paused, still loaded. */
        override fun ended() {
            if (!hasItem) return
            engine?.pause()
            engine?.seekTo(0.0)
            _state.value = _state.value.copy(elapsed = 0.0, status = Status.Paused)
        }

        override fun failed() {
            if (!hasItem) return
            engine?.pause()
            _state.value = _state.value.copy(status = Status.Failed(CHECK_CONNECTION))
        }
    }

    private fun statusFromEngine(status: Status) {
        val now = _state.value
        if (now.track == null || !hasItem || now.isFailure) return
        if (now.status != status) _state.value = now.copy(status = status)
    }

    interface EngineEvents {
        fun playing()
        fun paused()
        fun buffering()
        fun length(seconds: Double)
        fun position(seconds: Double)
        fun ended()
        fun failed()
    }

    companion object {
        const val COULD_NOT_PLAY = "No se pudo reproducir esta mezcla."
        const val CHECK_CONNECTION = "No se pudo reproducir esta mezcla. Revisa tu conexión."

        /** Only Sanity's CDN over https is ever played: anything else the server might answer is refused. */
        fun playable(address: String): Boolean {
            val uri = runCatching { java.net.URI(address) }.getOrNull() ?: return false
            return uri.scheme == "https" && uri.host == "cdn.sanity.io" && uri.userInfo == null && (uri.port == -1 || uri.port == 443)
        }

        /**
         * Where a mix's audio lives, asked for every time one is played: the server answers only someone
         * who is in Alabanza right now.
         */
        fun live(api: ApiClient, app: AppController): suspend (String, String) -> Source = { slug, key ->
            try {
                val url = api.mixAudio(slug, key).url
                if (playable(url)) Source.Url(url) else Source.Failed(UNAVAILABLE)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: ApiException.NotFound) {
                Source.Failed(GONE)
            } catch (e: ApiException.Forbidden) {
                Source.Failed(NOT_IN_WORSHIP)
            } catch (e: Exception) {
                if (app.endIfSessionGone(e)) Source.Failed("") else Source.Failed(AppController.message(AppController.sessionError(e)))
            }
        }

        const val UNAVAILABLE = "Esta mezcla no está disponible."
        const val GONE = "Esta mezcla ya no está disponible."
        const val NOT_IN_WORSHIP = "Las mezclas de ensayo son para el equipo de Alabanza."

        /** A player frozen in a state, for a drawing test. It plays nothing. */
        fun fixture(scope: CoroutineScope, state: State): MixPlayer =
            MixPlayer(scope) { _, _ -> Source.Failed(COULD_NOT_PLAY) }.also { it._state.value = state }
    }
}
