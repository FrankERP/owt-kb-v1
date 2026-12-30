package com.owtbackstage.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId

// An admin reviews the leads' setlist proposals from the app (ADR-0091 A-W1; the iPhone's API/AdminProposals.swift).
// The server's writers are the web's; this file holds the app's side of the contract:
//
//  - the list (`GET /api/app/v1/admin/proposals`);
//  - the decision body and what its answer means;
//  - `ProposalReviewState`, the one place that decides which revision a decision carries. Its rule: a decision only
//    ever carries the revision whose content was on screen when the admin chose. That revision comes from a list read
//    and from nothing else, never from a message's read-back, which can fold in a lead's save the screen does not show.

// MARK: The wire

@Serializable
data class AdminProposal(
    val id: String,
    val rev: String,
    /** A string on the wire, so a status this build does not know never fails the whole list. */
    val status: String,
    val service: Service,
    val leadName: String? = null,
    val coLeads: List<String> = emptyList(),
    val songs: List<Song> = emptyList(),
    val pastorMessage: String? = null,
    val teamNotes: String? = null,
    val messages: List<ThreadMessage> = emptyList(),
    val earlierMessages: List<ThreadMessage> = emptyList(),
    /** The writers' `isThreadOpen`: the service is today or later in Mexico City. */
    val threadOpen: Boolean = false,
    /** The service's id (its role document), the same as `AppService.id`. Absent from an older server's answer. */
    val serviceId: String? = null,
) {
    @Serializable
    data class Service(val kind: ServiceKind, val date: String, val title: String)

    @Serializable
    data class Song(
        val songId: String,
        val title: String,
        val author: String? = null,
        val key: String? = null,
        /** The key the lead proposes (the web's `play_key || key`). */
        val playKey: String = "",
        val medleyTag: String? = null,
    )

    val proposalStatus: ProposalStatus? get() = ProposalStatus.from(status)

    /**
     * What the admin decides on. A change to any of it under an open detail must be seen again before a decision. The
     * thread is not part of it (a message is not a decision); the service is (a proposal can move to another date).
     */
    data class Content(
        val songs: List<Song>,
        val teamNotes: String?,
        val pastorMessage: String?,
        val service: Service,
        val status: String,
    ) {
        /** Everything but the status. */
        fun sameAsideFromStatus(other: Content): Boolean =
            songs == other.songs && teamNotes == other.teamNotes && pastorMessage == other.pastorMessage && service == other.service
    }

    val content: Content get() = Content(songs, teamNotes, pastorMessage, service, status)

    /**
     * The service's earlier messages, then the proposal's thread, deduplicated by key and ordered as the web's
     * `orderedMessages`: the dated ones by time among their own places, an undated one where it stands.
     */
    val conversation: List<ThreadMessage>
        get() {
            val seen = HashSet<String>()
            return ordered((earlierMessages + messages).filter { seen.add(it.key) })
        }

    /** The row's second line: «De Anel · 5 canciones», each part only when it is known. */
    val pendingReviewDetail: String
        get() {
            val parts = mutableListOf<String>()
            if (!leadName.isNullOrEmpty()) parts.add("De $leadName")
            if (songs.isNotEmpty()) parts.add(if (songs.size == 1) "1 canción" else "${songs.size} canciones")
            return parts.joinToString(" · ")
        }

    companion object {
        /** An ISO instant with or without fractional seconds; null when it is not one. */
        fun instant(at: String?): Instant? {
            if (at == null) return null
            return runCatching { Instant.parse(at) }.getOrNull() ?: runCatching { OffsetDateTime.parse(at).toInstant() }.getOrNull()
        }

        /** The dated messages sorted by time within the slots they hold; the undated ones stay where they are. */
        fun ordered(messages: List<ThreadMessage>): List<ThreadMessage> {
            val datable = messages.withIndex().mapNotNull { (index, message) -> instant(message.at)?.let { Triple(index, it, message) } }
            val slots = datable.map { it.first }
            val sorted = datable.sortedWith(compareBy<Triple<Int, Instant, ThreadMessage>> { it.second }.thenBy { it.first })
            val out = messages.toMutableList()
            slots.zip(sorted).forEach { (slot, entry) -> out[slot] = entry.third }
            return out
        }

        /**
         * The proposal of one service that waits on an admin (`pending`), for Inicio's «Propuesta de setlist por
         * revisar». Matched by the service's id, never by its date: two specials can share a day.
         */
        fun pendingReview(forService: String, list: List<AdminProposal>): AdminProposal? =
            list.firstOrNull { it.serviceId == forService && it.proposalStatus == ProposalStatus.Pending }

        /** The «Pendientes» count on the tab. */
        fun pendingCount(list: List<AdminProposal>): Int = list.count { it.status == ProposalStatus.Pending.wire }
    }
}

@Serializable
data class AdminProposalsResponse(val proposals: List<AdminProposal> = emptyList())

/** The three decisions `/admin`'s «Propuestas» offers; the door refuses any other. */
enum class ProposalAction(val wire: String) {
    Approve("approve"),
    RequestChanges("request_changes"),
    Reopen("reopen"),
    ;

    companion object {
        fun from(wire: String): ProposalAction? = entries.firstOrNull { it.wire == wire }
    }
}

