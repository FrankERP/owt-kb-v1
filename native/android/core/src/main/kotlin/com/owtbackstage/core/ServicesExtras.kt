package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import java.time.DayOfWeek

// The rest of the web's admin «Servicios» (ADR-0091 N-SV1; the iPhone's API/ServicesExtras.swift and the logic of
// Views/ServicesExtrasViews.swift; spec `docs/superpowers/specs/2026-12-10-native-services-extras-design.md`):
//
//  - «Copiar la banda»: the read (`GET /api/app/v1/admin/band-copy/{roleId}`, D2), the write body and its answers
//    (`POST …/admin/band-copy`, D3/D4), and `BandCopyState`, the one place that decides what a row may do and what an
//    answer does to the sheet (D5, D7, A3, A4): one write at a time; nothing is ever re-sent by itself; a lost answer
//    is settled by ONE read (the copy landed when, in that same read, the target's `lineup` equals the source's); a
//    pair the server called `stuck` or `blocked` is not offered again until a read shows new revisions.
//  - «Datos de servicios»: the read (`GET …/admin/service-integrity`, D9) and its five states (D11, A5).
//
// No member id ever reaches the phone here: seats carry names and states, `lineup` is a digest.

// MARK: «Copiar la banda» — the wire

@Serializable
data class BandSeat(val instrument: String, val state: State, val name: String? = null) {
    @Serializable
    enum class State {
        @SerialName("empty") Empty,
        @SerialName("person") Person,
        @SerialName("missing") Missing,
    }
}

@Serializable
data class BandSide(
    val id: String,
    val rev: String,
    val kind: ServiceKind,
    /** `YYYY-MM-DD`. */
    val date: String,
    val time: String? = null,
    val title: String,
    val published: Boolean = false,
    val past: Boolean = false,
    val band: List<BandSeat> = emptyList(),
    val people: Int = 0,
    val missing: Int = 0,
    val lineup: String,
) {
    /** «Bajo: Luis · Batería: Anel», or «Sin banda». */
    val bandLine: String
        get() {
            val parts = band.mapNotNull { seat ->
                when (seat.state) {
                    BandSeat.State.Person -> "${seat.instrument}: ${seat.name ?: ""}"
                    BandSeat.State.Missing -> "${seat.instrument}: ${BandCopyCopy.MISSING_PERSON.lowercase()}"
                    BandSeat.State.Empty -> null
                }
            }
            return if (parts.isEmpty()) BandCopyCopy.NO_BAND else parts.joinToString(" · ")
        }
}

@Serializable
data class BandCopyRead(val here: BandSide, val others: List<BandSide> = emptyList())

/** `POST …/admin/band-copy`: exactly the web route's body (D3). */
data class BandCopyBody(val source: Side, val target: Side) {
    data class Side(val id: String, val rev: String) {
        fun json(): JsonObject = JsonObject(mapOf("id" to JsonPrimitive(id), "rev" to JsonPrimitive(rev)))
    }

    fun json(): JsonObject = JsonObject(mapOf("source" to source.json(), "target" to target.json()))

    fun encoded(): ByteArray = json().toString().encodeToByteArray()
}

sealed interface BandCopyReadOutcome {
    data class Loaded(val read: BandCopyRead) : BandCopyReadOutcome
    /** 404: past, deleted, or not a service (A4). */
    data object NotFound : BandCopyReadOutcome
    /** 409 `ambiguous`: a weekend day with two services of one type (A4). */
    data object Ambiguous : BandCopyReadOutcome
    data object Forbidden : BandCopyReadOutcome
    /** 503, offline, or an answer the app cannot read. */
    data object Failed : BandCopyReadOutcome

    companion object {
        fun from(status: Int, body: ByteArray): BandCopyReadOutcome = when (status) {
            200 -> runCatching { BackstageJson.decodeFromString(BandCopyRead.serializer(), body.decodeToString()) }.getOrNull()?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            404 -> NotFound
            409 -> if (WireRefusal.code(body) == "ambiguous") Ambiguous else Failed
            else -> Failed
        }
    }
}

