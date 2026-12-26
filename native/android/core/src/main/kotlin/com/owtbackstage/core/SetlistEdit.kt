package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull
import java.text.Normalizer
import java.util.regex.Pattern

// «Editar setlist» (A-W5; the iPhone's API/SetlistEdit.swift and the logic of Views/SetlistEditViews.swift; spec
// `docs/superpowers/specs/2026-12-03-native-setlist-edit-design.md`): an admin changes ONE service's live setlist,
// through `/admin`'s own writer (`saveSetlist`) and its notices. This file holds the app's side of the contract:
//
//  - the editor read (`GET /api/app/v1/admin/setlists/{roleId}`, app/utils/appSetlistEdit.ts): the web editor's read
//    under the web editor's own gate, so a target the web refuses is read-only here too;
//  - the save body, key for key as `native/contract/setlist-edit-bodies.json` says;
//  - `SetlistEditState`, the one place that decides what an answer does (D8): every edit is local until «Guardar»; a
//    body that may have landed is never rebuilt, only sent again as it was; and nothing is called «guardado» that a
//    read has not shown stored.
//
// Creating a new song from the editor stays on the web, as on the iPhone: songs come from the Biblioteca.

// MARK: The wire

/** `GET /api/app/v1/admin/setlists/{roleId}`. */
@Serializable
data class SetlistEditorRead(
    val role: Role,
    /** The web editor's own gate (`canEditSetlistResponse`): false means read-only, with [issue]. */
    val editable: Boolean = false,
    val issue: String? = null,
    /** Only when editable: what the save sends back, so a save over a changed setlist is refused. */
    val observed: ObservedTarget? = null,
    val songs: List<Song> = emptyList(),
    /** A worship night's Lead: the only people a song may name as its leaders. */
    val leadRoster: List<Member> = emptyList(),
    /** Song id → the last day it was played (8 weeks), for the «Se tocó hace poco» line. */
    val recentSongs: Map<String, String> = emptyMap(),
    val previousKeys: Map<String, List<String>> = emptyMap(),
) {
    @Serializable
    data class Role(
        val id: String,
        val kind: ServiceKind,
        val date: String,
        val title: String,
        val published: Boolean = false,
        val worshipNight: Boolean = false,
    )

    @Serializable
    data class Lead(
        val id: String,
        /** null when no read names them (they left the team). */
        val name: String? = null,
        /** In the worship night's Lead now. A leader who is not blocks «Guardar» until cleared. */
        val inLead: Boolean = false,
    )

    @Serializable
    data class Song(
        val songId: String,
        val title: String,
        val author: String? = null,
        val originalKey: String? = null,
        val playKey: String = "",
        val medleyTag: String? = null,
        val leads: List<Lead> = emptyList(),
    )

    @Serializable
    data class Member(val id: String, val name: String)
}

/** One row of the save body: the server's spelling. `medley_tag` is always present (`null` = none), `leadIds` always an array. */
data class SetlistSaveSong(val songId: String, val playKey: String, val medleyTag: String?, val leadIds: List<String>) {
    fun json(): JsonObject = JsonObject(
        mapOf(
            "songId" to JsonPrimitive(songId),
            "play_key" to JsonPrimitive(playKey),
            "medley_tag" to (medleyTag?.let { JsonPrimitive(it) } ?: JsonNull),
            "leadIds" to JsonArray(leadIds.map { JsonPrimitive(it) }),
        ),
    )
}

/** `PUT /api/app/v1/admin/setlists/{roleId}`. [date] is the service's date as read: a moved service is refused (D4). */
data class SetlistSaveBody(val date: String, val observed: ObservedTarget, val songs: List<SetlistSaveSong>) {
    fun json(): JsonObject = JsonObject(
        mapOf("date" to JsonPrimitive(date), "observed" to observed.json(), "songs" to JsonArray(songs.map { it.json() })),
    )

    fun encoded(): ByteArray = json().toString().encodeToByteArray()
}

/** What became of one save (D7, D8). */
sealed interface SetlistSaveOutcome {
    /** `200`: the writer committed. */
    data object Saved : SetlistSaveOutcome
    /** The server answered, and nothing was written: the code picks the line (D10). */
    data class Refused(val status: Int, val code: String, val position: Int?) : SetlistSaveOutcome
    /** `503 unavailable`: a gate could not read; nothing was written, the same body may go again. */
    data object Retry : SetlistSaveOutcome
    /** It may have landed: a writer throw, a lost or unreadable answer. Only a read settles it. */
    data object Unknown : SetlistSaveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): SetlistSaveOutcome {
            val answer = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
            val code = (answer?.get("code") as? JsonPrimitive)?.takeIf { it.isString }?.content
            return when (status) {
                in 200..299 -> if ((answer?.get("ok") as? JsonPrimitive)?.booleanOrNull == true) Saved else Unknown
                503 -> if (code == "unavailable") Retry else Unknown
                400, 403, 404, 409 -> {
                    // A 403 or 404 from the guard has no `code`; it is still an answer, and nothing was written.
                    val named = code ?: when (status) {
                        403 -> "forbidden"
                        404 -> "not_found"
                        else -> "invalid_request"
                    }
                    // The writer's «legacy state could not be verified»: as unknown as a lost answer.
                    if (named == "bootstrap_outcome_unknown") Unknown
                    else Refused(status, named, (answer?.get("position") as? JsonPrimitive)?.intOrNull)
                }
                else -> Unknown
            }
        }
    }
}

