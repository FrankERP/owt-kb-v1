package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.ResolverStyle

// A Lead proposes a service's setlist from the app (ADR-0091 W1; the iPhone's API/Proposals.swift and the logic of
// Views/ProposalViews.swift). The server's writer is the web's (`app/utils/proposalSaveCommit.ts`); this file holds the
// app's side of the contract:
//
//  - the editor read (`GET /api/app/v1/proposals/{roleId}`, app/utils/appProposalEditor.ts);
//  - the save body, key for key as `native/contract/proposal-save-body.json` says, because the server ignores a key it
//    does not know and treats a missing notes field as empty;
//  - `ProposalDraftState`, the one place that decides what a save's answer does to the lead's work. Its rule: the
//    lead's edits are never discarded, and the editor never adopts a revision the lead did not see land.
//
// The status, a thread message and a message's outcome are shared with the admin's screens (ProposalThread.kt).

// MARK: The wire

/** `GET /api/app/v1/proposals/{roleId}`. */
@Serializable
data class ProposalEditorResponse(
    val role: Role,
    val observed: ObservedTarget,
    val proposal: Proposal? = null,
    val serviceThread: ServiceThread = ServiceThread(),
) {
    @Serializable
    data class Role(val id: String, val kind: ServiceKind, val date: String, val title: String)

    @Serializable
    data class Song(
        val songId: String,
        val title: String,
        val author: String? = null,
        val key: String? = null,
        @SerialName("play_key") val playKey: String = "",
        @SerialName("medley_tag") val medleyTag: String? = null,
        @SerialName("previous_keys") val previousKeys: List<String> = emptyList(),
    )

    @Serializable
    data class Contributor(val name: String, val mine: Boolean = false)

    @Serializable
    data class Proposal(
        /** A string on the wire; [proposalStatus] reads it (null for a status this build does not know). */
        val status: String,
        val songs: List<Song> = emptyList(),
        val contributors: List<Contributor> = emptyList(),
        val teamNotes: String = "",
        val pastorMessage: String = "",
        val adminNotes: String? = null,
        /** When the last review landed; its message, when it wrote one, carries the same instant. */
        val reviewedAt: String? = null,
        val messages: List<ThreadMessage> = emptyList(),
    ) {
        val proposalStatus: ProposalStatus? get() = ProposalStatus.from(status)
    }

    @Serializable
    data class ServiceThread(val messages: List<ThreadMessage> = emptyList(), val pastorMessage: String? = null)
}

/** One row of the save body: the server's spelling, `medley_tag` always present (`null` = none). */
data class ProposalSaveSong(val songId: String, val playKey: String, val medleyTag: String?) {
    fun json(): JsonObject = JsonObject(
        mapOf(
            "songId" to JsonPrimitive(songId),
            "play_key" to JsonPrimitive(playKey),
            "medley_tag" to (medleyTag?.let { JsonPrimitive(it) } ?: JsonNull),
        ),
    )
}

/**
 * `POST /api/app/v1/proposals`. Every notes field is always sent: an omitted `teamNotes` would erase the stored team
 * notes, and `pastorMessage` is sent cleared (`""`) as the web sends it.
 */
data class ProposalSaveBody(
    val roleId: String,
    val observed: ObservedTarget,
    val songs: List<ProposalSaveSong>,
    val leadNotes: String,
    val teamNotes: String,
    val pastorMessage: String,
    val status: ProposalStatus,
) {
    fun json(): JsonObject = JsonObject(
        mapOf(
            "roleId" to JsonPrimitive(roleId),
            "observed" to observed.json(),
            "songs" to JsonArray(songs.map { it.json() }),
            "leadNotes" to JsonPrimitive(leadNotes),
            "teamNotes" to JsonPrimitive(teamNotes),
            "pastorMessage" to JsonPrimitive(pastorMessage),
            "status" to JsonPrimitive(status.wire),
        ),
    )

    fun encoded(): ByteArray = json().toString().encodeToByteArray()
}

/** The writer's 200: the proposal's id, its new revision (`null` when the read-back failed) and its status. */
@Serializable
data class ProposalSaveResponse(
    @SerialName("_id") val id: String? = null,
    @SerialName("_rev") val rev: String? = null,
    val status: String,
    /** The thread after the save; `null` when the server could not read it back: keep what is shown, never blank it. */
    val messages: List<ThreadMessage>? = null,
) {
    val proposalStatus: ProposalStatus? get() = ProposalStatus.from(status)
}

