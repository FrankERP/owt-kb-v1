package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// «Disponibilidad»'s calls and state (ADR-0091 A-M5, spec D8, D9), as the iPhone's Views/AvailabilityController.swift,
// plus the non-drawing logic of Views/AvailabilityViews.swift and Views/AvailabilitySheets.swift (`AvailabilityScreen`).
// One read feeds the whole screen; one write at a time; every write sends exactly the option the admin saw (captured by
// value when drawn) and nothing looked up again; after every write but an unknown one, a quiet reread. An unknown
// outcome is settled only by «Comprobar» on a reread that could judge: the phone never retries a write by itself.
//
// One visit, one controller: the screen makes a new one each time it is pushed (a new visit opens «Conflictos»), from
// the Admin tab («Disponibilidad», after «Reglas del planeador») or from a push to `/admin?panel=disponibilidad`
// (`NoticeRoute.AdminAvailability`).

enum class AvailabilityLens { Conflicts, Dates, People }

/** S2's captured value: what it shows and the exact body it sends, frozen when it opened (D9). */
data class AvailabilityConfirm(
    val conflictId: String,
    val person: String,
    val service: String,
    val published: Boolean,
    val seats: List<AvailabilitySeat>,
    val lines: List<String>,
    val body: AvailabilityApplyBody,
) {
    companion object {
        fun of(conflict: AvailabilityOpen, fallback: AvailabilityFallback, person: String): AvailabilityConfirm = AvailabilityConfirm(
            conflictId = conflict.id,
            person = person,
            service = conflict.service,
            published = conflict.published,
            seats = fallback.seats,
            lines = fallback.breaks.map { it.line },
            body = AvailabilityApplyBody.of(conflict, fallback),
        )
    }
}

/** The sheets of the screen. One at a time; moving from one to another replaces it. */
sealed interface AvailabilitySheet {
    /** S1, with the conflict as it was drawn. */
    data class Options(val conflict: AvailabilityOpen) : AvailabilitySheet
    /** S2, with the option captured when it opened. */
    data class Confirm(val confirm: AvailabilityConfirm) : AvailabilitySheet
    /** S3. */
    data class Service(val roleId: String) : AvailabilitySheet
    /** S4. */
    data class Person(val token: String) : AvailabilitySheet
    /** «Abrir el servicio»: the team editor (A-W4) for that service, `TeamEditController(roleId, date, …)`; a save rereads. */
    data class Team(val roleId: String, val date: String) : AvailabilitySheet {
        val target: TeamEditTarget.Service get() = TeamEditTarget.Service(date.take(7), roleId)
    }
    data object More : AvailabilitySheet
    data object Legend : AvailabilitySheet

    val id: String
        get() = when (this) {
            is Options -> "options|${conflict.id}"
            is Confirm -> "confirm|${confirm.conflictId}"
            is Service -> "service|$roleId"
            is Person -> "person|$token"
            is Team -> "team|$roleId"
            More -> "more"
            Legend -> "legend"
        }
}

/** A person assigned on a day they marked, read from the overview (the bare list when blocked). */
data class AvailabilityBare(val service: AvailabilityOverview.Service, val marked: AvailabilityOverview.Marked) {
    val id: String get() = "${service.roleId}|${marked.person}"
}