// MARK: The rules the writer applies, ported

object SetlistKeys {
    /** The writer's `play_key` limit, in UTF-16 units as JavaScript counts (as Kotlin does). */
    const val MAX_LENGTH = 24

    private val SPACES: Pattern = Pattern.compile("\\s+", Pattern.UNICODE_CHARACTER_CLASS)

    /**
     * The writer's normalization (`normalizeShortText`): NFC, trimmed, inner whitespace collapsed to one space. The
     * phone sends keys already normalized, so what is stored is what was sent.
     */
    fun normalize(raw: String): String {
        val nfc = Normalizer.normalize(raw, Normalizer.Form.NFC)
        return SPACES.matcher(nfc).replaceAll(" ").trim()
    }

    fun tooLong(key: String): Boolean = key.length > MAX_LENGTH
}

// MARK: The editor's state

/** One song of the admin's working list: W1's [DraftSong] (so the proposal editor's row draws it) plus a worship night's leaders. */
data class SetlistRow(val song: DraftSong, val leads: List<SetlistEditorRead.Lead>) {
    val id: String get() = song.id
    /** A leader who is no longer in the worship night's Lead (the web's «Ya no está en Lead»). */
    val hasStaleLeader: Boolean get() = leads.any { !it.inLead }
    val keyTooLong: Boolean get() = SetlistKeys.tooLong(song.playKey)
}

/**
 * The «Editar setlist» sheet's state and every transition an answer causes (D8). Pure: no network, no clock. Mutable
 * like the iPhone's struct; [copy] gives the snapshot a screen observes.
 */
class SetlistEditState private constructor(private var s: Fields) {
    sealed interface Notice {
        /** Someone else changed the service or its setlist: the admin's list was not saved. */
        data object Stale : Notice
        data object DateChanged : Notice
        /** The row (0-based) whose song left the catalogue. */
        data class UnknownSong(val row: Int?) : Notice
        data object LeadChanged : Notice
        /** A target the web must fix (`invalid_content`, `integrity_conflict`, `ambiguous_target`). */
        data object NeedsWeb : Notice
        /** `400`: the app sent something the server does not accept. */
        data object Invalid : Notice
        data object Forbidden : Notice
        data object NotFound : Notice
        /** A gate could not read: nothing was written, «Intentar de nuevo» sends the same body. */
        data object Retry : Notice
        /** Any other refusal. */
        data object NotSaved : Notice
        /** It may have landed; a read is on its way (or about to be). */
        data object Checking : Notice
        /** The read after an unknown answer shows nothing landed YET: «Revisar de nuevo» or «Guardar de nuevo». */
        data object NotYet : Notice
        /** The read after an unknown answer failed: «Revisar de nuevo» or «Descartar y volver a cargar». */
        data object UnknownUnread : Notice
    }

    private data class Fields(
        val roleId: String,
        val landed: SetlistEditorRead,
        val rows: List<SetlistRow>,
        val pending: SetlistSaveBody? = null,
        val saving: Boolean = false,
        val notice: Notice? = null,
        val saves: Int = 0,
        val done: Boolean = false,
    )

    constructor(loaded: SetlistEditorRead) : this(Fields(loaded.role.id, loaded, rows(loaded)))

    val roleId: String get() = s.roleId
    val landed: SetlistEditorRead get() = s.landed
    var rows: List<SetlistRow>
        get() = s.rows
        set(value) { s = s.copy(rows = value) }
    /** The body that may have landed (in flight, or unsettled). Every resend is THIS body (D8). */
    val pending: SetlistSaveBody? get() = s.pending
    val saving: Boolean get() = s.saving
    val notice: Notice? get() = s.notice
    /** Bumped when a save is known stored: the sheet re-reads, toasts and closes. */
    val saves: Int get() = s.saves
    /** A save is known stored and the sheet is closing: nothing is editable or unsaved any more. */
    val done: Boolean get() = s.done

    // MARK: What the screen asks

    val editable: Boolean get() = landed.editable && landed.observed != null
    val worshipNight: Boolean get() = landed.role.worshipNight
    val published: Boolean get() = landed.role.published

    /** Edits are local; none while a body is unsettled (a resend must stay the same body). */
    val canEdit: Boolean get() = !done && editable && pending == null && !saving && notice != Notice.Forbidden && notice != Notice.NotFound

    val isDirty: Boolean get() = !done && fingerprint(rows) != fingerprint(rows(landed))

    val staleLeaderRows: List<Int> get() = rows.indices.filter { rows[it].hasStaleLeader }
    val longKeyRows: List<Int> get() = rows.indices.filter { rows[it].keyTooLong }