/** What became of one save, as the editor needs it. */
sealed interface ProposalSaveOutcome {
    data class Saved(val answer: ProposalSaveResponse) : ProposalSaveOutcome
    /** `409`, with the server's code (`stale_revision`, `integrity_conflict`, …). */
    data class Conflict(val code: String) : ProposalSaveOutcome
    /** `403`: no longer a Lead of a published service, or no longer in Alabanza. */
    data object Forbidden : ProposalSaveOutcome
    /** `400`: the server refused the body (a limit the app should have caught first). */
    data object Invalid : ProposalSaveOutcome
    /** `503`, any other status, a timeout or a lost answer: the save may or may not have landed. */
    data object Failed : ProposalSaveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): ProposalSaveOutcome = when (status) {
            in 200..299 -> runCatching { BackstageJson.decodeFromString(ProposalSaveResponse.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Saved(it) } ?: Failed
            400 -> Invalid
            403 -> Forbidden
            409 -> Conflict(WireRefusal.code(body).orEmpty())
            else -> Failed
        }
    }
}

/**
 * The writer's `isThreadOpen` (app/utils/proposalThread.ts): the conversation stays open through the service day, in
 * Mexico City, whatever the phone's own zone. A date that is not a day is closed, as the server fails closed.
 */
object ProposalThreadRule {
    private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
    private val DAY: DateTimeFormatter = DateTimeFormatter.ofPattern("uuuu-MM-dd").withResolverStyle(ResolverStyle.STRICT)

    fun isOpen(serviceDate: String, nowMillis: Long = System.currentTimeMillis()): Boolean {
        val day = serviceDate.take(10)
        if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(day)) return false
        // A day that does not exist (2026-02-30) is closed, as the server's date check refuses it.
        val parsed = runCatching { LocalDate.parse(day, DAY) }.getOrNull() ?: return false
        return parsed.toString() >= Instant.ofEpochMilli(nowMillis).atZone(CDMX).toLocalDate().toString()
    }
}

// MARK: The editor's state

/** One song in the lead's draft (and, with its leaders, a row of «Editar setlist»). */
data class DraftSong(
    val songId: String,
    val title: String,
    val author: String?,
    /** The song's own key in the library. */
    val key: String?,
    val playKey: String,
    val medleyTag: String?,
    val previousKeys: List<String>,
    /** The row's own identity: a stored proposal may list one song twice (legacy data). */
    val rowId: String = java.util.UUID.randomUUID().toString(),
) {
    val id: String get() = rowId
}

/**
 * The proposal editor's state and every transition a save's answer causes (W1 spec D5). Pure: no network, no clock.
 * Mutable like the iPhone's struct; [copy] gives the snapshot a screen observes.
 */
class ProposalDraftState private constructor(private var s: Fields) {
    enum class Notice {
        /** Someone else changed it, or this save's result could not be read back: «Propuesta actualizada · Recargar». */
        ReloadNeeded,
        /** A conflict reloading would not fix: «Este servicio necesita que un admin lo revise». */
        NeedsAdmin,
        /** The save did not answer: «No se pudo guardar». Nothing changed here. */
        NotSaved,
        /** `403`: «Ya no puedes proponer para este servicio». */
        Forbidden,
        /** `400`: a limit or a value the server refused. */
        Invalid,
    }

    private data class Snapshot(val songs: List<List<String>>, val teamNotes: String, val leadNotes: String, val pastorMessage: String) {
        val withoutLeadNotes: Snapshot get() = copy(leadNotes = "")
    }

    private data class Fields(
        val roleId: String,
        val observed: ObservedTarget,
        val status: ProposalStatus?,
        val songs: List<DraftSong>,
        val teamNotes: String,
        val leadNotes: String,
        val pastorMessage: String,
        val saving: ProposalStatus? = null,
        val notice: Notice? = null,
        val postingMessage: Boolean = false,
        val savedSnapshot: Snapshot? = null,
        val sendingSnapshot: Snapshot? = null,
    )

    constructor(
        roleId: String,
        observed: ObservedTarget,
        status: ProposalStatus?,
        songs: List<DraftSong>,
        teamNotes: String,
        leadNotes: String,
        pastorMessage: String,
    ) : this(Fields(roleId, observed, status, songs, teamNotes, leadNotes, pastorMessage)) {
        s = s.copy(savedSnapshot = snapshot())
    }

    val roleId: String get() = s.roleId
    val observed: ObservedTarget get() = s.observed
    val status: ProposalStatus? get() = s.status
    var songs: List<DraftSong>
        get() = s.songs
        set(value) { s = s.copy(songs = value) }
    var teamNotes: String
        get() = s.teamNotes
        set(value) { s = s.copy(teamNotes = value) }
    /**
     * A note to the admins, sent only while no proposal exists yet (the web's rule); after that the note is a message
     * in the proposal's thread.
     */
    var leadNotes: String
        get() = s.leadNotes
        set(value) { s = s.copy(leadNotes = value) }
    var pastorMessage: String
        get() = s.pastorMessage
        set(value) { s = s.copy(pastorMessage = value) }
    val saving: ProposalStatus? get() = s.saving
    val notice: Notice? get() = s.notice
    /** A thread message is in flight (W1b). Saving and «Recargar» wait for it. */
    val postingMessage: Boolean get() = s.postingMessage

