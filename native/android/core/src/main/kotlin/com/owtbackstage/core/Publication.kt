package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// An admin publishes a draft service, or unpublishes a published one, from the app (ADR-0091 A-W3; the iPhone's
// API/Publication.swift and Views/PublicationViews.swift). This file holds:
//
//  - the read (`GET /api/app/v1/admin/publication/{roleId}`): header, team, verdict and revision from ONE snapshot;
//  - the write bodies, key for key as `native/contract/publication-bodies.json` says;
//  - what a write's answer means;
//  - `PublicationRules` and `PublicationState`: one write at a time; nothing is ever resent by itself; a lost answer is
//    settled by ONE read, never by a write; a confirmation shows only what its own read returned, and closes when a
//    newer read differs.

// MARK: The wire

@Serializable
data class Publication(
    val service: Service,
    val team: List<Seat> = emptyList(),
    /** `none`, `incomplete`, `ready` or `other`; a string so a new value never fails the read. */
    val setlist: String = "other",
    val state: State,
    /** The role's revision the write asserts; null when the server could not read it safely. */
    val rev: String? = null,
    val ready: Boolean = false,
    val canPublish: Boolean = false,
    val canOverride: Boolean = false,
    val canUnpublish: Boolean = false,
    val workflow: List<Line> = emptyList(),
    val hard: List<Line> = emptyList(),
    val refusals: List<Line> = emptyList(),
    /** How many people the publish notifies. */
    val assignees: Int = 0,
) {
    @Serializable
    data class Service(
        val id: String,
        val kind: ServiceKind,
        /** `YYYY-MM-DD`, or `""` for an invalid role: then the title stands alone. */
        val date: String = "",
        val time: String? = null,
        val title: String,
        /** Names only, the Lead seat's order. */
        val leads: List<String> = emptyList(),
    )

    @Serializable
    data class Seat(val seat: String, val names: List<String> = emptyList())

    /** A blocker or refusal: the code the phone may branch on, the label it shows. */
    @Serializable
    data class Line(val code: String, val label: String)

    @Serializable
    enum class State {
        @SerialName("draft") Draft,
        @SerialName("published") Published,
    }
}

/** `POST …/publish`. [acknowledgedBlockers] only for «Publicar de todos modos»; absent, never `null`. */
data class PublishBody(val rev: String, val acknowledgedBlockers: List<String>? = null) {
    fun encoded(): ByteArray = JsonObject(
        buildMap {
            put("rev", JsonPrimitive(rev))
            acknowledgedBlockers?.let { codes -> put("acknowledgedBlockers", JsonArray(codes.map { JsonPrimitive(it) })) }
        },
    ).toString().encodeToByteArray()
}

/** `POST …/unpublish`. */
data class UnpublishBody(val rev: String) {
    fun encoded(): ByteArray = JsonObject(mapOf("rev" to JsonPrimitive(rev))).toString().encodeToByteArray()
}

/** What became of one publish or unpublish, read from the status and `error` only. */
sealed interface PublicationWriteOutcome {
    /** `200 {published: true}` / `200 {unpublished: true}`. */
    data object Done : PublicationWriteOutcome
    /** `400`, `404` or `409`: refused, nothing written. The code picks the line. */
    data class Refused(val code: String) : PublicationWriteOutcome
    /** `403`: not an admin any more. */
    data object Forbidden : PublicationWriteOutcome
    /** A lost answer, `503` or any other status: it may have landed. Only a read decides. */
    data object Unknown : PublicationWriteOutcome

    companion object {
        fun from(status: Int, body: ByteArray): PublicationWriteOutcome = when (status) {
            in 200..299 -> {
                // A success the phone cannot read is still «maybe»: the check read settles it.
                val answer = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()).jsonObject }.getOrNull()
                fun flag(key: String) = runCatching { answer?.get(key)?.jsonPrimitive?.booleanOrNull }.getOrNull() == true
                if (flag("published") || flag("unpublished")) Done else Unknown
            }
            400, 404, 409 -> Refused(WireRefusal.code(body) ?: "error")
            403 -> Forbidden
            else -> Unknown
        }
    }
}

// MARK: The rules

