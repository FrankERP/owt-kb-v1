package com.owtbackstage.core

import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.text.Normalizer

// «Canciones» (N-S1, spec docs/superpowers/specs/2026-12-10-native-songs-design.md), as the iPhone's API/SongEdit.swift
// plus the logic of Views/SongEditViews.swift (`SongEditorSheet`'s load, save, rebase and delete, the text bar): create,
// edit and delete songs from the Biblioteca through the doors under /api/app/v1/admin/songs, which call the web's one
// song writer. The reads, the form, the ops it sends (one whole value per field the person changed, D3), the three-way
// rebase (D4) and the client checks (A3) are pure so the tests pin them.

// MARK: Reads (D7)

/** `GET /api/app/v1/admin/songs/{songId}`. */
@Serializable
data class SongEditorRead(
    val song: Song,
    val studioDraft: Boolean = false,
    val canDelete: Boolean = false,
    val rehearsal: Boolean = false,
    /** How many services or proposals use it (A1): above 0 the delete is refused, so it is not offered. */
    val usedBy: Int = 0,
) {
    @Serializable
    data class Artist(val id: String, val name: String)

    @Serializable
    data class Chart(val chartKey: String? = null, val key: String = "", val content: String = "")

    @Serializable
    data class Link(val label: String = "", val url: String = "")

    @Serializable
    data class Tutorial(val title: String = "", val url: String = "")

    @Serializable
    data class Song(
        val id: String,
        val rev: String,
        val slug: String = "",
        val title: String = "",
        val artists: List<Artist> = emptyList(),
        /** The old free-text artist, shown as a hint when the song names no author. */
        val legacyArtist: String = "",
        val key: String = "",
        val bpm: String = "",
        val timeSig: String = "",
        val lyrics: String = "",
        /** False when the lyric has formatting only Studio edits: shown, never sent (absent = never sent). */
        val lyricsEditable: Boolean = false,
        val charts: List<Chart> = emptyList(),
        val links: List<Link> = emptyList(),
        val tutorials: List<Tutorial> = emptyList(),
        val musicalReferenceUrl: String = "",
        val lyricsVideoUrl: String = "",
        val tagIds: List<String> = emptyList(),
    )
}

/** `GET /api/app/v1/admin/songs/catalog`. */
@Serializable
data class SongCatalogRead(
    val tags: List<Tag> = emptyList(),
    val authors: List<Author> = emptyList(),
    val withoutLyrics: List<String> = emptyList(),
) {
    @Serializable
    data class Tag(val id: String, val name: String, val slug: String = "")

    @Serializable
    data class Author(val id: String, val name: String)
}

/** `POST /api/app/v1/admin/songs/tags`. */
@Serializable
data class SongTagAnswer(val tag: SongCatalogRead.Tag)

// MARK: The wire (D3)

/** One op per field the person changed, each a whole value. */
sealed interface SongEditOp {
    data class ChartRow(val chartKey: String?, val key: String, val content: String)

    sealed interface ArtistItem {
        data class Id(val id: String) : ArtistItem
        data class Name(val name: String) : ArtistItem
    }

    data class LinkRow(val label: String, val url: String)
    data class TutorialRow(val title: String, val url: String)

    data class Set(val field: String, val value: String) : SongEditOp
    data class LyricsAll(val text: String) : SongEditOp
    data class Charts(val list: List<ChartRow>) : SongEditOp
    data class Artists(val list: List<ArtistItem>) : SongEditOp
    data class Tags(val ids: List<String>) : SongEditOp
    data class Links(val rows: List<LinkRow>) : SongEditOp
    data class Tutorials(val rows: List<TutorialRow>) : SongEditOp

    /** The op as the door reads it; a new chart's `chartKey` is left out, never `null`. */
    fun json(): JsonObject = when (this) {
        is Set -> obj("op" to str("set"), "field" to str(field), "value" to str(value))
        is LyricsAll -> obj("op" to str("lyricsAll"), "text" to str(text))
        is Charts -> obj(
            "op" to str("charts"),
            "list" to JsonArray(
                list.map { row ->
                    JsonObject(
                        buildMap {
                            row.chartKey?.let { put("chartKey", str(it)) }
                            put("key", str(row.key))
                            put("content", str(row.content))
                        },
                    )
                },
            ),
        )
        is Artists -> obj(
            "op" to str("artists"),
            "list" to JsonArray(
                list.map { item ->
                    when (item) {
                        is ArtistItem.Id -> obj("id" to str(item.id))
                        is ArtistItem.Name -> obj("name" to str(item.name))
                    }
                },
            ),
        )
        is Tags -> obj("op" to str("tags"), "ids" to JsonArray(ids.map(::str)))
        is Links -> obj("op" to str("links"), "rows" to JsonArray(rows.map { obj("label" to str(it.label), "url" to str(it.url)) }))
        is Tutorials -> obj("op" to str("tutorials"), "rows" to JsonArray(rows.map { obj("title" to str(it.title), "url" to str(it.url)) }))
    }

    private companion object {
        fun str(value: String): JsonPrimitive = JsonPrimitive(value)
        fun obj(vararg pairs: Pair<String, JsonElement>): JsonObject = JsonObject(linkedMapOf(*pairs))
    }
}

data class SongPatchBody(val rev: String, val edits: List<SongEditOp>) {
    fun encoded(): ByteArray =
        JsonObject(linkedMapOf("rev" to JsonPrimitive(rev), "edits" to JsonArray(edits.map { it.json() }))).toString().encodeToByteArray()
}

data class SongCreateBody(val createKey: String, val edits: List<SongEditOp>) {
    fun encoded(): ByteArray =
        JsonObject(linkedMapOf("createKey" to JsonPrimitive(createKey), "edits" to JsonArray(edits.map { it.json() }))).toString().encodeToByteArray()
}

/** What a write answered, in the terms the editor decides on. */
sealed interface SongWriteOutcome {
    data class Saved(val songId: String, val slug: String) : SongWriteOutcome
    /** Nothing would change: a success (D4). */
    data class Unchanged(val songId: String, val slug: String) : SongWriteOutcome
    data class Created(val songId: String, val slug: String) : SongWriteOutcome
    /** The form's key had already made this song (a retry after a lost answer). */
    data class Already(val songId: String, val slug: String) : SongWriteOutcome
    data object Deleted : SongWriteOutcome
    /** Someone else changed it since the editor read it: re-read and rebase. */
    data object Stale : SongWriteOutcome
    /** A tag or artist the form names is gone: re-read the catalog and rebase. */
    data class CatalogChanged(val message: String) : SongWriteOutcome
    data class InUse(val message: String) : SongWriteOutcome
    /** The server's own sentence (a bad key, a taken slug, …). */
    data class Refused(val message: String) : SongWriteOutcome
    data object Missing : SongWriteOutcome
    data object Forbidden : SongWriteOutcome
    /** It may have landed: only a read settles it. */
    data object Unknown : SongWriteOutcome