sealed interface BandCopyOutcome {
    data class Copied(val count: Int) : BandCopyOutcome
    /** Someone changed one of the two services (or a legacy lock was repaired): read again. */
    data object Changed : BandCopyOutcome
    /** `bootstrap_outcome_unknown`: that service needs a person's look first. */
    data object Stuck : BandCopyOutcome
    /** The copy would put someone in two seats at once: the server's sentences. */
    data class Clash(val sentences: List<String>) : BandCopyOutcome
    /** The source has someone who no longer exists. */
    data class Dangling(val count: Int) : BandCopyOutcome
    /** Any other refusal of that pair (a raw draft overlay, broken seats, …). */
    data object Blocked : BandCopyOutcome
    data object Invalid : BandCopyOutcome
    data object NotFound : BandCopyOutcome
    data object Forbidden : BandCopyOutcome
    /** The guard's own 503: nothing was written. */
    data object Unavailable : BandCopyOutcome
    /** No answer, a 5xx, or an answer the app cannot read: the copy may or may not have landed (D7). */
    data object Unknown : BandCopyOutcome

    companion object {
        fun from(status: Int, body: ByteArray): BandCopyOutcome {
            val code = WireRefusal.code(body)
            val obj = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
            return when {
                status == 200 -> {
                    val copied = runCatching { obj?.get("copied")?.jsonPrimitive?.intOrNull }.getOrNull()
                    val state = runCatching { obj?.get("status")?.jsonPrimitive?.content }.getOrNull()
                    if (state == "copied" && copied != null) Copied(copied) else Unknown
                }
                status == 409 && code == "changed" -> Changed
                status == 409 && code == "stuck" -> Stuck
                status == 409 && code == "clash" ->
                    Clash(runCatching { obj?.get("sentences")?.jsonArray?.map { it.jsonPrimitive.content } }.getOrNull().orEmpty())
                status == 409 && code == "dangling" -> Dangling(runCatching { obj?.get("count")?.jsonPrimitive?.intOrNull }.getOrNull() ?: 1)
                status == 409 && code == "blocked" -> Blocked
                status == 400 && code == "invalid" -> Invalid
                status == 404 && code == "not_found" -> NotFound
                status == 403 -> Forbidden
                status == 503 && code == "temporarily_unavailable" -> Unavailable
                else -> Unknown
            }
        }
    }
}

// MARK: «Copiar la banda» — the words

object BandCopyCopy {
    const val TITLE = "Copiar la banda"
    const val ENTRY_SUBTITLE = "Llevarla a otro día o traerla de otro"
    const val LEDE = "Copia quién toca cada instrumento; el otro día pierde la banda que tenía."
    const val TAKE = "Llevar a otro día"
    const val BRING = "Traer de otro día"
    const val NO_BAND = "Sin banda"
    const val UNASSIGNED = "Sin asignar"
    const val MISSING_PERSON = "Persona que ya no existe"
    const val DRAFT = "Borrador"
    const val NOTHING_TO_COPY = "Sin banda para copiar"
    const val SAME_BAND = "Ya tiene esta banda"
    const val PAST_DAY = "Ya pasó"
    const val MISSING_HERE = "Tiene a alguien que ya no existe: arréglalo en «Editar equipo»"
    const val MISSING_PAST = "Tiene a alguien que ya no existe: arréglalo en la web"
    const val HERE_EMPTY = "Este servicio no tiene banda para copiar."
    const val HERE_MISSING = "Este servicio tiene a alguien que ya no existe: arréglalo primero en «Editar equipo»."
    const val BLOCKED_ROW = "No se pudo copiar aquí; revisa «Datos de servicios»"
    const val NONE_TAKE = "No hay otros servicios de aquí a 95 días."
    const val NONE_BRING = "No hay otros servicios en estas fechas."
    const val COPIED = "Banda copiada"
    const val CHANGED = "Uno de los dos servicios cambió. Ya traje la versión nueva."
    const val CLASH_FIX = "Arréglalo en «Editar equipo» de ese día y vuelve a intentar."
    const val STUCK = "Ese servicio necesita una revisión antes de cambiarlo. Pídele a Frank que lo revise."
    const val BLOCKED = "No se pudo copiar a ese día. Revisa «Datos de servicios»."
    const val FAILED_DAY = "No se pudo copiar a ese día."
    const val FORBIDDEN = "Copiar la banda es para los admins."
    const val UNAVAILABLE = "No se pudo copiar ahora. Inténtalo en un momento."
    const val UNCONFIRMED = "No se pudo confirmar. Revisa e inténtalo de nuevo."
    const val OFFLINE = "Sin conexión. Revisa en un momento."
    const val NOT_FOUND = "Este servicio ya no está disponible para copiar."
    const val AMBIGUOUS = "Ese día tiene dos servicios iguales; revisa «Datos de servicios»."
    const val LOAD_FAILED = "No se pudo cargar."
    const val RETRY = "Intentar de nuevo"
    const val CONFIRM = "Copiar"
    const val NOTIFIES = "Se avisa a quienes entran o salen."
    const val CLOSE = "Cerrar"
    const val CANCEL = "Cancelar"