    /** What keeps «Guardar» off, in the admin's words; null when nothing does. */
    val blocker: String?
        get() = when {
            staleLeaderRows.isNotEmpty() -> SetlistEditCopy.STALE_LEADER_BLOCKS
            longKeyRows.isNotEmpty() -> SetlistEditCopy.LONG_KEY_BLOCKS
            rows.size > ProposalLimits.SONGS_MAX -> "Un setlist puede tener hasta ${ProposalLimits.SONGS_MAX} canciones."
            else -> null
        }

    /** A refusal only «Volver a cargar» clears: saving the same list again would be refused again. */
    val reloadNeeded: Boolean
        get() = when (notice) {
            Notice.Stale, Notice.DateChanged, Notice.LeadChanged, Notice.NeedsWeb, Notice.Invalid, Notice.NotSaved -> true
            else -> false
        }

    /** «Guardar»: the list differs from what landed, nothing blocks it, nothing is unsettled (D8). */
    val canSave: Boolean get() = canEdit && isDirty && blocker == null && !reloadNeeded

    /** What the confirmation says changes, in plain words (D8). */
    val changes: SetlistChanges get() = SetlistChanges.of(rows(landed), rows)

    // MARK: Editing

    fun add(songId: String, title: String, author: String?, key: String?, previousKeys: List<String>) {
        if (!canEdit || rows.size >= ProposalLimits.SONGS_MAX || rows.any { it.song.songId == songId }) return
        rows = rows + SetlistRow(DraftSong(songId, title, author, key, SetlistKeys.normalize(key ?: ""), null, previousKeys), emptyList())
        clearSettledNotice()
    }

    fun setPreviousKeys(byId: Map<String, List<String>>) {
        rows = rows.map { row -> byId[row.song.songId]?.let { row.copy(song = row.song.copy(previousKeys = it)) } ?: row }
    }

    fun remove(at: Collection<Int>, newTag: () -> String = MedleyTags::random) {
        if (!canEdit) return
        rows = rows.filterIndexed { i, _ -> i !in at }
        renormalize(newTag)
        clearSettledNotice()
    }

    fun move(from: Collection<Int>, to: Int, newTag: () -> String = MedleyTags::random) {
        if (!canEdit) return
        rows = ProposalDraftState.moved(rows, from, to)
        renormalize(newTag)
        clearSettledNotice()
    }

    fun setPlayKey(key: String, at: Int) {
        if (!canEdit || at !in rows.indices) return
        rows = rows.toMutableList().also { it[at] = it[at].copy(song = it[at].song.copy(playKey = SetlistKeys.normalize(key))) }
        clearSettledNotice()
    }

    fun toggleMedley(at: Int, newTag: () -> String = MedleyTags::random) {
        if (!canEdit) return
        apply(MedleyTags.toggle(rows.map { it.song.medleyTag }, at, newTag))
        clearSettledNotice()
    }

    /** A worship night's song names one or two leaders from Lead; a stale one may only be removed. */
    fun setLeads(ids: List<String>, at: Int) {
        if (!canEdit || !worshipNight || at !in rows.indices) return
        val current = rows[at].leads
        val next = mutableListOf<SetlistEditorRead.Lead>()
        for (id in ids) {
            if (next.any { it.id == id }) continue
            val member = landed.leadRoster.firstOrNull { it.id == id }
            if (member != null) {
                next.add(SetlistEditorRead.Lead(member.id, member.name, inLead = true))
            } else {
                // Kept only as it was: never added anew, so it can only be cleared.
                current.firstOrNull { it.id == id }?.let(next::add)
            }
        }
        rows = rows.toMutableList().also { it[at] = it[at].copy(leads = next.take(2)) }
        clearSettledNotice()
    }

    /** A tap on a leader in a row's menu: in, or out. */
    fun toggleLeader(leaderId: String, at: Int) {
        if (at !in rows.indices) return
        val ids = rows[at].leads.map { it.id }.toMutableList()
        if (!ids.remove(leaderId)) ids.add(leaderId)
        setLeads(ids, at)
    }

    private fun renormalize(newTag: () -> String) = apply(MedleyTags.normalize(rows.map { it.song.medleyTag }, newTag))

    private fun apply(tags: List<String?>) {
        rows = rows.mapIndexed { i, row -> if (i < tags.size) row.copy(song = row.song.copy(medleyTag = tags[i])) else row }
    }

    /** A refusal the admin can act on in place (a removed song) closes with the next edit. */
    private fun clearSettledNotice() {
        if (s.notice is Notice.UnknownSong) s = s.copy(notice = null)
    }

    // MARK: Saving

    /** The exact body for the list on screen: built ONCE per save (D8). */
    fun body(): SetlistSaveBody? {
        val observed = landed.observed ?: return null
        return SetlistSaveBody(
            date = landed.role.date,
            observed = observed,
            songs = rows.map { SetlistSaveSong(it.song.songId, SetlistKeys.normalize(it.song.playKey), it.song.medleyTag, it.leads.map { l -> l.id }) },
        )
    }

