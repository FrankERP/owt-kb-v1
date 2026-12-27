package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import java.time.Instant

// An admin's «Mensajes del servicio» from the app (ADR-0091 A-W2; the iPhone's API/ServiceMessages.swift and
// Views/ServiceMessagesViews.swift), and «Servicios sin publicar» (amendment A11). This file holds:
//
//  - the read (`GET /api/app/v1/admin/service-threads/{roleId}`);
//  - the write bodies, key for key as `native/contract/service-message-bodies.json` says;
//  - what each write's answer means (`ServiceWriteOutcome`);
//  - `ServiceMessagesState`: one write at a time; a write answer replaces the SERVICE thread only, never the
//    proposal's; a read never lands while a write is in flight.

// MARK: The wire

@Serializable
data class ServiceMessages(
    val service: Service,
    /** The writers' `isThreadOpen` at read time: the conversation takes messages. */
    val open: Boolean = false,
    val pastorMessage: PastorMessage? = null,
    @Serializable(with = TeamNotesSerializer::class)
    val teamNotes: TeamNotes = TeamNotes.NoSetlist,
    val proposal: Proposal? = null,
    val serviceMessages: List<ThreadMessage> = emptyList(),
    val proposalMessages: List<ThreadMessage> = emptyList(),
) {
    @Serializable
    data class Service(
        val id: String,
        val kind: ServiceKind,
        val date: String,
        val title: String,
        val published: Boolean = false,
        /** Names only. */
        val leads: List<String> = emptyList(),
    )

    @Serializable
    data class PastorMessage(
        val body: String,
        val authorName: String? = null,
        val at: String? = null,
        val editedAt: String? = null,
        /** Sent back verbatim as the PUT's `observed`: the app never derives it. */
        val stamp: String,
    )

    /** Where the «Mensaje para el equipo» lives. */
    sealed interface TeamNotes {
        /** No setlist yet: the note arrives with the leads' proposal. */
        data object NoSetlist : TeamNotes
        /** A duplicated setlist (or an unpublished Studio draft): fix it on the web first. */
        data object Ambiguous : TeamNotes
        /** The note, and the setlist revision a save asserts. */
        data class Target(val text: String, val observed: TeamNotesTarget) : TeamNotes
    }

    @Serializable
    data class Proposal(
        /** A string on the wire, so a status this build does not know never fails the read. */
        val status: String,
        /** A submitted proposal's pastor's message that differs from the service's; null = nothing to offer. */
        val offeredPastorMessage: String? = null,
    )

    /** Both threads as one conversation, deduplicated by key and ordered as the web orders it. */
    val conversation: List<ThreadMessage>
        get() {
            val seen = HashSet<String>()
            return AdminProposal.ordered((serviceMessages + proposalMessages).filter { seen.add(it.key) })
        }
}

/** `null` (or absent) is no setlist; an object with `observed` is the note; anything else is not editable. */
internal object TeamNotesSerializer : KSerializer<ServiceMessages.TeamNotes> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("TeamNotes")

    override fun deserialize(decoder: Decoder): ServiceMessages.TeamNotes {
        val element = (decoder as JsonDecoder).decodeJsonElement()
        if (element is JsonNull) return ServiceMessages.TeamNotes.NoSetlist
        val obj = element as? JsonObject ?: return ServiceMessages.TeamNotes.Ambiguous
        val observed = obj["observed"]?.let { runCatching { BackstageJson.decodeFromJsonElement(TeamNotesTarget.serializer(), it) }.getOrNull() }
            ?: return ServiceMessages.TeamNotes.Ambiguous
        val text = runCatching { (obj["text"] as? JsonPrimitive)?.contentOrNull }.getOrNull().orEmpty()
        return ServiceMessages.TeamNotes.Target(text, observed)
    }

    override fun serialize(encoder: Encoder, value: ServiceMessages.TeamNotes) = throw UnsupportedOperationException("read only")
}

/** The setlist (or special role) document a team-note save asserts: document ids only. */
@Serializable
data class TeamNotesTarget(val id: String, val rev: String)

/** `PUT …/pastor-message`: `observed` is the stamp the edit STARTED from, or `null`, always sent. */
data class PastorMessageBody(val body: String, val observed: String?) {
    fun encoded(): ByteArray = JsonObject(
        mapOf("body" to JsonPrimitive(body), "observed" to (observed?.let { JsonPrimitive(it) } ?: JsonNull)),
    ).toString().encodeToByteArray()
}

/** `PUT …/team-notes`: the whole note (empty clears it) and the target it was started on. */
data class TeamNotesBody(val teamNotes: String, val observed: TeamNotesTarget) {
    fun encoded(): ByteArray = JsonObject(
        mapOf(
            "teamNotes" to JsonPrimitive(teamNotes),
            "observed" to JsonObject(mapOf("id" to JsonPrimitive(observed.id), "rev" to JsonPrimitive(observed.rev))),
        ),
    ).toString().encodeToByteArray()
}

/** A message write's 200 (POST, PATCH, DELETE): the SERVICE thread after the write, or null (keep what is shown). */
@Serializable
data class ServiceThreadAnswer(val serviceMessages: List<ThreadMessage>? = null)