/** `PATCH /api/app/v1/admin/proposals/{id}`: the web's body. `rev` is the revision the admin reviewed. */
data class ProposalDecisionBody(val action: ProposalAction, val rev: String, val adminNotes: String) {
    fun encoded(): ByteArray = JsonObject(
        mapOf("action" to JsonPrimitive(action.wire), "rev" to JsonPrimitive(rev), "adminNotes" to JsonPrimitive(adminNotes)),
    ).toString().encodeToByteArray()
}

/** The door's 200: the status after the call, whether it was a no-write replay, and what happened to the pastor's message. */
@Serializable
data class ProposalDecisionResponse(
    val status: String? = null,
    val idempotent: Boolean = false,
    val pastorMessage: String? = null,
)

/** What became of one decision. */
sealed interface ProposalDecisionOutcome {
    data class Done(val answer: ProposalDecisionResponse) : ProposalDecisionOutcome
    /** `409 stale_revision` / `bootstrap_completed_reload`: something moved; reload and look again. */
    data object Conflict : ProposalDecisionOutcome
    /** Any other `409`: the proposal has a problem a reload alone will not fix. */
    data object Blocked : ProposalDecisionOutcome
    /** `403`: no longer an admin. */
    data object Forbidden : ProposalDecisionOutcome
    /** `404`: the proposal is gone. */
    data object Refused : ProposalDecisionOutcome
    /** Any other `400`. */
    data object Invalid : ProposalDecisionOutcome
    /** `503`, any other status, a timeout or a lost answer: it may have landed. An identical retry is a no-write replay. */
    data object Failed : ProposalDecisionOutcome
    /** Nothing was sent: a second tap, something else in flight, or the proposal moved while the sheet was open. */
    data object NotSent : ProposalDecisionOutcome

    companion object {
        val reloadCodes = setOf("stale_revision", "bootstrap_completed_reload")

        fun from(status: Int, body: ByteArray): ProposalDecisionOutcome = when (status) {
            in 200..299 -> runCatching { BackstageJson.decodeFromString(ProposalDecisionResponse.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Done(it) } ?: Failed
            400 -> Invalid
            403 -> Forbidden
            404 -> Refused
            409 -> if (WireRefusal.code(body).orEmpty() in reloadCodes) Conflict else Blocked
            else -> Failed
        }

        /** What an approval left behind. The songs are on the service either way, but nobody sees a draft's. */
        fun approvedText(published: Boolean?): String = when (published) {
            true -> "Setlist publicado"
            false -> "Setlist guardado en el servicio, que sigue en borrador: todavía no lo ve nadie."
            null -> "Setlist aprobado"
        }

        /**
         * What the detail says after a decision that landed (the web's toasts). [published]: whether the team already
         * sees the service; null when the app cannot tell.
         */
        fun doneText(answer: ProposalDecisionResponse, action: ProposalAction, published: Boolean? = null): String {
            if (answer.idempotent) return "Ya estaba aplicado."
            return when (action) {
                ProposalAction.Approve -> when (answer.pastorMessage) {
                    "copied" -> "Aprobada. El mensaje del pastor quedó en el servicio."
                    "kept_existing" -> "Aprobada. El servicio ya tenía otro mensaje del pastor; no se cambió (revísalo en la web)."
                    "failed" -> "Aprobada, pero no se pudo pasar el mensaje del pastor. Pásalo desde la web."
                    else -> approvedText(published) + if (published == false) "" else "."
                }
                ProposalAction.RequestChanges -> "Cambios solicitados."
                ProposalAction.Reopen -> "Propuesta reabierta."
            }
        }
    }
}

// MARK: The review state

/**
 * One proposal open in the detail, and every rule about when a decision may be sent and with which revision. Pure: no
 * network, no clock. Mutable like the iPhone's struct; [copy] gives the snapshot a screen observes.
 */
class ProposalReviewState private constructor(private var s: Fields) {
    private data class Fields(
        val proposal: AdminProposal,
        val archived: Boolean,
        val locked: Boolean = false,
        val lockReason: ProposalDecisionOutcome? = null,
        val changeSeen: Boolean = true,
        val gone: Boolean = false,
        val deciding: Boolean = false,
        val posting: Boolean = false,
        val expectedStatus: String? = null,
        val appliedRead: Int = 0,
    )

    constructor(proposal: AdminProposal, archived: Boolean = false) : this(Fields(proposal, archived))

    /** What is on screen. Its `rev` is [heldRev]. */
    val proposal: AdminProposal get() = s.proposal
    /** A past service's proposal from «Aprobadas»: for reference, never decided on nor written to. */
    val archived: Boolean get() = s.archived
    /** The fail-closed lock: a decision's 409, or a message whose server saw another revision. */
    val locked: Boolean get() = s.locked
    /** Why it is locked, for the banner ([ProposalDecisionOutcome.Conflict] or [ProposalDecisionOutcome.Blocked]). */
    val lockReason: ProposalDecisionOutcome? get() = s.lockReason
    /** False after a reload changed what the admin decides on, until they say they looked again. */
    val changeSeen: Boolean get() = s.changeSeen
    /** The proposal left the list. */
    val gone: Boolean get() = s.gone
    val deciding: Boolean get() = s.deciding
    val posting: Boolean get() = s.posting
    /**
     * The status a landed decision reported. The next list read that lands compares the status with it instead of with
     * the one on screen, so the admin's own decision raises no notice. One landed read disarms it.
     */
    val expectedStatus: String? get() = s.expectedStatus
    /** The number of the store's list read last applied here. */
    val appliedRead: Int get() = s.appliedRead

