package com.owtbackstage.core

import kotlinx.serialization.Serializable

// «Ensayar el setlist», the web's `PracticePlaylistButton` and the iPhone's Rehearsal.swift: a service's rehearsal mixes
// one after another, or its videos as a YouTube list. The server picks each song's mix (`app/utils/appRehearsal.ts`), so
// the web and both apps can never choose differently. `native/contract/rehearsal.json` holds an answer.

/** `GET /api/app/v1/services/[roleId]/rehearsal?date=`. */
@Serializable
data class RehearsalResponse(val rehearsal: Rehearsal)

@Serializable
data class Rehearsal(
    /** How many songs the set has. */
    val songs: Int,
    /** The whole band's mix of each song. */
    val full: RehearsalRun,
    /** The person's own instrument that day, louder than the band; null when they play none that has mixes. */
    val mine: RehearsalRun? = null,
    /** On YouTube: the videos with the words, and the musical references. */
    val letras: RehearsalList? = null,
    val musica: RehearsalList? = null,
)

@Serializable
data class RehearsalRun(
    val tracks: List<RehearsalTrack>,
    /** The songs with no mix, by title. */
    val skipped: List<String> = emptyList(),
    /** «Guitarra eléctrica», for the person's own. */
    val label: String? = null,
)

@Serializable
data class RehearsalTrack(
    val slug: String,
    /** Names the mix to the audio door. Never an address. */
    val key: String,
    val title: String,
    val label: String,
    val artist: String? = null,
    val cover: String? = null,
    val tone: String? = null,
    /** The service's key, only when it has no mix and [tone] stands in. */
    val wanted: String? = null,
    val bars: List<Int> = emptyList(),
) {
    fun mix() = MixPlayer.Track(slug, key, title, label, artist, cover, bars, tone)
}

@Serializable
data class RehearsalList(val url: String, val count: Int)

sealed interface RehearsalLoad {
    data object Loading : RehearsalLoad
    data class Loaded(val rehearsal: Rehearsal) : RehearsalLoad
    data class Failed(val message: String) : RehearsalLoad

    companion object {
        /** One read, asked for when the sheet opens. Null when the session ended: the sign-in says so. */
        suspend fun read(api: ApiClient, app: AppController, service: AppService): RehearsalLoad? = try {
            Loaded(api.rehearsal(service.id, service.date))
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: ApiException.NotFound) {
            Failed(RehearsalCopy.GONE)
        } catch (e: ApiException.Forbidden) {
            Failed(MixPlayer.NOT_IN_WORSHIP)
        } catch (e: Exception) {
            if (app.endIfSessionGone(e)) null else Failed(AppController.message(AppController.sessionError(e)))
        }
    }
}

/** Every word of the sheet and of the run, the same on the iPhone (`RehearsalCopy`). */
object RehearsalCopy {
    const val TITLE = "Ensayar el setlist"
    const val PLAY = "Escuchar de corrido"
    const val YOUTUBE = "Abrir como lista en YouTube"
    const val FULL = "Banda completa"
    const val LETRAS = "Video con letra"
    const val MUSICA = "Referencia"
    const val NO_MIXES = "Ninguna canción de este setlist tiene mezcla."
    const val NO_VIDEOS = "Ninguna canción de este setlist tiene video."
    const val GONE = "Este servicio ya no está publicado."
    const val MISSED = "No se pudo reproducir"
    const val NO_YOUTUBE = "No se pudo abrir YouTube."

    /** «6 canciones», or «5 de 6 canciones» when some have none. */
    fun count(have: Int, all: Int): String = when {
        have < all -> "$have de $all canciones"
        all == 1 -> "1 canción"
        else -> "$all canciones"
    }

    fun full(run: RehearsalRun, songs: Int) = count(run.tracks.size, songs)

    const val MINE = "Tu instrumento al frente"

    /** «Sin mezcla, se salta: Alba». */
    fun skipped(titles: List<String>): String? = when (titles.size) {
        0 -> null
        1 -> "Sin mezcla, se salta: ${titles[0]}."
        else -> "Sin mezcla, se saltan: ${joinNames(titles)}."
    }

    /** The songs that sound in another key: nobody should find out with the guitar in hand. */
    fun otherKeys(run: RehearsalRun): String? {
        val away = run.tracks.filter { it.wanted != null && it.tone != null }
        if (away.isEmpty()) return null
        return "En otro tono: " + joinNames(away.map { "${it.title} (${Transpose.shown(it.tone!!)} en vez de ${Transpose.shown(it.wanted!!)})" }) + "."
    }

    /** Under the title in the bar: «2 de 6 · Banda completa». */
    fun caption(state: MixPlayer.State): String {
        val track = state.track ?: return ""
        return listOfNotNull(state.run?.place, track.label).joinToString(" · ")
    }

    /** In the full player: a mix on its own also says whose song it is; in a run the place takes that room. */
    fun fullCaption(state: MixPlayer.State): String =
        listOfNotNull(caption(state), state.track?.artist?.takeIf { state.run == null }).joinToString(" · ")
}