/** The pastor's-message PUT's 200: the message after the write (null = none). */
@Serializable
data class PastorAnswer(val pastorMessage: ServiceMessages.PastorMessage? = null)

/** The team-notes PUT's 200: the note after the write and the target's new revision. */
@Serializable
data class TeamNotesAnswer(val teamNotes: String? = null, val observed: TeamNotesTarget)

/** What became of one write, read from the status, `error` and `issues` only. */
sealed interface ServiceWriteOutcome<out A> {
    data class Done<A>(val answer: A) : ServiceWriteOutcome<A>
    /** `400 thread_closed`: the service day has passed. */
    data object Closed : ServiceWriteOutcome<Nothing>
    /** `400 messages_full`: the thread holds its maximum. */
    data object Full : ServiceWriteOutcome<Nothing>
    /** Any other `400`. */
    data object Invalid : ServiceWriteOutcome<Nothing>
    /** `403`: not an admin any more, or not the message's author. */
    data object Forbidden : ServiceWriteOutcome<Nothing>
    /** `404`: the service, or the message, is gone. */
    data object NotFound : ServiceWriteOutcome<Nothing>
    /** `409 stale_revision`: something moved since the screen read it. */
    data object Stale : ServiceWriteOutcome<Nothing>
    /** Any other `409`: a duplicated setlist or a Studio draft the web must fix. */
    data object Blocked : ServiceWriteOutcome<Nothing>
    /** `503`, any other status, a timeout or a lost answer: it may or may not have landed. */
    data object Failed : ServiceWriteOutcome<Nothing>

    companion object {
        fun <A> from(status: Int, body: ByteArray, answer: KSerializer<A>): ServiceWriteOutcome<A> = when (status) {
            in 200..299 -> runCatching { BackstageJson.decodeFromString(answer, body.decodeToString()) }.getOrNull()?.let { Done(it) } ?: Failed
            400 -> {
                val issues = WireRefusal.issues(body)
                when {
                    "thread_closed" in issues -> Closed
                    "messages_full" in issues -> Full
                    else -> Invalid
                }
            }
            403 -> Forbidden
            404 -> NotFound
            409 -> if (WireRefusal.code(body) == "stale_revision") Stale else Blocked
            else -> Failed
        }
    }
}

// MARK: The rules

object ServiceMessageRules {
    const val BLOCKED_COPY = "Este servicio tiene un setlist duplicado o un borrador sin publicar en Studio; corrígelo ahí antes de editar el mensaje."
    const val PASTOR_STALE_COPY = "Otro admin cambió este mensaje mientras lo editabas. Recarga para ver el actual."
    const val TEAM_STALE_COPY = "Alguien cambió el setlist o el mensaje mientras lo editabas. Recarga para ver el actual."
    const val NO_SETLIST_COPY = "Este servicio aún no tiene setlist. El mensaje para el equipo llega con la propuesta de los líderes."
    const val MOVED_BUT_KEPT_COPY = "Ya es el mensaje del pastor, pero no se pudo quitar de aquí. Bórralo con «Editar»."
    const val FORBIDDEN_COPY = "No tienes permiso para hacer esto."
    const val FAILED_COPY = "No se pudo guardar. Revisa tu conexión."

    /** The server's `comparablePastor`: trimmed, line endings folded. */
    fun folded(text: String?): String = MessageOutbox.trimmed(text.orEmpty()).replace("\r\n", "\n").replace("\r", "\n")

    /** What a re-read after a `409 stale_revision` says about the phone's OWN write. */
    enum class Verdict {
        /** The stored text is what the phone sent: its write landed. */
        Saved,
        /** Someone else's text: show the stale copy with «Recargar». */
        Stale,
        /** The setlist is gone: the note has nowhere to live yet. */
        NoSetlist,
        /** The setlist is duplicated now. */
        Blocked,
    }

    /** A pastor's-message PUT refused as stale. A clear (`""`) equals a re-read with no message. */
    fun pastorVerdict(sent: String, reread: ServiceMessages): Verdict =
        if (folded(sent) == folded(reread.pastorMessage?.body)) Verdict.Saved else Verdict.Stale

    /** A team-notes PUT refused as stale. */
    fun teamNotesVerdict(sent: String, reread: ServiceMessages): Verdict = when (val notes = reread.teamNotes) {
        ServiceMessages.TeamNotes.NoSetlist -> Verdict.NoSetlist
        ServiceMessages.TeamNotes.Ambiguous -> Verdict.Blocked
        is ServiceMessages.TeamNotes.Target -> if (folded(notes.text) == folded(sent)) Verdict.Saved else Verdict.Stale
    }

    /** A DELETE's answer: a `404` on a RETRY of the phone's own delete is that delete having landed the first time. */
    fun deleteLanded(outcome: ServiceWriteOutcome<ServiceThreadAnswer>, isRetry: Boolean): Boolean = when (outcome) {
        is ServiceWriteOutcome.Done -> true
        ServiceWriteOutcome.NotFound -> isRetry
        else -> false
    }