    /** The revision a decision carries. Written only by a list read ([apply]). */
    val heldRev: String get() = s.proposal.rev
    val status: ProposalStatus? get() = s.proposal.proposalStatus
    val reviewable: Boolean get() = status == ProposalStatus.Pending || status == ProposalStatus.ChangesRequested

    fun canDecide(action: ProposalAction): Boolean {
        if (archived || deciding || posting || locked || !changeSeen || gone) return false
        return when (action) {
            ProposalAction.Approve -> reviewable && proposal.songs.isNotEmpty()
            ProposalAction.RequestChanges -> reviewable
            ProposalAction.Reopen -> status == ProposalStatus.Approved
        }
    }

    /** A locked proposal may still take a message, as on the web. */
    val canPost: Boolean get() = !archived && !deciding && !posting && !gone && proposal.threadOpen

    /** A list read may land on the detail only when nothing is in flight. */
    val canApply: Boolean get() = !deciding && !posting

    sealed interface Begin {
        data class Send(val rev: String) : Begin
        /** Something is in flight or the action is not allowed now: send nothing, say nothing. */
        data object Busy : Begin
        /** The proposal moved since the sheet was opened: send nothing. */
        data object Moved : Begin
    }

    /** A decision's confirming tap. [openedRev] is the revision on screen when the sheet opened. */
    fun beginDecision(action: ProposalAction, openedRev: String): Begin {
        if (deciding || posting) return Begin.Busy
        // Before `canDecide`: a read that changed the content under an open sheet also moved the revision, and the
        // sheet must close saying so rather than go silent.
        if (openedRev != heldRev) return Begin.Moved
        if (!canDecide(action)) return Begin.Busy
        s = s.copy(deciding = true)
        return Begin.Send(heldRev)
    }

    fun finishDecision(outcome: ProposalDecisionOutcome) {
        s = s.copy(deciding = false)
        when (outcome) {
            ProposalDecisionOutcome.Conflict, ProposalDecisionOutcome.Blocked -> s = s.copy(locked = true, lockReason = outcome)
            // A `done` with no status arms nothing: the next read compares everything.
            is ProposalDecisionOutcome.Done -> s = s.copy(expectedStatus = outcome.answer.status)
            else -> Unit
        }
    }

    /** The proposal id to post to, or null when a message cannot be sent now. */
    fun beginMessage(): String? {
        if (!canPost) return null
        s = s.copy(posting = true)
        return proposal.id
    }

    /**
     * A message's answer. It NEVER adopts the answer's `rev`: a lead's save can be folded into it while the screen still
     * shows the old songs. When the server saw another revision than the one held, it locks.
     */
    fun finishMessage(proposalId: String, observedRev: String?, messages: List<ThreadMessage>?) {
        s = s.copy(posting = false)
        if (proposalId != proposal.id) return
        if (observedRev != null && observedRev != heldRev) s = s.copy(locked = true, lockReason = ProposalDecisionOutcome.Conflict)
        if (messages != null) s = s.copy(proposal = proposal.copy(messages = messages))
    }

    /** A message that was not answered (or refused): only the flight ends. */
    fun endMessage() {
        s = s.copy(posting = false)
    }

    /**
     * A list read. False (and nothing changes) while something is in flight. A read always clears the lock. A change to
     * what the admin decides on raises the notice and holds every decision until [acknowledgeChange].
     */
    fun apply(list: List<AdminProposal>): Boolean {
        if (!canApply) return false
        val expected = s.expectedStatus
        s = s.copy(expectedStatus = null)
        val row = list.firstOrNull { it.id == proposal.id }
        if (row == null) {
            s = s.copy(gone = true)
            return true
        }
        val before = proposal.content
        val after = row.content
        val statusMoved = after.status != (expected ?: before.status)
        val seen = if (statusMoved || !before.sameAsideFromStatus(after)) false else s.changeSeen
        s = s.copy(proposal = row, gone = false, locked = false, lockReason = null, changeSeen = seen)
        return true
    }

    fun acknowledgeChange() {
        s = s.copy(changeSeen = true)
    }

    /** Applies [list] only when it comes from a read newer than the last one applied (a failed reload must not land again). */
    fun land(list: List<AdminProposal>, read: Int): Boolean {
        if (read <= appliedRead || !apply(list)) return false
        s = s.copy(appliedRead = read)
        return true
    }

    /** Reads that arrived during a flight predate what its answer showed: they are passed over. */
    fun passOver(read: Int) {
        s = s.copy(appliedRead = maxOf(appliedRead, read))
    }

    fun copy(): ProposalReviewState = ProposalReviewState(s)

    override fun equals(other: Any?): Boolean = other is ProposalReviewState && other.s == s