class AvailabilityController(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    /** The four calls, injected so the tests drive the state machine without a network. */
    class Calls(
        /** The one read. A lost answer is `Failed`. */
        val read: suspend () -> AvailabilityReadOutcome,
        /** «Aplicar» (any of its three forms). Never retried by itself: a lost answer is `Unknown` (D8). */
        val apply: suspend (AvailabilityApplyBody) -> AvailabilityWriteOutcome,
        /** «Mantener así» or «Deshacer». A lost answer is `Unknown` (D8). */
        val keep: suspend (AvailabilityKeepBody) -> AvailabilityWriteOutcome,
        /** «Revisar ahora». A lost answer reads as a failed review: the sweep re-judges and is safe to run again. */
        val sweep: suspend () -> AvailabilitySweepOutcome,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                read = { adminGuarded(app, AvailabilityReadOutcome.Failed) { api.availabilityRead() } },
                apply = { body -> adminGuarded(app, AvailabilityWriteOutcome.Unknown) { api.availabilityApply(body) } },
                keep = { body -> adminGuarded(app, AvailabilityWriteOutcome.Unknown) { api.availabilityKeep(body) } },
                sweep = { adminGuarded(app, AvailabilitySweepOutcome.Failed(AvailabilityCopy.SWEEP_FAILED)) { api.availabilitySweep() } },
            )
        }
    }

    sealed interface Phase {
        data object Loading : Phase
        /** The read failed and there is nothing to show (level 1). The server's sentence, when it gave one. */
        data class Failed(val line: String?) : Phase
        data object Ready : Phase
    }

    /** A line on a card (or at the top of the lens when its card is gone). */
    sealed interface Strip {
        data class Refused(val line: String) : Strip
        /** «No sabemos si se guardó.» · «Comprobar». */
        data object Unknown : Strip
        data class Settled(val line: String) : Strip
    }

    /** What an unknown write was, so «Comprobar» knows what «saved» looks like (D8, A3). */
    sealed interface Pending {
        val key: AvailabilityKey
        data class Apply(override val key: AvailabilityKey) : Pending
        data class Keep(override val key: AvailabilityKey) : Pending
        data class Undo(override val key: AvailabilityKey) : Pending
    }

    data class State(
        val phase: Phase = Phase.Loading,
        val answer: AvailabilityAnswer? = null,
        /** A refresh after a good read failed: the content stays, every write is off (level 3). */
        val stale: Boolean = false,
        val refreshing: Boolean = false,
        /** The conflict id, or «sweep», whose request is in flight. */
        val busy: String? = null,
        /** The conflict whose «Comprobar» is reading. */
        val checking: String? = null,
        /** Lines by conflict id ([TOP] for one whose card is gone). */
        val strips: Map<String, Strip> = emptyMap(),
        val pending: Map<String, Pending> = emptyMap(),
        /** «Revisar ahora»'s last refusal. */
        val sweepLine: String? = null,
        /** When the shown answer was read (epoch millis). */
        val readAt: Long? = null,
        val lens: AvailabilityLens = AvailabilityLens.Conflicts,
        val sheet: AvailabilitySheet? = null,
        /** A toast the screen hands to the app once ([clearToast]). */
        val toast: AppToast? = null,
        // Haptics: each bump is one.
        val successes: Int = 0,
        val refusals: Int = 0,
        val failures: Int = 0,
    ) {
        /** Writes are off while a request is in flight, the answer is stale, or the read cannot judge. */
        val canWrite: Boolean get() = busy == null && checking == null && !stale && phase == Phase.Ready && answer?.blocked == null

        /** One conflict's writes: also off while its last write is unknown, until «Comprobar» settles it (D8). */
        fun canWrite(id: String): Boolean = canWrite && pending[id] == null

        /** «Revisar ahora» stays available when the read is blocked or stale (it re-judges everything). */
        val canSweep: Boolean get() = busy == null && checking == null && phase == Phase.Ready

        /** «HH:mm» of the shown read in Mexico City, for the stale strip. */
        val readTime: String
            get() = readAt?.let { Instant.ofEpochMilli(it).atZone(CDMX).format(HH_MM) } ?: ""

        /** The services with someone assigned and away (the bare list when the read is blocked, UX §9). */
        val bareConflicts: List<AvailabilityBare>
            get() = answer?.overview?.services?.flatMap { s -> s.conflicts.map { AvailabilityBare(s, it) } }.orEmpty()

        /** Whether any open conflict came back unreviewed (`unchecked`). */
        val anyUnchecked: Boolean get() = answer?.open?.any { it.none?.reason == "unchecked" } ?: false
    }

    private var s = State()
    private val _state = MutableStateFlow(s)
    val state: StateFlow<State> = _state.asStateFlow()

    private fun set(change: State.() -> State) {
        s = s.change()
        _state.value = s
    }

    private var generation = 0
    private var lastForeground: Long? = null

    // The screen's own switches

    fun choose(lens: AvailabilityLens) = set { copy(lens = lens) }

    fun open(sheet: AvailabilitySheet?) = set { copy(sheet = sheet) }

    fun closeSheet() = set { copy(sheet = null) }

    fun clearToast() = set { copy(toast = null) }

    fun dismissTop() = set { copy(strips = strips - TOP) }

    /** «Ver propuesta» on S3 or S4: the sheet closes on «Conflictos». */
    fun seeProposal() = set { copy(sheet = null, lens = AvailabilityLens.Conflicts) }

    // MARK: Reads

    /** The first read, pull to refresh, «Reintentar», «Volver a cargar». */
    suspend fun load() {
        generation += 1
        val mine = generation
        set { copy(phase = if (answer == null) Phase.Loading else phase, refreshing = true) }
        val outcome = calls.read()
        set { copy(refreshing = false) }
        if (mine != generation) return
        land(outcome)
    }

    /** Back from the background: at most once a minute (A9). */
    suspend fun foreground() {
        val last = lastForeground
        if (last != null && now() - last < 60_000) return
        lastForeground = now()
        load()
    }

    private fun land(outcome: AvailabilityReadOutcome) {
        when (outcome) {
            is AvailabilityReadOutcome.Loaded -> {
                val fresh = outcome.answer
                set {
                    // A refusal whose card is gone moves to the top of the lens (UX §8); a settled line stays.
                    val moved = LinkedHashMap(strips)
                    for ((id, strip) in strips) {
                        if (pending[id] != null) continue
                        if (strip is Strip.Refused && id != TOP && fresh.open.none { it.id == id } && fresh.kept.none { it.id == id }) {
                            moved.remove(id)
                            moved[TOP] = strip
                        }
                    }
                    copy(answer = fresh, readAt = now(), stale = false, phase = Phase.Ready, strips = moved)
                }
            }
            AvailabilityReadOutcome.Forbidden ->
                set { if (answer == null) copy(phase = Phase.Failed(AvailabilityCopy.FORBIDDEN)) else copy(stale = true) }
            is AvailabilityReadOutcome.Unavailable ->
                set { if (answer == null) copy(phase = Phase.Failed(outcome.message)) else copy(stale = true) }
            AvailabilityReadOutcome.Failed ->
                set { if (answer == null) copy(phase = Phase.Failed(null)) else copy(stale = true) }
        }
    }

    // MARK: Writes

    /** «Aplicar», «Aplicar esta», «Aplicar de todos modos»: the captured body, nothing looked up again. */
    suspend fun apply(body: AvailabilityApplyBody, service: String) {
        val id = body.key.id
        if (!s.canWrite(id)) return
        write(id, Pending.Apply(body.key), { calls.apply(body) }, AvailabilityCopy.applied(service))
    }

    suspend fun keep(conflict: AvailabilityOpen) {
        if (!s.canWrite(conflict.id)) return
        val body = AvailabilityKeepBody.keep(conflict)
        write(conflict.id, Pending.Keep(conflict.key), { calls.keep(body) }, AvailabilityCopy.KEPT_TOAST)
    }

    suspend fun undo(kept: AvailabilityKept) {
        if (!s.canWrite(kept.id)) return
        val body = AvailabilityKeepBody.undo(kept)
        write(kept.id, Pending.Undo(kept.key), { calls.keep(body) }, AvailabilityCopy.UNDONE_TOAST)
    }

    private suspend fun write(id: String, what: Pending, call: suspend () -> AvailabilityWriteOutcome, success: String) {
        set { copy(busy = id, strips = strips - id - TOP) }
        val outcome = call()
        set { copy(busy = null) }
        when (outcome) {
            AvailabilityWriteOutcome.Done -> set { copy(successes = successes + 1, toast = AppToast.good(success)) }
            is AvailabilityWriteOutcome.Changed -> set { copy(refusals = refusals + 1, strips = strips + (id to Strip.Refused(outcome.message))) }
            is AvailabilityWriteOutcome.Refused -> set { copy(refusals = refusals + 1, strips = strips + (id to Strip.Refused(outcome.message))) }
            AvailabilityWriteOutcome.Forbidden -> set { copy(failures = failures + 1, strips = strips + (id to Strip.Refused(AvailabilityCopy.FORBIDDEN))) }
            AvailabilityWriteOutcome.NotSaved -> set { copy(failures = failures + 1, strips = strips + (id to Strip.Refused(AvailabilityCopy.NOT_SAVED))) }
            AvailabilityWriteOutcome.Unknown -> {
                set { copy(failures = failures + 1, pending = pending + (id to what), strips = strips + (id to Strip.Unknown)) }
                return
            }
        }
        load()
    }

    /** «Comprobar» (D8, A3): settles ONLY on a read that could judge. */
    suspend fun check(id: String) {
        val what = s.pending[id] ?: return
        if (s.busy != null || s.checking != null) return
        set { copy(checking = id) }
        generation += 1
        val mine = generation
        val outcome = calls.read()
        set { copy(checking = null) }
        if (mine != generation) return
        val fresh = (outcome as? AvailabilityReadOutcome.Loaded)?.answer
        if (fresh == null || fresh.blocked != null) {
            // A blocked or failed reread proves nothing: the unknown stays (and a failed one marks the shown answer
            // stale, as any failed refresh does).
            land(outcome)
            return
        }
        val key = what.key
        val inOpen = fresh.open.any { it.key == key }
        val inKept = fresh.kept.any { it.key == key }
        set { copy(pending = pending - id, strips = strips - id) }
        when (what) {
            is Pending.Apply -> if (!inOpen) set { copy(strips = strips + (TOP to Strip.Settled(AvailabilityCopy.SETTLED))) }
            is Pending.Keep -> when {
                inKept -> set { copy(toast = AppToast.good(AvailabilityCopy.KEPT_TOAST)) }
                !inOpen -> set { copy(strips = strips + (TOP to Strip.Settled(AvailabilityCopy.SETTLED))) }
            }
            is Pending.Undo -> when {
                inOpen && !inKept -> set { copy(toast = AppToast.good(AvailabilityCopy.UNDONE_TOAST)) }
                !inOpen && !inKept -> set { copy(strips = strips + (TOP to Strip.Settled(AvailabilityCopy.SETTLED))) }
            }
        }
        land(outcome)
    }

    /** «Revisar ahora» (D8). */
    suspend fun sweep() {
        if (!s.canSweep) return
        set { copy(busy = SWEEP, sweepLine = null) }
        val outcome = calls.sweep()
        set { copy(busy = null) }
        when (outcome) {
            is AvailabilitySweepOutcome.Done -> set { copy(successes = successes + 1, toast = AppToast.good(outcome.message)) }
            is AvailabilitySweepOutcome.Failed -> set { copy(failures = failures + 1, sweepLine = outcome.message) }
            AvailabilitySweepOutcome.Forbidden -> set { copy(failures = failures + 1, sweepLine = AvailabilityCopy.FORBIDDEN) }
        }
        load()
    }

    companion object {
        /** The strip key for a line whose card is gone. */
        const val TOP = "top"
        /** [State.busy] while «Revisar ahora» runs. */
        const val SWEEP = "sweep"

        private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
        private val HH_MM: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm")
    }
}