    /** What the conversation's composer reads from a POST's answer; [merged] is the conversation once applied. */
    fun postOutcome(outcome: ServiceWriteOutcome<ServiceThreadAnswer>, merged: List<ThreadMessage>?): ProposalMessageOutcome = when (outcome) {
        is ServiceWriteOutcome.Done -> ProposalMessageOutcome.Posted(ProposalMessageResponse(messages = merged))
        ServiceWriteOutcome.Closed -> ProposalMessageOutcome.Closed
        ServiceWriteOutcome.Full -> ProposalMessageOutcome.Full
        ServiceWriteOutcome.Invalid -> ProposalMessageOutcome.Invalid
        ServiceWriteOutcome.Forbidden -> ProposalMessageOutcome.Forbidden
        ServiceWriteOutcome.NotFound, ServiceWriteOutcome.Blocked -> ProposalMessageOutcome.Refused
        // A `stale_revision` on a POST is a write conflict: nothing was stored, but the outbox reads the thread first.
        ServiceWriteOutcome.Stale, ServiceWriteOutcome.Failed -> ProposalMessageOutcome.Failed
    }
}

// MARK: The sheet's state

/** One service's messages open in the sheet. Pure; [copy] gives the snapshot a screen observes. */
class ServiceMessagesState private constructor(private var s: Fields) {
    data class ReadTicket(val epoch: Int, val number: Int)

    private data class Fields(
        val data: ServiceMessages,
        val writing: Boolean = false,
        val posting: Boolean = false,
        val outboxBusy: Boolean = false,
        val epoch: Int = 0,
        val readsStarted: Int = 0,
        val lastLanded: Int = 0,
    )

    constructor(data: ServiceMessages) : this(Fields(data))

    val data: ServiceMessages get() = s.data
    /** A pastor's-message, team-note, edit or delete write on its way. */
    val writing: Boolean get() = s.writing
    /** A message POST on its way. */
    val posting: Boolean get() = s.posting
    /** The conversation has a message on its way or being checked (reported by its outbox). */
    var outboxBusy: Boolean
        get() = s.outboxBusy
        set(value) {
            s = s.copy(outboxBusy = value)
        }

    fun startRead(): ReadTicket {
        s = s.copy(readsStarted = s.readsStarted + 1)
        return ReadTicket(s.epoch, s.readsStarted)
    }

    val conversation: List<ThreadMessage> get() = s.data.conversation

    /** One write at a time, in either direction. */
    val canWrite: Boolean get() = !s.writing && !s.posting && !s.outboxBusy
    val canPostNow: Boolean get() = !s.writing

    /** «Editar»/«Eliminar» on a message: the server marked it editable, the thread is open, nothing else in flight. */
    fun canModify(message: ThreadMessage): Boolean = s.data.open && message.editable == true && canWrite

    fun beginWrite(): Boolean {
        if (!canWrite) return false
        s = s.copy(writing = true)
        return true
    }

    fun endWrite() {
        s = s.copy(writing = false, epoch = s.epoch + 1)
    }

    fun beginPost(): Boolean {
        if (!canPostNow || s.posting) return false
        s = s.copy(posting = true)
        return true
    }

    fun endPost() {
        s = s.copy(posting = false, epoch = s.epoch + 1)
    }

    /** A read; refused while a write is in flight, when a write ended after it started, or when a later read landed. */
    fun adopt(read: ServiceMessages, ticket: ReadTicket): Boolean {
        if (s.writing || s.posting || ticket.epoch != s.epoch || ticket.number <= s.lastLanded) return false
        s = s.copy(data = read, lastLanded = ticket.number)
        return true
    }

    /** A write's own re-read after its `409 stale_revision`: it lands, and the write ends. */
    fun settle(read: ServiceMessages) {
        s = s.copy(data = read, writing = false, epoch = s.epoch + 1)
    }

    /** A message write's answer: it replaces the SERVICE thread only; null keeps it. */
    fun applyThread(messages: List<ThreadMessage>?) {
        if (messages != null) s = s.copy(data = s.data.copy(serviceMessages = messages))
    }

    /** A PATCH whose read-back failed: the edit applied here, as the web does. */
    fun applyEditLocally(key: String, body: String, at: String) {
        s = s.copy(data = s.data.copy(serviceMessages = s.data.serviceMessages.map { if (it.key == key) it.copy(body = body, editedAt = at) else it }))
    }

    /** A DELETE whose read-back failed (or a retry's 404): the row removed here. */
    fun applyDeleteLocally(key: String) {
        s = s.copy(data = s.data.copy(serviceMessages = s.data.serviceMessages.filter { it.key != key }))
    }

    fun applyPastor(message: ServiceMessages.PastorMessage?) {
        s = s.copy(data = s.data.copy(pastorMessage = message))
    }

    fun applyTeamNotes(text: String?, observed: TeamNotesTarget) {
        s = s.copy(data = s.data.copy(teamNotes = ServiceMessages.TeamNotes.Target(text.orEmpty(), observed)))
    }

    fun copy(): ServiceMessagesState = ServiceMessagesState(s)

    override fun equals(other: Any?): Boolean = other is ServiceMessagesState && other.s == s

    override fun hashCode(): Int = s.hashCode()
}

/** What a pastor's-message, team-note or message edit came to, for the section that started it. */
sealed interface ServiceWriteResult {
    data object Saved : ServiceWriteResult
    /** Someone else changed it meanwhile: the stale copy with «Recargar». */
    data object Stale : ServiceWriteResult
    data class Problem(val why: String) : ServiceWriteResult
}