    override fun hashCode(): Int = s.hashCode()
}

// MARK: «Aprobadas» history

/**
 * The approved proposals of past services, loaded a month at a time, newest month first
 * (`GET /api/app/v1/admin/proposals?month=YYYY-MM`). Read-only.
 */
class ApprovedHistory private constructor(private var s: Fields) {
    data class Month(
        /** `YYYY-MM`. */
        val id: String,
        val proposals: List<AdminProposal>,
    ) {
        /** «Noviembre 2026». */
        val title: String get() = ServiceDay.monthHeader("$id-01")
    }

    /** One month's read; only the read that began last lands. */
    data class Read(val month: String, val number: Int)

    private data class Fields(
        val day: String,
        val months: List<Month> = emptyList(),
        val next: String,
        val inFlight: Read? = null,
        val failed: String? = null,
        val reads: Int = 0,
    )

    constructor(day: String) : this(Fields(day = day, next = day.take(7)))

    /** The CDMX day this history was read for; the screen restarts it when the day differs. */
    val day: String get() = s.day
    /** The months loaded so far, newest first. */
    val months: List<Month> get() = s.months
    /** The month the next «Ver …» loads. */
    val next: String get() = s.next
    val inFlight: Read? get() = s.inFlight
    /** The last read's failure, for a line and «Intentar de nuevo». */
    val failed: String? get() = s.failed

    /** The month on its way, for the spinner. */
    val loading: String? get() = s.inFlight?.month
    val canLoadOlder: Boolean get() = s.inFlight == null && s.next >= FLOOR
    /** The arrival is incomplete and nothing stops it. */
    val wantsArrival: Boolean get() = s.months.size < ARRIVAL_MONTHS && s.failed == null && s.next >= FLOOR

    /** Back to nothing, for [day]. A read still on its way can no longer land. */
    fun restart(day: String) {
        s = s.copy(day = day, months = emptyList(), next = day.take(7), inFlight = null, failed = null)
    }

    /** Starts the next month's read; null while one is on its way or nothing older is left. */
    fun begin(): Read? {
        if (!canLoadOlder) return null
        val reads = s.reads + 1
        val read = Read(s.next, reads)
        s = s.copy(reads = reads, inFlight = read, failed = null)
        return read
    }

    /** A month's answer; its rows go newest first. */
    fun landed(read: Read, proposals: List<AdminProposal>) {
        if (s.inFlight != read) return
        val sorted = proposals.sortedByDescending { it.service.date }
        s = s.copy(months = s.months + Month(read.month, sorted), next = monthBefore(read.month), inFlight = null)
    }

    fun failedRead(read: Read, message: String) {
        if (s.inFlight != read) return
        s = s.copy(inFlight = null, failed = message)
    }

    /** A read the screen stopped waiting for: no failure to show, and the same month is read again next time. */
    fun abandoned(read: Read) {
        if (s.inFlight != read) return
        s = s.copy(inFlight = null)
    }

    /** «Ver octubre 2026». */
    val olderLabel: String get() = "Ver " + ServiceDay.monthHeader("${s.next}-01").lowercase(java.util.Locale.forLanguageTag("es-MX"))

    fun copy(): ApprovedHistory = ApprovedHistory(s)

    override fun equals(other: Any?): Boolean = other is ApprovedHistory && other.s == s

    override fun hashCode(): Int = s.hashCode()

    companion object {
        /** Proposals exist only since the app has had them: nothing to page back to before this. */
        const val FLOOR = "2025-01"

        /** The arrival shows this many months before any tap. */
        const val ARRIVAL_MONTHS = 2

        private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")

        fun monthBefore(month: String): String {
            val parts = month.split("-").mapNotNull { it.toIntOrNull() }
            if (parts.size != 2) return month
            val (y, m) = parts
            return if (m == 1) "%04d-12".format(y - 1) else "%04d-%02d".format(y, m - 1)
        }

        /** Today in Mexico City, `YYYY-MM-DD`: the server's `today`. */
        fun currentDay(nowMillis: Long = System.currentTimeMillis()): String =
            Instant.ofEpochMilli(nowMillis).atZone(CDMX).toLocalDate().toString()
    }
}

// MARK: The tab's list

/** The four filters over the list. «Borradores» are the leads' unsent proposals (not «Servicios sin publicar»). */
enum class AdminFilter(val status: ProposalStatus) {
    Pending(ProposalStatus.Pending),
    ChangesRequested(ProposalStatus.ChangesRequested),
    Approved(ProposalStatus.Approved),
    Draft(ProposalStatus.Draft),
    ;

    val label: String
        get() = when (this) {
            Pending -> "Pendientes"
            ChangesRequested -> "En revisión"
            Approved -> "Aprobadas"
            Draft -> "Borradores"
        }

    val empty: String
        get() = when (this) {
            Pending -> "No hay propuestas pendientes."
            ChangesRequested -> "Ninguna propuesta espera cambios."
            Approved -> "No hay propuestas aprobadas de hoy en adelante."
            Draft -> "No hay borradores de aquí en adelante."
        }

    /** The rows this filter shows, in the list's order. */
    fun shown(list: List<AdminProposal>): List<AdminProposal> = list.filter { it.status == status.wire }