// MARK: What the lenses and sheets draw (the iPhone's AvailabilityViews.swift / AvailabilitySheets.swift, without drawing)

object AvailabilityScreen {
    // The header (UX §3)

    /** The status line's two parts: the bold head (with its tone) and the tail. Always from the read. */
    data class Status(val head: String, val tail: String, val negative: Boolean)

    fun status(state: AvailabilityController.State, answer: AvailabilityAnswer): Status {
        if (answer.blocked != null) return Status(AvailabilityCopy.conflicts(state.bareConflicts.size), " · sin propuestas", negative = true)
        val open = answer.counts.toResolve
        val kept = answer.counts.kept
        val keptTail = " · $kept se queda${if (kept == 1) "" else "n"} así"
        return when {
            open == 0 && kept == 0 -> Status("Sin conflictos", " en los próximos servicios", negative = false)
            open == 0 -> Status("Nada por resolver", keptTail, negative = false)
            kept == 0 -> Status("$open por resolver", " en los próximos servicios", negative = true)
            else -> Status("$open por resolver", keptTail, negative = true)
        }
    }

    /** The lens segments: label and count («Conflictos» counts the bare list when blocked). */
    fun lenses(state: AvailabilityController.State, answer: AvailabilityAnswer): List<Triple<AvailabilityLens, String, Int>> = listOf(
        Triple(AvailabilityLens.Conflicts, "Conflictos", if (answer.blocked == null) answer.counts.toResolve else state.bareConflicts.size),
        Triple(AvailabilityLens.Dates, "Fechas", answer.overview.services.size),
        Triple(AvailabilityLens.People, "Personas", answer.overview.people.size),
    )