    // MARK: What the screen asks

    val proposalExists: Boolean get() = s.observed.exists
    val isApproved: Boolean get() = s.status == ProposalStatus.Approved
    val isSaving: Boolean get() = s.saving != null
    val reloadNeeded: Boolean get() = s.notice == Notice.ReloadNeeded

    /** Both actions: never while a save is in flight, never once a reload is needed, never on an approved proposal. */
    val canSave: Boolean get() = !isSaving && !postingMessage && !reloadNeeded && !isApproved && limitProblem == null

    /** The composer under the conversation: once the proposal exists (approved too), never while something is in flight. */
    val canPostMessage: Boolean get() = proposalExists && !isSaving && !postingMessage

    /** «Recargar» waits for a message in flight. */
    val canReload: Boolean get() = !postingMessage

    val isDirty: Boolean get() = !isApproved && snapshot() != s.savedSnapshot

    /** A limit the server would refuse, in the lead's words; null when the draft fits. */
    val limitProblem: String?
        get() {
            if (songs.size > ProposalLimits.SONGS_MAX) return "Una propuesta puede tener hasta ${ProposalLimits.SONGS_MAX} canciones."
            val texts = listOf(teamNotes, pastorMessage) + (if (proposalExists) emptyList() else listOf(leadNotes))
            if (texts.any { !ProposalLimits.fits(it) }) return "Cada nota puede tener hasta ${ProposalLimits.NOTES_MAX} caracteres."
            return null
        }

    // MARK: Editing

    fun add(songId: String, title: String, author: String?, key: String?, previousKeys: List<String>) {
        if (isApproved || songs.any { it.songId == songId }) return
        songs = songs + DraftSong(songId, title, author, key, key ?: "", null, previousKeys)
    }

    fun setPreviousKeys(byId: Map<String, List<String>>) {
        songs = songs.map { song -> byId[song.songId]?.let { song.copy(previousKeys = it) } ?: song }
    }

    fun remove(at: Collection<Int>, newTag: () -> String = MedleyTags::random) {
        if (isApproved) return
        songs = songs.filterIndexed { i, _ -> i !in at }
        renormalize(newTag)
    }

    fun move(from: Collection<Int>, to: Int, newTag: () -> String = MedleyTags::random) {
        if (isApproved) return
        songs = moved(songs, from, to)
        renormalize(newTag)
    }

    fun setPlayKey(key: String, at: Int) {
        if (isApproved || at !in songs.indices) return
        songs = songs.toMutableList().also { it[at] = it[at].copy(playKey = key) }
    }

    fun toggleMedley(at: Int, newTag: () -> String = MedleyTags::random) {
        if (isApproved) return
        apply(MedleyTags.toggle(songs.map { it.medleyTag }, at, newTag))
    }

    private fun renormalize(newTag: () -> String) = apply(MedleyTags.normalize(songs.map { it.medleyTag }, newTag))

    private fun apply(tags: List<String?>) {
        songs = songs.mapIndexed { i, song -> if (i < tags.size) song.copy(medleyTag = tags[i]) else song }
    }

    // MARK: Saving

    /** The body for a save, and the editor now «saving»; null when it may not save now. */
    fun beginSave(target: ProposalStatus): ProposalSaveBody? {
        if (!canSave || (target != ProposalStatus.Draft && target != ProposalStatus.Pending)) return null
        s = s.copy(saving = target, notice = null, sendingSnapshot = snapshot())
        return body(target)
    }

    /** The exact body the server receives for this draft (the web editor's payload). */
    fun body(target: ProposalStatus): ProposalSaveBody = ProposalSaveBody(
        roleId = roleId,
        observed = observed,
        songs = songs.map { ProposalSaveSong(it.songId, it.playKey, it.medleyTag) },
        leadNotes = if (proposalExists) "" else leadNotes,
        teamNotes = teamNotes,
        pastorMessage = pastorMessage,
        status = target,
    )