/** The words of «Mensajes del servicio», exactly as the iPhone has them. */
object ServiceMessagesCopy {
    const val ENTRY_TITLE = "Mensajes del servicio"
    const val ENTRY_SUBTITLE = "Pastor, equipo y líderes"
    const val SHEET_TITLE = "Mensajes del servicio"
    const val CLOSE = "Cerrar"
    const val DELETE_QUESTION = "¿Borrar este mensaje?"
    const val DELETE_YES = "Sí, borrar"
    const val NO = "No"
    const val MISSING = "Este servicio ya no existe."
    const val FORBIDDEN = "Ya no puedes ver los mensajes de este servicio."
    const val LOAD_FAILED = "No se pudo cargar la conversación."
    const val WAIT_TO_CLOSE = "Espera a que se confirme el mensaje para cerrar."
    const val WAIT = "Espera a que termine lo que se está enviando."
    const val WAIT_DELETE = "Espera a que termine lo que se está enviando y vuelve a intentarlo."
    const val CLOSED = "La conversación de este servicio ya cerró."
    const val MESSAGE_GONE = "Este mensaje ya no está."
    const val NOT_ACCEPTED = "El servidor no aceptó este mensaje."
    const val DELETE_FAILED_RETRY = "No se pudo borrar el mensaje. Revisa tu conexión e intenta de nuevo."
    const val DELETE_FAILED = "No se pudo borrar el mensaje."
    const val EDIT = "Editar"
    const val DELETE = "Eliminar"
    const val NO_LEAD = "Este servicio aún no tiene líder."
    fun leads(names: List<String>): String = if (names.isEmpty()) NO_LEAD else "Líderes: ${names.joinToString(", ")}"
    const val DRAFT_BADGE = "Borrador: los líderes no reciben avisos"
    fun conversationHint(published: Boolean): String =
        if (published) "Lo ven los líderes y los admins. A los líderes les llega por correo."
        else "Lo ven los líderes y los admins. Los líderes no reciben aviso mientras el servicio no esté publicado."
    const val CONVERSATION_TITLE = "Conversación con los líderes"
    const val LONG_PRESS_HINT = "Mantén presionado uno de tus mensajes para editarlo o borrarlo."
    const val PASTOR_TITLE = "Mensaje del pastor"
    const val REMOVE = "Quitar"
    const val ADD = "Agregar"
    const val PASTOR_HINT = "Todo el equipo lo ve en la tarjeta del servicio. Corregirlo no vuelve a avisar."
    fun pastorEmpty(published: Boolean): String =
        if (published) "Aún no hay. Al guardarlo, les llega a los líderes por correo y todo el equipo lo ve en la tarjeta."
        else "Aún no hay. Todo el equipo lo verá en la tarjeta cuando se publique el servicio."
    const val CLEAR_PASTOR_QUESTION = "¿Quitar el mensaje del pastor?"
    const val CLEAR_YES = "Sí, quitar"
    const val REPLACE_PASTOR_QUESTION = "¿Reemplazar el mensaje del pastor actual?"
    const val REPLACE_YES = "Sí, reemplazar"
    const val PASTOR_PLACEHOLDER = "Pega aquí el mensaje del pastor…"
    val tooLong: String = "Un mensaje puede tener hasta ${ProposalLimits.NOTES_MAX} caracteres."
    const val CANCEL = "Cancelar"
    const val SAVE = "Guardar"
    const val SAVING = "Guardando…"
    const val NEW_PASTOR_HINT = "Les llega a los líderes por correo."
    const val OFFERED_TITLE = "Los líderes mandaron este mensaje del pastor con su propuesta"
    const val USE_AS_PASTOR = "Usar como mensaje del pastor"
    /** «Lo guardó Frank · Editado». */
    fun byline(message: ServiceMessages.PastorMessage): String {
        val who = message.authorName?.let { "Lo guardó $it" } ?: "Guardado"
        return if (message.editedAt == null) who else "$who · Editado"
    }
    const val TEAM_TITLE = "Mensaje para el equipo"
    fun moveQuestion(published: Boolean): String =
        if (published) "¿Moverlo al mensaje del pastor? Les llega a los líderes por correo." else "¿Moverlo al mensaje del pastor?"
    const val MOVE_YES = "Sí, mover"
    const val TEAM_PLACEHOLDER = "Mensaje para todo el equipo…"
    const val TEAM_EDIT_HINT = "Déjalo vacío para quitarlo. Guardar no avisa a nadie."
    const val TEAM_NOTES_BOX = "Notas para el equipo"
    const val MOVE_TO_PASTOR = "Mover a mensaje del pastor"
    fun teamAction(text: String): String = if (text.isEmpty()) ADD else EDIT
    const val TEAM_HINT = "Si apruebas una nueva propuesta de los líderes, su mensaje reemplaza este."
    const val RELOAD = "Recargar"
    const val EDIT_SHEET_TITLE = "Editar mensaje"
    const val EDIT_PLACEHOLDER = "Mensaje"
    const val EDIT_HINT = "Corregirlo no vuelve a avisar."

    /** A pastor's message can be saved: something to save, that fits, with nothing else in flight. */
    fun canSave(body: String, canWrite: Boolean, saving: Boolean): Boolean =
        canWrite && !saving && ProposalLimits.fits(body) && MessageOutbox.trimmed(body).isNotEmpty()
}