    /** The stale strip (level 3), or none. */
    fun staleLine(state: AvailabilityController.State): String? = if (state.stale) AvailabilityCopy.stale(state.readTime) else null

    /** Level 1's detail: the server's sentence, unless it is empty or the same as the lede. */
    fun failedDetail(line: String?): String? = line?.takeIf { it.isNotEmpty() && it != AvailabilityCopy.LOAD_FAILED }

    // D1 «Conflictos»

    /** Unknown writes whose card is not drawn (a kept row, or a conflict gone from the read). */
    fun orphanUnknowns(state: AvailabilityController.State, answer: AvailabilityAnswer): List<String> {
        val drawn = answer.open.map { it.id }.toSet()
        return state.pending.keys.filter { it !in drawn }.sorted()
    }

    /** Level 2: «No se pudo revisar: … Estos son los conflictos sin propuesta:». */
    fun blockedLine(message: String): String = "No se pudo revisar: $message Estos son los conflictos sin propuesta:"

    /** A bare row's sentence parts: «Anel» «marcó» «12 dic» «como no disponible». */
    fun bareLine(answer: AvailabilityAnswer, bare: AvailabilityBare): String {
        val (_, day, month) = ServiceDay.leaf(bare.service.date)
        return "${answer.people[bare.marked.person]?.name ?: AvailabilityCopy.NOBODY} marcó $day $month como no disponible"
    }