    /** What one save's answer does. The draft on screen is never replaced here: only [reload] adopts the server's. */
    fun finishSave(outcome: ProposalSaveOutcome) {
        val sent = s.sendingSnapshot
        s = s.copy(saving = null, sendingSnapshot = null)
        when (outcome) {
            is ProposalSaveOutcome.Saved -> {
                val answer = outcome.answer
                s = s.copy(status = answer.proposalStatus ?: s.status)
                val id = answer.id
                val rev = answer.rev
                if (id != null && rev != null) {
                    val wasFirst = !observed.exists
                    s = s.copy(observed = ObservedTarget.Single(id, rev), notice = null)
                    // What was sent is now saved. A first save also takes the note to the admins out of the
                    // fingerprint, as it leaves the payload.
                    if (sent != null) s = s.copy(savedSnapshot = if (wasFirst) sent.withoutLeadNotes else sent)
                } else {
                    // The commit landed but its new revision could not be read back: the next save waits for
                    // «Recargar». `observed` stays as it was (never a guessed revision).
                    if (sent != null) s = s.copy(savedSnapshot = sent)
                    s = s.copy(notice = Notice.ReloadNeeded)
                }
            }
            is ProposalSaveOutcome.Conflict -> s = s.copy(notice = if (outcome.code in reloadCodes) Notice.ReloadNeeded else Notice.NeedsAdmin)
            ProposalSaveOutcome.Forbidden -> s = s.copy(notice = Notice.Forbidden)
            ProposalSaveOutcome.Invalid -> s = s.copy(notice = Notice.Invalid)
            // `observed` is untouched: if the save did land, the retry is refused with a 409 before any write.
            ProposalSaveOutcome.Failed -> s = s.copy(notice = Notice.NotSaved)
        }
    }

    // MARK: Thread messages (W1b)

    /** The proposal id to post into, and the editor now «posting»; null when it may not post now. */
    fun beginMessage(): String? {
        val observed = s.observed
        if (!canPostMessage || observed !is ObservedTarget.Single) return null
        s = s.copy(postingMessage = true)
        return observed.id
    }

    /**
     * The lead's own post moves the proposal's revision. The editor follows ONLY when the revision read just before
     * the append is the one it holds, for the same proposal (the web's rule). The draft, the notice and what counts as
     * saved are never touched here.
     */
    fun finishMessage(proposalId: String, rev: String?, observedRev: String?) {
        s = s.copy(postingMessage = false)
        val held = s.observed as? ObservedTarget.Single ?: return
        if (rev == null || observedRev == null || held.id != proposalId || held.rev != observedRev) return
        s = s.copy(observed = ObservedTarget.Single(held.id, rev))
    }

    /** «Recargar» asks first when this would throw away the lead's unsaved changes. */
    val reloadDiscardsWork: Boolean get() = isDirty

    /** «Recargar»: the ONE path that adopts what the server holds, the lead's draft replaced. */
    fun reload(fresh: ProposalEditorResponse) {
        if (!canReload) return
        s = loaded(fresh).s
    }

    /** The editor read answered that the caller may no longer propose here: the draft stays on screen (to copy from). */
    fun noteForbidden() {
        s = s.copy(notice = Notice.Forbidden)
    }

    /** Closes a notice the lead has read. «Recargar» stays until the lead reloads. */
    fun dismissNotice() {
        if (s.notice != Notice.ReloadNeeded) s = s.copy(notice = null)
    }

    private fun snapshot(): Snapshot = Snapshot(
        songs = songs.map { listOf(it.songId, it.playKey, it.medleyTag ?: "") },
        teamNotes = teamNotes.trim(),
        leadNotes = if (proposalExists) "" else leadNotes.trim(),
        pastorMessage = pastorMessage.trim(),
    )

    fun copy(): ProposalDraftState = ProposalDraftState(s)

    override fun equals(other: Any?): Boolean = other is ProposalDraftState && other.s == s

    override fun hashCode(): Int = s.hashCode()

    companion object {
        /** The 409 codes a reload fixes: the proposal moved, or its first create raced a co-lead's. */
        val reloadCodes = setOf("stale_revision", "bootstrap_completed_reload")

        /** The state the editor opens on: what the server holds. */
        fun loaded(answer: ProposalEditorResponse): ProposalDraftState {
            val p = answer.proposal
            return ProposalDraftState(
                roleId = answer.role.id,
                observed = answer.observed,
                status = p?.proposalStatus,
                songs = p?.songs.orEmpty().map { DraftSong(it.songId, it.title, it.author, it.key, it.playKey, it.medleyTag, it.previousKeys) },
                teamNotes = p?.teamNotes ?: "",
                leadNotes = "",
                pastorMessage = p?.pastorMessage ?: "",
            )
        }

        /** SwiftUI's `move(fromOffsets:toOffset:)`: [from] taken out and put back before the row that was at [to]. */
        internal fun <T> moved(list: List<T>, from: Collection<Int>, to: Int): List<T> {
            val moving = from.sorted().filter { it in list.indices }
            val items = moving.map { list[it] }
            val rest = list.filterIndexed { i, _ -> i !in moving }.toMutableList()
            val before = moving.count { it < to }
            val at = (to - before).coerceIn(0, rest.size)
            rest.addAll(at, items)
            return rest
        }
    }
}