    /** The queue's counts only: an approved or draft count would read as work to do. */
    fun queueCount(list: List<AdminProposal>): Int? =
        if (this == Pending || this == ChangesRequested) list.count { it.status == status.wire } else null
}

/** The decision sheet open on the detail, and the revision on screen when it opened. */
data class DecisionSheet(val action: ProposalAction, val openedRev: String)

/** What the sheet does after a confirming tap: close, or stay open saying why (null: say nothing). */
sealed interface DecisionNext {
    data object Close : DecisionNext
    data class Stay(val why: String?) : DecisionNext
}

/** The words of «Propuestas», exactly as the iPhone has them. */
object AdminProposalCopy {
    const val EYEBROW = "ADMIN"
    const val TITLE = "PROPUESTAS"
    const val FORBIDDEN = "Revisar propuestas es para los admins."
    const val RETRY = "Intentar de nuevo"
    const val NO_LEAD = "Sin líder"
    const val DETAIL_TITLE = "Propuesta"
    const val GONE = "Esta propuesta ya no está en la lista."
    const val MOVED = "La propuesta cambió. Revísala de nuevo."
    const val NO_LONGER_ADMIN = "Ya no puedes revisar propuestas."
    const val MISSING = "Esta propuesta ya no existe."
    const val INVALID = "No se pudo procesar. Revisa la nota."
    const val FAILED = "No se pudo confirmar. Recarga para ver si quedó, o intenta de nuevo."
    const val HEAD_EYEBROW = "PROPUESTA DE SETLIST"
    fun coLeads(names: List<String>): String = "También la editan ${joinNames(names)}"
    const val CHANGED_TITLE = "La propuesta cambió"
    const val CHANGED_BODY = "Revisa las canciones y notas antes de decidir."
    const val CHANGED_ACK = "Ya la revisé"
    const val LOCK_BLOCKED_TITLE = "No se pudo decidir"
    const val LOCK_CONFLICT_TITLE = "Propuesta actualizada"
    const val LOCK_BLOCKED_BODY = "Esta propuesta tiene un problema que hay que arreglar desde la web."
    const val LOCK_CONFLICT_BODY = "Cambió mientras la revisabas. Recarga y vuelve a revisar."
    const val RELOAD = "Recargar"
    const val RELOADING = "Recargando…"
    const val PASTOR_TITLE = "Mensaje del pastor"
    const val PASTOR_HINT = "Al aprobar, pasa al servicio si el servicio no tiene uno."
    const val TEAM_TITLE = "Mensaje para el equipo"
    const val SONGS_TITLE = "Canciones"
    const val NO_SONGS = "Esta propuesta no tiene canciones."
    const val CONVERSATION_HINT = "Lo ven el líder y los admins."
    const val APPROVE = "Aprobar"
    const val NO_SONGS_NO_APPROVAL = "Sin canciones no se puede aprobar."
    const val REQUEST_CHANGES = "Pedir cambios"
    const val REOPEN = "Reabrir para ajustes"
    const val DRAFT_WAITING = "El líder todavía no la envía."
    const val ARCHIVED_NOTE = "Este servicio ya pasó: la propuesta queda solo para consulta."
    const val HISTORY_TITLE = "ANTERIORES"
    const val HISTORY_NONE = "Ninguna aprobada."
    const val HISTORY_FAILED = "No se pudo cargar."
    const val CANCEL = "Cancelar"

    /** The sheet's title. [published]: whether the team already sees the service; null when the app cannot tell. */
    fun sheetTitle(action: ProposalAction, published: Boolean? = null): String = when (action) {
        ProposalAction.Approve -> if (published == false) "¿Aprobar este setlist?" else "¿Aprobar y publicar este setlist?"
        ProposalAction.RequestChanges -> "Pedir cambios"
        ProposalAction.Reopen -> "Reabrir para ajustes"
    }

    /** The sheet's button. */
    fun confirmLabel(action: ProposalAction): String = when (action) {
        ProposalAction.Approve -> "Aprobar"
        ProposalAction.RequestChanges -> "Enviar"
        ProposalAction.Reopen -> "Reabrir"
    }

    fun notePlaceholder(action: ProposalAction): String =
        if (action == ProposalAction.RequestChanges) "Explica qué debe cambiar el líder…" else "¿Qué debe ajustarse? (opcional)"

    /** Under the approval's songs: a draft's team sees nothing until it is published. */
    fun approveExplainer(published: Boolean? = null): String =
        "El setlist del servicio se reemplaza por esta propuesta y se avisa al líder y a quienes editaron la propuesta. " +
            if (published == false) "El servicio sigue en borrador: el equipo lo ve cuando lo publiques." else "Si el servicio está publicado, el equipo recibe el aviso del setlist."

    /**
     * Whether the team already sees a service (the iPhone's AppModel `isPublished`): every published one of the next
     * three months is in Inicio's list. Null when the list cannot say (not loaded, another ministry's admin, a day
     * outside it, an older server's proposal with no service id).
     */
    fun servicePublished(serviceId: String?, date: String, services: ServicesState): Boolean? {
        if (serviceId == null || services !is ServicesState.Loaded) return null
        if (services.services.any { it.id == serviceId }) return true
        val days = ServiceDay.daysBetween(services.today, date) ?: return null
        return if (days in 0..90) false else null
    }
    const val NOTE_HINT = "El líder lo ve en la conversación y recibe un aviso."
    val noteTooLong: String = "Una nota puede tener hasta ${ProposalLimits.NOTES_MAX} caracteres."