    /** The body for «Guardar», and the sheet now saving; null when it may not save now. */
    fun beginSave(): SetlistSaveBody? {
        if (!canSave) return null
        val body = body() ?: return null
        s = s.copy(pending = body, saving = true, notice = null)
        return body
    }

    /** «Guardar de nuevo» / «Intentar de nuevo»: the SAME body, never rebuilt from the list. */
    fun beginResend(): SetlistSaveBody? {
        val pending = s.pending ?: return null
        if (saving || (notice != Notice.NotYet && notice != Notice.Retry)) return null
        s = s.copy(saving = true, notice = null)
        return pending
    }

    /** What one save's answer does. True when the sheet must read the setlist again to settle it. */
    fun finishSave(outcome: SetlistSaveOutcome): Boolean {
        s = s.copy(saving = false)
        return when (outcome) {
            SetlistSaveOutcome.Saved -> {
                s = s.copy(pending = null, done = true, saves = s.saves + 1)
                false
            }
            SetlistSaveOutcome.Retry -> {
                s = s.copy(notice = Notice.Retry)
                false
            }
            SetlistSaveOutcome.Unknown -> {
                s = s.copy(notice = Notice.Checking)
                true
            }
            is SetlistSaveOutcome.Refused -> {
                // «Stale» may be this very body landing first: one read decides before «no se guardaron» (A1).
                if (outcome.code == "stale_revision" || outcome.code == "bootstrap_completed_reload") {
                    s = s.copy(notice = Notice.Checking)
                    true
                } else {
                    s = s.copy(pending = null, notice = notice(outcome.status, outcome.code, outcome.position))
                    false
                }
            }
        }
    }

    /**
     * The read after an unknown answer (or a resend answered «stale»), D8's protocol: the stored list equals the sent
     * one → saved; the setlist is exactly as the phone read it → nothing landed YET; it can't be compared any more (not
     * editable from the phone) → still «maybe»; otherwise someone else wrote → stale.
     */
    fun settle(read: SetlistEditorRead) {
        val sent = s.pending ?: return
        if (notice != Notice.Checking && notice != Notice.NotYet && notice != Notice.UnknownUnread) return
        s = when {
            read.editable && stored(read) == sent(sent) -> s.copy(pending = null, notice = null, done = true, saves = s.saves + 1)
            // A draft overlay or a duplicate hides the stored list: «no se guardaron» would be a guess.
            !read.editable -> s.copy(notice = Notice.UnknownUnread)
            read.observed == sent.observed && read.role.date == sent.date -> s.copy(notice = Notice.NotYet)
            else -> s.copy(pending = null, notice = Notice.Stale)
        }
    }

    /** The read after an unknown answer failed: still «maybe». */
    fun settleFailed() {
        if (s.pending == null) return
        s = s.copy(notice = Notice.UnknownUnread)
    }

    /** «Revisar de nuevo»: the sheet reads again; the notice says so meanwhile. */
    fun beginCheck(): Boolean {
        if (s.pending == null || saving || (notice != Notice.NotYet && notice != Notice.UnknownUnread)) return false
        s = s.copy(notice = Notice.Checking)
        return true
    }

    /** «Volver a cargar» / «Descartar y volver a cargar»: the ONE path that adopts what the server holds. */
    fun reload(fresh: SetlistEditorRead) {
        if (saving) return
        s = SetlistEditState(fresh).s
    }

    /** Closes a notice the admin has read, when nothing hangs on it. */
    fun dismissNotice() {
        if (s.notice is Notice.UnknownSong) s = s.copy(notice = null)
    }

    fun copy(): SetlistEditState = SetlistEditState(s)

    override fun equals(other: Any?): Boolean = other is SetlistEditState && other.s == s

    override fun hashCode(): Int = s.hashCode()

    /** One row as the writer stores it: song, normalized key, its medley GROUP and its leaders. */
    data class Fingerprint(val songId: String, val playKey: String, val group: Int?, val leadIds: List<String>)