// MARK: The words

/** «Proponer setlist»'s words, exactly as the iPhone has them. */
object ProposalCopy {
    const val LEADS_THIS = "Diriges este servicio"
    const val UNAVAILABLE = "Ya no puedes proponer para este servicio."
    const val LOAD_FAILED = "No se pudo abrir la propuesta."
    const val CLOSE = "Cerrar"
    const val SEND_TITLE = "¿Enviar la propuesta?"
    const val SEND_CONFIRM = "Enviar a revisión"
    const val SEND_MESSAGE = "Los administradores la revisan antes de publicarla. Puedes seguir editándola mientras tanto."
    const val RELOAD_TITLE = "¿Recargar la propuesta?"
    const val RELOAD_CONFIRM = "Descartar mis cambios y recargar"
    const val RELOAD_MESSAGE = "Alguien más la cambió. Tus cambios sin guardar se pierden al recargar."
    const val LEAVE_TITLE = "¿Salir sin guardar?"
    const val LEAVE_CONFIRM = "Salir sin guardar"
    const val KEEP_EDITING = "Seguir editando"
    const val CANCEL = "Cancelar"
    const val UNSAVED = "Cambios sin guardar"
    const val SAVE_DRAFT = "Guardar borrador"
    const val SAVING = "Guardando…"
    const val SEND = "Enviar"
    const val SENDING = "Enviando…"
    const val SENT_NOTE = "Enviada"
    const val DRAFT_NOTE = "Guardado"
    const val REQUESTED_TITLE = "Te pidieron cambios"
    const val HEAD_EYEBROW = "PROPUESTA DE SETLIST"
    const val APPROVED_READ_ONLY = "Ya está aprobada: se ve aquí, sin cambios."
    const val UPDATED = "Propuesta actualizada"
    const val RELOAD = "Recargar"
    const val RELOADING = "Recargando…"
    const val PASTOR_TITLE = "Mensaje del pastor"
    const val ADMIN_TITLE = "Comentarios del admin"
    const val SONGS_TITLE = "Canciones"
    const val REORDER_HINT = "Mantén presionada para mover o quitar"
    const val MOVE_UP = "Subir"
    const val MOVE_DOWN = "Bajar"
    const val REMOVE_SONG = "Quitar de la propuesta"
    const val NO_SONGS_APPROVED = "Esta propuesta no tiene canciones."
    const val NO_SONGS_HINT = "Elige de la Biblioteca las canciones que propones para este servicio."
    const val ADD_SONGS = "Agregar canciones"
    const val NOTES_TITLE = "Notas"
    const val TEAM_NOTES_TITLE = "Notas para el equipo"
    const val TEAM_NOTES_PLACEHOLDER = "Lo que el equipo debe saber"
    const val PASTOR_PLACEHOLDER = "Lo que el pastor compartió para este servicio"
    const val LEAD_NOTES_TITLE = "Nota para los admins"
    const val LEAD_NOTES_PLACEHOLDER = "Solo la ven los administradores"
    const val CONVERSATION_HINT = "Solo la ven los líderes y los admins."
    const val KEY = "Tono"
    const val BEFORE = "Antes"
    const val MEDLEY = "Medley"
    const val JOIN_MEDLEY = "Unir en medley"
    /** The song picker (the iPhone's `SongPicker`). */
    const val PICKER_TITLE = "Agregar canciones"
    const val PICKER_SEARCH = "Buscar canción"
    const val PICKER_IN_LIST = "En la lista"
    const val PICKER_ADD = "Agregar"
    const val PICKER_DONE = "Listo"
    const val PICKER_NOT_WORSHIP = "La Biblioteca es del equipo de Alabanza."

    /** The picker's counter: how many songs the set holds by now. */
    fun pickerCount(n: Int): String = "$n en la lista"

    fun coLeads(names: List<String>): String = "También la editan ${joinNames(names)}"

    fun original(key: String): String = "orig. ${Transpose.shown(key)}"

    /** The entry row's title on a service the caller leads. */
    fun entryTitle(status: ProposalStatus?): String = when (status) {
        null -> "Proponer setlist"
        ProposalStatus.Approved -> "Ver propuesta"
        ProposalStatus.ChangesRequested -> "Ver qué cambiar"
        else -> "Editar propuesta"
    }

    /** The entry row's second line. */
    fun entrySubtitle(status: ProposalStatus?): String = status?.label ?: LEADS_THIS

    /** The status chip's words. */
    fun chip(status: ProposalStatus?): String = when (status) {
        null -> "Nueva"
        ProposalStatus.Draft -> "Borrador"
        ProposalStatus.Pending -> "En revisión"
        ProposalStatus.ChangesRequested -> "Cambios solicitados"
        ProposalStatus.Approved -> "Aprobada"
    }

