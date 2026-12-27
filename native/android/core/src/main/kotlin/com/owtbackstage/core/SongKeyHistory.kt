package com.owtbackstage.core

import kotlinx.serialization.Serializable

// «Ver tonos» in a lead's proposal (Frank, 2026-12-27): the keys a song was played in with how many times each, and
// when the leads of this service led it, in which key and with whom. The server counts (`app/utils/songKeyHistory.ts`,
// `GET /api/app/v1/songs/key-history`), so the web and both apps can never count differently. The words are that
// file's `songKeyHistoryCopy`, checked against `native/contract/song-key-history.json`.

@Serializable
data class SongKeyHistory(
    val slug: String? = null,
    val total: Int,
    /** Plays with no key stored. */
    val unkeyed: Int,
    /** Plays that say who led: only services since April 2026 do. */
    val known: Int,
    /** Most played first. */
    val keys: List<Key>,
    val mine: Led,
    val partners: List<Partner>,
    val apart: Apart? = null,
) {
    /** [run]: how many of the latest plays in a row were in it; 0 when it is not the latest key, or the only one. */
    @Serializable
    data class Key(val key: String, val count: Int, val run: Int)

    /** One day someone led it. [key] is null when that setlist kept none; [date] is a calendar day, `YYYY-MM-DD`. */
    @Serializable
    data class Play(val key: String? = null, val date: String, val with: List<String> = emptyList())

    /** The newest [plays], and how many older ones are only counted. */
    @Serializable
    data class Led(val plays: List<Play>, val more: Int)

    /** Whoever leads this service with the reader and has led the song. */
    @Serializable
    data class Partner(val name: String, val plays: List<Play>, val more: Int) {
        val led: Led get() = Led(plays, more)
    }

    /** The last time each of them led it was in a different key. */
    @Serializable
    data class Apart(val mine: String, val name: String, val theirs: String)
}

/** The web's `songKeyHistoryCopy`, word for word. */
object SongKeyHistoryCopy {
    const val NEVER = "Aún no se toca aquí"
    const val BUTTON = "Ver tonos"
    const val DONE = "Listo"
    const val PLAYS = "Ver las últimas veces tocada"
    /** «Tú» apart: it wears its green. */
    const val MINE = "Cuando dirigiste"
    const val YOU = "tú"
    const val PICK = "Pone este tono"
    const val NO_PLAYS = "No hay más que mostrar de esta canción."
    const val PLAYS_FAILED = "No se pudo abrir la canción."

    fun times(n: Int): String = if (n == 1) "1 vez" else "$n veces"

    fun title(h: SongKeyHistory): String = "Se ha tocado ${times(h.total)}"

    fun partner(name: String): String = "$name, que dirige contigo"

    /** Around the two keys, which wear the key's rose. */
    fun apart(name: String): List<String> = listOf("La última vez tú la dirigiste en ", " y $name en ", ".")

    /** Beside a key's count: the latest run says more than the original, which the head already names. */
    fun tag(run: Int, original: Boolean): String? = if (run > 1) "las últimas $run" else if (original) "original" else null

    fun unkeyed(h: SongKeyHistory): String? = when (h.unkeyed) {
        0 -> null
        1 -> "1 vez no tiene tono guardado."
        else -> "${h.unkeyed} veces no tienen tono guardado."
    }

    /** «15 nov 2026, con Ximena». */
    fun play(p: SongKeyHistory.Play): String {
        val (_, day, month) = ServiceDay.leaf(p.date)
        val on = if (day.isEmpty()) p.date else "$day $month ${p.date.take(4)}"
        return if (p.with.isEmpty()) on else "$on, con ${joinNames(p.with)}"
    }

    fun more(n: Int): String? = if (n > 0) "y ${times(n)} más" else null

    /** Under «Cuando dirigiste tú» when no play lists the reader: as far as we know, never «nunca». */
    fun notMine(h: SongKeyHistory): String {
        if (h.known == 0) return "No sabemos quién la dirigió: eso se guarda desde abril de 2026."
        val seen = if (h.known == 1) "No apareces en la vez que sabemos quién dirigió." else "No apareces en las ${h.known} veces que sabemos quién dirigió."
        val rest = h.total - h.known
        if (rest == 0) return seen
        return "$seen ${if (rest == 1) "De la otra" else "De las otras $rest"} no hay dato."
    }

    /** Where the leaders' data ends; null when it covers every play, or none ([notMine] says that one). */
    fun foot(h: SongKeyHistory): String? =
        if (h.known == 0 || h.known == h.total) null else "Quién dirigió se guarda desde abril de 2026: lo sabemos en ${h.known} de las ${h.total} veces."
}