    companion object {
        private fun rows(read: SetlistEditorRead): List<SetlistRow> {
            if (!read.editable) return emptyList()
            return read.songs.map { song ->
                SetlistRow(
                    // Normalized on load, and the landed fingerprint is normalized too, so this alone never marks the
                    // list changed (D6).
                    song = DraftSong(song.songId, song.title, song.author, song.originalKey, SetlistKeys.normalize(song.playKey), song.medleyTag, read.previousKeys[song.songId].orEmpty()),
                    leads = if (read.role.worshipNight) song.leads else emptyList(),
                )
            }
        }

        fun notice(status: Int, code: String, position: Int?): Notice = when (code) {
            "stale_revision", "bootstrap_completed_reload" -> Notice.Stale
            "date_changed" -> Notice.DateChanged
            "unknown_song" -> Notice.UnknownSong(position?.let { it - 1 })
            "lead_changed" -> Notice.LeadChanged
            "invalid_content", "integrity_conflict", "ambiguous_target" -> Notice.NeedsWeb
            "forbidden" -> Notice.Forbidden
            "not_found" -> Notice.NotFound
            else -> if (status == 400) Notice.Invalid else Notice.NotSaved
        }

        /** Tags are text the server keeps, but only who is linked with whom is compared. */
        private fun groups(tags: List<String?>): List<Int?> {
            var next = 0
            val out = mutableListOf<Int?>()
            tags.forEachIndexed { i, tag ->
                if (tag.isNullOrEmpty()) {
                    out.add(null)
                    return@forEachIndexed
                }
                val previous = if (i > 0) out[i - 1] else null
                if (previous != null && tags[i - 1] == tag) {
                    out.add(previous)
                } else {
                    out.add(next)
                    next += 1
                }
            }
            return out
        }

        fun fingerprint(rows: List<SetlistRow>): List<Fingerprint> {
            val g = groups(rows.map { it.song.medleyTag })
            return rows.mapIndexed { i, row -> Fingerprint(row.song.songId, SetlistKeys.normalize(row.song.playKey), g[i], row.leads.map { it.id }) }
        }

        fun stored(read: SetlistEditorRead): List<Fingerprint> {
            val g = groups(read.songs.map { it.medleyTag })
            return read.songs.mapIndexed { i, song -> Fingerprint(song.songId, SetlistKeys.normalize(song.playKey), g[i], song.leads.map { it.id }) }
        }

        fun sent(body: SetlistSaveBody): List<Fingerprint> {
            val g = groups(body.songs.map { it.medleyTag })
            return body.songs.mapIndexed { i, song -> Fingerprint(song.songId, song.playKey, g[i], song.leadIds) }
        }
    }
}

/** What a save changes, for the confirmation (D8): added, removed, moved, keys. */
data class SetlistChanges(
    val added: List<String> = emptyList(),
    val removed: List<String> = emptyList(),
    val moved: Boolean = false,
    val keys: List<String> = emptyList(),
    val medleys: Boolean = false,
    val leaders: Boolean = false,
    val clears: Boolean = false,
) {
    /** The lines the confirmation lists. */
    val lines: List<String>
        get() = buildList {
            if (added.isNotEmpty()) add("Agregas: ${added.joinToString(", ")}")
            if (removed.isNotEmpty()) add("Quitas: ${removed.joinToString(", ")}")
            if (moved) add("Cambia el orden")
            if (keys.isNotEmpty()) add("Tonos: ${keys.joinToString(", ")}")
            if (medleys) add("Cambian los medleys")
            if (leaders) add("Cambia quién dirige")
        }

    companion object {
        fun of(before: List<SetlistRow>, after: List<SetlistRow>): SetlistChanges {
            val beforeIds = before.map { it.song.songId }
            val afterIds = after.map { it.song.songId }
            val common = afterIds.filter { it in beforeIds }
            val keys = mutableListOf<String>()
            var leaders = false
            for (row in after) {
                val old = before.firstOrNull { it.song.songId == row.song.songId } ?: continue
                if (SetlistKeys.normalize(old.song.playKey) != SetlistKeys.normalize(row.song.playKey)) {
                    keys.add(if (row.song.playKey.isEmpty()) "${row.song.title}: sin tono" else "${row.song.title}: ${Transpose.shown(row.song.playKey)}")
                }
                if (old.leads.map { it.id } != row.leads.map { it.id }) leaders = true
            }
            return SetlistChanges(
                added = after.filter { it.song.songId !in beforeIds }.map { it.song.title },
                removed = before.filter { it.song.songId !in afterIds }.map { it.song.title },
                moved = beforeIds.filter { it in afterIds } != common,
                keys = keys,
                medleys = links(before) != links(after),
                leaders = leaders,
                clears = before.isNotEmpty() && after.isEmpty(),
            )
        }

        /** Who is linked with whom in a medley, by song: what «Cambian los medleys» compares. */
        private fun links(rows: List<SetlistRow>): Set<String> {
            val tags = rows.map { it.song.medleyTag }
            return (0 until (rows.size - 1).coerceAtLeast(0)).filter { MedleyTags.linked(tags, it) }
                .map { rows[it].song.songId + "|" + rows[it + 1].song.songId }.toSet()
        }
    }
}

// MARK: The words (D10)

/** Every line the sheet shows. The server's codes are data: no server text reaches the screen. */
object SetlistEditCopy {
    const val TITLE = "Editar setlist"
    const val SUBTITLE = "Canciones, tonos y medleys"
    const val SAVED = "Setlist guardado"
    const val CONFIRM_TITLE = "¿Guardar el setlist?"
    const val NOTICE_PUBLISHED = "Se avisará al equipo."
    const val NOTICE_DRAFT = "Es un borrador: no se avisa a nadie todavía."
    const val CLEARS = "El setlist quedará vacío."
    const val STALE_LEADER_BLOCKS = "Quita a quien ya no está en Lead para poder guardar."
    const val LONG_KEY_BLOCKS = "Un tono es demasiado largo (máximo 24). Elige otro para poder guardar."
    const val STALE_LEADER = "Ya no está en Lead"
    const val UNNAMED_LEADER = "Alguien que ya no está en Lead"
    const val LONG_KEY = "Tono demasiado largo (máximo 24)"
    const val READ_ONLY_WEB = "Este setlist no se puede editar aquí; revísalo en la web."
    const val CHECKING = "Revisando si se guardó…"
    const val UNKNOWN = "No sabemos si se guardó."