    /** The banner for each notice. */
    fun notice(notice: ProposalDraftState.Notice): String = when (notice) {
        ProposalDraftState.Notice.ReloadNeeded -> UPDATED
        ProposalDraftState.Notice.NeedsAdmin -> "Este servicio necesita que un admin lo revise. Tu borrador sigue aquí."
        ProposalDraftState.Notice.NotSaved -> "No se pudo guardar. Tus cambios siguen aquí; intenta de nuevo."
        ProposalDraftState.Notice.Forbidden -> UNAVAILABLE
        ProposalDraftState.Notice.Invalid -> "El servidor no aceptó la propuesta. Revisa las notas y las canciones."
    }

    /** The key picker's choices (the iPhone's `ProposalSongRow.keys`). */
    val keys: List<String> = listOf(
        "A", "Am", "Bb", "Bbm", "B", "Bm", "C", "Cm",
        "Db", "C#m", "D", "Dm", "Eb", "Ebm", "E", "Em",
        "F", "Fm", "F#", "F#m", "G", "Gm", "Ab", "G#m",
    )

    /** Song id → its album cover, from the Biblioteca (empty until it loads: the rows show notes). */
    fun covers(catalogue: Catalogue): Map<String, String> =
        (catalogue as? Catalogue.Loaded)?.songs.orEmpty().mapNotNull { song -> song.cover?.let { song.id to it } }.toMap()
}

/**
 * The approvals this phone has already shown: «Aprobada» shines the first time only (package «Los momentos», E). A
 * proposal seen open again is forgotten, so its next approval is news. The phone's, like the letter size.
 */
class ApprovalSeen(private val store: KeyValueStore) {
    /** True once per approval; asking marks it seen. */
    fun firstTime(roleId: String): Boolean {
        val seen = ids()
        if (roleId in seen) return false
        store[KEY] = (seen + roleId).takeLast(KEPT).joinToString(",")
        return true
    }

    fun reopened(roleId: String) {
        val seen = ids()
        if (roleId in seen) store[KEY] = (seen - roleId).joinToString(",")
    }

    private fun ids(): List<String> = store[KEY].orEmpty().split(",").filter { it.isNotEmpty() }

    private companion object {
        const val KEY = "proposals.approvalsSeen"
        /** A few months of one lead's services: older ones are past and no longer open. */
        const val KEPT = 60
    }
}

// MARK: The editor's controller

/** The editor's read, as the iPhone's AppModel answers it. */
sealed interface ProposalLoad {
    data class Loaded(val answer: ProposalEditorResponse) : ProposalLoad
    /** `404` or `403`: the caller no longer leads this published service. */
    data object Unavailable : ProposalLoad
    /** Offline, 503 or a server error; empty after a sign-out. */
    data class Failed(val message: String) : ProposalLoad
}

/**
 * «Proponer setlist» for one service the caller leads (the iPhone's `ProposalEditorView` without the drawing): loads
 * the proposal, keeps the lead's draft, saves it and posts into its conversation. The screen edits through [edit].
 */