    /** The list's headers, by direction. */
    fun fromTitle(direction: BandCopyState.Direction): String = if (direction == BandCopyState.Direction.Take) "Se copia de" else "Se copia a"
    fun listTitle(direction: BandCopyState.Direction): String = if (direction == BandCopyState.Direction.Take) "Copiar a" else "Copiar de"
    fun none(direction: BandCopyState.Direction): String = if (direction == BandCopyState.Direction.Take) NONE_TAKE else NONE_BRING
    fun direction(direction: BandCopyState.Direction): String = if (direction == BandCopyState.Direction.Take) TAKE else BRING

    fun confirmTitle(source: BandSide, target: BandSide): String = "Copiar la banda del ${source.title} al ${target.title}"

    fun loses(target: BandSide): String = "${target.title.capitalizedFirst()} pierde su banda: ${target.bandLine}."

    /** The confirmation's message: what the day loses, and whether anyone hears of it (an unpublished target notifies nobody). */
    fun confirmation(pair: BandCopyState.Pair): String =
        listOfNotNull(loses(pair.target), NOTIFIES.takeIf { pair.target.published }).joinToString("\n")

    fun problem(problem: BandCopyState.Problem): String = when (problem) {
        BandCopyState.Problem.NotFound -> NOT_FOUND
        BandCopyState.Problem.Ambiguous -> AMBIGUOUS
        BandCopyState.Problem.Forbidden -> FORBIDDEN
        BandCopyState.Problem.Failed -> LOAD_FAILED
    }

    /** A seat's second word in a row: the person, «Sin asignar», or «Persona que ya no existe». */
    fun seat(seat: BandSeat): String = when (seat.state) {
        BandSeat.State.Person -> seat.name ?: ""
        BandSeat.State.Empty -> UNASSIGNED
        BandSeat.State.Missing -> MISSING_PERSON
    }
}

// MARK: «Copiar la banda» — the state

/** The sheet's state. Mutable like the iPhone's struct; [copy] gives the snapshot a screen observes. */
class BandCopyState private constructor(private var s: Fields) {
    enum class Direction { Take, Bring }

    enum class Problem { NotFound, Ambiguous, Forbidden, Failed }

    enum class Tone { Info, Warning, Danger }

    data class Message(val text: String, val tone: Tone)

    /** The pair a confirmation shows, from ONE read (its revisions are what the write asserts). */
    data class Pair(val source: BandSide, val target: BandSide) {
        val id: String get() = "${source.id}|${source.rev}|${target.id}|${target.rev}"