// MARK: Servicios sin publicar

/** A draft service in the Admin tab's «Servicios sin publicar»: today to +95 days, names only. */
@Serializable
data class DraftService(
    val id: String,
    val kind: ServiceKind,
    /** `YYYY-MM-DD`, a calendar day: never turned into an instant. */
    val date: String,
    /** A special's start time (`HH:mm`), display only; null for a weekend service. */
    val time: String? = null,
    val title: String,
    val leads: List<String> = emptyList(),
    /** The other voices; empty too from a server that predates them (2026-12-26). */
    val bgvs: List<String> = emptyList(),
    val chorus: List<String> = emptyList(),
)

@Serializable
data class DraftServicesResponse(val today: String = "", val services: List<DraftService> = emptyList())

/** The words of «Servicios sin publicar». Named «sin publicar», not «Borradores»: that is the proposals' filter. */
object DraftServicesCopy {
    const val ENTRY_TITLE = "Servicios sin publicar"
    const val SCREEN_TITLE = "Sin publicar"
    const val EYEBROW = "ADMIN"
    const val TITLE = "SIN PUBLICAR"
    const val LEDE = "Los líderes aún no ven estos servicios ni reciben avisos. Revisa cada uno, deja sus mensajes listos y publícalo cuando esté."
    const val FORBIDDEN = "Los servicios sin publicar son para los admins."
    const val LOAD_FAILED = "No se pudo cargar."
    const val ALL_PUBLISHED = "Todos los servicios de los próximos meses ya están publicados."
    const val ROW_ACTION = "Revisar y publicar"
    const val NO_LEAD = "Sin líder"

    /** The entry's subtitle; null [load] while the first read is in flight. */
    fun entrySubtitle(load: AdminRead<List<DraftService>>?): String = when (load) {
        is AdminRead.Loaded -> when (load.value.size) {
            0 -> "Ninguno por ahora"
            1 -> "1 borrador · revisar y publicar"
            else -> "${load.value.size} borradores · revisar y publicar"
        }
        else -> ROW_ACTION
    }

    fun rowLeads(service: DraftService): String = if (service.leads.isEmpty()) NO_LEAD else joinNames(service.leads)

    /** The row's voices, seat by seat: who leads, then the seats that have anyone (the rest are empty, or not on this service). */
    fun rowVoices(service: DraftService): List<Pair<String, String>> =
        listOf("Lead" to rowLeads(service)) +
            listOf("BGV" to service.bgvs, "Coro" to service.chorus).filter { it.second.isNotEmpty() }.map { (seat, names) -> seat to joinNames(names) }
}

data class DraftServicesState(
    /** null until the first read lands. Never [AdminRead.Missing]. */
    val load: AdminRead<List<DraftService>>? = null,
    /** A refresh failed while the list was shown: the list stays, this says so (the iPhone's banner). */
    val banner: String? = null,
    /** Bumped after a publish or unpublish landed, or a read found the lists out of date: the list reads again. */
    val publicationChanges: Int = 0,
    /** The changes count the list was last read after. */
    val seenChanges: Int = 0,
    /** «Despublicado», or an edit's line, over the tabs for a moment; the screen clears it. */
    val toast: AppToast? = null,
    /** When the list was read; null too while a push that opened Admin waits for a newer one. */
    val readAt: Long? = null,
) {
    val services: List<DraftService>? get() = (load as? AdminRead.Loaded)?.value
}

/**
 * «Servicios sin publicar» and the publication events behind it (the iPhone's AppModel `publicationChanges` and
 * `toast`, and AdminTab's `loadDrafts`): only the newest read lands, and a failed refresh keeps the list.
 */
class DraftServicesStore(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(
        val list: suspend () -> AdminRead<List<DraftService>>,
        /** The services list reads again (the published side of a publish or unpublish). */
        val servicesChanged: suspend () -> Unit = {},
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                list = { adminRead(app) { api.draftServices().services } },
                servicesChanged = { app.loadServices() },
            )
        }
    }

    private val _state = MutableStateFlow(DraftServicesState())
    val state: StateFlow<DraftServicesState> = _state.asStateFlow()
    private var reads = 0
    private var reading = 0

    /** One read. True when it landed (the pull's "done" haptic). */
    suspend fun load(): Boolean {
        val read = ++reads
        val changes = _state.value.publicationChanges
        reading++
        val answer = try {
            calls.list()
        } finally {
            reading--
        }
        if (read != reads) return false
        val current = _state.value
        if (answer is AdminRead.Failed && current.load is AdminRead.Loaded) {
            if (answer.message.isNotEmpty()) _state.value = current.copy(banner = answer.message)
            return false
        }
        _state.value = if (answer is AdminRead.Loaded) current.copy(load = answer, seenChanges = changes, readAt = now()) else current.copy(load = answer)
        return answer is AdminRead.Loaded
    }

    /** Each visit to the tab: a first read that failed is tried again, and a publication change reads again. */
    suspend fun loadIfNeeded() {
        val st = _state.value
        if (st.load is AdminRead.Loaded && st.seenChanges == st.publicationChanges) return
        load()
    }

    /** The Admin tab came back: [loadIfNeeded], and a list more than ten minutes old too, unless a read is on its way. */
    suspend fun loadIfStale() {
        val st = _state.value
        if (reading > 0 || st.load is AdminRead.Forbidden) return
        if (AdminNextStep.fresh(st.readAt, now())) loadIfNeeded() else load()
    }

    /** A push opened Admin: whatever is shown is from before it. */
    suspend fun loadAgain() {
        _state.value = _state.value.copy(readAt = null)
        load()
    }

    /** After a landed publish or unpublish: both lists read again. An unpublish says so over the tabs. */
    suspend fun publicationLanded(write: PublicationWrite) {
        _state.value = _state.value.copy(toast = PublicationCopy.toast(write))
        publicationChanged()
    }

    /**
     * After an admin edit of a service landed («Editar equipo», «Editar setlist», «Copiar la banda»): the toast says
     * so and both lists read again (the iPhone's `teamSaved`, `setlistSaved`, `bandCopied`).
     */
    suspend fun edited(toast: AppToast) {
        _state.value = _state.value.copy(toast = toast)
        publicationChanged()
    }

    /** A read found a service's publication other than the lists show: both lists read again, no toast. */
    suspend fun publicationChanged() {
        _state.value = _state.value.copy(publicationChanges = _state.value.publicationChanges + 1)
        calls.servicesChanged()
        load()
    }

    fun clearToast() {
        _state.value = _state.value.copy(toast = null)
    }

    fun clearBanner() {
        _state.value = _state.value.copy(banner = null)
    }

    fun reset() {
        reads++
        _state.value = DraftServicesState()
    }
}