    /** A conflict card's head: «no puede el sábado 12 dic». */
    fun cannotLine(conflict: AvailabilityOpen): String = "no puede el ${conflict.service.lowercasedFirst()}"

    /** What the card's body shows: the first option, else the fallbacks, else the reason. */
    sealed interface CardBody {
        data class Proposal(val option: AvailabilityOption, val moreLabel: String) : CardBody
        data class Fallbacks(val fallbacks: List<AvailabilityFallback>) : CardBody
        data class NoProposal(val none: AvailabilityNone?) : CardBody
    }

    fun cardBody(conflict: AvailabilityOpen): CardBody {
        val first = conflict.options.firstOrNull()
        if (first != null) return CardBody.Proposal(first, if (conflict.options.size > 1) "Otras opciones" else "Más")
        val fallbacks = conflict.fallbacks
        if (!fallbacks.isNullOrEmpty()) return CardBody.Fallbacks(fallbacks)
        return CardBody.NoProposal(conflict.none)
    }

    /** «Tiene: Coro» for a conflict with no proposal. */
    fun noneSeats(none: AvailabilityNone): String = "Tiene: ${none.seats.joinToString(", ") { it.seat }}"

    /** The fallbacks shown: two, or all after «Ver N opciones más». */
    fun fallbacksShown(fallbacks: List<AvailabilityFallback>, all: Boolean): List<AvailabilityFallback> = if (all) fallbacks else fallbacks.take(2)

    fun moreFallbacks(fallbacks: List<AvailabilityFallback>): String? {
        val n = fallbacks.size - 2
        if (n <= 0) return null
        return "Ver $n opci${if (n == 1) "ón" else "ones"} más"
    }