enum class PublicationWrite {
    Publish,
    /** «Publicar de todos modos»: the read's workflow codes go as `acknowledgedBlockers`. */
    Override,
    Unpublish,
    ;

    /** The state a landed write leaves. */
    val target: Publication.State get() = if (this == Unpublish) Publication.State.Draft else Publication.State.Published
}

object PublicationRules {
    /** What the draft detail's card offers. */
    sealed interface Action {
        data object Publish : Action
        data class Override(val pending: List<String>) : Action
        /** Neither: the reasons, never empty. */
        data class Blocked(val reasons: List<String>) : Action
        data object AlreadyPublished : Action
    }

    fun action(read: Publication): Action {
        if (read.state == Publication.State.Published) return Action.AlreadyPublished
        if (read.canPublish) return Action.Publish
        if (read.canOverride) return Action.Override(read.workflow.map { it.label })
        val reasons = if (read.hard.isEmpty()) read.refusals.map { it.label } else read.hard.map { it.label }
        return Action.Blocked(reasons.ifEmpty { listOf("No está listo para publicarse.") })
    }

    /** The publish confirmation's notice line. */
    fun notifyLine(assignees: Int): String = when (assignees) {
        0 -> "Nadie está asignado todavía."
        1 -> "Se avisa a la persona asignada (correo y notificación, según sus preferencias)."
        else -> "Se avisa a las $assignees personas asignadas (correo y notificación, según sus preferencias)."
    }

    const val SETLIST_LINE = "Si ya tiene canciones, el «Setlist listo» se envía por correo a todo el equipo de alabanza."
    const val UNPUBLISH_LINE = "El equipo deja de verlo. No se avisa a nadie."
    const val FIX_ON_WEB_LINE = "Arréglalo en la web (Admin → Servicios)."
    const val CHANGED_COPY = "El servicio cambió; revísalo de nuevo."
    /** After a check that shows the old state. Never «no se publicó»: a late landing is possible. */
    const val NOT_CONFIRMED_COPY = "No se confirmó el cambio. Revisa y vuelve a intentar."
    const val UNKNOWN_COPY = "No sabemos si se guardó."
    const val FORBIDDEN_COPY = "Publicar y despublicar es solo para los admins."
    const val UNSAFE_REV_COPY = "No se pudo leer el servicio con seguridad. Revísalo en la web."
    const val CANNOT_UNPUBLISH_COPY = "No se puede despublicar desde el teléfono. Revísalo en la web."
    const val ALREADY_DRAFT_COPY = "Ya no está publicado."
    const val MISSING_COPY = "Este servicio ya no existe."
    const val READ_FAILED_COPY = "No se pudo revisar el servicio. Intenta de nuevo."

    /** The line shown with the fresh read after a refusal. */
    fun refusalCopy(code: String): String = when (code) {
        "stale_revision" -> "El servicio cambió mientras lo veías. Revisa y vuelve a intentar."
        "integrity_conflict", "ambiguous_target" -> "Hay un problema con los datos de este servicio. Revísalo en la web."
        "not_found" -> MISSING_COPY
        "bootstrap_completed_reload" -> "Se preparó el servicio para guardarse. Vuelve a intentar."
        "bootstrap_outcome_unknown" -> "No se pudo confirmar la preparación del servicio. Revísalo en la web."
        else -> "No se pudo. Intenta de nuevo."
    }

    /** Whether a newer read still shows what an open confirmation showed (setlist and audience included). */
    fun sameAsShown(shown: Publication, read: Publication): Boolean =
        shown.rev == read.rev &&
            shown.service == read.service &&
            shown.team == read.team &&
            shown.canPublish == read.canPublish &&
            shown.canOverride == read.canOverride &&
            shown.canUnpublish == read.canUnpublish &&
            shown.workflow.map { it.code } == read.workflow.map { it.code } &&
            shown.setlist == read.setlist &&
            shown.assignees == read.assignees

    /** Whether a read shows the write as landed. */
    fun landed(write: PublicationWrite, read: Publication): Boolean = read.state == write.target
}

// MARK: The screen's state