        fun body(): BandCopyBody = BandCopyBody(BandCopyBody.Side(source.id, source.rev), BandCopyBody.Side(target.id, target.rev))
    }

    private data class Fields(
        val roleId: String,
        val direction: Direction = Direction.Take,
        val read: BandCopyRead? = null,
        val problem: Problem? = null,
        val loading: Boolean = false,
        val sending: Pair? = null,
        val message: Message? = null,
        val unsettled: Boolean = false,
        val refused: Set<String> = emptySet(),
        val closing: Boolean = false,
    )

    constructor(roleId: String) : this(Fields(roleId))

    val roleId: String get() = s.roleId
    var direction: Direction
        get() = s.direction
        set(value) { s = s.copy(direction = value) }
    val read: BandCopyRead? get() = s.read
    /** The first read's failure (A4); a later failed read keeps the list and says so in [message]. */
    val problem: Problem? get() = s.problem
    val loading: Boolean get() = s.loading
    val sending: Pair? get() = s.sending
    val message: Message? get() = s.message
    /** After an unknown outcome whose settling read failed: nothing is choosable until a read lands. */
    val unsettled: Boolean get() = s.unsettled
    /**
     * Pairs (by id + revision) the server refused as `stuck` or `blocked`: not offered again until new revisions. Kept
     * by the app for the session ([BandCopyController]), so closing the sheet does not forget them (A3).
     */
    var refused: Set<String>
        get() = s.refused
        set(value) { s = s.copy(refused = value) }
    /** A copy known stored: the sheet stays locked until it closes. */
    val closing: Boolean get() = s.closing

    /** A copy on its way, a read that will replace the revisions a tap would send, or a stored copy: the sheet is locked (D7). */
    val busy: Boolean get() = s.sending != null || s.loading || s.closing

    /** [clearing]: a read the admin asked for drops the old message; the read after an answer keeps it. */
    fun beginRead(clearing: Boolean = false) {
        s = s.copy(loading = true, message = if (clearing) null else s.message)
    }

    /** A confirmed tap: the one write in flight. The old message goes. */
    fun begin(pair: Pair) {
        s = s.copy(sending = pair, message = null)
    }

    /** The rows the chosen direction lists (D1): «Llevar» only today or later; «Traer» everything read. */
    fun rows(read: BandCopyRead): List<BandSide> = if (direction == Direction.Take) read.others.filter { !it.past } else read.others

    /** One message at the top when «here» itself cannot take part in this direction (D5). */
    fun hereProblem(read: BandCopyRead): String? {
        if (direction != Direction.Take) return null
        if (read.here.missing > 0) return BandCopyCopy.HERE_MISSING
        if (read.here.people == 0) return BandCopyCopy.HERE_EMPTY
        return null
    }

    fun pair(row: BandSide, read: BandCopyRead): Pair = if (direction == Direction.Take) Pair(read.here, row) else Pair(row, read.here)

    /** Why a row cannot be chosen, or null when it can (D5, A3). */
    fun reason(row: BandSide, read: BandCopyRead): String? {
        val p = pair(row, read)
        if (direction == Direction.Take && hereProblem(read) != null) return null // said once, at the top
        if (p.source.people == 0) return BandCopyCopy.NOTHING_TO_COPY
        if (p.source.missing > 0) return if (p.source.past) BandCopyCopy.MISSING_PAST else BandCopyCopy.MISSING_HERE
        if (p.target.past) return BandCopyCopy.PAST_DAY
        if (p.source.lineup == p.target.lineup) return BandCopyCopy.SAME_BAND
        if (p.id in refused) return BandCopyCopy.BLOCKED_ROW
        return null
    }

    fun choosable(row: BandSide, read: BandCopyRead): Boolean =
        !busy && !unsettled && hereProblem(read) == null && reason(row, read) == null

    /** The row the write in flight touches (its spinner). */
    fun sendingTo(row: BandSide): Boolean = s.sending?.let { it.source.id == row.id || it.target.id == row.id } ?: false