    /** «Rompe · 2». */
    fun breaks(n: Int): String = "Rompe · $n"

    /** «Aplicar de todos modos» opens S2 with the fallback captured now. */
    fun confirm(answer: AvailabilityAnswer, conflict: AvailabilityOpen, fallback: AvailabilityFallback): AvailabilitySheet.Confirm =
        AvailabilitySheet.Confirm(AvailabilityConfirm.of(conflict, fallback, answer.person(conflict.key.person)?.name ?: AvailabilityCopy.NOBODY))

    /** The applied rows shown: three, or all after «Ver los N». */
    fun appliedShown(answer: AvailabilityAnswer, all: Boolean): List<AvailabilityApplied> = if (all) answer.applied else answer.applied.take(3)

    fun moreApplied(answer: AvailabilityAnswer, all: Boolean): String? = if (answer.applied.size > 3 && !all) "Ver los ${answer.applied.size}" else null

    /** «Bass: Caro → queda vacío». */
    fun appliedSeat(seat: AvailabilityApplied.Seat): String = "${seat.seat}: ${seat.fromName} → ${seat.toName ?: AvailabilityCopy.EMPTY_SEAT}"

    /** The sweep row's label. */
    fun sweepLabel(state: AvailabilityController.State): String =
        if (state.busy == AvailabilityController.SWEEP) AvailabilityCopy.SWEEPING else AvailabilityCopy.SWEEP_TITLE

    // Seat rows (shared by the cards and the sheets)

    /** What a seat row reads aloud: «Lead, Marisela, pasa de BGV» / «Bass, queda vacío». */
    fun seatLabel(answer: AvailabilityAnswer, seat: AvailabilitySeat): String {
        val token = seat.to ?: return "${seat.seat}, ${AvailabilityCopy.EMPTY_SEAT}"
        val name = answer.name(token)
        return seat.movedFrom?.let { "${seat.seat}, $name, pasa de $it" } ?: "${seat.seat}, $name"
    }

    /** «pasa de BGV» for a moved-up singer. */
    fun movedFrom(seat: AvailabilitySeat): String? = seat.movedFrom?.let { "pasa de $it" }

    /** The person's words: ««Viaje»». */
    fun note(text: String): String = "«$text»"

    /** S1: the seats whose person is not the proposal's (decoration over the server's data, not a judgement). */
    fun differing(conflict: AvailabilityOpen, option: AvailabilityOption): Set<String> {
        val first = conflict.options.firstOrNull()?.seats.orEmpty().associate { it.rowId to it.to }
        return option.seats.filter { !first.containsKey(it.rowId) || first[it.rowId] != it.to }.map { it.rowId }.toSet()
    }

    /** S1's other options: every one after the proposal. */
    fun others(conflict: AvailabilityOpen): List<AvailabilityOption> = conflict.options.drop(1)

    // D2 «Fechas»

    enum class DatesFilter { All, Conflict, Away }

    fun services(answer: AvailabilityAnswer, filter: DatesFilter): List<AvailabilityOverview.Service> = when (filter) {
        DatesFilter.All -> answer.overview.services
        DatesFilter.Conflict -> answer.overview.services.filter { it.conflicts.isNotEmpty() }
        DatesFilter.Away -> answer.overview.services.filter { it.marked.isNotEmpty() }
    }

    fun datesFilters(answer: AvailabilityAnswer): List<Triple<DatesFilter, String, Int?>> = listOf(
        Triple(DatesFilter.All, "Todos", null),
        Triple(DatesFilter.Conflict, "Con conflicto", services(answer, DatesFilter.Conflict).size),
        Triple(DatesFilter.Away, "Alguien no puede", services(answer, DatesFilter.Away).size),
    )

    data class Month(val title: String, val services: List<AvailabilityOverview.Service>)

    /** The services under their month headers, in order. */
    fun months(services: List<AvailabilityOverview.Service>): List<Month> {
        val out = mutableListOf<Month>()
        for (s in services) {
            val title = ServiceDay.monthHeader(s.date)
            val last = out.lastOrNull()
            if (last?.title == title) out[out.size - 1] = last.copy(services = last.services + s) else out.add(Month(title, listOf(s)))
        }
        return out
    }