/** One service's publication, as a screen shows it. Pure; [copy] gives the snapshot a screen observes. */
class PublicationState private constructor(private var s: Fields) {
    sealed interface Phase {
        data object Idle : Phase
        /** The write is on its way. */
        data class Writing(val write: PublicationWrite) : Phase
        /** Its answer was lost (or a 503): ONE read is deciding. */
        data class Checking(val write: PublicationWrite) : Phase
        /** That read failed too: «No sabemos si se guardó», with «Comprobar de nuevo» (a read). */
        data class Unknown(val write: PublicationWrite) : Phase
    }

    /** What a write's answer, or a check read, came to. */
    sealed interface Settled {
        /** The state asked for is the state now: reload the lists, leave the screen. */
        data class Landed(val write: PublicationWrite) : Settled
        /** Refused or not confirmed: the screen re-reads (if it has no fresh read) and stays. */
        data object Stays : Settled
        /** The answer was lost: make the check read now. */
        data object Check : Settled
    }

    /** An open confirmation: the read it was opened from (and still shows), and its write. */
    data class Confirmation(val read: Publication, val write: PublicationWrite)

    data class ReadTicket(val epoch: Int, val number: Int)

    sealed interface WriteRequest {
        data class Publish(val body: PublishBody) : WriteRequest
        data class Unpublish(val body: UnpublishBody) : WriteRequest
    }

    private data class Fields(
        val shown: Publication? = null,
        val confirming: Confirmation? = null,
        val phase: Phase = Phase.Idle,
        val notice: String? = null,
        val epoch: Int = 0,
        val readsStarted: Int = 0,
        val lastLanded: Int = 0,
    )

    constructor(shown: Publication? = null) : this(Fields(shown = shown))

    /** The newest read that landed. */
    val shown: Publication? get() = s.shown
    /** null = no confirmation open. */
    val confirming: Confirmation? get() = s.confirming
    val phase: Phase get() = s.phase
    /** One line under the card (a refusal, a change, «no se confirmó»). */
    var notice: String?
        get() = s.notice
        set(value) {
            s = s.copy(notice = value)
        }

    /** Bumped whenever a write ends: a read started before that must not land over its result. */
    val epoch: Int get() = s.epoch

    /** A write is on its way or its fate is being checked: no other write, no dismiss, no back. */
    val busy: Boolean get() = s.phase is Phase.Writing || s.phase is Phase.Checking

    fun startRead(): ReadTicket {
        s = s.copy(readsStarted = s.readsStarted + 1)
        return ReadTicket(s.epoch, s.readsStarted)
    }

    /**
     * A read of the door. Refused while a write is in flight, being checked or unknown, when a write ended after it
     * started, and when a later read already landed. An open confirmation closes when the read differs from it.
     */
    fun adopt(read: Publication, ticket: ReadTicket): Boolean {
        if (s.phase != Phase.Idle || ticket.epoch != s.epoch || ticket.number <= s.lastLanded) return false
        s = s.copy(shown = read, lastLanded = ticket.number)
        val open = s.confirming
        if (open != null && !PublicationRules.sameAsShown(open.read, read)) s = s.copy(confirming = null, notice = PublicationRules.CHANGED_COPY)
        return true
    }

    /** Opens the confirmation on the read shown now, if it offers [write]. */
    fun openConfirmation(write: PublicationWrite): Boolean {
        val read = s.shown
        if (s.phase != Phase.Idle || read == null || !offers(write, read)) return false
        s = s.copy(confirming = Confirmation(read, write), notice = null)
        return true
    }

    fun cancelConfirmation() {
        if (busy) return
        s = s.copy(confirming = null)
    }

    private fun offers(write: PublicationWrite, read: Publication): Boolean {
        if (read.rev == null) return false
        return when (write) {
            PublicationWrite.Publish -> read.canPublish
            PublicationWrite.Override -> read.canOverride && read.workflow.isNotEmpty()
            PublicationWrite.Unpublish -> read.canUnpublish
        }
    }

    /** Starts the open confirmation's write: the body is built from THAT read only. */
    fun beginWrite(): WriteRequest? {
        val open = s.confirming ?: return null
        val rev = open.read.rev
        if (s.phase != Phase.Idle || !offers(open.write, open.read) || rev == null) return null
        s = s.copy(phase = Phase.Writing(open.write))
        return when (open.write) {
            PublicationWrite.Publish -> WriteRequest.Publish(PublishBody(rev))
            PublicationWrite.Override -> WriteRequest.Publish(PublishBody(rev, open.read.workflow.map { it.code }))
            PublicationWrite.Unpublish -> WriteRequest.Unpublish(UnpublishBody(rev))
        }
    }