    // The sheet's own words (Views/SetlistEditViews.swift).
    const val LOAD_FAILED = "No se pudo abrir el setlist."
    const val CLOSE = "Cerrar"
    const val SAVE = "Guardar"
    const val SAVING = "Guardando…"
    const val CANCEL = "Cancelar"
    const val LEAVE_TITLE = "¿Salir sin guardar?"
    const val LEAVE_CONFIRM = "Salir sin guardar"
    const val KEEP_EDITING = "Seguir editando"
    const val TRY_AGAIN = "Intentar de nuevo"
    const val CHECK_AGAIN = "Revisar de nuevo"
    const val SAVE_AGAIN = "Guardar de nuevo"
    const val DISCARD_AND_RELOAD = "Descartar y volver a cargar"
    const val RELOAD = "Volver a cargar"
    const val RELOADING = "Cargando…"
    const val HEAD_EYEBROW = "SETLIST"
    const val HEAD_PUBLISHED = "Publicado: guardar avisa al equipo"
    const val HEAD_DRAFT = "Borrador: guardar no avisa a nadie"
    const val HEAD_WORSHIP_NIGHT = "Noche de alabanza: cada canción puede tener quién la dirige"
    const val SONGS_TITLE = "Canciones"
    const val REORDER_HINT = "Mantén presionada para mover o quitar"
    const val NO_SONGS = "Este setlist no tiene canciones."
    const val MOVE_UP = "Subir"
    const val MOVE_DOWN = "Bajar"
    const val REMOVE_SONG = "Quitar del setlist"
    const val ADD_SONGS = "Agregar canciones"
    const val NO_LEADER = "Sin quién dirige"
    const val PICK_LEADER = "Elegir quién dirige"

    fun played(day: String): String = "Se tocó el ${SetlistDay.label(day)}"
    fun leaders(names: List<String>): String = if (names.isEmpty()) NO_LEADER else "Dirige: ${names.joinToString(", ")}"
    fun removeLeader(name: String?): String = "Quitar a ${name ?: UNNAMED_LEADER}"

    /** The read-only line for each issue the web gate answers. */
    fun issue(issue: String?): String = when (issue) {
        "duplicate" -> "Este servicio tiene más de un setlist guardado. Resuélvelo en la web antes de editar."
        "draft_conflict" -> "Hay un borrador sin publicar de este setlist en Studio. Publícalo o descártalo en la web antes de editar."
        "invalid_target" -> "El setlist de este servicio tiene datos inconsistentes. Revísalo en la web."
        "invalid_content" -> "El setlist guardado tiene canciones inválidas. Revísalo en la web antes de editar."
        else -> READ_ONLY_WEB
    }

    fun line(notice: SetlistEditState.Notice): String = when (notice) {
        SetlistEditState.Notice.Stale -> "Alguien cambió este servicio o su setlist mientras editabas. Tus cambios no se guardaron."
        SetlistEditState.Notice.DateChanged -> "La fecha del servicio cambió. Tus cambios no se guardaron."
        is SetlistEditState.Notice.UnknownSong -> "Una de las canciones ya no está en el catálogo. Quítala y guarda de nuevo."
        SetlistEditState.Notice.LeadChanged -> "Cambió quién está en Lead mientras editabas. Tus cambios no se guardaron."
        SetlistEditState.Notice.NeedsWeb -> "Este setlist tiene un problema; arréglalo en la web."
        SetlistEditState.Notice.Invalid -> "No se pudo guardar (la app envió algo que el servidor no acepta)."
        SetlistEditState.Notice.Forbidden -> "Ya no tienes permiso para editar setlists."
        SetlistEditState.Notice.NotFound -> "Este servicio ya no existe."
        SetlistEditState.Notice.Retry -> "No se pudo guardar; intenta de nuevo."
        SetlistEditState.Notice.NotSaved -> "No se pudo guardar."
        SetlistEditState.Notice.Checking -> CHECKING
        SetlistEditState.Notice.NotYet -> "Todavía no aparece guardado."
        SetlistEditState.Notice.UnknownUnread -> UNKNOWN
    }

    /** The buttons a notice's banner offers, in order. */
    enum class Action(val label: String) { Recheck(CHECK_AGAIN), Resend(SAVE_AGAIN), Discard(DISCARD_AND_RELOAD), Retry(TRY_AGAIN), Reload(RELOAD) }

    fun actions(notice: SetlistEditState.Notice): List<Action> = when (notice) {
        SetlistEditState.Notice.NotYet -> listOf(Action.Recheck, Action.Resend)
        SetlistEditState.Notice.UnknownUnread -> listOf(Action.Recheck, Action.Discard)
        SetlistEditState.Notice.Retry -> listOf(Action.Retry)
        SetlistEditState.Notice.Stale, SetlistEditState.Notice.DateChanged, SetlistEditState.Notice.LeadChanged,
        SetlistEditState.Notice.NeedsWeb, SetlistEditState.Notice.Invalid, SetlistEditState.Notice.NotSaved -> listOf(Action.Reload)
        else -> emptyList()
    }