    /** «4 asignados · nadie marcó este día» / «1 asignado · 2 no pueden». */
    fun countLine(service: AvailabilityOverview.Service): String {
        val n = service.assigned.size
        val assigned = if (n == 1) "1 asignado" else "$n asignados"
        val away = service.marked.size
        if (away == 0) return "$assigned · nadie marcó este día"
        return "$assigned · $away no ${if (away == 1) "puede" else "pueden"}"
    }

    /** A conflict row on a service card: «— Lead, BGV». */
    fun seatsLine(service: AvailabilityOverview.Service, person: String): String = "— ${service.seats(person).joinToString(", ") { it.label }}"

    const val KEPT_MARK = "se queda así"

    /** The «no pueden» line of a card. */
    fun awayLine(answer: AvailabilityAnswer, service: AvailabilityOverview.Service): String? =
        if (service.away.isEmpty()) null else AvailabilityCopy.cannot(service.away.map { answer.name(it.person) })

    /** The card's red edge: a conflict not kept. */
    fun cardFlagged(service: AvailabilityOverview.Service): Boolean = service.conflicts.any { !it.kept }

    // D3 «Personas»

    enum class PeopleFilter { All, Conflict, Marked }

    /** How many upcoming services the person serves on a day they marked. */
    fun conflictCount(answer: AvailabilityAnswer, token: String): Int =
        answer.overview.services.count { s -> s.conflicts.any { it.person == token } }

    fun people(answer: AvailabilityAnswer, query: String, filter: PeopleFilter): List<AvailabilityOverview.Person> {
        val q = Library.fold(query.trim())
        return answer.overview.people.filter { p ->
            when (filter) {
                PeopleFilter.All -> Unit
                PeopleFilter.Conflict -> if (conflictCount(answer, p.person) == 0) return@filter false
                PeopleFilter.Marked -> if (p.marked.isEmpty()) return@filter false
            }
            q.isEmpty() || Library.fold(answer.name(p.person)).contains(q)
        }
    }

    fun peopleFilters(answer: AvailabilityAnswer): List<Triple<PeopleFilter, String, Int?>> = listOf(
        Triple(PeopleFilter.All, "Todos", null),
        Triple(PeopleFilter.Conflict, "Con conflicto", answer.overview.people.count { conflictCount(answer, it.person) > 0 }),
        Triple(PeopleFilter.Marked, "Marcaron fechas", answer.overview.people.count { it.marked.isNotEmpty() }),
    )

    /** The empty lens: no services, else no people. */
    fun noPeople(answer: AvailabilityAnswer): String = if (answer.overview.services.isEmpty()) AvailabilityCopy.NO_SERVICES else AvailabilityCopy.NO_PEOPLE

    fun serves(answer: AvailabilityAnswer, token: String): Int = answer.overview.services.count { s -> s.assigned.any { it.person == token } }

    /** A person row's right side: «2 conflictos» or «Sirve 3». */
    fun personBadge(answer: AvailabilityAnswer, token: String): String {
        val n = conflictCount(answer, token)
        return if (n > 0) AvailabilityCopy.conflicts(n) else "Sirve ${serves(answer, token)}"
    }

    /** At accessibility sizes, the marks as words: «Sirve 3 · no puede 2 · 1 conflicto». */
    fun personSummary(answer: AvailabilityAnswer, row: AvailabilityOverview.Person): String =
        "Sirve ${serves(answer, row.person)} · no puede ${row.marked.size} · ${AvailabilityCopy.conflicts(conflictCount(answer, row.person))}"

    /** «No puede: » and the server's run, each part flagged when it is a conflicting day (drawn in negative, bold). */
    fun run(answer: AvailabilityAnswer, row: AvailabilityOverview.Person): List<kotlin.Pair<String, Boolean>> {
        val conflictDays = answer.overview.services.filter { s -> s.conflicts.any { it.person == row.person } }.map { it.date }.toSet()
        return listOf("No puede: " to false) + row.run.map { it.text to (it.iso != null && it.iso in conflictDays) }
    }