    /** A song's key in the approval sheet: «—» when the lead left none. */
    fun sheetKey(playKey: String): String = Transpose.shown(playKey).ifEmpty { "—" }

    /** «Pedir cambios» needs a note; every note must fit. */
    fun canConfirm(action: ProposalAction, text: String, sending: Boolean): Boolean {
        if (sending || !ProposalLimits.fits(text)) return false
        if (action == ProposalAction.RequestChanges) return text.isNotBlank()
        return true
    }
}

// MARK: The stores

/** One admin read and why it did not land. */
sealed interface AdminRead<out T> {
    data class Loaded<T>(val value: T) : AdminRead<T>
    /** `404`: the service (or proposal) is gone. */
    data object Missing : AdminRead<Nothing>
    /** `403`: not an admin (any more). */
    data object Forbidden : AdminRead<Nothing>
    /** `503`, no connection or an answer the app cannot read; [message] says so (empty after a sign-out). */
    data class Failed(val message: String) : AdminRead<Nothing>

    companion object {
        /** A thrown read, as the iPhone's AppModel maps it. A session that ended goes to sign-in through [ended]. */
        fun <T> failure(e: Exception, ended: (Throwable) -> Boolean): AdminRead<T> = when (e) {
            is ApiException.Forbidden -> Forbidden
            is ApiException.NotFound -> Missing
            else -> if (ended(e)) Failed("") else Failed(AppController.message(AppController.sessionError(e)))
        }
    }
}

/** The admin's «Propuestas» (A-W1). */
sealed interface AdminProposalsLoad {
    data object Idle : AdminProposalsLoad
    data object Loading : AdminProposalsLoad
    data class Loaded(val proposals: List<AdminProposal>) : AdminProposalsLoad
    /** `403`: not an admin (any more). */
    data object Forbidden : AdminProposalsLoad
    /** The first load failed; a later failure keeps the last list. */
    data class Failed(val message: String) : AdminProposalsLoad
}

data class AdminProposalsState(
    val load: AdminProposalsLoad = AdminProposalsLoad.Idle,
    /**
     * The number of the read that produced the current list. An open proposal applies a list only when this is newer
     * than the one it applied last ([ProposalReviewState.land]).
     */
    val landed: Int = 0,
    /** A refresh failed while a list was shown: the list stays, this line says so (the iPhone's banner). */
    val notice: String? = null,
    /** When the list was read; null too while a push that opened Admin waits for a newer one. */
    val readAt: Long? = null,
) {
    val proposals: List<AdminProposal>? get() = (load as? AdminProposalsLoad.Loaded)?.proposals

    /** The «Pendientes» badge on the Admin tab. */
    val pendingCount: Int get() = proposals?.let(AdminProposal::pendingCount) ?: 0

    /** Inicio's card for the next service: the proposal waiting on this admin, if any. */
    fun pendingProposal(forService: String): AdminProposal? = proposals?.let { AdminProposal.pendingReview(forService, it) }
}

/**
 * The admin's proposals list (the iPhone's AppModel `adminProposals`): only the newest read's answer lands, and every
 * landed read is numbered so an open detail never applies the same list twice.
 */
class AdminProposalsStore(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(
        val list: suspend () -> AdminRead<List<AdminProposal>>,
        val history: suspend (month: String) -> AdminRead<List<AdminProposal>>,
        val decide: suspend (proposalId: String, body: ProposalDecisionBody) -> ProposalDecisionOutcome,
        val postMessage: suspend (proposalId: String, body: String) -> ProposalMessageOutcome,
        /** Whether the team already sees a service, from Inicio's list ([AdminProposalCopy.servicePublished]). */
        val published: (serviceId: String?, date: String) -> Boolean? = { _, _ -> null },
        /** Reads Inicio's list again: an approval just changed a setlist, and the line after it says who sees it. */
        val reloadServices: suspend () -> Unit = {},
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                list = { adminRead(app) { api.adminProposals().proposals } },
                history = { month -> adminRead(app) { api.approvedHistory(month).proposals } },
                decide = { id, body -> adminGuarded(app, ProposalDecisionOutcome.Failed) { api.decideProposal(id, body) } },
                postMessage = { id, text -> adminGuarded(app, ProposalMessageOutcome.Failed) { api.postAdminProposalMessage(id, text) } },
                published = { id, date -> AdminProposalCopy.servicePublished(id, date, app.state.value.services) },
                reloadServices = { app.loadServices() },
            )
        }
    }

    private val _state = kotlinx.coroutines.flow.MutableStateFlow(AdminProposalsState())
    val state: kotlinx.coroutines.flow.StateFlow<AdminProposalsState> = _state
    private var reads = 0
    private var reading = 0

    /** Reads the list. Call it for an admin only ([Me.reviewsProposals]); [reset] for anyone else. */
    suspend fun load() {
        val read = ++reads
        _state.value.load.let { if (it is AdminProposalsLoad.Idle || it is AdminProposalsLoad.Failed) _state.value = _state.value.copy(load = AdminProposalsLoad.Loading) }
        reading++
        val answer = try {
            calls.list()
        } finally {
            reading--
        }
        if (read != reads) return
        _state.value = when (answer) {
            is AdminRead.Loaded -> AdminProposalsState(AdminProposalsLoad.Loaded(answer.value), landed = read, readAt = now())
            AdminRead.Forbidden -> _state.value.copy(load = AdminProposalsLoad.Forbidden)
            AdminRead.Missing -> failed(AppController.UNAVAILABLE)
            is AdminRead.Failed -> if (answer.message.isEmpty() && _state.value.load is AdminProposalsLoad.Loaded) _state.value else failed(answer.message)
        }
    }

    private fun failed(message: String): AdminProposalsState = _state.value.let {
        if (it.load is AdminProposalsLoad.Loaded) it.copy(notice = message.ifEmpty { null }) else it.copy(load = AdminProposalsLoad.Failed(message))
    }

    /** Loads the list once, when nothing has been read yet (the tab's first appearance). */
    suspend fun loadIfIdle() {
        if (_state.value.load is AdminProposalsLoad.Idle) load()
    }

    /** The Admin tab came back: a read unless one of the last ten minutes is shown, or one is on its way. */
    suspend fun loadIfStale() {
        val st = _state.value
        if (reading > 0 || st.load is AdminProposalsLoad.Forbidden || (st.proposals != null && AdminNextStep.fresh(st.readAt, now()))) return
        load()
    }

    /** A push opened Admin: whatever is shown is from before it. */
    suspend fun loadAgain() {
        _state.value = _state.value.copy(readAt = null)
        load()
    }

    fun clearNotice() {
        _state.value = _state.value.copy(notice = null)
    }

    /** One month of «Anteriores». */
    suspend fun approvedHistory(month: String): AdminRead<List<AdminProposal>> = calls.history(month)

    suspend fun decide(proposalId: String, body: ProposalDecisionBody): ProposalDecisionOutcome = calls.decide(proposalId, body)

    suspend fun postMessage(proposalId: String, body: String): ProposalMessageOutcome = calls.postMessage(proposalId, body)

    /** Whether the team already sees [proposal]'s service; null when the app cannot tell. */
    fun published(proposal: AdminProposal): Boolean? = calls.published(proposal.serviceId, proposal.service.date)

    suspend fun reloadServices() = calls.reloadServices()

    /** Signed out, or no longer an admin: nothing shown, and a read on its way can no longer land. */
    fun reset() {
        reads++
        _state.value = AdminProposalsState()
    }
}