    /**
     * Every code a save can answer, and the notice it becomes (null: unknown, a read settles it). The test pins this
     * list against the contract fixture's `codes`, so a code the server can answer always has words here.
     */
    val codes: Map<String, SetlistEditState.Notice?> = mapOf(
        "idempotency_mismatch" to SetlistEditState.Notice.NotSaved,
        "idempotency_key_retired" to SetlistEditState.Notice.NotSaved,
        "bootstrap_completed_reload" to SetlistEditState.Notice.Stale,
        "bootstrap_outcome_unknown" to null,
        "target_has_orphaned_dependencies" to SetlistEditState.Notice.NotSaved,
        "role_date_has_dependencies" to SetlistEditState.Notice.NotSaved,
        "role_has_dependencies" to SetlistEditState.Notice.NotSaved,
        "legacy_approval_unverified" to SetlistEditState.Notice.NotSaved,
        "stale_revision" to SetlistEditState.Notice.Stale,
        "ambiguous_target" to SetlistEditState.Notice.NeedsWeb,
        "integrity_conflict" to SetlistEditState.Notice.NeedsWeb,
        "invalid_request" to SetlistEditState.Notice.Invalid,
        "forbidden" to SetlistEditState.Notice.Forbidden,
        "not_found" to SetlistEditState.Notice.NotFound,
        "date_changed" to SetlistEditState.Notice.DateChanged,
        "invalid_content" to SetlistEditState.Notice.NeedsWeb,
        "unknown_song" to SetlistEditState.Notice.UnknownSong(null),
        "key_too_long" to SetlistEditState.Notice.Invalid,
        "leads_not_allowed" to SetlistEditState.Notice.Invalid,
        "lead_changed" to SetlistEditState.Notice.LeadChanged,
        "outcome_unknown" to null,
        "unavailable" to SetlistEditState.Notice.Retry,
    )
}

/** A `YYYY-MM-DD` day as «20 dic», read as a calendar day (never an instant). */
object SetlistDay {
    fun label(day: String): String {
        if (ServiceDay.parse(day.take(10)) == null) return day
        val leaf = ServiceDay.leaf(day.take(10))
        return "${leaf.second} ${leaf.third}"
    }
}

// MARK: The sheet's controller

/** The editor's read, as the iPhone's AppModel answers it. */
sealed interface SetlistLoad {
    data class Loaded(val read: SetlistEditorRead) : SetlistLoad
    /** `403`: not an admin (any more). */
    data object Forbidden : SetlistLoad
    /** `404`: the service is gone. */
    data object Missing : SetlistLoad
    /** Offline, 503 or a server error; empty after a sign-out. */
    data class Failed(val message: String) : SetlistLoad
}

/**
 * «Editar setlist» for one service (the iPhone's `SetlistEditSheet` without the drawing). The screen edits through
 * [edit]; every answer goes through [SetlistEditState]. When a save is known stored, [State.closed] counts it: the
 * toast and the reads are on their way, and the sheet closes.
 */