    // MARK: Reads

    fun readLanded(outcome: BandCopyReadOutcome) {
        s = s.copy(loading = false)
        s = when (outcome) {
            is BandCopyReadOutcome.Loaded -> s.copy(read = outcome.read, problem = null, unsettled = false)
            BandCopyReadOutcome.NotFound -> s.copy(read = null, problem = Problem.NotFound)
            BandCopyReadOutcome.Ambiguous -> s.copy(read = null, problem = Problem.Ambiguous)
            BandCopyReadOutcome.Forbidden ->
                if (s.read == null) s.copy(problem = Problem.Forbidden) else s.copy(message = Message(BandCopyCopy.FORBIDDEN, Tone.Danger))
            BandCopyReadOutcome.Failed ->
                if (s.read == null) s.copy(problem = Problem.Failed) else s.copy(message = Message(BandCopyCopy.LOAD_FAILED, Tone.Warning))
        }
    }

    // MARK: The write

    /** What the sheet does after an answer: close, read again, or settle an unknown outcome. */
    sealed interface Next {
        data class Close(val copied: Int) : Next
        data object Reread : Next
        data object Settle : Next
        data object Stay : Next
    }

    fun answer(outcome: BandCopyOutcome, pair: Pair): Next {
        s = s.copy(sending = null)
        fun say(text: String, tone: Tone) {
            s = s.copy(message = Message(text, tone))
        }
        return when (outcome) {
            is BandCopyOutcome.Copied -> {
                s = s.copy(closing = true)
                Next.Close(outcome.count)
            }
            BandCopyOutcome.Changed -> Next.Reread.also { say(BandCopyCopy.CHANGED, Tone.Info) }
            is BandCopyOutcome.Clash -> Next.Stay.also { say((outcome.sentences + BandCopyCopy.CLASH_FIX).joinToString(" "), Tone.Warning) }
            is BandCopyOutcome.Dangling -> Next.Reread.also { say(if (pair.source.past) BandCopyCopy.MISSING_PAST else BandCopyCopy.MISSING_HERE, Tone.Warning) }
            BandCopyOutcome.Stuck -> {
                s = s.copy(refused = s.refused + pair.id)
                say(BandCopyCopy.STUCK, Tone.Danger)
                Next.Reread
            }
            BandCopyOutcome.Blocked -> {
                s = s.copy(refused = s.refused + pair.id)
                say(BandCopyCopy.BLOCKED, Tone.Warning)
                Next.Reread
            }
            BandCopyOutcome.Invalid, BandCopyOutcome.NotFound -> Next.Reread.also { say(BandCopyCopy.FAILED_DAY, Tone.Warning) }
            BandCopyOutcome.Forbidden -> Next.Stay.also { say(BandCopyCopy.FORBIDDEN, Tone.Danger) }
            BandCopyOutcome.Unavailable -> Next.Stay.also { say(BandCopyCopy.UNAVAILABLE, Tone.Warning) }
            BandCopyOutcome.Unknown -> Next.Settle
        }
    }

    /**
     * D7: the ONE read after an unknown outcome. Landed ⇔ in this same read the target's lineup equals the source's.
     * True when the copy landed.
     */
    fun settle(outcome: BandCopyReadOutcome, pair: Pair): Boolean {
        s = s.copy(loading = false)
        if (outcome !is BandCopyReadOutcome.Loaded) {
            s = s.copy(unsettled = true, message = Message(BandCopyCopy.OFFLINE, Tone.Warning))
            return false
        }
        val fresh = outcome.read
        s = s.copy(read = fresh, problem = null, unsettled = false)
        val all = listOf(fresh.here) + fresh.others
        val source = all.firstOrNull { it.id == pair.source.id }
        val target = all.firstOrNull { it.id == pair.target.id }
        if (source != null && target != null && source.lineup == target.lineup) {
            s = s.copy(closing = true)
            return true
        }
        s = s.copy(message = Message(BandCopyCopy.UNCONFIRMED, Tone.Warning))
        return false
    }