    /** The write's answer. */
    fun answered(outcome: PublicationWriteOutcome): Settled {
        val write = (s.phase as? Phase.Writing)?.write ?: return Settled.Stays
        return when (outcome) {
            PublicationWriteOutcome.Done -> {
                end()
                s = s.copy(confirming = null)
                Settled.Landed(write)
            }
            is PublicationWriteOutcome.Refused -> {
                end()
                s = s.copy(confirming = null, notice = PublicationRules.refusalCopy(outcome.code))
                Settled.Stays
            }
            PublicationWriteOutcome.Forbidden -> {
                end()
                s = s.copy(confirming = null, notice = PublicationRules.FORBIDDEN_COPY)
                Settled.Stays
            }
            PublicationWriteOutcome.Unknown -> {
                s = s.copy(phase = Phase.Checking(write))
                Settled.Check
            }
        }
    }

    /** «Comprobar de nuevo» after an unknown: another READ, never a write. */
    fun recheck(): Boolean {
        val write = (s.phase as? Phase.Unknown)?.write ?: return false
        s = s.copy(phase = Phase.Checking(write))
        return true
    }

    /** The check read (null = it failed). The action comes back only after a read that shows the old state. */
    fun settleCheck(read: Publication?): Settled {
        val write = (s.phase as? Phase.Checking)?.write ?: return Settled.Stays
        if (read == null) {
            s = s.copy(phase = Phase.Unknown(write), notice = PublicationRules.UNKNOWN_COPY)
            return Settled.Stays
        }
        end()
        s = s.copy(shown = read, lastLanded = s.readsStarted, confirming = null)
        if (PublicationRules.landed(write, read)) {
            s = s.copy(notice = null)
            return Settled.Landed(write)
        }
        s = s.copy(notice = PublicationRules.NOT_CONFIRMED_COPY)
        return Settled.Stays
    }

    /** The check read found the service gone (404): nothing is left to decide, and the write ends. */
    fun abandonCheck() {
        if (s.phase !is Phase.Checking) return
        end()
        s = s.copy(confirming = null, notice = PublicationRules.MISSING_COPY)
    }

    private fun end() {
        s = s.copy(phase = Phase.Idle, epoch = s.epoch + 1)
    }

    fun copy(): PublicationState = PublicationState(s)

    override fun equals(other: Any?): Boolean = other is PublicationState && other.s == s

    override fun hashCode(): Int = s.hashCode()
}

/**
 * How publishing ends, the same in Alabanza, Kids and Jóvenes (package «Los momentos», G), on the three apps: what was
 * published, its day and how many are told; the screen's «Listo» closes it.
 */
data class PublishedResult(
    /** «Servicio publicado», «Domingo publicado», «Reunión publicada», «Clase publicada». */
    val title: String,
    /**
     * Its day and its time, with its name first when the day alone does not name it: «Domingo 13 de diciembre · 11:00»,
     * «Posada · Sábado 19 de diciembre · 19:00». Null for several.
     */
    val what: String? = null,
    /** How many people are told; null when the app does not know, or when somebody it cannot count is told too. */
    val told: Int? = null,
) {
    /** The bell's line; null says nothing, never a guess. */
    val toldLine: String?
        get() = when (told) {
            null -> null
            0 -> "No se avisa a nadie"
            1 -> "Se avisa a 1 persona"
            else -> "Se avisa a $told personas"
        }

    /** Under a number: it counts people assigned, never people reached. */
    val toldNote: String? get() = if (told != null && told > 0) "Según los avisos que tenga prendidos cada quien." else null

    companion object {
        /**
         * A service (the iPhone's `PublishedEnd.service`). [assignees]: the people seated in the read this very write went
         * out with; null when the landing was only read (another admin's may be the one). A day already past says no
         * number: the server tells nobody about it. [today]: Mexico City's day.
         */
        fun service(service: Publication.Service, assignees: Int?, today: String): PublishedResult {
            val weekend = service.kind == ServiceKind.Sunday || service.kind == ServiceKind.Saturday
            val day = service.date.takeIf { it.isNotEmpty() }?.let(DayMath::dayLabel)
            val named = if (weekend && day != null) null else service.title
            val time = service.time?.trim()?.takeIf { it.isNotEmpty() }
            return PublishedResult(
                "Servicio publicado",
                listOfNotNull(named, day, time).joinToString(" · "),
                assignees?.takeIf { service.date >= today },
            )
        }

        /**
         * A Jóvenes meeting or class (the iPhone's `PublishedEnd.jovenes`): «Estudio · Sábado 2 de enero · 19:00», the
         * empty parts left out. Who hears about it is the server's to work out from its groups, so no number.
         */
        fun meeting(title: String, name: String, date: String, time: String): PublishedResult =
            PublishedResult(title, listOf(JovenesText.trim(name), DayMath.dayLabel(date), JovenesText.trim(time)).filter { it.isNotEmpty() }.joinToString(" · "))
    }
}