class SetlistEditController(private val roleId: String, private val calls: Calls) {
    class Calls(
        val load: suspend (roleId: String) -> SetlistLoad,
        val save: suspend (roleId: String, body: SetlistSaveBody) -> SetlistSaveOutcome,
        /** «Tonos anteriores» for songs just added; empty when it cannot be read. */
        val previousKeys: suspend (songIds: List<String>) -> Map<String, List<String>>,
        /** After a save known stored: the toast and the lists (and the page) read again. */
        val saved: suspend () -> Unit,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, drafts: DraftServicesStore): Calls = Calls(
                load = { id ->
                    when (val read = adminRead(app) { api.setlistEditor(id) }) {
                        is AdminRead.Loaded -> SetlistLoad.Loaded(read.value)
                        AdminRead.Forbidden -> SetlistLoad.Forbidden
                        AdminRead.Missing -> SetlistLoad.Missing
                        is AdminRead.Failed -> SetlistLoad.Failed(read.message)
                    }
                },
                save = { id, body -> adminGuarded(app, SetlistSaveOutcome.Unknown) { api.saveSetlist(id, body) } },
                previousKeys = { ids -> adminGuarded(app, emptyMap()) { api.previousKeys(ids) } },
                saved = { drafts.edited(AppToast.good(SetlistEditCopy.SAVED)) },
            )
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        data object Ready : Phase
        data object Forbidden : Phase
        data object Missing : Phase
        data class Failed(val message: String) : Phase
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val edit: SetlistEditState? = null,
        val reloading: Boolean = false,
        /** A save known stored: the sheet closes. */
        val closed: Int = 0,
    ) {
        /** «Cerrar» asks first: unsaved work, or a body whose fate is unknown. */
        val asksBeforeLeaving: Boolean get() = edit?.isDirty == true || edit?.pending != null

        /** The confirmation's message: what changes, an emptied list, and whether the team hears of it. */
        val confirmation: String
            get() {
                val edit = edit ?: return ""
                val changes = edit.changes
                val lines = changes.lines.toMutableList()
                if (changes.clears) lines.add(SetlistEditCopy.CLEARS)
                lines.add(if (edit.published) SetlistEditCopy.NOTICE_PUBLISHED else SetlistEditCopy.NOTICE_DRAFT)
                return lines.joinToString("\n")
            }
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()
    private var edit: SetlistEditState? = null

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(edit = edit?.copy())
    }

    /** Any edit of the list (move, remove, key, medley, leaders), then the screen sees it. */
    fun edit(change: (SetlistEditState) -> Unit) {
        edit?.let(change)
        publish()
    }

    suspend fun load() {
        publish { it.copy(phase = Phase.Loading) }
        when (val read = calls.load(roleId)) {
            is SetlistLoad.Loaded -> {
                edit = SetlistEditState(read.read)
                publish { it.copy(phase = Phase.Ready) }
            }
            SetlistLoad.Forbidden -> publish { it.copy(phase = Phase.Forbidden) }
            SetlistLoad.Missing -> publish { it.copy(phase = Phase.Missing) }
            is SetlistLoad.Failed -> publish { it.copy(phase = Phase.Failed(read.message.ifEmpty { SetlistEditCopy.LOAD_FAILED })) }
        }
    }

    /** «Volver a cargar» / «Descartar y volver a cargar»: the one place the sheet adopts what the server holds. */
    suspend fun reload() {
        if (edit?.saving == true) return
        publish { it.copy(reloading = true) }
        val read = calls.load(roleId)
        when (read) {
            is SetlistLoad.Loaded -> edit?.reload(read.read)
            SetlistLoad.Forbidden -> publish { it.copy(phase = Phase.Forbidden) }
            SetlistLoad.Missing -> publish { it.copy(phase = Phase.Missing) }
            is SetlistLoad.Failed -> Unit // the notice stays; the admin can try again
        }
        publish { it.copy(reloading = false) }
    }

    /** «Guardar», after its confirmation. */
    suspend fun save() {
        val body = edit?.beginSave() ?: return
        send(body)
    }

    /** «Guardar de nuevo» / «Intentar de nuevo»: the SAME body the first attempt sent. */
    suspend fun resend() {
        val body = edit?.beginResend() ?: return
        send(body)
    }

    private suspend fun send(body: SetlistSaveBody) {
        publish()
        val outcome = calls.save(roleId, body)
        val mustRead = edit?.finishSave(outcome) == true
        publish()
        if (mustRead) settle() else landedIfDone()
    }

    /** «Revisar de nuevo». */
    suspend fun recheck() {
        if (edit?.beginCheck() != true) return
        publish()
        settle()
    }

    /** One read decides what an unknown answer was (D8). */
    private suspend fun settle() {
        when (val read = calls.load(roleId)) {
            is SetlistLoad.Loaded -> edit?.settle(read.read)
            else -> edit?.settleFailed()
        }
        publish()
        landedIfDone()
    }

    private suspend fun landedIfDone() {
        if (edit?.done != true) return
        publish { it.copy(closed = it.closed + 1) }
        calls.saved()
    }

    /** A song picked from the Biblioteca, then its «Tonos anteriores». */
    suspend fun add(song: LibrarySong) {
        edit { it.add(song.id, song.title, song.artist, song.key, emptyList()) }
        val keys = calls.previousKeys(listOf(song.id))
        edit { it.setPreviousKeys(keys) }
    }

    /** «Subir» / «Bajar» on the row with [rowId] (found by its identity: the list may have changed under a menu). */
    fun step(rowId: String, delta: Int) = edit { state ->
        val i = state.rows.indexOfFirst { it.id == rowId }
        val to = i + delta
        if (i < 0 || to !in state.rows.indices) return@edit
        state.move(listOf(i), if (delta > 0) to + 1 else to)
    }

    /** A drag of the row [moving] over the row [target]. */
    fun move(moving: String, target: String) = edit { state ->
        val from = state.rows.indexOfFirst { it.id == moving }
        val to = state.rows.indexOfFirst { it.id == target }
        if (moving == target || from < 0 || to < 0) return@edit
        state.move(listOf(from), if (to > from) to + 1 else to)
    }

    fun removeSong(rowId: String) = edit { state ->
        val i = state.rows.indexOfFirst { it.id == rowId }
        if (i >= 0) state.remove(listOf(i))
    }

    fun setKey(rowId: String, key: String) = edit { state ->
        val i = state.rows.indexOfFirst { it.id == rowId }
        if (i >= 0) state.setPlayKey(key, i)
    }

    fun toggleLeader(rowId: String, leaderId: String) = edit { state ->
        val i = state.rows.indexOfFirst { it.id == rowId }
        if (i >= 0) state.toggleLeader(leaderId, i)
    }
}