    fun copy(): BandCopyState = BandCopyState(s)

    override fun equals(other: Any?): Boolean = other is BandCopyState && other.s == s

    override fun hashCode(): Int = s.hashCode()
}

/** The list's weeks (D5): Monday to Sunday, so a Saturday and its Sunday share one header. */
object BandCopyWeeks {
    data class Week(
        /** The week's Monday, `YYYY-MM-DD`. */
        val id: String,
        val label: String,
        val rows: List<BandSide>,
    )

    /** The Monday on or before [iso] (null when [iso] is not a date). */
    fun monday(iso: String): String? {
        val date = ServiceDay.parse(iso) ?: return null
        val back = (date.dayOfWeek.value - DayOfWeek.MONDAY.value).toLong()
        return date.minusDays(back).toString()
    }

    /** Rows in their order, cut at each new week: «Semana del 7 dic». */
    fun group(rows: List<BandSide>): List<Week> {
        val weeks = mutableListOf<Week>()
        var currentId: String? = null
        var current = mutableListOf<BandSide>()
        for (row in rows) {
            val id = monday(row.date) ?: row.date
            if (currentId == id) {
                current.add(row)
            } else {
                currentId?.let { weeks.add(week(it, current)) }
                currentId = id
                current = mutableListOf(row)
            }
        }
        currentId?.let { weeks.add(week(it, current)) }
        return weeks
    }

    private fun week(id: String, rows: List<BandSide>): Week {
        val leaf = ServiceDay.leaf(id)
        return Week(id, "Semana del ${leaf.second} ${leaf.third}", rows)
    }
}

// MARK: «Copiar la banda» — the sheet's controller

/**
 * «Copiar la banda» for one service (the iPhone's `BandCopySheet` without the drawing). [refused] is the app's
 * session-wide set of pairs the server refused as `stuck` or `blocked` (the iPhone's `AppModel.bandCopyRefused`): the
 * sheet starts from it and adds to it.
 */
class BandCopyController(roleId: String, private val calls: Calls, private val refused: MutableSet<String> = mutableSetOf()) {
    class Calls(
        val read: suspend (roleId: String) -> BandCopyReadOutcome,
        val copy: suspend (BandCopyBody) -> BandCopyOutcome,
        /** After a copy known stored: the toast and the lists (and the page) read again. */
        val copied: suspend () -> Unit,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, drafts: DraftServicesStore): Calls = Calls(
                read = { id -> adminGuarded(app, BandCopyReadOutcome.Failed) { api.bandCopyRead(id) } },
                copy = { body -> adminGuarded(app, BandCopyOutcome.Unknown) { api.bandCopy(body) } },
                copied = { drafts.edited(AppToast.good(BandCopyCopy.COPIED)) },
            )
        }
    }

    data class State(
        val band: BandCopyState,
        /** The pair the confirmation shows (from one read; its revisions are what the write asserts). */
        val confirming: BandCopyState.Pair? = null,
        /** Bumped by each copy known stored (the success haptic); the sheet closes. */
        val copies: Int = 0,
    ) {
        /** «Cerrar» is locked while a copy or its settling read is on its way; the first load may close. */
        val canClose: Boolean get() = !(band.busy && band.read != null)
    }

    private val band = BandCopyState(roleId).also { it.refused = refused.toSet() }
    private val _state = MutableStateFlow(State(band.copy()))
    val state: StateFlow<State> = _state.asStateFlow()

    private fun publish(update: (State) -> State = { it }) {
        refused.addAll(band.refused)
        _state.value = update(_state.value).copy(band = band.copy())
    }

    /** The sheet opened: the first read, unless one already landed. */
    suspend fun open() {
        if (band.read == null && band.problem == null) read()
    }

    fun setDirection(direction: BandCopyState.Direction) {
        if (band.busy) return
        band.direction = direction
        publish()
    }

    /** A pull or «Intentar de nuevo» ([clearing]), or the read after an answer. */
    suspend fun read(clearing: Boolean = false) {
        if (band.sending != null) return
        band.beginRead(clearing)
        publish()
        band.readLanded(calls.read(band.roleId))
        publish()
    }

    /** A tap on a row: its confirmation, from the read on screen. */
    fun choose(row: BandSide) {
        val read = band.read ?: return
        if (!band.choosable(row, read)) return
        publish { it.copy(confirming = band.pair(row, read)) }
    }

    fun cancel() = publish { it.copy(confirming = null) }

    /** «Copiar» on the confirmation. */
    suspend fun copy() {
        val pair = _state.value.confirming ?: return
        publish { it.copy(confirming = null) }
        if (band.busy) return
        band.begin(pair)
        publish()
        val outcome = calls.copy(pair.body())
        val next = band.answer(outcome, pair)
        publish()
        when (next) {
            is BandCopyState.Next.Close -> landed()
            BandCopyState.Next.Reread -> read()
            BandCopyState.Next.Settle -> {
                // D7: ONE read decides; nothing is ever sent again by itself.
                band.beginRead()
                publish()
                val landed = band.settle(calls.read(band.roleId), pair)
                publish()
                if (landed) landed()
            }
            BandCopyState.Next.Stay -> Unit
        }
    }

    private suspend fun landed() {
        publish { it.copy(copies = it.copies + 1) }
        calls.copied()
    }
}