/** The words of the publication screens (the iPhone's Views/PublicationViews.swift), exactly. */
object PublicationCopy {
    const val CARD_TITLE = "PUBLICACIÓN"
    const val TEAM_TITLE = "EQUIPO"
    const val READY = "Listo para publicarse."
    const val PUBLISH = "Publicar"
    const val OVERRIDE = "Publicar de todos modos"
    const val UNPUBLISH = "Despublicar"
    const val PENDING = "Pendientes:"
    const val CANNOT = "No se puede publicar:"
    const val ALREADY_PUBLISHED = "Ya está publicado."
    const val RECHECK = "Comprobar de nuevo"
    const val CLOSE = "Cerrar"
    const val CANCEL = "Cancelar"
    /** Closes what a publish says once it landed. */
    const val DONE = "Listo"
    const val NOBODY = "Nadie asignado todavía."
    const val NO_LEAD = "Sin líder"
    const val ROW_SUBTITLE = "Ocultarlo del equipo"
    const val READING = "Revisando…"
    const val TAP_TO_CHECK = " Toca para comprobar."
    const val TOAST_UNPUBLISHED = "Despublicado"

    fun leads(names: List<String>): String = if (names.isEmpty()) NO_LEAD else "Líder: ${joinNames(names)}"

    /** «domingo 6 de diciembre · 19:00», or null for an invalid role with no date. */
    fun dateLine(service: Publication.Service): String? =
        if (service.date.isEmpty()) null else listOfNotNull(ServiceDay.longLabel(service.date), service.time).joinToString(" · ")

    fun setlistLabel(setlist: String): String = when (setlist) {
        "none" -> "Sin setlist todavía"
        "incomplete" -> "Setlist incompleto"
        "ready" -> "Setlist listo"
        else -> "El setlist necesita revisión en la web"
    }

    /** The spinner's line while a write or its check runs. */
    fun busyLabel(phase: PublicationState.Phase): String = when (phase) {
        is PublicationState.Phase.Checking -> "Comprobando…"
        is PublicationState.Phase.Writing -> if (phase.write == PublicationWrite.Unpublish) "Despublicando…" else "Publicando…"
        else -> "Publicando…"
    }

    fun question(write: PublicationWrite): String = when (write) {
        PublicationWrite.Publish -> "¿Publicar este servicio?"
        PublicationWrite.Override -> "¿Publicar de todos modos?"
        PublicationWrite.Unpublish -> "¿Despublicar este servicio?"
    }

    fun actionLabel(write: PublicationWrite): String = when (write) {
        PublicationWrite.Publish -> PUBLISH
        PublicationWrite.Override -> OVERRIDE
        PublicationWrite.Unpublish -> UNPUBLISH
    }

    /** The line over the tabs once a write landed; a publish says it in its own sheet ([PublishedResult]). */
    fun toast(write: PublicationWrite): AppToast? = if (write == PublicationWrite.Unpublish) AppToast.good(TOAST_UNPUBLISHED) else null
}

/**
 * One service's publication screen (the iPhone's `DraftServiceDetail` or `UnpublishRow`, without the drawing). Every
 * confirmation shows only what its own read returned, a write is never resent by itself, and a lost answer is settled
 * by one read. When a write lands, [State.left] is set: the screen leaves, after its sheet has shown [State.result] when
 * the write was a publish.
 */