class ProposalComposer(private val roleId: String, private val calls: Calls) {
    class Calls(
        val load: suspend (roleId: String) -> ProposalLoad,
        /** «Tonos anteriores» for songs just added; empty when it cannot be read. */
        val previousKeys: suspend (songIds: List<String>) -> Map<String, List<String>>,
        val save: suspend (ProposalSaveBody) -> ProposalSaveOutcome,
        val postMessage: suspend (proposalId: String, body: String) -> ProposalMessageOutcome,
        /** After a save that landed (or answered 403): the services read again, so the entry's status follows. */
        val servicesChanged: suspend () -> Unit = {},
        /** «Ver tonos» for songs of this service; empty when it cannot be read. */
        val keyHistories: suspend (roleId: String, songIds: List<String>) -> Map<String, SongKeyHistory> = { _, _ -> emptyMap() },
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                load = { id ->
                    try {
                        ProposalLoad.Loaded(api.proposalEditor(id))
                    } catch (e: kotlinx.coroutines.CancellationException) {
                        throw e
                    } catch (e: ApiException.NotFound) {
                        ProposalLoad.Unavailable
                    } catch (e: ApiException.Forbidden) {
                        ProposalLoad.Unavailable
                    } catch (e: Exception) {
                        if (app.endIfSessionGone(e)) ProposalLoad.Failed("") else ProposalLoad.Failed(AppController.message(AppController.sessionError(e)))
                    }
                },
                previousKeys = { ids -> adminGuarded(app, emptyMap()) { api.previousKeys(ids) } },
                keyHistories = { role, ids -> adminGuarded(app, emptyMap()) { api.keyHistories(role, ids) } },
                save = { body -> adminGuarded(app, ProposalSaveOutcome.Failed) { api.saveProposal(body) } },
                postMessage = { id, text -> adminGuarded(app, ProposalMessageOutcome.Failed) { api.postProposalMessage(id, text) } },
                servicesChanged = { app.loadServices() },
            )
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        data object Ready : Phase
        data object Unavailable : Phase
        data class Failed(val message: String) : Phase
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val editor: ProposalEditorResponse? = null,
        val draft: ProposalDraftState? = null,
        val reloading: Boolean = false,
        /** The save that just landed, for a moment: its own button says so, and the screen clears it ([clearSaved]). */
        val saved: ProposalStatus? = null,
        /** Bumped by each save that landed (the success haptic). */
        val saves: Int = 0,
        /** The proposal's thread as the last save or message answered it, until the next load or reload. */
        val savedMessages: List<ThreadMessage>? = null,
        /** «Ver tonos», by song id. A song not read yet, or not read at all, has none and keeps its «Antes». */
        val keyHistories: Map<String, SongKeyHistory> = emptyMap(),
    ) {
        /** The proposal's thread and the service's conversation, oldest first. */
        val conversation: List<ThreadMessage>
            get() {
                val editor = editor ?: return emptyList()
                return merged(editor.serviceThread.messages, savedMessages ?: editor.proposal?.messages.orEmpty())
            }

        /**
         * ADR-0087: the pastor's field is offered while the service has no pastor's message, and kept whenever this
         * proposal holds one (stored, or being typed).
         */
        val showsPastorField: Boolean
            get() {
                val draft = draft ?: return false
                val editor = editor ?: return false
                if (draft.isApproved) return false
                val stored = editor.proposal?.pastorMessage?.trim().orEmpty()
                return editor.serviceThread.pastorMessage == null || stored.isNotEmpty() || draft.pastorMessage.trim().isNotEmpty()
            }

        /** The others who also edit it («También la editan …»). */
        val coLeads: List<String> get() = editor?.proposal?.contributors.orEmpty().filter { !it.mine }.map { it.name }

        /**
         * What the reviewer asked for, while «Cambios solicitados» waits on the lead: their latest request in the
         * PROPOSAL's own thread since its last review (what admins write on the service carries the same kind and is
         * about something else). A proposal reopened without a word has none, rather than what an earlier review asked.
         * An old proposal's comments are drawn apart ([ProposalEditorResponse.Proposal.adminNotes]).
         */
        val requestedChange: ThreadMessage?
            get() {
                if (draft?.status != ProposalStatus.ChangesRequested) return null
                val messages = savedMessages ?: editor?.proposal?.messages.orEmpty()
                val since = parseInstant(editor?.proposal?.reviewedAt)
                return messages.filter { it.kind == CHANGE_REQUEST && (since == null || parseInstant(it.at)?.isBefore(since) != true) }.maxByOrNull { it.at ?: "" }
            }

        /** The composer shows only through the service day (CDMX). */
        fun threadOpen(nowMillis: Long = System.currentTimeMillis()): Boolean =
            editor?.let { ProposalThreadRule.isOpen(it.role.date, nowMillis) } ?: false

        /** «Enviar» also needs a song. */
        val canSend: Boolean get() = draft?.canSave == true && draft.songs.isNotEmpty()
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()
    private var draft: ProposalDraftState? = null

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(draft = draft?.copy())
    }

    /** Any edit of the draft (songs, keys, medleys, notes), then the screen sees it. */
    fun edit(change: (ProposalDraftState) -> Unit) {
        draft?.let(change)
        publish()
    }

    fun dismissNotice() = edit { it.dismissNotice() }

    fun clearSaved() = publish { it.copy(saved = null) }

    suspend fun load() {
        publish { it.copy(phase = Phase.Loading) }
        when (val read = calls.load(roleId)) {
            is ProposalLoad.Loaded -> {
                draft = ProposalDraftState.loaded(read.answer)
                publish { it.copy(editor = read.answer, savedMessages = null, phase = Phase.Ready) }
                loadKeyHistories()
            }
            ProposalLoad.Unavailable -> publish { it.copy(phase = Phase.Unavailable) }
            is ProposalLoad.Failed -> publish { it.copy(phase = Phase.Failed(read.message.ifEmpty { ProposalCopy.LOAD_FAILED })) }
        }
    }

    /** «Recargar»: the one place the editor adopts what the server holds. The screen asks first ([ProposalDraftState.reloadDiscardsWork]). */
    suspend fun reload() {
        // A message in flight first: reloading now would forget it and invite a duplicate.
        if (draft?.canReload == false) return
        publish { it.copy(reloading = true) }
        val read = calls.load(roleId)
        try {
            if (draft?.canReload == false) return
            when (read) {
                is ProposalLoad.Loaded -> {
                    draft?.reload(read.answer)
                    publish { it.copy(editor = read.answer, savedMessages = null) }
                }
                // No longer the Lead: said over the draft, so what was typed stays visible to copy.
                ProposalLoad.Unavailable -> edit { it.noteForbidden() }
                // Nothing replaced: the banner stays, the lead can try again.
                is ProposalLoad.Failed -> Unit
            }
        } finally {
            publish { it.copy(reloading = false) }
        }
        loadKeyHistories()
    }

    /** «Ver tonos» for the songs that lack it. Behind everything else: a failure leaves the row as it was, and the next song asks again. */
    private suspend fun loadKeyHistories() {
        val now = draft ?: return
        if (now.isApproved) return
        val missing = now.songs.map { it.songId }.distinct().filter { it !in _state.value.keyHistories }
        if (missing.isEmpty()) return
        // The door takes 50 songs and a setlist holds 60.
        for (some in missing.chunked(50)) {
            val read = calls.keyHistories(roleId, some)
            if (read.isNotEmpty()) publish { it.copy(keyHistories = it.keyHistories + read) }
        }
    }

    /** «Guardar borrador» ([ProposalStatus.Draft]) or the confirmed «Enviar» ([ProposalStatus.Pending]). */
    suspend fun save(target: ProposalStatus): ProposalSaveOutcome? {
        val body = draft?.beginSave(target) ?: return null
        publish { it.copy(saved = null) }
        val outcome = calls.save(body)
        draft?.finishSave(outcome)
        publish()
        if (outcome is ProposalSaveOutcome.Saved) {
            val messages = outcome.answer.messages
            publish {
                it.copy(
                    savedMessages = messages ?: it.savedMessages,
                    saves = it.saves + 1,
                    saved = target,
                )
            }
        }
        if (outcome is ProposalSaveOutcome.Saved || outcome == ProposalSaveOutcome.Forbidden) calls.servicesChanged()
        return outcome
    }

    /** One message into the proposal's thread (W1b). The thread follows the answer when the server read it back. */
    suspend fun postMessage(text: String): ProposalMessageOutcome {
        // A reload in flight may answer with what predates this message: wait for it.
        if (_state.value.reloading) return ProposalMessageOutcome.NotSent
        val id = draft?.beginMessage() ?: return ProposalMessageOutcome.NotSent
        publish()
        val outcome = calls.postMessage(id, text)
        var rev: String? = null
        var observedRev: String? = null
        if (outcome is ProposalMessageOutcome.Posted) {
            rev = outcome.answer.rev
            observedRev = outcome.answer.observedRev
            outcome.answer.messages?.let { messages -> publish { it.copy(savedMessages = messages) } }
        }
        draft?.finishMessage(id, rev, observedRev)
        publish()
        return outcome
    }

    /**
     * The editor read again for its conversation only, after a message's answer was lost: the thread on screen follows
     * it, the draft is never touched. What it answers is always this read's own thread. Null when the read fails.
     */
    suspend fun verifyThread(): List<ThreadMessage>? {
        val read = calls.load(roleId) as? ProposalLoad.Loaded ?: return null
        val answer = read.answer
        val fresh = answer.proposal?.messages.orEmpty()
        val st = _state.value
        if (!st.reloading && draft?.isSaving != true) {
            answer.proposal?.messages?.let { messages -> publish { it.copy(savedMessages = messages) } }
        } else {
            // A save or «Recargar» in flight brings its own, newer thread: only add what the screen lacks.
            val shown = st.savedMessages ?: st.editor?.proposal?.messages.orEmpty()
            val have = shown.map { it.key }.toSet()
            val missing = fresh.filter { it.key !in have }
            if (missing.isNotEmpty()) publish { it.copy(savedMessages = shown + missing) }
        }
        return merged(answer.serviceThread.messages, fresh)
    }

    /** A song picked from the Biblioteca, then its «Tonos anteriores» and its «Ver tonos». */
    suspend fun add(song: LibrarySong) {
        edit { it.add(song.id, song.title, song.artist, song.key, emptyList()) }
        val keys = calls.previousKeys(listOf(song.id))
        edit { it.setPreviousKeys(keys) }
        loadKeyHistories()
    }

    companion object {
        /** The thread message a request for changes leaves (`app/utils/proposalReviewCommit.ts`). */
        const val CHANGE_REQUEST = "admin_change_request"

        /** Deduplicated by key, oldest first by the ISO instant's text (the iPhone's order). */
        fun merged(service: List<ThreadMessage>, proposal: List<ThreadMessage>): List<ThreadMessage> {
            val seen = HashSet<String>()
            return (service + proposal).filter { seen.add(it.key) }.sortedBy { it.at ?: "" }
        }
    }
}