/**
 * One proposal's detail (the iPhone's `AdminProposalDetail` without the drawing): the review state, the decision flow
 * and the thread's messages, against the store's list reads.
 */
class AdminProposalReview(private val proposalId: String, private val store: AdminProposalsStore) {
    data class State(
        /** Null until the list holds the proposal (the screen then says [AdminProposalCopy.GONE]). */
        val review: ProposalReviewState? = null,
        /** One line over the songs: a decision's result or why nothing was sent. */
        val note: String? = null,
        /** Reloads in flight: decisions wait for the last. */
        val reloads: Int = 0,
        /** A note typed into a sheet that closed without sending: offered again. */
        val keptNotes: Map<ProposalAction, String> = emptyMap(),
        /** Bumped by each decision that landed (the success haptic). */
        val decisions: Int = 0,
        /** Whether the team already sees the service; null when the app cannot tell (the sheet and the approved line). */
        val published: Boolean? = null,
    ) {
        val reloading: Boolean get() = reloads > 0
    }

    private val _state = kotlinx.coroutines.flow.MutableStateFlow(State())
    val state: kotlinx.coroutines.flow.StateFlow<State> = _state
    private var review: ProposalReviewState? = null

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(review = review?.copy(), published = review?.proposal?.let(store::published))
    }

    /** The detail opened: the row from the list the store holds, with every read so far passed over. */
    fun open() {
        if (review != null) return
        val row = store.state.value.proposals?.firstOrNull { it.id == proposalId } ?: return
        review = ProposalReviewState(row).also { it.passOver(store.state.value.landed) }
        publish()
    }

    /** Applies the store's list when it comes from a newer read. Call it on every change of the store's state. */
    fun land(): Boolean {
        val st = store.state.value
        val rows = st.proposals ?: return false
        val landed = review?.land(rows, st.landed) == true
        if (landed) publish()
        return landed
    }

    private fun passOverReadsSoFar() {
        review?.passOver(store.state.value.landed)
        publish()
    }

    /** A list read, then that read applied here if it landed. */
    suspend fun reload() {
        publish { it.copy(reloads = it.reloads + 1) }
        store.load()
        publish { it.copy(reloads = it.reloads - 1) }
        land()
    }

    fun acknowledgeChange() {
        review?.acknowledgeChange()
        publish()
    }

    /** «Aprobar», «Pedir cambios» or «Reabrir» tapped: the sheet to open, on the revision shown now. */
    fun openSheet(action: ProposalAction): DecisionSheet? {
        val current = review ?: return null
        publish { it.copy(note = null) }
        return DecisionSheet(action, current.heldRev)
    }

    /**
     * «Aprobar» on Inicio's «Setlist propuesto». The block draws the proposal this review holds and nothing else, so a
     * change a read brought is already on screen under its notice: the tap counts as having looked, and the sheet then
     * lists the songs once more. Everything after it is the detail's flow ([decide], with the revision held now).
     */
    fun openApproval(): DecisionSheet? {
        review?.acknowledgeChange()
        return openSheet(ProposalAction.Approve)
    }

    /** The note a sheet starts with: one kept from a sheet that closed without sending. */
    fun initialNote(action: ProposalAction): String = _state.value.keptNotes[action].orEmpty()

    private fun keep(action: ProposalAction, notes: String?) = publish {
        it.copy(keptNotes = if (notes == null) it.keptNotes - action else it.keptNotes + (action to notes))
    }

    /** The sheet's confirming tap: what the sheet does next. */
    suspend fun decide(sheet: DecisionSheet, notes: String): DecisionNext {
        val current = review ?: return DecisionNext.Close
        return when (val begin = current.beginDecision(sheet.action, sheet.openedRev)) {
            ProposalReviewState.Begin.Busy -> DecisionNext.Stay(null)
            ProposalReviewState.Begin.Moved -> {
                keep(sheet.action, notes)
                publish { it.copy(note = AdminProposalCopy.MOVED) }
                DecisionNext.Close
            }
            is ProposalReviewState.Begin.Send -> {
                keep(sheet.action, null)
                val outcome = store.decide(proposalId, ProposalDecisionBody(sheet.action, begin.rev, notes))
                review?.finishDecision(outcome)
                publish()
                when (outcome) {
                    is ProposalDecisionOutcome.Done -> {
                        publish { it.copy(decisions = it.decisions + 1) }
                        passOverReadsSoFar()
                        // Inicio's setlist just changed; and the line needs to know whether anyone sees the service.
                        if (sheet.action == ProposalAction.Approve) store.reloadServices()
                        val published = review?.proposal?.let(store::published)
                        publish { it.copy(note = ProposalDecisionOutcome.doneText(outcome.answer, sheet.action, published)) }
                        reload()
                        DecisionNext.Close
                    }
                    ProposalDecisionOutcome.Conflict, ProposalDecisionOutcome.Blocked -> {
                        // Locked: only a read started after this answer («Recargar») clears it.
                        keep(sheet.action, notes)
                        publish { it.copy(note = null) }
                        passOverReadsSoFar()
                        DecisionNext.Close
                    }
                    ProposalDecisionOutcome.Forbidden -> {
                        publish { it.copy(note = AdminProposalCopy.NO_LONGER_ADMIN) }
                        land()
                        DecisionNext.Close
                    }
                    ProposalDecisionOutcome.Refused -> {
                        publish { it.copy(note = AdminProposalCopy.MISSING) }
                        reload()
                        DecisionNext.Close
                    }
                    ProposalDecisionOutcome.Invalid -> {
                        keep(sheet.action, notes)
                        land()
                        DecisionNext.Stay(AdminProposalCopy.INVALID)
                    }
                    ProposalDecisionOutcome.Failed -> {
                        // An identical retry is a no-write replay on the server: retrying is safe.
                        keep(sheet.action, notes)
                        land()
                        DecisionNext.Stay(AdminProposalCopy.FAILED)
                    }
                    ProposalDecisionOutcome.NotSent -> DecisionNext.Stay(null)
                }
            }
        }
    }

    /**
     * The conversation's post. After an answer the list reads again ([reloadAfterPost] runs it, so the composer clears
     * at once); decisions wait for it.
     */
    suspend fun postMessage(text: String, reloadAfterPost: (suspend () -> Unit) -> Unit): ProposalMessageOutcome {
        val id = review?.beginMessage() ?: return ProposalMessageOutcome.NotSent
        publish()
        val outcome = store.postMessage(id, text)
        if (outcome is ProposalMessageOutcome.Posted) {
            review?.finishMessage(id, outcome.answer.observedRev, outcome.answer.messages)
            passOverReadsSoFar()
            reloadAfterPost { reload() }
        } else {
            review?.endMessage()
            publish()
            land()
        }
        return outcome
    }

    /** A list read after a lost answer, and this proposal's conversation from it when the read landed here; else null. */
    suspend fun verifyThread(): List<ThreadMessage>? {
        val before = store.state.value.landed
        store.load()
        val st = store.state.value
        if (st.landed <= before) return null
        val row = st.proposals?.firstOrNull { it.id == proposalId } ?: return null
        if (!(land() || review?.appliedRead == st.landed)) return null
        return row.conversation
    }
}

/** Shared by the admin stores: a thrown read as an [AdminRead]. */
internal suspend fun <T> adminRead(app: AppController, call: suspend () -> T): AdminRead<T> = try {
    AdminRead.Loaded(call())
} catch (e: kotlinx.coroutines.CancellationException) {
    throw e
} catch (e: Exception) {
    AdminRead.failure(e) { app.endIfSessionGone(it) }
}

/** Shared by the admin stores: a session that ended goes to sign-in; anything else thrown is [failed]. */
internal suspend fun <T> adminGuarded(app: AppController, failed: T, call: suspend () -> T): T = try {
    call()
} catch (e: kotlinx.coroutines.CancellationException) {
    throw e
} catch (e: Exception) {
    app.endIfSessionGone(e)
    failed
}