// MARK: «Datos de servicios»

@Serializable
data class IntegrityEntry(
    val key: String,
    val kind: String,
    val reasons: List<String> = emptyList(),
    val action: String = "",
    val blocking: Boolean = false,
    val ids: List<String> = emptyList(),
    /** A dangling assignment: how many references point at nobody (their ids never cross). */
    val brokenRefs: Int? = null,
) {
    val id: String get() = key
}

@Serializable
data class IntegrityService(val service: Service, val entries: List<IntegrityEntry> = emptyList()) {
    @Serializable
    data class Service(val id: String, val date: String, val title: String) {
        /** The date leaf's colour: the answer carries no service type, so the weekday decides. */
        val kind: ServiceKind get() = TeamEditContext.toneOf(date)
    }

    val id: String get() = service.id
}

@Serializable
data class IntegrityAnswer(
    val clean: Boolean,
    val incomplete: Boolean = false,
    val summary: String,
    val general: List<IntegrityEntry> = emptyList(),
    val inServices: List<IntegrityService> = emptyList(),
) {
    val total: Int get() = general.size + inServices.sumOf { it.entries.size }
}

sealed interface IntegrityLoad {
    data class Loaded(val answer: IntegrityAnswer) : IntegrityLoad
    data object Forbidden : IntegrityLoad
    /** A5: 503, offline, or unreadable — never «Todo en orden». */
    data object Failed : IntegrityLoad

    companion object {
        fun from(status: Int, body: ByteArray): IntegrityLoad = when (status) {
            200 -> runCatching { BackstageJson.decodeFromString(IntegrityAnswer.serializer(), body.decodeToString()) }.getOrNull()?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            else -> Failed
        }
    }
}

object IntegrityCopy {
    const val TITLE = "Datos de servicios"
    const val CHECKING = "Revisando…"
    const val FAILED = "No se pudo revisar"
    const val INCOMPLETE_NOTE = "El inventario de integridad está incompleto: esta lista puede tener menos problemas de los que existen."
    const val IN_SERVICES = "En un servicio"
    const val GENERAL = "Generales"
    const val COPY_IDS = "Copiar ids"
    const val COPIED = "Ids copiados"
    const val RETRY = "Intentar de nuevo"
    const val FORBIDDEN = "Esto es para los admins."
    const val READ_ONLY = "Solo se muestra: aquí no se cambia nada."
    const val EYEBROW = "ADMIN"