    /** The marks row: the person's mark on each upcoming service, in order. */
    fun marks(answer: AvailabilityAnswer, token: String): List<AvailabilityMark> = answer.overview.services.map { answer.state(token, it) }

    // S3 a service

    /** Whether a person on this service has a proposal waiting («Ver propuesta»). */
    fun hasProposal(answer: AvailabilityAnswer, roleId: String, person: String): Boolean =
        answer.open.any { it.key.roleId == roleId && it.key.person == person }

    /** Voces · Banda · Cabina, as the service cards group seats. */
    data class SeatGroup(val title: String, val people: List<AvailabilityOverview.Assigned>)

    fun groups(service: AvailabilityOverview.Service): List<SeatGroup> =
        listOf("voz" to "Voces", "instrumento" to "Banda", "foh" to "Cabina").mapNotNull { (category, title) ->
            val people = service.assigned.filter { a -> a.seats.any { it.category == category } }
                .map { AvailabilityOverview.Assigned(it.person, it.seats.filter { seat -> seat.category == category }) }
            if (people.isEmpty()) null else SeatGroup(title, people)
        }

    /** «Los otros 2 no están asignados ni marcaron este día.», or none. */
    fun othersLine(answer: AvailabilityAnswer, roleId: String): String? =
        answer.overview.unassignedUnmarked[roleId]?.takeIf { it > 0 }?.let { AvailabilityCopy.otherPeople(it) }

    const val SERVICE_GONE = "Este servicio ya no está en la lista."

    // S4 a person

    /** One upcoming service on S4: the mark, its words («Asignado · Lead»), the note, and «Ver propuesta». */
    data class PersonService(
        val service: AvailabilityOverview.Service,
        val mark: AvailabilityMark,
        val words: String,
        val note: String?,
        val hasProposal: Boolean,
    )

    fun personServices(answer: AvailabilityAnswer, token: String): List<PersonService> {
        val row = answer.overview.people.firstOrNull { it.person == token }
        return answer.overview.services.map { service ->
            val mark = answer.state(token, service)
            val seats = service.seats(token).joinToString(", ") { it.label }
            val words = when (mark) {
                AvailabilityMark.Conflict, AvailabilityMark.Assigned -> "${mark.words} · $seats"
                AvailabilityMark.Away, AvailabilityMark.None -> mark.words
            }
            val note = row?.marked?.firstOrNull { it.date == service.date }?.note
            PersonService(
                service = service,
                mark = mark,
                words = words,
                note = note?.takeIf { mark == AvailabilityMark.Conflict || mark == AvailabilityMark.Away },
                hasProposal = mark == AvailabilityMark.Conflict && hasProposal(answer, service.roleId, token),
            )
        }
    }

    /** «Otros días que marcó»: the marked days outside the 14 services. */
    fun otherDays(answer: AvailabilityAnswer, token: String): List<AvailabilityOverview.Day> {
        val window = answer.overview.services.map { it.date }.toSet()
        return answer.overview.people.firstOrNull { it.person == token }?.marked.orEmpty().filter { it.date !in window }
    }

    // S2 «Aplicar de todos modos»

    /** S2's eyebrow: «Anel · Sábado 12 dic». */
    fun confirmEyebrow(confirm: AvailabilityConfirm): String = "${confirm.person} · ${confirm.service}"

    /** After a press whose outcome left a line, S2 shows it and offers only «Cerrar». */
    fun confirmStrip(state: AvailabilityController.State, confirm: AvailabilityConfirm, sent: Boolean): AvailabilityController.Strip? =
        if (sent) state.strips[confirm.conflictId] else null

    /** After «Aplicar de todos modos» answered: the sheet closes unless a line stays on it. */
    fun confirmCloses(state: AvailabilityController.State, confirm: AvailabilityConfirm): Boolean = state.strips[confirm.conflictId] == null

    const val LEGEND_TITLE = "Qué significa cada marca"
    const val RELOAD = "Volver a cargar"
}