    companion object {
        fun from(status: Int, body: ByteArray): SongWriteOutcome {
            val answer = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
            fun text(key: String): String? = (answer?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            fun flag(key: String): Boolean? = (answer?.get(key) as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
            val message = text("message") ?: SongEditCopy.FAILED
            return when (status) {
                200, 201 -> {
                    if (answer == null) return Unknown
                    val id = text("songId")
                    if (flag("ok") == true && id == null) return Deleted
                    if (id == null) return Unknown
                    val slug = text("slug").orEmpty()
                    when {
                        flag("unchanged") == true -> Unchanged(id, slug)
                        flag("created") == true -> Created(id, slug)
                        flag("created") == false -> Already(id, slug)
                        else -> Saved(id, slug)
                    }
                }
                400, 413 -> if (text("error") == "catalog_changed") CatalogChanged(message) else Refused(message)
                403 -> Forbidden
                404 -> Missing
                409 -> when (text("error")) {
                    "stale_revision" -> Stale
                    "in_use" -> InUse(message)
                    else -> Refused(message)
                }
                else -> Unknown
            }
        }
    }
}

sealed interface SongTagOutcome {
    data class Created(val tag: SongCatalogRead.Tag) : SongTagOutcome
    data class Refused(val message: String) : SongTagOutcome
    data object Unknown : SongTagOutcome

    companion object {
        fun from(status: Int, body: ByteArray): SongTagOutcome = when (status) {
            200, 201 -> runCatching { BackstageJson.decodeFromString(SongTagAnswer.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Created(it.tag) } ?: Unknown
            400, 409 -> {
                val o = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
                Refused((o?.get("message") as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull ?: SongEditCopy.FAILED)
            }
            else -> Unknown
        }
    }
}

// MARK: The form

/** The twelve fields an edit can change, in the editor's order. */
enum class SongField(val label: String) {
    Title("Título"),
    Artists("Artistas"),
    Key("Tono"),
    Bpm("BPM"),
    TimeSig("Compás"),
    Lyrics("Letra"),
    Charts("Acordes"),
    Tutorials("Tutoriales"),
    Links("Links de referencia"),
    MusicalReferenceUrl("Referencia musical"),
    LyricsVideoUrl("Video con letra"),
    Tags("Etiquetas"),
}

/** An artist in the form: one of the catalogue's, or a name to create with the song. */
sealed interface SongArtistChoice {
    val name: String

    data class Existing(val id: String, override val name: String) : SongArtistChoice
    data class New(override val name: String) : SongArtistChoice
}

data class SongChartRow(
    /** The stored chart this row edits; null = a new one. */
    val chartKey: String?,
    val key: String,
    val content: String,
    val id: String = java.util.UUID.randomUUID().toString(),
)

/** A link (label + URL) or a tutorial (title + URL). */
data class SongEditLinkRow(val label: String, val url: String, val id: String = java.util.UUID.randomUUID().toString())

data class SongForm(
    val title: String = "",
    val artists: List<SongArtistChoice> = emptyList(),
    val key: String = "",
    val bpm: String = "",
    val timeSig: String = "",
    val lyrics: String = "",
    val charts: List<SongChartRow> = emptyList(),
    val tutorials: List<SongEditLinkRow> = emptyList(),
    val links: List<SongEditLinkRow> = emptyList(),
    val musicalReferenceUrl: String = "",
    val lyricsVideoUrl: String = "",
    val tagIds: List<String> = emptyList(),
) {
    /** The op that would send this field's whole value. */
    fun op(field: SongField): SongEditOp = when (field) {
        SongField.Title -> SongEditOp.Set("title", line(title))
        SongField.Key -> SongEditOp.Set("key", line(key))
        SongField.Bpm -> SongEditOp.Set("bpm", bpmText(bpm))
        SongField.TimeSig -> SongEditOp.Set("timeSig", line(timeSig))
        SongField.MusicalReferenceUrl -> SongEditOp.Set("musicalReferenceUrl", line(musicalReferenceUrl))
        SongField.LyricsVideoUrl -> SongEditOp.Set("lyricsVideoUrl", line(lyricsVideoUrl))
        SongField.Lyrics -> {
            // Whitespace only is no lyric, so the song still counts as «sin letra».
            val t = text(lyrics)
            SongEditOp.LyricsAll(if (t.trim().isEmpty()) "" else t)
        }
        SongField.Charts -> SongEditOp.Charts(charts.map { SongEditOp.ChartRow(it.chartKey, line(it.key), text(it.content)) })
        SongField.Artists -> SongEditOp.Artists(
            artists.map { choice ->
                when (choice) {
                    is SongArtistChoice.Existing -> SongEditOp.ArtistItem.Id(choice.id)
                    is SongArtistChoice.New -> SongEditOp.ArtistItem.Name(line(choice.name))
                }
            },
        )
        SongField.Tags -> SongEditOp.Tags(tagIds)
        SongField.Links -> SongEditOp.Links(links.filterNot(::blank).map { SongEditOp.LinkRow(line(it.label), line(it.url)) })
        SongField.Tutorials -> SongEditOp.Tutorials(tutorials.filterNot(::blank).map { SongEditOp.TutorialRow(line(it.label), line(it.url)) })
    }

    /**
     * Whether two forms hold the same value for a field, as the server would store it: trimmed, blank rows dropped, bpm
     * as a number («72.50» is «72.5»).
     */
    fun same(field: SongField, other: SongForm): Boolean {
        if (field == SongField.Bpm) {
            val a = bpmText(bpm)
            val b = bpmText(other.bpm)
            if (a == b) return true
            val x = a.toDoubleOrNull()
            val y = b.toDoubleOrNull()
            return x != null && y != null && x == y
        }
        return op(field) == other.op(field)
    }

    /** This form with one field's value copied from another. */
    fun take(field: SongField, other: SongForm): SongForm = when (field) {
        SongField.Title -> copy(title = other.title)
        SongField.Artists -> copy(artists = other.artists)
        SongField.Key -> copy(key = other.key)
        SongField.Bpm -> copy(bpm = other.bpm)
        SongField.TimeSig -> copy(timeSig = other.timeSig)
        SongField.Lyrics -> copy(lyrics = other.lyrics)
        SongField.Charts -> copy(charts = other.charts)
        SongField.Tutorials -> copy(tutorials = other.tutorials)
        SongField.Links -> copy(links = other.links)
        SongField.MusicalReferenceUrl -> copy(musicalReferenceUrl = other.musicalReferenceUrl)
        SongField.LyricsVideoUrl -> copy(lyricsVideoUrl = other.lyricsVideoUrl)
        SongField.Tags -> copy(tagIds = other.tagIds)
    }

    companion object {
        fun from(song: SongEditorRead.Song): SongForm = SongForm(
            title = song.title,
            artists = song.artists.map { SongArtistChoice.Existing(it.id, it.name) },
            key = song.key,
            bpm = song.bpm,
            timeSig = song.timeSig,
            lyrics = song.lyrics,
            charts = song.charts.map { SongChartRow(it.chartKey, it.key, it.content) },
            tutorials = song.tutorials.map { SongEditLinkRow(it.title, it.url) },
            links = song.links.map { SongEditLinkRow(it.label, it.url) },
            musicalReferenceUrl = song.musicalReferenceUrl,
            lyricsVideoUrl = song.lyricsVideoUrl,
            tagIds = song.tagIds,
        )

        private fun nfc(s: String): String = Normalizer.normalize(s, Normalizer.Form.NFC)

        internal fun line(s: String): String = nfc(s).trim()

        internal fun text(s: String): String = nfc(s).replace("\r\n", "\n").replace("\r", "\n")

        /** «72,5» → «72.5»: the decimal pad of a Spanish phone types a comma. */
        fun bpmText(s: String): String = line(s).replace(",", ".")

        private fun blank(row: SongEditLinkRow): Boolean = line(row.label).isEmpty() && line(row.url).isEmpty()
    }
}

// MARK: The diff and the rebase (D3, D4)

object SongDiff {
    /** The fields the person changed since [base], in the editor's order. A Studio-only lyric is never sent; a create never sends tutorials (D5). */
    fun touched(form: SongForm, base: SongForm, lyricsEditable: Boolean = true, creating: Boolean = false): List<SongField> =
        SongField.entries.filter { field ->
            if (field == SongField.Lyrics && !lyricsEditable) return@filter false
            if (field == SongField.Tutorials && creating) return@filter false
            !form.same(field, base)
        }

    /** One op per changed field. */
    fun ops(form: SongForm, base: SongForm, lyricsEditable: Boolean = true, creating: Boolean = false): List<SongEditOp> =
        touched(form, base, lyricsEditable, creating).map { form.op(it) }

    data class Rebase(
        /** The form on the fresh song: untouched fields take the fresh value. */
        val form: SongForm,
        /** The new baseline: the fresh song. */
        val base: SongForm,
        /** Fields both the person and someone else changed, to different values. */
        val conflicts: List<SongField>,
        /** Repairs where the other edit removed what the form named («Acordes: …»). */
        val repairs: List<String>,
        /** Nothing left to send: the save had landed, or the person's values now are the stored ones. */
        val settled: Boolean,
    )

    /**
     * The three-way rebase: [base] is what the editor first showed, [mine] the form, [fresh] the song read again.
     * Untouched → fresh; touched and equal to fresh → saved (untouched now); touched and fresh changed to a third value →
     * kept and listed; touched only by the person → kept.
     */
    fun rebase(mine: SongForm, base: SongForm, fresh: SongForm, catalog: SongCatalogRead?, lyricsEditable: Boolean = true): Rebase {
        var form = fresh
        val conflicts = mutableListOf<SongField>()
        // The fields the person's values are kept for: only these are repaired below. A field taken from the fresh song
        // is the stored truth, never «repaired» against a catalog that may be older than it.
        val kept = mutableSetOf<SongField>()
        for (field in SongField.entries) {
            if (field == SongField.Lyrics && !lyricsEditable) continue
            val touched = !mine.same(field, base)
            if (!touched || mine.same(field, fresh)) continue
            form = form.take(field, mine)
            kept += field
            if (!base.same(field, fresh)) conflicts += field
        }
        val repairs = mutableListOf<String>()
        // A chart the other edit removed becomes a new one.
        val storedKeys = fresh.charts.mapNotNull { it.chartKey }.toSet()
        var orphaned = 0
        if (SongField.Charts in kept) {
            form = form.copy(
                charts = form.charts.map { row ->
                    val key = row.chartKey
                    if (key == null || key in storedKeys) row else row.copy(chartKey = null).also { orphaned += 1 }
                },
            )
        }
        if (orphaned > 0) {
            repairs += "Acordes: " + if (orphaned == 1) "un acorde se borró en otro lado y se guardará como nuevo" else "$orphaned acordes se borraron en otro lado y se guardarán como nuevos"
        }
        if (catalog != null && SongField.Artists in kept) {
            val authors = catalog.authors.map { it.id }.toSet()
            val renamed = mutableListOf<String>()
            form = form.copy(
                artists = form.artists.map { choice ->
                    if (choice is SongArtistChoice.Existing && choice.id !in authors) {
                        renamed += choice.name
                        SongArtistChoice.New(choice.name)
                    } else {
                        choice
                    }
                },
            )
            if (renamed.isNotEmpty()) repairs += "Artistas: ${renamed.joinToString(", ")} se creará de nuevo"
        }
        if (catalog != null && SongField.Tags in kept) {
            val tags = catalog.tags.map { it.id }.toSet()
            val gone = form.tagIds.filter { it !in tags }
            if (gone.isNotEmpty()) {
                form = form.copy(tagIds = form.tagIds.filter { it in tags })
                repairs += if (gone.size == 1) "Etiquetas: una etiqueta ya no existe y se quitó" else "Etiquetas: ${gone.size} etiquetas ya no existen y se quitaron"
            }
        }
        val settled = touched(form, fresh, lyricsEditable).isEmpty()
        return Rebase(form, fresh, conflicts, repairs, settled)
    }
}

// MARK: Client checks (D9, A3)

object SongKeys {
    /** Every root spelling the server reads (app/utils/transpose.ts NOTE_INDEX, the usual ones). */
    val roots = listOf("C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B")

    /** The picker's keys: every root, major then minor. */
    val menu: List<String> = roots + roots.map { it + "m" }

    /** The compás menu, plus the stored value when it is none of these. */
    val timeSigs = listOf("4/4", "3/4", "6/8", "2/4", "12/8")

    /**
     * The server's `parsesAsKey` (a root the transposer reads), narrowed: a root followed by a lowercase letter other
     * than «m» («Do», «Fa», «Sol») is solfège, not a key.
     */
    fun accepts(raw: String): Boolean {
        val key = raw.trim()
        // Stored with plain letters, as every key is; the screen puts the symbols.
        if (Transpose.rootIndex(key) == null || '♭' in key || '♯' in key) return false
        var rest = key.drop(1)
        // «Db» and «Do»: the second letter is an accidental only when it is «b» or «#».
        if (rest.firstOrNull() == 'b' || rest.firstOrNull() == '#') rest = rest.drop(1)
        val next = rest.firstOrNull()
        if (next != null && next.isLowerCase() && next != 'm') return false
        return true
    }

    private val BPM = Regex("""^\d{1,3}(\.\d+)?$""")

    /** The server's `validBpm`: up to three digits, an optional fraction, above 0, at most 400. */
    fun validBpm(raw: String): Boolean {
        val value = SongForm.bpmText(raw)
        if (value.isEmpty()) return true
        if (!BPM.matches(value)) return false
        val n = value.toDoubleOrNull() ?: return false
        return n > 0 && n <= 400
    }

    /** The server's `isSafeHttpUrl`: an http or https address with a host. */
    fun safeURL(raw: String): Boolean {
        val value = raw.trim()
        val uri = runCatching { java.net.URI(value) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase() ?: return false
        if (uri.host == null && uri.rawAuthority == null) return false
        return scheme == "http" || scheme == "https"
    }
}

object SongChecks {
    /**
     * What blocks «Guardar», per field, for the TOUCHED fields only (A3): an untouched legacy row the server would refuse
     * never blocks a save of another field.
     */
    fun problems(form: SongForm, base: SongForm, creating: Boolean): Map<SongField, String> {
        val out = linkedMapOf<SongField, String>()
        val touched = SongDiff.touched(form, base, creating = creating).toSet()
        if (form.title.trim().isEmpty()) out[SongField.Title] = "El título es obligatorio."
        if (SongField.Key in touched && form.key.trim().isNotEmpty() && !SongKeys.accepts(form.key)) {
            out[SongField.Key] = "«${form.key}» no es un tono. Usa letras: Do = C, Re = D, Mi = E…"
        }
        if (SongField.Bpm in touched && !SongKeys.validBpm(form.bpm)) out[SongField.Bpm] = "El BPM es un número entre 1 y 400."
        for (field in listOf(SongField.MusicalReferenceUrl, SongField.LyricsVideoUrl)) {
            if (field !in touched) continue
            val value = if (field == SongField.MusicalReferenceUrl) form.musicalReferenceUrl else form.lyricsVideoUrl
            if (value.trim().isNotEmpty() && !SongKeys.safeURL(value)) out[field] = "La dirección debe empezar con http:// o https://."
        }
        if (SongField.Links in touched) rowsProblem(form.links, "link", "una etiqueta")?.let { out[SongField.Links] = it }
        if (SongField.Tutorials in touched) rowsProblem(form.tutorials, "tutorial", "un título")?.let { out[SongField.Tutorials] = it }
        if (SongField.Charts in touched) chartsProblem(form.charts, base.charts)?.let { out[SongField.Charts] = it }
        if (SongField.Artists in touched) {
            val names = form.artists.map { Library.fold(it.name.trim()) }
            if (names.any { it.isEmpty() }) {
                out[SongField.Artists] = "Un artista no tiene nombre."
            } else if (names.toSet().size != names.size) {
                out[SongField.Artists] = "El mismo artista está dos veces."
            }
        }
        return out
    }

    private fun rowsProblem(rows: List<SongEditLinkRow>, what: String, label: String): String? {
        for (row in rows) {
            val l = row.label.trim()
            val u = row.url.trim()
            if (l.isEmpty() && u.isEmpty()) continue
            if (l.isEmpty()) return "Cada $what necesita $label."
            if (!SongKeys.safeURL(u)) return "La dirección de «$l» debe empezar con http:// o https://."
        }
        return null
    }

    private fun chartsProblem(rows: List<SongChartRow>, stored: List<SongChartRow>): String? {
        val byKey = LinkedHashMap<String, SongChartRow>()
        for (row in stored) row.chartKey?.let { byKey.putIfAbsent(it, row) }
        val fresh = mutableListOf<String>()
        val tones = mutableListOf<String>()
        for (row in rows) {
            val tone = row.key.trim()
            tones += tone.lowercase()
            val was = row.chartKey?.let { byKey[it] }
            if (was != null) {
                val retoned = tone != was.key.trim()
                if (retoned && !SongKeys.accepts(tone)) return "«$tone» no es un tono."
                if (row.content != was.content && row.content.trim().isEmpty()) {
                    return "El acorde en ${tone.ifEmpty { "sin tono" }} no tiene contenido."
                }
                if (retoned) fresh += tone.lowercase()
            } else {
                if (!SongKeys.accepts(tone)) return if (tone.isEmpty()) "Elige el tono del acorde nuevo." else "«$tone» no es un tono."
                if (row.content.trim().isEmpty()) return "El acorde nuevo en $tone no tiene contenido."
                fresh += tone.lowercase()
            }
        }
        for (tone in fresh) if (tones.count { it == tone } > 1) return "Hay dos acordes en el mismo tono."
        return null
    }
}

/** The Biblioteca's lede (the iPhone's LibraryViews.swift `lede`). */
object LibraryLede {
    /** «148 canciones», and for a manager ([withoutLyrics] not null) «148 canciones · 96 artistas · 12 sin letra». */
    fun text(songs: List<LibrarySong>, withoutLyrics: Set<String>?): String {
        val parts = mutableListOf(if (songs.size == 1) "1 canción" else "${songs.size} canciones")
        if (withoutLyrics != null) {
            val artists = LibraryFilters.artists(songs).size
            parts += if (artists == 1) "1 artista" else "$artists artistas"
            parts += "${songs.count { it.id in withoutLyrics }} sin letra"
        }
        return parts.joinToString(" · ")
    }
}

// MARK: The lyrics bar (Views/SongEditViews.swift `SongTextHandle`)

/** A text and its selection, in UTF-16 offsets (as a Compose `TextFieldValue` counts them). */
data class SongTextEdit(val text: String, val selectionStart: Int, val selectionEnd: Int = selectionStart)

object SongTextEdits {
    /** The bar's sections, in order. */
    val sections = listOf("Intro", "Verso", "Pre-Coro", "Coro", "Puente", "Outro")

    /** `# Coro` on its own line at the cursor (replacing any selection), the caret after it. */
    fun insertSection(edit: SongTextEdit, name: String): SongTextEdit {
        val start = minOf(edit.selectionStart, edit.selectionEnd).coerceIn(0, edit.text.length)
        val end = maxOf(edit.selectionStart, edit.selectionEnd).coerceIn(0, edit.text.length)
        var line = "# $name\n"
        if (start > 0 && edit.text[start - 1] != '\n') line = "\n" + line
        val caret = start + line.length
        return SongTextEdit(edit.text.substring(0, start) + line + edit.text.substring(end), caret)
    }

    /** `**…**` or `*…*` around the selection; with none, the pair and the caret inside it. */
    fun wrap(edit: SongTextEdit, marker: String): SongTextEdit {
        val start = minOf(edit.selectionStart, edit.selectionEnd).coerceIn(0, edit.text.length)
        val end = maxOf(edit.selectionStart, edit.selectionEnd).coerceIn(0, edit.text.length)
        val selected = edit.text.substring(start, end)
        val replaced = marker + selected + marker
        val caret = if (selected.isEmpty()) start + marker.length else start + replaced.length
        return SongTextEdit(edit.text.substring(0, start) + replaced + edit.text.substring(end), caret)
    }
}

// MARK: Copy

object SongEditCopy {
    const val NEW_TITLE = "Nueva canción"
    const val EDIT_TITLE = "Editar canción"
    const val FAILED = "No se pudo guardar. Intenta de nuevo."
    const val UNKNOWN = "No se pudo confirmar si se guardó."
    const val STALE = "Alguien más cambió esta canción mientras la editabas."
    const val ALREADY_SAVED = "Ya está guardado"
    const val NOTHING_TO_SAVE = "Sin cambios que guardar"
    const val SAVED = "Canción guardada"
    const val CREATED = "Canción creada"
    const val DELETED = "Canción eliminada"
    const val ALREADY = "La canción ya estaba creada; si cambiaste algo después, edítala."
    const val MISSING = "Esta canción ya no existe."
    const val STUDIO_DRAFT = "Hay un borrador de esta canción en Studio; si alguien lo publica, sobrescribe tus cambios."
    const val LYRICS_LOCKED = "Esta letra tiene formato que solo se edita en Studio."
    const val LYRICS_HINT = "# Sección · **negrita** · *cursiva* · los cifrados van en Acordes"
    const val CHARTS_HIDE_LYRICS = "Con acordes, la página muestra los acordes y no la letra."
    const val HTTPS_ONLY = "Solo los enlaces https se ven en la app."
    const val NO_TUTORIALS_ON_CREATE = "Los tutoriales se agregan después de crear la canción."

    fun usedBy(n: Int): String =
        if (n == 1) "Está en 1 servicio o propuesta; no se puede eliminar." else "Está en $n servicios o propuestas; no se puede eliminar."

    fun conflicts(fields: List<SongField>): String =
        "También cambió en otro lado: " + fields.joinToString(", ") { it.label } + ". Revisa antes de guardar."

    // The sheet's own words (Views/SongEditViews.swift)
    const val FORBIDDEN = "Solo quienes administran canciones pueden editarlas."
    const val OPEN_FAILED = "No se pudo abrir la canción."
    const val TAG_FAILED = "No se pudo crear la etiqueta. Intenta de nuevo."
    const val CREATE_AGAIN = " Toca «Crear» otra vez: no se duplica."
    const val NO_CREATE_PERMISSION = "Ya no tienes permiso para crear canciones."
    const val NO_EDIT_PERMISSION = "Ya no tienes permiso para editar canciones."
    const val REOPEN = " Vuelve a abrir la canción."
    const val CHANGED_MEANWHILE = "Alguien cambió esta canción mientras tanto."
    const val DELETE_UNKNOWN = "No se pudo confirmar si se eliminó. Intenta de nuevo."
    const val NO_DELETE_PERMISSION = "Solo administradores pueden eliminar canciones."
    const val CANCEL = "Cancelar"
    const val CREATE = "Crear"
    const val SAVE = "Guardar"
    const val CREATING = "Creando…"
    const val SAVING = "Guardando…"
    const val LEAVE_QUESTION = "¿Descartar los cambios?"
    const val DISCARD = "Descartar"
    const val KEEP_EDITING = "Seguir editando"
    const val DELETE = "Eliminar canción"
    const val DELETING = "Eliminando…"
    const val SAVE_BEFORE_DELETE = "Guarda o descarta tus cambios antes de eliminarla."
    fun deleteQuestion(title: String): String = "¿Eliminar «$title»?"
    const val DELETE_DETAIL = "Esta acción no se puede deshacer."
    const val DELETE_REHEARSAL = "También se borran sus pistas de ensayo."
    const val DELETE_STUDIO = "Queda un borrador en Studio que alguien podría volver a publicar."

    // Fields
    const val TITLE_PLACEHOLDER = "Nombre de la canción"
    const val ADD_ARTIST = "Agregar artista"
    fun legacyArtist(name: String): String = "Artista (texto antiguo): $name"
    const val KEY_BPM_TIMESIG = "Tono · BPM · Compás"
    const val EDIT_LYRICS = "Editar letra"
    const val NO_LYRICS = "Sin letra. Toca para escribirla."
    const val ADD_CHART = "Agregar acorde"
    const val NO_CONTENT = "Sin contenido"
    const val ADD_TUTORIAL = "Agregar tutorial"
    const val ADD_LINK = "Agregar link"
    const val LINK_LABEL_PLACEHOLDER = "Etiqueta (Spotify, YouTube…)"
    const val MUSICAL_REFERENCE = "Referencia musical (URL)"
    const val LYRICS_VIDEO = "Video con letra en español (URL)"
    const val SEARCH_ARTIST = "Buscar o crear un artista"
    const val SEARCH_TAG = "Buscar o crear una etiqueta"
    fun createNamed(name: String): String = "+ Crear «${name.trim()}»"
    const val NO_KEY = "Sin tono"
    const val OTHER = "Otro…"
    const val OTHER_KEY = "Otro tono"
    const val OTHER_KEY_PLACEHOLDER = "Por ejemplo F#m7"
    const val KEY_SOLFEGE = "En letras: Do = C, Re = D, Mi = E, Fa = F, Sol = G, La = A, Si = B."
    const val NO_TIMESIG = "Sin compás"
    const val OTHER_TIMESIG = "Otro compás"
    const val OTHER_TIMESIG_PLACEHOLDER = "Por ejemplo 7/8"
    const val MAJOR = "Mayor"
    const val MINOR = "Menor"
    const val CHART_HINT = "Escribe los acordes entre corchetes: [G]Santo [D]santo"
    const val REMOVE_CHART = "Quitar acorde"
    const val REMOVE_CHART_QUESTION = "¿Quitar este acorde?"
    const val PREVIEW = "Vista previa"
    const val BOLD = "Negrita"
    const val ITALIC = "Cursiva"
    const val DONE = "Listo"
    const val USE = "Usar"
}

// MARK: The editor's state

/** How the editor ended, for whoever opened it. */
sealed interface SongEditFinish {
    data class Saved(val slug: String) : SongEditFinish
    data class Created(val slug: String, val title: String) : SongEditFinish
    data object Deleted : SongEditFinish
    /** The song is gone (deleted elsewhere). */
    data object Missing : SongEditFinish
}

/** One open editor: what it showed ([base]), what the person typed ([form]), and what the server said. */
data class SongEditorState(
    val mode: Mode,
    val base: SongForm = SongForm(),
    val form: SongForm = SongForm(),
    val rev: String = "",
    val slug: String = "",
    val legacyArtist: String = "",
    val lyricsEditable: Boolean = true,
    val studioDraft: Boolean = false,
    val canDelete: Boolean = false,
    val rehearsal: Boolean = false,
    val usedBy: Int = 0,
    /** Fields both the person and someone else changed (D4), marked until the next save. */
    val conflicts: List<SongField> = emptyList(),
    /** What the last answer means for the person («Alguien más cambió…»), until the next save. */
    val notice: String? = null,
    /** The server's sentence for a refusal the client check did not catch. */
    val error: String? = null,
    val saving: Boolean = false,
) {
    sealed interface Mode {
        /** [createKey] is minted when the form opens and kept for every retry (D5). */
        data class Create(val createKey: String) : Mode
        data class Edit(val songId: String) : Mode
    }

    val creating: Boolean get() = mode is Mode.Create
    val songId: String? get() = (mode as? Mode.Edit)?.songId

    val touched: List<SongField> get() = SongDiff.touched(form, base, lyricsEditable, creating)
    val problems: Map<SongField, String> get() = SongChecks.problems(form, base, creating)
    val isDirty: Boolean get() = touched.isNotEmpty()
    val canSave: Boolean get() = !saving && isDirty && problems.isEmpty()
    val ops: List<SongEditOp> get() = SongDiff.ops(form, base, lyricsEditable, creating)

    /** The lines over the form: the Studio draft, the last notice, the last error. */
    val lines: List<String> get() = listOfNotNull(if (studioDraft) SongEditCopy.STUDIO_DRAFT else null, notice, error)

    /** «Eliminar canción» shows for a song the server lets this account delete. */
    val showsDelete: Boolean get() = canDelete && !creating
    /** Referenced, typed or saving: the button waits (with [deleteHint]). */
    val deleteEnabled: Boolean get() = usedBy == 0 && !saving && !isDirty
    val deleteHint: String?
        get() = when {
            usedBy > 0 -> SongEditCopy.usedBy(usedBy)
            isDirty -> SongEditCopy.SAVE_BEFORE_DELETE
            else -> null
        }
    val deleteQuestion: String get() = SongEditCopy.deleteQuestion(base.title)
    val deleteMessage: String
        get() = listOfNotNull(
            SongEditCopy.DELETE_DETAIL,
            if (rehearsal) SongEditCopy.DELETE_REHEARSAL else null,
            if (studioDraft) SongEditCopy.DELETE_STUDIO else null,
        ).joinToString(" ")

    val saveLabel: String
        get() = if (saving) (if (creating) SongEditCopy.CREATING else SongEditCopy.SAVING) else if (creating) SongEditCopy.CREATE else SongEditCopy.SAVE

    /** The stored key of the chart [row] edits, for the key picker («E-A» stays reachable). */
    fun storedChartKey(row: SongChartRow): String = base.charts.firstOrNull { it.chartKey != null && it.chartKey == row.chartKey }?.key.orEmpty()

    private fun applying(read: SongEditorRead): SongEditorState = copy(
        rev = read.song.rev,
        slug = read.song.slug,
        legacyArtist = read.song.legacyArtist,
        lyricsEditable = read.song.lyricsEditable,
        studioDraft = read.studioDraft,
        canDelete = read.canDelete,
        rehearsal = read.rehearsal,
        usedBy = read.usedBy,
    )

    /**
     * After `stale_revision`, an unknown outcome or a vanished tag/artist: the fresh song becomes the baseline and the
     * person's still-different fields stay (D4). Answers the new state and whether nothing is left to send.
     */
    fun rebase(read: SongEditorRead, catalog: SongCatalogRead?, lead: String): Pair<SongEditorState, Boolean> {
        val fresh = SongForm.from(read.song)
        val result = SongDiff.rebase(form, base, fresh, catalog, read.song.lyricsEditable)
        val lines = buildList {
            add(lead)
            if (result.conflicts.isNotEmpty()) add(SongEditCopy.conflicts(result.conflicts))
            addAll(result.repairs)
        }
        val next = applying(read).copy(base = result.base, form = result.form, conflicts = result.conflicts, notice = lines.joinToString("\n"))
        return next to result.settled
    }

    /** A create whose catalog moved: the form's vanished tags and artists are repaired in place. */
    fun repairCreate(catalog: SongCatalogRead): SongEditorState {
        val result = SongDiff.rebase(form, SongForm(), SongForm(), catalog)
        return copy(form = result.form, notice = if (result.repairs.isEmpty()) null else result.repairs.joinToString("\n"))
    }

    companion object {
        fun creating(createKey: String = newCreateKey()): SongEditorState = SongEditorState(mode = Mode.Create(createKey))

        fun from(read: SongEditorRead): SongEditorState {
            val base = SongForm.from(read.song)
            return SongEditorState(mode = Mode.Edit(read.song.id), base = base, form = base).applying(read)
        }

        fun newCreateKey(): String = java.util.UUID.randomUUID().toString().lowercase()
    }
}

/** The editor's read of one song. */
sealed interface SongEditorLoad {
    data class Loaded(val read: SongEditorRead) : SongEditorLoad
    data object Missing : SongEditorLoad
    data object Forbidden : SongEditorLoad
    /** Offline or a server error, with the line to show; empty when the session ended (sign-in is coming). */
    data class Failed(val message: String) : SongEditorLoad
}

/**
 * «Nueva canción» ([songId] null) and «Editar canción»: one per open sheet, as the iPhone's `SongEditorSheet`. Every
 * answer goes through [SongEditorState]; a write is never repeated by itself (a lost answer re-reads and rebases, D4; a
 * lost create says «Crear» again is safe, D5); after a save, a create or a delete the Biblioteca reads again.
 */
class SongEditorController(
    private val calls: Calls,
    val songId: String?,
    createKey: String = SongEditorState.newCreateKey(),
) {
    class Calls(
        val editor: suspend (songId: String) -> SongEditorLoad,
        /** The catalog read again; null when THIS read failed (a rebase must not use an older copy). */
        val catalog: suspend () -> SongCatalogRead?,
        val save: suspend (songId: String, SongPatchBody) -> SongWriteOutcome,
        val create: suspend (SongCreateBody) -> SongWriteOutcome,
        val delete: suspend (songId: String, rev: String) -> SongWriteOutcome,
        val createTag: suspend (name: String) -> SongTagOutcome,
        /** A save, create or delete landed: the old page is forgotten and the Biblioteca reads again. */
        val changed: suspend (oldSlug: String?) -> Unit,
        /** The last catalog that was read, for display when this visit's read fails. */
        val lastCatalog: () -> SongCatalogRead? = { null },
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, library: LibraryStore): Calls = Calls(
                editor = { id ->
                    try {
                        SongEditorLoad.Loaded(api.songEditor(id))
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: ApiException.NotFound) {
                        SongEditorLoad.Missing
                    } catch (e: ApiException.Forbidden) {
                        SongEditorLoad.Forbidden
                    } catch (e: Exception) {
                        if (app.endIfSessionGone(e)) SongEditorLoad.Failed("") else SongEditorLoad.Failed(AppController.message(AppController.sessionError(e)))
                    }
                },
                catalog = { library.loadSongCatalog() },
                save = { id, body -> adminGuarded(app, SongWriteOutcome.Unknown) { api.saveSong(id, body) } },
                create = { body -> adminGuarded(app, SongWriteOutcome.Unknown) { api.createSong(body) } },
                delete = { id, rev -> adminGuarded(app, SongWriteOutcome.Unknown) { api.deleteSong(id, rev) } },
                createTag = { name -> adminGuarded(app, SongTagOutcome.Unknown) { api.createSongTag(name) } },
                changed = { old -> library.songChanged(old) },
                lastCatalog = { library.songCatalog.value },
            )
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        data object Ready : Phase
        data object Forbidden : Phase
        data class Failed(val message: String) : Phase
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val editor: SongEditorState,
        val catalog: SongCatalogRead? = null,
        val deleting: Boolean = false,
        /** Ask «¿Eliminar…?» again (after someone changed the song meanwhile, D6). */
        val confirmDelete: Boolean = false,
        /** How the editor ended: the screen closes and tells whoever opened it. */
        val finish: SongEditFinish? = null,
        /** A toast the screen hands to the app once ([consumeToast]). */
        val toast: AppToast? = null,
        /** Bumped by each write that landed (the success haptic). */
        val saves: Int = 0,
    ) {
        val title: String get() = if (editor.creating) SongEditCopy.NEW_TITLE else SongEditCopy.EDIT_TITLE
        /** «Guardar»/«Crear» waits on a form that is not ready, or a delete in flight. */
        val canSave: Boolean get() = phase == Phase.Ready && editor.canSave && !deleting
        /** «Cancelar» asks first when something is typed. */
        val asksBeforeLeaving: Boolean get() = editor.isDirty
        /** The sheet cannot be swiped away while typed, saving or deleting. */
        val locked: Boolean get() = editor.isDirty || editor.saving || deleting
        val canDelete: Boolean get() = editor.showsDelete && editor.deleteEnabled && !deleting
    }

    private val _state = MutableStateFlow(State(editor = SongEditorState.creating(createKey)))
    val state: StateFlow<State> = _state.asStateFlow()

    private fun editor(change: (SongEditorState) -> SongEditorState) = _state.update { it.copy(editor = change(it.editor)) }

    /** The sheet's first read (and «Intentar de nuevo»): the song and the catalog, side by side. */
    suspend fun load() {
        _state.update { it.copy(phase = Phase.Loading) }
        coroutineScope {
            val catalogRead = async { calls.catalog() }
            val id = songId
            if (id == null) {
                val catalog = catalogRead.await() ?: calls.lastCatalog()
                _state.update { it.copy(catalog = catalog, phase = Phase.Ready) }
                return@coroutineScope
            }
            val read = calls.editor(id)
            val catalog = catalogRead.await() ?: calls.lastCatalog()
            _state.update { it.copy(catalog = catalog) }
            when (read) {
                is SongEditorLoad.Loaded -> _state.update { it.copy(editor = SongEditorState.from(read.read), phase = Phase.Ready) }
                SongEditorLoad.Forbidden -> _state.update { it.copy(phase = Phase.Forbidden) }
                SongEditorLoad.Missing -> _state.update { it.copy(finish = SongEditFinish.Missing) }
                is SongEditorLoad.Failed -> _state.update { it.copy(phase = Phase.Failed(read.message.ifEmpty { SongEditCopy.OPEN_FAILED })) }
            }
        }
    }

    /** What the person types. */
    fun edit(change: (SongForm) -> SongForm) = editor { it.copy(form = change(it.form)) }

    fun askDelete() = _state.update { it.copy(confirmDelete = true) }
    fun dismissDelete() = _state.update { it.copy(confirmDelete = false) }
    fun consumeToast() = _state.update { it.copy(toast = null) }

    /** «+ Crear «x»» in the tag picker: the new tag joins the catalog, and the picker adds it to the form. */
    suspend fun createTag(name: String): SongCatalogRead.Tag? = when (val outcome = calls.createTag(name)) {
        is SongTagOutcome.Created -> {
            _state.update { s ->
                val current = s.catalog
                if (current != null && current.tags.none { it.id == outcome.tag.id }) s.copy(catalog = current.copy(tags = current.tags + outcome.tag)) else s
            }
            outcome.tag
        }
        is SongTagOutcome.Refused -> {
            editor { it.copy(error = outcome.message) }
            null
        }
        SongTagOutcome.Unknown -> {
            editor { it.copy(error = SongEditCopy.TAG_FAILED) }
            null
        }
    }

    private suspend fun landed(oldSlug: String?, toast: AppToast, finish: SongEditFinish, success: Boolean) {
        calls.changed(oldSlug)
        _state.update { it.copy(toast = toast, finish = finish, saves = if (success) it.saves + 1 else it.saves) }
    }

    /** «Guardar» or «Crear»: one write, never repeated by itself. */
    suspend fun save() {
        val start = _state.value
        if (!start.canSave) return
        editor { it.copy(saving = true, error = null) }
        val ops = start.editor.ops
        when (val mode = start.editor.mode) {
            is SongEditorState.Mode.Create -> landedCreate(calls.create(SongCreateBody(mode.createKey, ops)))
            is SongEditorState.Mode.Edit -> landedEdit(calls.save(mode.songId, SongPatchBody(start.editor.rev, ops)), mode.songId)
        }
        editor { it.copy(saving = false) }
    }

    private suspend fun landedCreate(outcome: SongWriteOutcome) {
        val title = _state.value.editor.form.title
        when (outcome) {
            is SongWriteOutcome.Created -> landed(null, AppToast.good(SongEditCopy.CREATED), SongEditFinish.Created(outcome.slug, title), success = true)
            is SongWriteOutcome.Already -> landed(null, AppToast.info(SongEditCopy.ALREADY), SongEditFinish.Created(outcome.slug, title), success = true)
            is SongWriteOutcome.CatalogChanged -> {
                calls.catalog()?.let { fresh ->
                    _state.update { it.copy(catalog = fresh, editor = it.editor.repairCreate(fresh)) }
                }
                editor { it.copy(error = outcome.message) }
            }
            is SongWriteOutcome.Refused -> editor { it.copy(error = outcome.message) }
            is SongWriteOutcome.InUse -> editor { it.copy(error = outcome.message) }
            SongWriteOutcome.Forbidden -> editor { it.copy(error = SongEditCopy.NO_CREATE_PERMISSION) }
            // The same key makes the same song: «Crear» again is safe (D5).
            SongWriteOutcome.Unknown -> editor { it.copy(error = SongEditCopy.UNKNOWN + SongEditCopy.CREATE_AGAIN) }
            else -> editor { it.copy(error = SongEditCopy.FAILED) }
        }
    }

    private suspend fun landedEdit(outcome: SongWriteOutcome, songId: String) {
        val slug = _state.value.editor.slug
        when (outcome) {
            is SongWriteOutcome.Saved -> landed(slug, AppToast.good(SongEditCopy.SAVED), SongEditFinish.Saved(outcome.slug.ifEmpty { slug }), success = true)
            is SongWriteOutcome.Unchanged -> landed(slug, AppToast.info(SongEditCopy.NOTHING_TO_SAVE), SongEditFinish.Saved(outcome.slug.ifEmpty { slug }), success = false)
            SongWriteOutcome.Stale -> rebase(songId, SongEditCopy.STALE, unknown = false)
            is SongWriteOutcome.CatalogChanged -> rebase(songId, outcome.message, unknown = false)
            SongWriteOutcome.Unknown -> rebase(songId, SongEditCopy.UNKNOWN, unknown = true)
            SongWriteOutcome.Missing -> landed(slug, AppToast.bad(SongEditCopy.MISSING), SongEditFinish.Missing, success = false)
            is SongWriteOutcome.Refused -> editor { it.copy(error = outcome.message) }
            is SongWriteOutcome.InUse -> editor { it.copy(error = outcome.message) }
            SongWriteOutcome.Forbidden -> editor { it.copy(error = SongEditCopy.NO_EDIT_PERMISSION) }
            else -> editor { it.copy(error = SongEditCopy.FAILED) }
        }
    }

    /** Re-reads the song and the catalog and runs the three-way rebase (D4). After an unknown outcome, nothing left to send means the save had landed. */
    private suspend fun rebase(songId: String, lead: String, unknown: Boolean) {
        // A failed catalog read repairs nothing: an older copy could «remove» a tag made meanwhile.
        val fresh = calls.catalog()
        if (fresh != null) _state.update { it.copy(catalog = fresh) }
        when (val read = calls.editor(songId)) {
            is SongEditorLoad.Loaded -> {
                val (next, settled) = _state.value.editor.rebase(read.read, fresh, lead)
                _state.update { it.copy(editor = next) }
                if (settled && unknown) landed(next.slug, AppToast.good(SongEditCopy.ALREADY_SAVED), SongEditFinish.Saved(read.read.song.slug), success = false)
            }
            SongEditorLoad.Missing -> landed(_state.value.editor.slug, AppToast.bad(SongEditCopy.MISSING), SongEditFinish.Missing, success = false)
            SongEditorLoad.Forbidden -> editor { it.copy(error = SongEditCopy.NO_EDIT_PERMISSION) }
            is SongEditorLoad.Failed -> editor { it.copy(error = read.message.ifEmpty { lead } + SongEditCopy.REOPEN) }
        }
    }

    /** «Eliminar canción» (after its question), at the revision the editor showed (D6). */
    suspend fun delete() {
        val s = _state.value
        val songId = s.editor.songId ?: return
        if (s.deleting) return
        _state.update { it.copy(deleting = true, confirmDelete = false, editor = it.editor.copy(error = null)) }
        val slug = s.editor.slug
        when (val outcome = calls.delete(songId, s.editor.rev)) {
            SongWriteOutcome.Deleted -> landed(slug, AppToast.good(SongEditCopy.DELETED), SongEditFinish.Deleted, success = true)
            is SongWriteOutcome.InUse -> editor { it.copy(error = outcome.message) }
            is SongWriteOutcome.Refused -> editor { it.copy(error = outcome.message) }
            SongWriteOutcome.Stale -> {
                // Re-read, then ask again on the new revision (D6).
                val read = calls.editor(songId)
                if (read is SongEditorLoad.Loaded) {
                    val (next, _) = _state.value.editor.rebase(read.read, null, SongEditCopy.CHANGED_MEANWHILE)
                    _state.update { it.copy(editor = next, confirmDelete = true) }
                }
            }
            SongWriteOutcome.Missing -> landed(slug, AppToast.good(SongEditCopy.DELETED), SongEditFinish.Deleted, success = false)
            SongWriteOutcome.Unknown -> {
                // Only a read settles it: gone means it was deleted.
                if (calls.editor(songId) == SongEditorLoad.Missing) {
                    landed(slug, AppToast.good(SongEditCopy.DELETED), SongEditFinish.Deleted, success = false)
                } else {
                    editor { it.copy(error = SongEditCopy.DELETE_UNKNOWN) }
                }
            }
            SongWriteOutcome.Forbidden -> editor { it.copy(error = SongEditCopy.NO_DELETE_PERMISSION) }
            else -> editor { it.copy(error = SongEditCopy.FAILED) }
        }
        _state.update { it.copy(deleting = false) }
    }
}