    /** D11's subtitle: the server's summary, or the failed state. */
    fun subtitle(load: IntegrityLoad?): String = when (load) {
        null -> CHECKING
        is IntegrityLoad.Loaded -> load.answer.summary
        IntegrityLoad.Failed, IntegrityLoad.Forbidden -> FAILED
    }

    fun brokenRefs(n: Int): String = if (n == 1) "1 referencia a alguien que ya no existe" else "$n referencias a personas que ya no existen"

    /** What «Copiar ids» puts on the clipboard. */
    fun clipboard(ids: List<String>): String = ids.joinToString("\n")
}

/** The Admin tab's «Opciones de servicios» fold (the iPhone's `AdminOptionsCopy`). */
object AdminOptionsCopy {
    const val TITLE = "Opciones de servicios"
    const val SUBTITLE = "Generar mes, editar mes, reglas y más"

    /**
     * A line for the closed row when something folded inside it needs a look; null when nothing does. Only what the
     * rows themselves flag: an unfinished «Generar mes» and integrity problems.
     */
    fun attention(generatePending: Boolean, integrity: IntegrityLoad?): String? {
        val parts = mutableListOf<String>()
        if (generatePending) parts.add("Creación sin terminar")
        if (integrity is IntegrityLoad.Loaded && !integrity.answer.clean) parts.add("Datos de servicios con avisos")
        return if (parts.isEmpty()) null else parts.joinToString(" · ")
    }

    /** Nothing in the row waits for a look, and that was checked a moment ago: a check that failed or is old is not a yes. */
    fun clear(generatePending: Boolean, integrity: ServiceIntegrityStore.State, now: Long): Boolean =
        integrity.entry is IntegrityLoad.Loaded && AdminNextStep.fresh(integrity.readAt, now) && attention(generatePending, integrity.entry) == null
}

/**
 * «Datos de servicios» on the Admin tab (the iPhone's AdminTab `integrity` state): one read when the tab appears, at
 * most once per five minutes (a failed read is tried again on the next visit); no polling. A failure after a list was
 * shown keeps that list on the screen and says so, but the entry reads «No se pudo revisar» ([State.entry], A5).
 */
class ServiceIntegrityStore(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(val read: suspend () -> IntegrityLoad) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                read = { adminGuarded(app, IntegrityLoad.Failed) { api.serviceIntegrity() } },
            )
        }
    }

    data class State(
        /** null while the first read is in flight. */
        val load: IntegrityLoad? = null,
        val readAt: Long? = null,
        /** A refresh failed while a list was shown. */
        val stale: Boolean = false,
        /** The tab's banner after such a failure; the screen clears it. */
        val banner: String? = null,
    ) {
        /** What the entry row and the fold read: a stale list is «No se pudo revisar», never «Todo en orden». */
        val entry: IntegrityLoad? get() = if (stale) IntegrityLoad.Failed else load
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()
    private var reading = 0

    /** One read. True when it landed (the pull's haptic). */
    suspend fun load(): Boolean {
        reading++
        val answer = try {
            calls.read()
        } finally {
            reading--
        }
        val st = _state.value
        if (answer is IntegrityLoad.Loaded) {
            _state.value = st.copy(load = answer, stale = false, readAt = now())
            return true
        }
        _state.value = if (st.load is IntegrityLoad.Loaded) st.copy(stale = true, banner = IntegrityCopy.FAILED) else st.copy(load = answer)
        return false
    }

    /** The tab appeared: a read unless a fresh one (under five minutes) is already shown, or one is on its way. */
    suspend fun loadIfNeeded() {
        if (reading > 0) return
        val st = _state.value
        val at = st.readAt
        if (st.load is IntegrityLoad.Loaded && !st.stale && at != null && now() - at < FRESH_MILLIS) return
        load()
    }

    fun clearBanner() {
        _state.value = _state.value.copy(banner = null)
    }

    fun reset() {
        _state.value = State()
    }

    companion object {
        const val FRESH_MILLIS = 5 * 60 * 1000L
    }
}