// MARK: The sheet's controller

/**
 * One service's «Mensajes del servicio» sheet (the iPhone's `ServiceMessagesSheet` without the drawing): loads the door,
 * runs every write one at a time, and holds the sheet open while a message's fate is unknown.
 */
class ServiceMessagesController(
    private val roleId: String,
    private val calls: Calls,
    private val now: () -> Long = System::currentTimeMillis,
) {
    class Calls(
        val load: suspend (roleId: String) -> AdminRead<ServiceMessages>,
        val post: suspend (roleId: String, body: String) -> ServiceWriteOutcome<ServiceThreadAnswer>,
        val edit: suspend (roleId: String, key: String, body: String) -> ServiceWriteOutcome<ServiceThreadAnswer>,
        val delete: suspend (roleId: String, key: String) -> ServiceWriteOutcome<ServiceThreadAnswer>,
        val setPastor: suspend (roleId: String, body: PastorMessageBody) -> ServiceWriteOutcome<PastorAnswer>,
        val saveTeamNotes: suspend (roleId: String, body: TeamNotesBody) -> ServiceWriteOutcome<TeamNotesAnswer>,
        /** The card under the sheet shows both texts: the services list reads them again. */
        val cardChanged: suspend () -> Unit = {},
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                load = { id -> adminRead(app) { api.serviceMessages(id) } },
                post = { id, text -> adminGuarded(app, ServiceWriteOutcome.Failed) { api.postServiceMessage(id, text) } },
                edit = { id, key, text -> adminGuarded(app, ServiceWriteOutcome.Failed) { api.editServiceMessage(id, key, text) } },
                delete = { id, key -> adminGuarded(app, ServiceWriteOutcome.Failed) { api.deleteServiceMessage(id, key) } },
                setPastor = { id, body -> adminGuarded(app, ServiceWriteOutcome.Failed) { api.setPastorMessage(id, body) } },
                saveTeamNotes = { id, body -> adminGuarded(app, ServiceWriteOutcome.Failed) { api.saveTeamNotes(id, body) } },
                cardChanged = { app.loadServices() },
            )
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        data object Ready : Phase
        data object Missing : Phase
        data object Forbidden : Phase
        data class Failed(val message: String) : Phase
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val sheet: ServiceMessagesState? = null,
        /** One line over the conversation (a delete's failure, a gone service). */
        val threadNotice: String? = null,
        /** Bumped by an explicit reload that landed: the two editors start clean. */
        val generation: Int = 0,
    )

    private var sheet: ServiceMessagesState? = null
    private val retriedDeletes = mutableSetOf<String>()
    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(sheet = sheet?.copy())
    }

    /** The conversation's outbox changed: it holds the other writes while a message is unsettled. */
    fun outboxChanged(busy: Boolean) {
        sheet?.outboxBusy = busy
        publish()
    }

    /** What a long press on [message] offers: «Editar» and «Eliminar» on the caller's own, when nothing is in flight. */
    fun canModify(message: ThreadMessage): Boolean = sheet?.canModify(message) == true

    /**
     * A read of the door. An explicit one (a pull, «Recargar») also starts the two editors clean; a [quiet] one says
     * nothing when it fails.
     */
    suspend fun reload(explicit: Boolean, quiet: Boolean = false) {
        val ticket = sheet?.startRead()
        when (val answer = calls.load(roleId)) {
            is AdminRead.Loaded -> {
                var landed = false
                if (sheet == null) sheet = ServiceMessagesState(answer.value) else if (ticket != null && sheet?.adopt(answer.value, ticket) == true) landed = true
                publish {
                    it.copy(
                        phase = Phase.Ready,
                        generation = if (landed && explicit) it.generation + 1 else it.generation,
                        threadNotice = if (explicit) null else it.threadNotice,
                    )
                }
            }
            AdminRead.Missing -> if (sheet == null) publish { it.copy(phase = Phase.Missing) } else if (!quiet) publish { it.copy(threadNotice = ServiceMessagesCopy.MISSING) }
            AdminRead.Forbidden -> {
                // The conversation (and its outbox) leaves the screen: nothing is left in flight.
                sheet?.outboxBusy = false
                publish { it.copy(phase = Phase.Forbidden) }
            }
            is AdminRead.Failed -> if (sheet == null) publish { it.copy(phase = Phase.Failed(answer.message)) } else if (answer.message.isNotEmpty() && !quiet) {
                publish { it.copy(threadNotice = answer.message) }
            }
        }
    }

    /** The conversation's check after a lost answer: a fresh read, landed on screen, unless a write is in flight. */
    suspend fun verify(): List<ThreadMessage>? {
        val current = sheet ?: return null
        if (current.writing) return null
        val ticket = current.startRead()
        val fresh = (calls.load(roleId) as? AdminRead.Loaded)?.value ?: return null
        if (sheet?.adopt(fresh, ticket) != true) return null
        publish()
        return sheet?.conversation
    }

    // Messages

    suspend fun post(text: String): ProposalMessageOutcome {
        if (sheet?.beginPost() != true) return ProposalMessageOutcome.NotSent
        publish()
        val outcome = calls.post(roleId, text)
        sheet?.endPost()
        var merged: List<ThreadMessage>? = null
        if (outcome is ServiceWriteOutcome.Done && outcome.answer.serviceMessages != null) {
            sheet?.applyThread(outcome.answer.serviceMessages)
            merged = sheet?.conversation
        }
        publish()
        if (outcome == ServiceWriteOutcome.Forbidden) reload(explicit = false)
        return ServiceMessageRules.postOutcome(outcome, merged)
    }

    suspend fun edit(key: String, raw: String): ServiceWriteResult {
        if (sheet?.beginWrite() != true) return ServiceWriteResult.Problem(ServiceMessagesCopy.WAIT)
        publish()
        val body = MessageOutbox.trimmed(raw)
        val outcome = calls.edit(roleId, key, body)
        sheet?.endWrite()
        publish()
        return when (outcome) {
            is ServiceWriteOutcome.Done -> {
                val thread = outcome.answer.serviceMessages
                if (thread != null) sheet?.applyThread(thread) else sheet?.applyEditLocally(key, body, nowIso())
                publish { it.copy(threadNotice = null) }
                ServiceWriteResult.Saved
            }
            // A resend sets the same text again and notifies nobody: the admin may simply retry.
            ServiceWriteOutcome.Failed, ServiceWriteOutcome.Stale -> ServiceWriteResult.Problem(ServiceMessageRules.FAILED_COPY)
            ServiceWriteOutcome.Closed -> ServiceWriteResult.Problem(ServiceMessagesCopy.CLOSED)
            ServiceWriteOutcome.Forbidden -> {
                reload(explicit = false)
                ServiceWriteResult.Problem(ServiceMessageRules.FORBIDDEN_COPY)
            }
            ServiceWriteOutcome.NotFound -> {
                reload(explicit = false)
                ServiceWriteResult.Problem(ServiceMessagesCopy.MESSAGE_GONE)
            }
            ServiceWriteOutcome.Blocked -> ServiceWriteResult.Problem(ServiceMessageRules.BLOCKED_COPY)
            ServiceWriteOutcome.Invalid, ServiceWriteOutcome.Full -> ServiceWriteResult.Problem(ServiceMessagesCopy.NOT_ACCEPTED)
        }
    }

    suspend fun delete(message: ThreadMessage) {
        if (sheet?.beginWrite() != true) return publish { it.copy(threadNotice = ServiceMessagesCopy.WAIT_DELETE) }
        publish()
        val key = message.key
        val isRetry = key in retriedDeletes
        val outcome = calls.delete(roleId, key)
        sheet?.endWrite()
        publish()
        if (ServiceMessageRules.deleteLanded(outcome, isRetry)) {
            retriedDeletes.remove(key)
            val thread = (outcome as? ServiceWriteOutcome.Done)?.answer?.serviceMessages
            if (thread != null) sheet?.applyThread(thread) else sheet?.applyDeleteLocally(key)
            return publish { it.copy(threadNotice = null) }
        }
        when (outcome) {
            ServiceWriteOutcome.Failed, ServiceWriteOutcome.Stale -> {
                retriedDeletes.add(key)
                publish { it.copy(threadNotice = ServiceMessagesCopy.DELETE_FAILED_RETRY) }
            }
            ServiceWriteOutcome.NotFound -> {
                publish { it.copy(threadNotice = ServiceMessagesCopy.MESSAGE_GONE) }
                reload(explicit = false)
            }
            ServiceWriteOutcome.Closed -> publish { it.copy(threadNotice = ServiceMessagesCopy.CLOSED) }
            ServiceWriteOutcome.Forbidden -> {
                publish { it.copy(threadNotice = ServiceMessageRules.FORBIDDEN_COPY) }
                reload(explicit = false)
            }
            else -> publish { it.copy(threadNotice = ServiceMessagesCopy.DELETE_FAILED) }
        }
    }

    // The pastor's message and the team note

    /** Sets (or, with `""`, clears) the pastor's message against the stamp the edit started from. */
    suspend fun savePastor(body: String, observed: String?): ServiceWriteResult {
        if (sheet?.beginWrite() != true) return ServiceWriteResult.Problem(ServiceMessagesCopy.WAIT)
        publish()
        return when (val outcome = calls.setPastor(roleId, PastorMessageBody(body, observed))) {
            is ServiceWriteOutcome.Done -> {
                sheet?.applyPastor(outcome.answer.pastorMessage)
                sheet?.endWrite()
                publish()
                pastorChanged()
                ServiceWriteResult.Saved
            }
            ServiceWriteOutcome.Stale -> {
                // A lost answer resent finds its own stamp moved: the re-read says whether the stored text is ours.
                val fresh = (calls.load(roleId) as? AdminRead.Loaded)?.value
                if (fresh == null) {
                    sheet?.endWrite()
                    publish()
                    return ServiceWriteResult.Problem(ServiceMessageRules.FAILED_COPY)
                }
                sheet?.settle(fresh)
                publish()
                if (ServiceMessageRules.pastorVerdict(body, fresh) == ServiceMessageRules.Verdict.Saved) {
                    pastorChanged()
                    ServiceWriteResult.Saved
                } else {
                    ServiceWriteResult.Stale
                }
            }
            else -> {
                sheet?.endWrite()
                publish()
                refusal(outcome)
            }
        }
    }

    /** Saves the team note against the setlist revision it was started on. Notifies nobody. */
    suspend fun saveTeamNotes(text: String, target: TeamNotesTarget): ServiceWriteResult {
        if (sheet?.beginWrite() != true) return ServiceWriteResult.Problem(ServiceMessagesCopy.WAIT)
        publish()
        return when (val outcome = calls.saveTeamNotes(roleId, TeamNotesBody(text, target))) {
            is ServiceWriteOutcome.Done -> {
                sheet?.applyTeamNotes(outcome.answer.teamNotes, outcome.answer.observed)
                sheet?.endWrite()
                publish()
                calls.cardChanged()
                ServiceWriteResult.Saved
            }
            ServiceWriteOutcome.Stale -> {
                val fresh = (calls.load(roleId) as? AdminRead.Loaded)?.value
                if (fresh == null) {
                    sheet?.endWrite()
                    publish()
                    return ServiceWriteResult.Problem(ServiceMessageRules.FAILED_COPY)
                }
                sheet?.settle(fresh)
                publish()
                when (ServiceMessageRules.teamNotesVerdict(text, fresh)) {
                    ServiceMessageRules.Verdict.Saved -> {
                        calls.cardChanged()
                        ServiceWriteResult.Saved
                    }
                    ServiceMessageRules.Verdict.Stale -> ServiceWriteResult.Stale
                    ServiceMessageRules.Verdict.NoSetlist -> ServiceWriteResult.Problem(ServiceMessageRules.NO_SETLIST_COPY)
                    ServiceMessageRules.Verdict.Blocked -> ServiceWriteResult.Problem(ServiceMessageRules.BLOCKED_COPY)
                }
            }
            else -> {
                sheet?.endWrite()
                publish()
                refusal(outcome)
            }
        }
    }

    /** «Mover a mensaje del pastor»: the pastor's message first (nothing can be lost), then the note cleared. */
    suspend fun move(text: String, target: TeamNotesTarget): ServiceWriteResult {
        val first = savePastor(text, null)
        if (first != ServiceWriteResult.Saved) return first
        val second = saveTeamNotes("", target)
        return if (second == ServiceWriteResult.Saved) ServiceWriteResult.Saved else ServiceWriteResult.Problem(ServiceMessageRules.MOVED_BUT_KEPT_COPY)
    }

    /** After a pastor's-message save the leads' offer may come or go: the sheet reads it again, quietly. */
    private suspend fun pastorChanged() {
        calls.cardChanged()
        reload(explicit = false, quiet = true)
    }

    private suspend fun refusal(outcome: ServiceWriteOutcome<*>): ServiceWriteResult = when (outcome) {
        ServiceWriteOutcome.Blocked -> ServiceWriteResult.Problem(ServiceMessageRules.BLOCKED_COPY)
        ServiceWriteOutcome.Forbidden -> {
            // A lost admin role and a lost author look the same on the wire: the read shows which.
            reload(explicit = false)
            ServiceWriteResult.Problem(ServiceMessageRules.FORBIDDEN_COPY)
        }
        ServiceWriteOutcome.NotFound -> ServiceWriteResult.Problem(ServiceMessagesCopy.MISSING)
        ServiceWriteOutcome.Closed -> ServiceWriteResult.Problem(ServiceMessagesCopy.CLOSED)
        ServiceWriteOutcome.Invalid, ServiceWriteOutcome.Full -> ServiceWriteResult.Problem(ServiceMessagesCopy.NOT_ACCEPTED)
        else -> ServiceWriteResult.Problem(ServiceMessageRules.FAILED_COPY)
    }

    private fun nowIso(): String = Instant.ofEpochMilli(now()).toString().let { iso ->
        // The web's `toISOString()`: always milliseconds.
        if (iso.contains('.')) iso else iso.removeSuffix("Z") + ".000Z"
    }
}