class PublicationController(
    private val roleId: String,
    private val calls: Calls,
    private val mode: Mode = Mode.DraftPage,
    /** The clock that tells a day already past ([PublishedResult.service]). */
    private val now: () -> Long = System::currentTimeMillis,
) {
    enum class Mode {
        /** A draft's page, pushed from «Servicios sin publicar»: read on open. */
        DraftPage,
        /** «Despublicar» under a published service: the tap reads first, then confirms from that read. */
        UnpublishRow,
    }

    class Calls(
        val load: suspend (roleId: String) -> AdminRead<Publication>,
        val publish: suspend (roleId: String, body: PublishBody) -> PublicationWriteOutcome,
        val unpublish: suspend (roleId: String, body: UnpublishBody) -> PublicationWriteOutcome,
        /** A landed write: the lists read again and the toast says so ([DraftServicesStore.publicationLanded]). */
        val landed: suspend (PublicationWrite) -> Unit,
        /** A read found the publication other than the lists show: the lists read again, no toast. */
        val changed: suspend () -> Unit,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, drafts: DraftServicesStore): Calls = Calls(
                load = { id -> adminRead(app) { api.publication(id) } },
                publish = { id, body -> adminGuarded(app, PublicationWriteOutcome.Unknown) { api.publish(id, body) } },
                unpublish = { id, body -> adminGuarded(app, PublicationWriteOutcome.Unknown) { api.unpublish(id, body) } },
                landed = { drafts.publicationLanded(it) },
                changed = { drafts.publicationChanged() },
            )
        }
    }

    data class State(
        val publication: PublicationState = PublicationState(),
        /** The first read's failure, while nothing is shown (never [AdminRead.Loaded]). */
        val problem: AdminRead<Nothing>? = null,
        /** A read answered 404 after the page had a read: the service is gone. */
        val gone: Boolean = false,
        /** A write landed: nothing else may start here, and the screen leaves. */
        val left: PublicationWrite? = null,
        /** What was published: the sheet shows it, and its «Listo» leaves the screen. */
        val result: PublishedResult? = null,
        /** The row's read before a confirmation (UnpublishRow). */
        val reading: Boolean = false,
        /** The row's own line (UnpublishRow). */
        val line: String? = null,
        /** A refresh failed while a read was shown (the iPhone's banner). */
        val banner: String? = null,
    ) {
        /** The «Despublicar» row's subtitle. */
        val rowSubtitle: String
            get() = when {
                reading -> PublicationCopy.READING
                publication.phase is PublicationState.Phase.Unknown -> PublicationRules.UNKNOWN_COPY + PublicationCopy.TAP_TO_CHECK
                else -> publication.notice ?: line ?: PublicationCopy.ROW_SUBTITLE
            }
    }

    private val pub = PublicationState()
    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(publication = pub.copy())
    }

    fun openConfirmation(write: PublicationWrite): Boolean = pub.openConfirmation(write).also { publish() }

    fun cancelConfirmation() {
        pub.cancelConfirmation()
        publish()
    }

    fun clearBanner() = publish { it.copy(banner = null) }

    /** A read of the door; it lands only if nothing newer did. True when it landed. */
    suspend fun read(): Boolean {
        val ticket = pub.startRead()
        val answer = calls.load(roleId)
        when (answer) {
            is AdminRead.Loaded -> return pub.adopt(answer.value, ticket).also { publish() }
            AdminRead.Missing -> if (pub.shown == null) publish { it.copy(problem = AdminRead.Missing) } else serviceGone()
            AdminRead.Forbidden -> if (pub.shown == null) publish { it.copy(problem = AdminRead.Forbidden) } else {
                pub.notice = PublicationRules.FORBIDDEN_COPY
                publish()
            }
            is AdminRead.Failed -> if (pub.shown == null) publish { it.copy(problem = answer) } else if (answer.message.isNotEmpty()) {
                publish { it.copy(banner = answer.message) }
            }
        }
        return false
    }

    /** A pull: a check when the fate is unknown, else a read. True when a read landed (the "done" haptic). */
    suspend fun refresh(): Boolean {
        if (pub.busy || _state.value.gone) return false
        if (pub.phase is PublicationState.Phase.Unknown) {
            check(again = true)
            return false
        }
        return read()
    }

    private suspend fun serviceGone() {
        publish { it.copy(gone = true) }
        calls.changed()
    }

    /** «Despublicar» tapped on a published service's page: a read first («Revisando…»), then the confirmation. */
    suspend fun tapUnpublish() {
        if (pub.phase is PublicationState.Phase.Unknown) {
            check(again = true)
            return
        }
        pub.notice = null
        publish { it.copy(reading = true, line = null) }
        val ticket = pub.startRead()
        val answer = calls.load(roleId)
        publish { it.copy(reading = false) }
        when (answer) {
            is AdminRead.Loaded -> {
                val read = answer.value
                if (!pub.adopt(read, ticket)) return publish()
                when {
                    read.state == Publication.State.Draft -> {
                        publish { it.copy(line = PublicationRules.ALREADY_DRAFT_COPY) }
                        calls.changed()
                    }
                    pub.openConfirmation(PublicationWrite.Unpublish) -> publish()
                    else -> publish { it.copy(line = if (read.rev == null) PublicationRules.UNSAFE_REV_COPY else PublicationRules.CANNOT_UNPUBLISH_COPY) }
                }
            }
            AdminRead.Missing -> {
                publish { it.copy(line = PublicationRules.MISSING_COPY) }
                calls.changed()
            }
            AdminRead.Forbidden -> publish { it.copy(line = PublicationRules.FORBIDDEN_COPY) }
            is AdminRead.Failed -> publish { it.copy(line = PublicationRules.READ_FAILED_COPY) }
        }
    }

    /** The confirmation's button. */
    suspend fun run() {
        val asked = pub.confirming?.write
        // The confirmation's own count, as the iPhone says it (`PublishedEnd.service`); a day already past says none.
        val told = pub.confirming?.read?.assignees
        val request = pub.beginWrite() ?: return
        publish()
        val outcome = when (request) {
            is PublicationState.WriteRequest.Publish -> calls.publish(roleId, request.body)
            is PublicationState.WriteRequest.Unpublish -> calls.unpublish(roleId, request.body)
        }
        val settled = pub.answered(outcome)
        // The sheet goes from the write to its result in one step: nothing in between shows it closed.
        if (settled is PublicationState.Settled.Landed) return leave(settled.write, told)
        publish()
        when (settled) {
            is PublicationState.Settled.Landed -> Unit
            PublicationState.Settled.Check -> check(again = false)
            // A refusal: the fresh verdict, under the refusal's line. If that read shows the state asked for (a late
            // landing, or another admin), it is a landing.
            PublicationState.Settled.Stays -> {
                val landed = if (mode == Mode.DraftPage) {
                    read()
                } else {
                    val ticket = pub.startRead()
                    val now = calls.load(roleId)
                    now is AdminRead.Loaded && pub.adopt(now.value, ticket)
                }
                publish()
                val shown = pub.shown
                if (landed && asked != null && shown != null && PublicationRules.landed(asked, shown)) {
                    pub.notice = null
                    leave(asked)
                }
            }
        }
    }

    /** The one read that decides a lost answer; [again] is «Comprobar de nuevo». */
    suspend fun check(again: Boolean) {
        if (again && !pub.recheck()) return
        publish()
        val answer = calls.load(roleId)
        if (answer == AdminRead.Missing) {
            pub.abandonCheck()
            if (mode == Mode.DraftPage) serviceGone() else {
                publish()
                calls.changed()
            }
            return
        }
        val settled = pub.settleCheck((answer as? AdminRead.Loaded)?.value)
        if (settled is PublicationState.Settled.Landed) return leave(settled.write)
        publish()
    }

    /** [told]: how many people this write tells; null when that is not known ([PublishedResult.told]) or the landing was only read (another admin's may be the one). */
    private suspend fun leave(write: PublicationWrite, told: Int? = null) {
        val service = pub.shown?.service
        val result = if (write == PublicationWrite.Unpublish || service == null) null else PublishedResult.service(service, told, DayMath.cdmxToday(now()))
        publish { it.copy(left = write, result = result) }
        calls.landed(write)
    }
}
