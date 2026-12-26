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

// «Generar mes» (ADR-0091 A-M1, spec `2026-12-04-native-generate-month-design.md`; the iPhone's API/MonthPlan.swift and
// the logic of Views/MonthPlanViews.swift): the wire, the form, the copy and the protocol. The server plans with the
// chat's `solve_month` and creates the drafts with `apply_schedule` (D1); the phone only shows what they answer, in
// its own words (D6). A-M2 («Editar la propuesta») lives on the same state: the edited version replaces the solve's
// cards and handle, the solve's panels and «Sin cubrir» baseline stay.

// MARK: The wire

/** One special the admin adds to the plan (`specials[]`). */
data class MonthPlanSpecial(
    val date: String,
    val name: String,
    val countsForFairness: Boolean = false,
    val id: String = java.util.UUID.randomUUID().toString(),
)

/** `POST /api/app/v1/admin/month-plans`: `solve_month`'s input, only what the admin changed (D5). */
data class MonthPlanRequest(
    val month: String,
    val months: Int,
    val excludeSundays: List<String>,
    val excludeSaturdays: List<String>,
    val specials: List<MonthPlanSpecial>,
) {
    fun json(): JsonObject = JsonObject(
        buildMap {
            put("month", JsonPrimitive(month))
            if (months == 2) put("months", JsonPrimitive(2))
            if (excludeSundays.isNotEmpty()) put("excludeSundays", JsonArray(excludeSundays.map(::JsonPrimitive)))
            if (excludeSaturdays.isNotEmpty()) put("excludeSaturdays", JsonArray(excludeSaturdays.map(::JsonPrimitive)))
            if (specials.isNotEmpty()) {
                put(
                    "specials",
                    JsonArray(
                        specials.map { special ->
                            JsonObject(
                                buildMap {
                                    put("date", JsonPrimitive(special.date))
                                    put("name", JsonPrimitive(special.name.trim()))
                                    // Off is the web's default (`countsForFairnessDefault("special_role")`): sent only when on.
                                    if (special.countsForFairness) put("countsForFairness", JsonPrimitive(true))
                                },
                            )
                        },
                    ),
                )
            }
        },
    )

    fun encoded(): String = json().toString()
}

@Serializable
data class SeatPerson(val seat: String, val person: String)

/** One service of the plan, by label and date; people by name (never an id). */
@Serializable
data class PlannedService(
    val service: String,
    val date: String,
    val type: String = "",
    val planned: Boolean = false,
    val lead: List<String> = emptyList(),
    val bgv: List<String> = emptyList(),
    val coro: List<String> = emptyList(),
    val instruments: List<SeatPerson> = emptyList(),
    val foh: List<SeatPerson> = emptyList(),
    /**
     * The proposal editor's name for this service (A-M2 D3): a proposal-local uid from the planner, never a Sanity id.
     * Absent from an older server's answer: that card offers no «Editar».
     */
    @SerialName("id") val draftId: String? = null,
) {
    val id: String get() = "$date|$service"

    val tone: ServiceKind
        get() = when (type) {
            "sunday_role" -> ServiceKind.Sunday
            "saturday_role" -> ServiceKind.Saturday
            else -> ServiceKind.Special
        }

    /** Everyone, for the photo lookup and the count. */
    val people: List<String> get() = lead + bgv + coro + instruments.map { it.person } + foh.map { it.person }
}

/**
 * A planned service's team as the card reads it: one row per seat, its label first, grouped in Voces, Banda and Cabina,
 * with the seats the solver left empty in their own row (Frank 2026-12-05: «que se entienda quiénes son lead, bgv,
 * coro»). Presentation only.
 */
object PlannedRoles {
    data class Row(
        val label: String,
        val people: List<String>,
        /** Places in this row nobody covers. */
        val open: Int,
    )

    data class Section(val id: String, val title: String, val rows: List<Row>)

    data class Headcount(val key: String, val label: String, val count: Int)

    private fun key(label: String): String = label.lowercase().trim(' ')

    private val voiceKeys = mapOf("lead" to "lead", "bgv" to "bgv", "bgvs" to "bgv", "coro" to "coro", "chorus" to "coro")

    /** The seat key a label counts under: the voices by their row («BGVs» is BGV), any other seat by its label, without case. */
    fun seatKey(label: String): String = voiceKeys[key(label)] ?: key(label)

    /** How many people sit under each seat key, with the label the card shows, in the card's order. */
    fun headcount(service: PlannedService): List<Headcount> {
        val out = mutableListOf<Headcount>()
        fun add(label: String, n: Int) {
            val k = seatKey(label)
            val i = out.indexOfFirst { it.key == k }
            if (i >= 0) out[i] = out[i].copy(count = out[i].count + n) else out.add(Headcount(k, label, n))
        }
        add("Lead", service.lead.size)
        add("BGV", service.bgv.size)
        add("Coro", service.coro.size)
        for (seat in service.instruments + service.foh) add(seat.seat, 1)
        return out
    }

    /**
     * «Sin cubrir» of an edited service (A-M2 D6), from the SOLVE's baseline and never from the previous card: per seat,
     * max(0, the solve's open + the solve's people − the people now). An untouched seat keeps the solver's value; filling
     * an open seat closes it; emptying one opens it; a sequence of saves that comes back to the solve's team comes back
     * to the solve's list.
     */
    fun openSeats(solve: PlannedService, solveUnfilled: List<String>, now: PlannedService): List<String> {
        val order = mutableListOf<String>()
        val label = HashMap<String, String>()
        val open = HashMap<String, Int>()
        val before = HashMap<String, Int>()
        val after = HashMap<String, Int>()
        fun note(k: String, l: String) {
            if (label[k] == null) {
                order.add(k)
                label[k] = l
            }
        }
        for (seat in solveUnfilled) {
            val k = seatKey(seat)
            note(k, seat)
            open[k] = (open[k] ?: 0) + 1
        }
        for (row in headcount(solve)) {
            note(row.key, row.label)
            before[row.key] = (before[row.key] ?: 0) + row.count
        }
        for (row in headcount(now)) {
            note(row.key, row.label)
            after[row.key] = (after[row.key] ?: 0) + row.count
        }
        return order.flatMap { k ->
            val n = maxOf(0, (open[k] ?: 0) + (before[k] ?: 0) - (after[k] ?: 0))
            List(n) { label[k] ?: k }
        }
    }

    /** [fohLabels]: the seats any service of the plan holds in the booth, so an empty one lands there. */
    fun sections(service: PlannedService, unfilled: List<String>, fohLabels: Set<String> = emptySet()): List<Section> {
        val open = HashMap<String, Int>()
        val openOrder = mutableListOf<String>()
        for (seat in unfilled) {
            val k = voiceKeys[key(seat)] ?: key(seat)
            if (open[k] == null) openOrder.add(seat)
            open[k] = (open[k] ?: 0) + 1
        }
        val used = mutableSetOf<String>()
        fun row(label: String, people: List<String>, k: String): Row? {
            used.add(k)
            val n = open[k] ?: 0
            return if (people.isEmpty() && n == 0) null else Row(label, people, n)
        }

        val voices = listOfNotNull(row("Lead", service.lead, "lead"), row("BGV", service.bgv, "bgv"), row("Coro", service.coro, "coro"))

        fun grouped(seats: List<SeatPerson>): List<Row> {
            val order = mutableListOf<String>()
            val people = HashMap<String, MutableList<String>>()
            val label = HashMap<String, String>()
            for (s in seats) {
                val k = key(s.seat)
                if (people[k] == null) {
                    order.add(k)
                    label[k] = s.seat
                }
                people.getOrPut(k) { mutableListOf() }.add(s.person)
            }
            return order.mapNotNull { row(label[it] ?: it, people[it].orEmpty(), it) }
        }
        val band = grouped(service.instruments).toMutableList()
        val booth = grouped(service.foh).toMutableList()

        val booths = fohLabels.map(::key).toSet() + service.foh.map { key(it.seat) }
        for (seat in openOrder) {
            val k = voiceKeys[key(seat)] ?: key(seat)
            if (k in used) continue
            used.add(k)
            val r = Row(seat, emptyList(), open[k] ?: 0)
            if (k in booths || k == "console" || k.startsWith("foh")) booth.add(r) else band.add(r)
        }

        return listOf(Section("voces", "Voces", voices), Section("banda", "Banda", band), Section("cabina", "Cabina", booth))
            .filter { it.rows.isNotEmpty() }
    }
}

@Serializable
data class MonthPlanAnswer(
    /** `stored`, `nothing_to_create` or `store_failed` (D4). */
    val outcome: String,
    val proposal: String? = null,
    val expiresAt: String? = null,
    val months: List<String> = emptyList(),
    val runLine: String = "",
    val stages: List<String> = emptyList(),
    val notices: List<String> = emptyList(),
    val services: List<PlannedService>,
    val unfilled: List<Unfilled> = emptyList(),
    val refusedSpecials: List<RefusedSpecial> = emptyList(),
    val leftOut: List<LeftOut> = emptyList(),
    val unavailability: List<Unavailable> = emptyList(),
    val fairness: List<Fairness> = emptyList(),
) {
    @Serializable data class Unfilled(val service: String, val seat: String)
    @Serializable data class RefusedSpecial(val date: String, val name: String, val reason: String)
    @Serializable data class LeftOut(val service: String, val reasons: List<String> = emptyList())
    @Serializable data class Unavailable(val name: String, val date: String, val service: String)

    @Serializable
    data class Fairness(val name: String, val tabs: List<Tab> = emptyList()) {
        @Serializable data class Tab(val tab: String, val enEstePlan: Int, val queda: String)
    }

    /** The services «Crear N borradores» creates. */
    val creatable: List<PlannedService> get() = services.filter { it.planned }

    /** The handle, only when the plan was stored and has something to create. */
    val handle: String? get() = if (outcome == "stored" && creatable.isNotEmpty()) proposal else null

    fun unfilled(service: PlannedService): List<String> = unfilled.filter { it.service == service.service }.map { it.seat }
}

/** A refusal of either door: `{ refused, code, detail?, retry?, reasons?, next? }`. */
@Serializable
data class MonthRefusal(
    val code: String,
    val detail: String? = null,
    val retry: Boolean? = null,
    val reasons: List<String>? = null,
    val next: String? = null,
    /** `invalid_request/waivers` on a create (A-M2 D5): the version's waivers in today's names. */
    val expectedWaivers: List<MonthWaiver>? = null,
)

private fun monthRefusal(text: String): MonthRefusal? {
    val obj = runCatching { BackstageJson.parseToJsonElement(text) as? JsonObject }.getOrNull() ?: return null
    if ((obj["refused"] as? JsonPrimitive)?.booleanOrNull != true) return null
    return runCatching { BackstageJson.decodeFromJsonElement(MonthRefusal.serializer(), obj) }.getOrNull()
}

sealed interface MonthSolveOutcome {
    data class Plan(val answer: MonthPlanAnswer) : MonthSolveOutcome
    data class Refused(val refusal: MonthRefusal) : MonthSolveOutcome
    /** `400` or another 4xx the door gave: a phone bug; nothing was planned. */
    data object Invalid : MonthSolveOutcome
    /** `403`: not an admin (any more). */
    data object Forbidden : MonthSolveOutcome
    /** `503`, a lost answer, a timeout, or anything unreadable: nothing reachable was stored. */
    data object Failed : MonthSolveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthSolveOutcome = when (status) {
            200 -> {
                val text = body.decodeToString()
                monthRefusal(text)?.let { Refused(it) }
                    ?: runCatching { BackstageJson.decodeFromString(MonthPlanAnswer.serializer(), text) }.getOrNull()?.let { Plan(it) }
                    ?: Failed
            }
            403 -> Forbidden
            in 400..499 -> Invalid
            else -> Failed
        }
    }
}

/**
 * `POST …/month-plans/apply`: `{ proposal, waivers? }`. The waivers go on EVERY call of a version that has them, and are
 * left out when it has none, so a plain create reads as A-M1's (A5).
 */
data class MonthApplyBody(val proposal: String, val waivers: List<MonthWaiver> = emptyList()) {
    fun json(): JsonObject = JsonObject(
        buildMap {
            put("proposal", JsonPrimitive(proposal))
            if (waivers.isNotEmpty()) put("waivers", BackstageJson.encodeToJsonElement(kotlinx.serialization.builtins.ListSerializer(MonthWaiver.serializer()), waivers))
        },
    )

    fun encoded(): String = json().toString()
}

/** One row of the create: what the server observed of that draft. */
@Serializable
data class AppliedService(
    val month: String = "",
    val service: String,
    val date: String,
    val status: String,
    /** A refused row: the domain's code, and a seat clash's sentences (names and seats only). */
    val code: String? = null,
    val clash: String? = null,
) {
    val id: String get() = "$date|$service"
}

@Serializable
data class MonthApplyAnswer(
    val complete: Boolean,
    val months: List<String> = emptyList(),
    val services: List<AppliedService>,
    /** Absent from the answer of a call that found nothing pending. */
    val recordsSaved: Boolean? = null,
    val next: String? = null,
    val retry: Boolean? = null,
)

sealed interface MonthApplyOutcome {
    data class Answer(val answer: MonthApplyAnswer) : MonthApplyOutcome
    data class Refused(val refusal: MonthRefusal) : MonthApplyOutcome
    /** `400` or another 4xx: the door refused before the tool; nothing written. */
    data object Invalid : MonthApplyOutcome
    /** `403`: not an admin (any more); nothing written. */
    data object Forbidden : MonthApplyOutcome
    /** A lost answer, a timeout, a 5xx: it may have written. Only the same proposal again settles it. */
    data object Unknown : MonthApplyOutcome

    companion object {
        fun from(status: Int, body: ByteArray): MonthApplyOutcome = when (status) {
            200 -> {
                val text = body.decodeToString()
                monthRefusal(text)?.let { Refused(it) }
                    ?: runCatching { BackstageJson.decodeFromString(MonthApplyAnswer.serializer(), text) }.getOrNull()?.let { Answer(it) }
                    ?: Unknown
            }
            403 -> Forbidden
            in 400..499 -> Invalid
            else -> Unknown
        }
    }
}

// MARK: The calendar

/**
 * The planner's weekend dates (`weekendDatesOfMonth`, HZ-3): a month's OWN Sundays and Saturdays, from the civil
 * calendar (a month-end Saturday is its own month's, ADR-0048). Pinned against the server's output in the fixture.
 */
object MonthCalendar {
    private fun parts(value: String): List<Int>? {
        val list = value.split("-").map { it.toIntOrNull() ?: return null }
        return list
    }

    /** "YYYY-MM" shifted by [n] months. */
    fun add(month: String, n: Int): String {
        val p = parts(month)?.takeIf { it.size == 2 } ?: return month
        val index = p[0] * 12 + (p[1] - 1) + n
        return String.format(java.util.Locale.ROOT, "%04d-%02d", index / 12, index % 12 + 1)
    }

    fun daysIn(month: String): Int {
        val p = parts(month)?.takeIf { it.size == 2 } ?: return 0
        val (y, m) = p
        if (m == 2) return if ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0) 29 else 28
        return if (m in listOf(4, 6, 9, 11)) 30 else 31
    }

    /** 0 = Sunday … 6 = Saturday (Sakamoto's method; no time zone). */
    fun weekday(iso: String): Int? {
        val p = parts(iso)?.takeIf { it.size == 3 } ?: return null
        if (p[1] !in 1..12) return null
        val t = intArrayOf(0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4)
        var y = p[0]
        val m = p[1]
        if (m < 3) y -= 1
        return (y + y / 4 - y / 100 + y / 400 + t[m - 1] + p[2]) % 7
    }

    data class Weekends(val sundays: List<String>, val saturdays: List<String>)

    fun weekends(month: String): Weekends {
        val sundays = mutableListOf<String>()
        val saturdays = mutableListOf<String>()
        for (day in 1..maxOf(daysIn(month), 1)) {
            val iso = "$month-${two(day)}"
            when (weekday(iso)) {
                0 -> sundays.add(iso)
                6 -> saturdays.add(iso)
            }
        }
        return Weekends(sundays, saturdays)
    }

    /** Every day of the month, for a special's date. */
    fun days(month: String): List<String> = (1..maxOf(daysIn(month), 1)).map { "$month-${two(it)}" }

    private fun two(n: Int): String = n.toString().padStart(2, '0')

    private val names = listOf("Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre")

    /** «Diciembre», or «Enero 2027» when the year is not [current]'s (the web's `formatMonthTab`). */
    fun label(month: String, current: String): String {
        val p = parts(month)?.takeIf { it.size == 2 && it[1] in 1..12 } ?: return month
        val name = names[p[1] - 1]
        return if (month.take(4) == current.take(4)) name else "$name ${p[0]}"
    }
}

// MARK: The form

/**
 * The plan's inputs, with the web's defaults (HZ-2): every weekend date of the horizon in, no specials. Changing the
 * month or the length starts over. Immutable: each change answers the next form.
 */
data class MonthPlanForm(
    /** The current CDMX month: the first of the four the form offers. */
    val current: String,
    val first: String = MonthCalendar.add(current, 1),
    val length: Int = 1,
    val excluded: Set<String> = emptySet(),
    val specials: List<MonthPlanSpecial> = emptyList(),
) {
    /** The current month and the next three (D5). */
    val choices: List<String> get() = (0 until 4).map { MonthCalendar.add(current, it) }

    val horizon: List<String> get() = (0 until length).map { MonthCalendar.add(first, it) }

    fun choose(first: String): MonthPlanForm =
        if (first !in choices || first == this.first) this else copy(first = first, excluded = emptySet(), specials = emptyList())

    fun chooseLength(length: Int): MonthPlanForm =
        if ((length != 1 && length != 2) || length == this.length) this else copy(length = length, excluded = emptySet(), specials = emptyList())

    fun isIncluded(date: String): Boolean = date !in excluded

    fun toggle(date: String): MonthPlanForm {
        if (date !in weekendDates) return this
        return copy(excluded = if (date in excluded) excluded - date else excluded + date)
    }

    /** The horizon's weekend dates, in order. */
    val weekendDates: List<String>
        get() = horizon.flatMap { month -> MonthCalendar.weekends(month).let { (it.sundays + it.saturdays).sorted() } }

    /** The services the plan would hold, before the server decides (weekends in, plus specials). */
    val serviceCount: Int get() = weekendDates.count(::isIncluded) + specials.size

    val canAddSpecial: Boolean get() = specials.size < MAX_SPECIALS

    /** A special's possible dates: the horizon's days. */
    val specialDays: List<String> get() = horizon.flatMap(MonthCalendar::days)

    fun add(special: MonthPlanSpecial): MonthPlanForm {
        val name = special.name.trim()
        if (!canAddSpecial || name.isEmpty() || name.length > MAX_NAME_LENGTH || special.date !in specialDays) return this
        return copy(specials = (specials + special.copy(name = name)).sortedBy { it.date })
    }

    fun remove(id: String): MonthPlanForm = copy(specials = specials.filter { it.id != id })

    val request: MonthPlanRequest
        get() {
            val out = weekendDates.filter { it in excluded }
            return MonthPlanRequest(
                month = first,
                months = length,
                excludeSundays = out.filter { MonthCalendar.weekday(it) == 0 },
                excludeSaturdays = out.filter { MonthCalendar.weekday(it) == 6 },
                specials = specials,
            )
        }

    companion object {
        const val MAX_SPECIALS = 10
        const val MAX_NAME_LENGTH = 80
    }
}

// MARK: The copy (D6)

object MonthPlanCopy {
    // The solve
    const val SOLVE_REFUSED = "No se pudo generar el mes."
    const val SOLVE_FAILED = "El solver no dio un plan."
    const val SOLVE_RETRYABLE = "No se pudo generar esta vez. Intenta de nuevo."
    const val NO_COLUMNS = "Con esas fechas no queda ningún servicio que planear."
    const val SOLVE_INVALID = "No se pudo generar."
    const val ENGINE = "El servidor no está usando el solver v3. Usa la web."
    const val SOLVE_NETWORK = "No se pudo generar. Revisa tu conexión e intenta de nuevo."
    const val FORBIDDEN = "Generar mes es para los admins."
    const val NOTHING_TO_CREATE = "No hay servicios nuevos que crear: las fechas ya tienen servicio o están bloqueadas."
    const val STORE_FAILED = "No se pudo guardar la propuesta. Genera de nuevo."

    // The create
    fun confirm(n: Int): String =
        if (n == 1) "Se crea 1 servicio como borrador. Nadie recibe aviso hasta que lo publiques."
        else "Se crean $n servicios como borradores. Nadie recibe aviso hasta que los publiques."

    fun done(n: Int): String = if (n == 1) "Listo: 1 borrador creado." else "Listo: $n borradores creados."

    const val CONTINUE_NEEDED = "Faltan algunos servicios por crear."
    const val PARTIAL = "Algunos servicios no se pudieron crear. Genera el mes de nuevo: lo ya creado se respeta."
    const val RETRY_SAFE = "No se pudo terminar. Intentar de nuevo es seguro."
    const val UNKNOWN = "No sabemos si se crearon. Continuar es seguro: lo que ya se creó no se repite."
    const val RULES_CHANGED = "Las reglas cambiaron desde que generaste el mes."
    const val TARGET_LOST = "Cambiaron los servicios guardados del mes."
    const val HORIZON_GONE = "Ese mes ya no se puede crear."
    const val SEAT_CLASH = "Una persona quedó en dos lugares que no puede tener a la vez. Genera de nuevo; si vuelve a pasar, crea el mes en la web."
    const val RECORD_REFUSED = "No se pudo guardar el registro del mes."
    const val MONTH_HAS_SERVICES = "Ese mes ya tiene servicios que esta propuesta no creó. Genera de nuevo."
    const val TEAM_CHANGED = "Cambió el equipo (una persona o su Tipo). Genera de nuevo; si vuelve a pasar, revisa a esa persona en la web."
    const val EXPIRED = "La propuesta ya venció."
    const val CREATE_FAILED = "No se pudo crear."
    const val SUPERSEDED = "La propuesta cambió en otro lado. Genera de nuevo."

    /** A create row's word (`apply_schedule`'s statuses). */
    fun status(status: String): String = when (status) {
        "created" -> "Creado"
        "already" -> "Ya estaba"
        "deleted" -> "Se borró después"
        "modified" -> "Se cambió después"
        "refused" -> "No se creó"
        "pending" -> "Pendiente"
        "blocked" -> "Bloqueado"
        "not_planned" -> "No se planeó"
        else -> "Sin confirmar"
    }

    /** The solve's refusal headline, by code and detail (D5). */
    fun solve(r: MonthRefusal): String {
        val detail = r.detail ?: ""
        return when {
            r.code == "solve_refused" -> SOLVE_REFUSED
            r.code == "solve_failed" -> SOLVE_FAILED
            r.code == "invalid_request" && detail == "no_columns" -> NO_COLUMNS
            r.code == "invalid_request" -> SOLVE_INVALID
            r.code == "integrity_conflict" && detail == "engine_not_v3" -> ENGINE
            r.code == "forbidden" -> FORBIDDEN
            else -> if (r.retry == true) SOLVE_RETRYABLE else SOLVE_INVALID
        }
    }

    /** The create's refusal line, by code and detail (D5). */
    fun apply(r: MonthRefusal): String {
        val c = r.code
        val d = r.detail ?: ""
        return when {
            c == "record_unknown" || c == "read_failed" || (c == "integrity_conflict" && d == "sources") -> RETRY_SAFE
            c == "outcome_unknown" -> UNKNOWN
            c == "stale_revision" && d == "rules_changed" -> RULES_CHANGED
            c == "integrity_conflict" && d == "target_lost" -> TARGET_LOST
            c == "integrity_conflict" && (d == "past" || d == "ceiling" || d == "outside_horizon") -> HORIZON_GONE
            c == "invalid_request" && d == "seat_clash" -> SEAT_CLASH
            c == "record_refused" && d == "month_has_services" -> MONTH_HAS_SERVICES
            c == "record_refused" && (d == "member_unknown" || d == "member_not_worship" || d == "tipo_mismatch") -> TEAM_CHANGED
            c == "record_refused" -> RECORD_REFUSED
            c == "not_found" -> EXPIRED
            c == "stale_revision" && d == "superseded" -> SUPERSEDED
            else -> CREATE_FAILED
        }
    }

    // The screen's own words (Views/MonthPlanViews.swift).
    const val TITLE = "Generar mes"
    const val ENTRY_SUBTITLE = "Planear con el solver y crear borradores"
    const val ENTRY_PENDING = "Creación sin terminar · continuar"
    const val EYEBROW = "ADMIN"
    const val HEADER = "GENERAR MES"
    const val SUBTITLE_FORM = "El mismo solver que «Generar mes» en la web. Los servicios se crean como borradores: nadie recibe aviso hasta que los publiques."
    const val SEE_RULES = "Ver reglas"
    const val CONFIRM_TITLE = "¿Crear los borradores?"
    const val CREATE = "Crear"
    const val CANCEL = "Cancelar"
    const val GENERATE = "Generar"
    const val GENERATE_AGAIN = "Generar de nuevo"
    const val CONTINUE = "Continuar"
    const val SEE_DRAFTS = "Ver borradores"
    const val CHANGE_DATES = "Cambiar fechas"
    const val TRY_AGAIN = "Intentar de nuevo"
    const val GENERATING = "Generando…"
    const val WAIT = "Puede tardar hasta un minuto"
    const val LONG_WAIT = "Está tardando más de lo normal"
    const val GENERATING_A11Y = "Generando el mes"
    const val CREATING = "Creando borradores…"
    const val CONFIRMING = "Confirmando…"
    const val MONTH = "Mes"
    const val ONE_MONTH = "1 mes"
    const val TWO_MONTHS = "2 meses"
    const val TAP_TO_REMOVE = "Toca una fecha para quitarla del plan."
    const val SPECIALS = "Especiales"
    const val ADD_SPECIAL = "Agregar especial"
    const val COUNTS = "Cuenta para equidad"
    const val DOES_NOT_COUNT = "No cuenta para equidad"
    const val CHIP_STORED = "Guardado"
    const val CHIP_IN = "En el plan"
    const val CHIP_OUT = "Fuera"
    const val SPECIAL_TITLE = "Especial"
    const val SPECIAL_DATE = "Fecha"
    const val SPECIAL_NAME_HINT = "Nombre (p. ej. Bautizos)"
    const val SPECIAL_ADD = "Agregar"
    const val NOT_PLANNED_TITLE = "No se planearon"
    const val UNAVAILABLE_TITLE = "No disponibles"
    const val FAIRNESS_TITLE = "Equidad"
    const val DETAILS_TITLE = "Detalles del solver"
    const val NOT_CREATED = "No se creará"
    const val OPEN_SEAT = "Sin cubrir"

    fun subtitlePlan(months: List<String>): String =
        "Propuesta del solver para ${joinNames(months)}. Los servicios ya guardados se respetan tal cual."

    fun weekendsTitle(label: String): String = "Fines de semana · $label"
    fun countLine(n: Int): String = if (n == 1) "1 servicio por planear" else "$n servicios por planear"
    fun createLabel(n: Int): String = if (n == 1) "Crear 1 borrador" else "Crear $n borradores"
    fun removeSpecial(name: String): String = "Quitar $name"
    fun editService(label: String): String = "Editar $label"

    /** «Enero», «enero y febrero»: the web's list of names (two at most here). */
    fun joinNames(names: List<String>): String = when (names.size) {
        0 -> ""
        1 -> names[0]
        else -> names.dropLast(1).joinToString(", ") + " y " + names.last()
    }
}

// MARK: The protocol (D5)

/**
 * The plan's state and every transition an answer causes (D5, A-M2 D6). Pure: no network, no clock. Mutable like the
 * iPhone's struct; [copy] gives the snapshot a screen observes.
 */
class MonthPlanState private constructor(private var s: Fields) {
    /** A solve's settled failure: the headline, the browser's reasons, and whether to offer a retry. */
    data class SolveProblem(val line: String, val reasons: List<String> = emptyList(), val retry: Boolean = true)

    /** Where a create stands once an answer settled it; null while one is on its way. */
    sealed interface CreateEnd {
        /** Every planned service exists. */
        data object Done : CreateEnd
        /** More to create: «Continuar» sends the same proposal again (safe). */
        data class Again(val line: String) : CreateEnd
        /** Over: «Generar de nuevo» plans around what was created. */
        data class Regenerate(val line: String) : CreateEnd
        /**
         * A forced seat's names changed since the save (A-M2 D5): «Crear de todos modos» continues this create with the
         * server's list, after the admin read it.
         */
        data class WaiversChanged(val list: List<MonthWaiver>) : CreateEnd
    }

    /**
     * The version the admin's edits made (A-M2 D6): it replaces the solve's handle, cards and waivers; the solve's panels
     * and «Sin cubrir» baseline stay.
     */
    data class Edited(
        val handle: String,
        val expiresAt: String?,
        /** In the solve's order (A10), so cards never move after a save. */
        val services: List<PlannedService>,
        val waivers: List<MonthWaiver>,
        val revision: Int,
        val checked: Boolean,
    )

    /**
     * A save whose answer never came (D6): the same body is the only way to settle it, so it is kept, «Crear» waits for
     * it, and «Editar» is hidden until it settles.
     */
    data class UnsettledEdit(val handle: String, val service: String, val body: String)

    data class Create(
        val handle: String,
        val total: Int,
        /** Sent on every call of this create (D5); empty for a version with none. */
        val waivers: List<MonthWaiver> = emptyList(),
        val rows: List<AppliedService> = emptyList(),
        val inFlight: Boolean = false,
        /** Calls in a row without the admin (D5: at most 3, then «Continuar»). */
        val automatic: Int = 0,
        val end: CreateEnd? = null,
    ) {
        val createdCount: Int get() = rows.count { it.status == "created" || it.status == "already" }
    }

    /** A solve to send: its number and its body. */
    data class SolveTicket(val ticket: Int, val request: MonthPlanRequest)

    private data class Fields(
        val form: MonthPlanForm,
        val solveNumber: Int = 0,
        val solving: Boolean = false,
        val plan: MonthPlanAnswer? = null,
        val problem: SolveProblem? = null,
        val create: Create? = null,
        val edited: Edited? = null,
        val unsettledEdit: UnsettledEdit? = null,
        val confirmingEdit: Boolean = false,
        val ended: String? = null,
        val editLine: String? = null,
    )

    constructor(current: String) : this(Fields(form = MonthPlanForm(current)))

    var form: MonthPlanForm
        get() = s.form
        set(value) {
            s = s.copy(form = value)
        }

    /** The solve counter: only the newest answer lands. */
    val solveNumber: Int get() = s.solveNumber
    val solving: Boolean get() = s.solving
    val plan: MonthPlanAnswer? get() = s.plan
    val problem: SolveProblem? get() = s.problem
    val create: Create? get() = s.create
    val edited: Edited? get() = s.edited
    val unsettledEdit: UnsettledEdit? get() = s.unsettledEdit
    /** «Confirmar cambio» is on its way. */
    val confirmingEdit: Boolean get() = s.confirmingEdit
    /** The version is over (edited elsewhere, started, expired, at its limit): only a new solve. */
    val ended: String? get() = s.ended
    /** Why «Confirmar cambio» did not save, under the cards. */
    val editLine: String? get() = s.editLine

    /** Kept while an answer may still change the drafts: the proposal to send again. */
    val pending: String?
        get() {
            val create = s.create ?: return null
            return when (create.end) {
                null, is CreateEnd.Again, is CreateEnd.WaiversChanged -> create.handle
                CreateEnd.Done, is CreateEnd.Regenerate -> null
            }
        }

    /**
     * The form and a new solve wait only for a call on its way. After a create that may continue, starting over is still
     * safe: a new solve plans around whatever the earlier calls created, and a late create of the old proposal makes the
     * new one refuse before writing (phase 3).
     */
    val canEdit: Boolean get() = !s.solving && s.create?.inFlight != true && !s.confirmingEdit

    // The version on screen (A-M2)

    /** The proposal the cards are: the edited version's, else the solve's stored one. */
    val proposalHandle: String?
        get() {
            val plan = s.plan?.takeIf { it.outcome == "stored" } ?: return null
            return s.edited?.handle ?: plan.proposal
        }

    /** The cards: the edited version's services, else the solve's. */
    val services: List<PlannedService> get() = s.edited?.services ?: s.plan?.services.orEmpty()

    /** The services «Crear N borradores» creates. */
    val creatable: List<PlannedService> get() = services.filter { it.planned }

    /** The handle «Crear» sends, only when there is something to create. */
    val currentHandle: String? get() = if (creatable.isEmpty()) null else proposalHandle

    val waivers: List<MonthWaiver> get() = s.edited?.waivers.orEmpty()

    /** «Sin cubrir» of a card: the solve's, or for an edited version, the solve's baseline moved by the edits (D6). */
    fun unfilled(service: PlannedService): List<String> {
        val plan = s.plan ?: return emptyList()
        val id = service.draftId
        val solved = if (s.edited != null && id != null) plan.services.firstOrNull { it.draftId == id } else null
        solved ?: return plan.unfilled(service)
        return PlannedRoles.openSeats(solved, plan.unfilled(solved), service)
    }

    /**
     * «Editar» on the cards: a stored version, no create started (a stopped one keeps the handle it sent), no unsettled
     * save (a check over it would answer «superseded»), nothing on its way.
     */
    val canEditProposal: Boolean
        get() = !s.solving && s.create == null && s.unsettledEdit == null && !s.confirmingEdit && s.ended == null && currentHandle != null

    fun canEdit(service: PlannedService): Boolean = canEditProposal && service.planned && service.draftId != null

    /** The create confirmation: the count, and every forced seat the version carries (D6). */
    val createConfirmation: String
        get() {
            val base = MonthPlanCopy.confirm(creatable.size)
            if (waivers.isEmpty()) return base
            return (listOf(base, "", ProposalEditCopy.CREATE_FORCED) + waivers.map { it.line }).joinToString("\n")
        }

    // The solve

    /** Starts a solve; null when one may not start (one on its way, or a create still owed). */
    fun beginSolve(): SolveTicket? {
        if (!canEdit) return null
        s = s.copy(solveNumber = s.solveNumber + 1, solving = true, problem = null)
        return SolveTicket(s.solveNumber, s.form.request)
    }

    fun solveLanded(outcome: MonthSolveOutcome, ticket: Int) {
        if (ticket != s.solveNumber) return
        s = s.copy(solving = false)
        when (outcome) {
            is MonthSolveOutcome.Plan -> {
                s = s.copy(plan = outcome.answer, create = null, problem = null)
                dropEdited()
            }
            is MonthSolveOutcome.Refused -> {
                val r = outcome.refusal
                s = s.copy(
                    problem = when (r.code) {
                        "solve_refused" -> SolveProblem(MonthPlanCopy.SOLVE_REFUSED, r.reasons.orEmpty(), true)
                        "solve_failed" -> SolveProblem(MonthPlanCopy.SOLVE_FAILED, r.reasons.orEmpty(), r.retry == true)
                        else -> SolveProblem(MonthPlanCopy.solve(r), retry = r.retry == true)
                    },
                )
            }
            MonthSolveOutcome.Invalid -> s = s.copy(problem = SolveProblem(MonthPlanCopy.SOLVE_INVALID, retry = false))
            MonthSolveOutcome.Forbidden -> s = s.copy(problem = SolveProblem(MonthPlanCopy.FORBIDDEN, retry = false))
            MonthSolveOutcome.Failed -> s = s.copy(problem = SolveProblem(MonthPlanCopy.SOLVE_NETWORK, retry = true))
        }
        // A failed «Generar de nuevo» after a create keeps that create on screen: its rows, its «Continuar» and the
        // proposal a safe repeat needs (review 2026-12-04). Only a new plan replaces them.
        if (outcome !is MonthSolveOutcome.Plan && s.create == null) {
            s = s.copy(plan = null)
            // A8: with no plan left, the edited version goes too (the server copy expires unused).
            dropEdited()
        }
    }

    /** A new solve, «Cambiar fechas» or «Listo»: the edited version and an unsettled save go with the plan (D6). */
    private fun dropEdited() {
        s = s.copy(edited = null, unsettledEdit = null, confirmingEdit = false, ended = null, editLine = null)
    }

    /** «Cambiar fechas»: back to the form with the same choices. */
    fun backToForm() {
        if (!canEdit) return
        s = s.copy(plan = null, problem = null, create = null)
        dropEdited()
    }

    // The edits (A-M2 D6)

    /**
     * A save landed. Applied only when it was sent for the version on screen, so a late answer never grafts an old
     * lineage onto a newer solve's cards. True when it landed.
     */
    fun proposalEdited(answer: ProposalEdited, sentFor: String): Boolean {
        val plan = s.plan ?: return false
        if (s.create != null || s.ended != null || sentFor != proposalHandle) return false
        val order = HashMap<String, Int>()
        plan.services.forEachIndexed { i, service -> service.draftId?.let { order.putIfAbsent(it, i) } }
        // Stable: services the solve does not name keep the save's order after the rest.
        val services = answer.services.sortedBy { service -> service.draftId?.let { order[it] } ?: Int.MAX_VALUE }
        s = s.copy(
            edited = Edited(answer.proposal, answer.expiresAt, services, answer.waivers, answer.revision, answer.checked),
            unsettledEdit = s.unsettledEdit?.takeIf { it.handle != sentFor },
            editLine = null,
        )
        return true
    }

    /** The sheet closed over a save whose answer never came: the body stays for «Confirmar cambio». */
    fun keepUnsettled(handle: String, service: String, body: String) {
        if (s.plan == null || s.create != null || s.ended != null || handle != proposalHandle) return
        s = s.copy(unsettledEdit = UnsettledEdit(handle, service, body), editLine = null)
    }

    /** A check or a save said the version is over: the line, and only «Generar de nuevo» after it. */
    fun editEnded(line: String, handle: String) {
        if (s.plan == null || s.create != null || handle != proposalHandle) return
        s = s.copy(ended = line, unsettledEdit = null)
    }

    /** «Confirmar cambio»: the unsettled body again, never another. */
    fun beginConfirmEdit(): UnsettledEdit? {
        val kept = s.unsettledEdit
        if (s.solving || s.confirmingEdit || s.create != null || kept == null || kept.handle != proposalHandle) return null
        s = s.copy(confirmingEdit = true, editLine = null)
        return kept
    }

    fun confirmEditLanded(outcome: MonthProposalSaveOutcome, sent: UnsettledEdit) {
        if (!s.confirmingEdit) return
        s = s.copy(confirmingEdit = false)
        if (s.unsettledEdit != sent) return
        when (outcome) {
            is MonthProposalSaveOutcome.Saved -> if (!proposalEdited(outcome.answer, sent.handle)) s = s.copy(unsettledEdit = null)
            MonthProposalSaveOutcome.Unknown, MonthProposalSaveOutcome.Retry -> Unit
            is MonthProposalSaveOutcome.Gone -> s = s.copy(unsettledEdit = null, ended = outcome.line)
            // The first attempt may still have landed (a resend can be refused before the editor finds it), so «Crear»
            // on this base is never offered again: only a new solve (A11).
            MonthProposalSaveOutcome.Recheck, is MonthProposalSaveOutcome.Refused ->
                s = s.copy(unsettledEdit = null, ended = ProposalEditCopy.UNSETTLED_REFUSED)
            MonthProposalSaveOutcome.Forbidden -> s = s.copy(unsettledEdit = null, editLine = MonthPlanCopy.FORBIDDEN)
        }
    }

    // The create

    /** Starts the create of the plan on screen; null when there is nothing to create. */
    fun beginCreate(): String? {
        val handle = currentHandle
        if (s.solving || s.create != null || s.unsettledEdit != null || s.confirmingEdit || s.ended != null || handle == null) return null
        s = s.copy(create = Create(handle, creatable.size, waivers, inFlight = true, automatic = 1))
        return handle
    }

    /** «Continuar»: the same proposal again, by the admin's tap. */
    fun continueCreate(): String? {
        // Never during a re-solve: its plan would replace a create on its way (review round 3).
        val c = s.create
        if (s.solving || c == null || c.inFlight || c.end !is CreateEnd.Again) return null
        s = s.copy(create = c.copy(inFlight = true, automatic = 1, end = null))
        return c.handle
    }

    /** Settles one answer. Returns the proposal to send again at once (the automatic continue), or null. */
    fun createLanded(outcome: MonthApplyOutcome): String? {
        var c = s.create?.takeIf { it.inFlight } ?: return null
        c = c.copy(inFlight = false)
        when (outcome) {
            is MonthApplyOutcome.Answer -> {
                val a = outcome.answer
                c = c.copy(rows = a.services)
                if (a.complete) {
                    c = c.copy(end = CreateEnd.Done)
                } else if (a.next == "apply_schedule" && a.retry == true) {
                    if (c.automatic < MAX_AUTOMATIC) {
                        c = c.copy(automatic = c.automatic + 1, inFlight = true)
                        s = s.copy(create = c)
                        return c.handle
                    }
                    c = c.copy(end = CreateEnd.Again(MonthPlanCopy.CONTINUE_NEEDED))
                } else {
                    c = c.copy(end = CreateEnd.Regenerate(MonthPlanCopy.PARTIAL))
                }
            }
            is MonthApplyOutcome.Refused -> {
                val r = outcome.refusal
                val expected = r.expectedWaivers
                c = if (r.code == "invalid_request" && r.detail == "waivers" && !expected.isNullOrEmpty()) {
                    // A rename since the save (D5): never `Regenerate`; the admin reads the new list.
                    c.copy(end = CreateEnd.WaiversChanged(expected))
                } else {
                    when {
                        r.code == "record_unknown" || r.code == "read_failed" || r.code == "outcome_unknown" ->
                            c.copy(end = CreateEnd.Again(MonthPlanCopy.apply(r)))
                        r.code == "integrity_conflict" && r.detail == "sources" -> c.copy(end = CreateEnd.Again(MonthPlanCopy.apply(r)))
                        else -> c.copy(end = CreateEnd.Regenerate(MonthPlanCopy.apply(r)))
                    }
                }
            }
            MonthApplyOutcome.Invalid -> c = c.copy(end = CreateEnd.Regenerate(MonthPlanCopy.CREATE_FAILED))
            MonthApplyOutcome.Forbidden -> c = c.copy(end = CreateEnd.Regenerate(MonthPlanCopy.FORBIDDEN))
            MonthApplyOutcome.Unknown -> c = c.copy(end = CreateEnd.Again(MonthPlanCopy.UNKNOWN))
        }
        s = s.copy(create = c)
        return null
    }

    /** «Crear de todos modos» after `WaiversChanged`: the same proposal with the server's list. */
    fun acceptWaivers(): String? {
        val c = s.create
        val end = c?.end
        if (s.solving || c == null || c.inFlight || end !is CreateEnd.WaiversChanged) return null
        s = s.copy(create = c.copy(waivers = end.list, inFlight = true, automatic = 1, end = null))
        return c.handle
    }

    /**
     * «Generar de nuevo»: the same form, a new solve (also the way out of a create that kept failing). The earlier plan
     * and create stay until the new plan lands ([solveLanded]).
     */
    fun regenerate(): SolveTicket? = if (canEdit) beginSolve() else null

    /** After «Listo», a new month can start: the form for the next plan. */
    fun finish() {
        if (s.create?.end != CreateEnd.Done) return
        s = s.copy(create = null, plan = null, problem = null)
        dropEdited()
    }

    fun copy(): MonthPlanState = MonthPlanState(s)

    override fun equals(other: Any?): Boolean = other is MonthPlanState && other.s == s

    override fun hashCode(): Int = s.hashCode()

    companion object {
        const val MAX_AUTOMATIC = 3
    }
}

// MARK: The screen's pure pieces (Views/MonthPlanViews.swift)

object MonthPlanScreen {
    /** The header's line under «GENERAR MES». */
    fun subtitle(state: MonthPlanState): String {
        if (state.plan == null) return MonthPlanCopy.SUBTITLE_FORM
        return MonthPlanCopy.subtitlePlan(state.form.horizon.map { MonthCalendar.label(it, state.form.current) })
    }

    /** The Admin row's second line: a create that is on its way or may continue says so. */
    fun entrySubtitle(pending: Boolean): String = if (pending) MonthPlanCopy.ENTRY_PENDING else MonthPlanCopy.ENTRY_SUBTITLE

    /** A weekend chip's word. */
    fun chip(included: Boolean, stored: Boolean): String = when {
        stored -> MonthPlanCopy.CHIP_STORED
        included -> MonthPlanCopy.CHIP_IN
        else -> MonthPlanCopy.CHIP_OUT
    }

    /** The month's weekend dates, for its block of chips. */
    fun weekends(form: MonthPlanForm, month: String): List<String> = form.weekendDates.filter { it.startsWith(month) }

    /** «Cuenta para equidad» / «No cuenta para equidad» under a special. */
    fun specialLine(special: MonthPlanSpecial): String = if (special.countsForFairness) MonthPlanCopy.COUNTS else MonthPlanCopy.DOES_NOT_COUNT

    /** The dates the skeleton shows while a solve runs. */
    fun solvingDates(form: MonthPlanForm): List<String> = form.weekendDates.filter(form::isIncluded).take(6)

    /** The solve's outcome over «Crear». */
    fun outcomeLine(plan: MonthPlanAnswer): String? = when (plan.outcome) {
        "stored" -> if (plan.handle == null) MonthPlanCopy.NOTHING_TO_CREATE else null
        "nothing_to_create" -> MonthPlanCopy.NOTHING_TO_CREATE
        else -> MonthPlanCopy.STORE_FAILED
    }

    /** The lines over «Crear»: the solve's outcome, then what the edits left to say (A-M2 D6). */
    fun barLines(state: MonthPlanState, plan: MonthPlanAnswer): List<String> {
        state.ended?.let { return listOf(it) }
        val lines = mutableListOf<String>()
        outcomeLine(plan)?.let(lines::add)
        if (state.unsettledEdit != null) lines.add(ProposalEditCopy.UNSETTLED)
        state.editLine?.let(lines::add)
        state.edited?.let { edited ->
            if (!edited.checked) lines.add(ProposalEditCopy.UNCHECKED)
            ProposalEditCopy.remaining(edited.revision)?.let(lines::add)
        }
        return lines
    }

    /** What the bottom bar holds, by state. */
    sealed interface Bar {
        data object Solving : Bar
        /** The form: its count line and «Generar». */
        data class Form(val countLine: String, val canGenerate: Boolean) : Bar
        data object Creating : Bar
        /** «Listo: N borradores creados.» and «Ver borradores». */
        data class Done(val line: String) : Bar
        /** «Generar de nuevo» and «Continuar». */
        data class Again(val line: String) : Bar
        /** «Ver borradores» and «Generar de nuevo». */
        data class Regenerate(val line: String) : Bar
        /** «Generar de nuevo» and «Crear de todos modos». */
        data object WaiversChanged : Bar
        /** «Cambiar fechas» and, when there is one, the primary action. */
        data class Plan(val lines: List<String>, val primary: Primary?) : Bar
    }

    sealed interface Primary {
        /** «Generar de nuevo» (a new solve: the version ended, or the proposal could not be stored). */
        data object Generate : Primary
        /** «Confirmando…». */
        data object Confirming : Primary
        /** «Confirmar cambio»: never «Crear» over a save that may have landed (A-M2 D6). */
        data object ConfirmEdit : Primary
        data class Create(val label: String) : Primary
    }

    fun bar(state: MonthPlanState): Bar {
        if (state.solving) return Bar.Solving
        val plan = state.plan ?: return Bar.Form(MonthPlanCopy.countLine(state.form.serviceCount), state.form.serviceCount > 0)
        val create = state.create
        if (create != null) {
            if (create.inFlight) return Bar.Creating
            return when (val end = create.end) {
                MonthPlanState.CreateEnd.Done -> Bar.Done(MonthPlanCopy.done(create.createdCount))
                is MonthPlanState.CreateEnd.Again -> Bar.Again(end.line)
                is MonthPlanState.CreateEnd.Regenerate -> Bar.Regenerate(end.line)
                is MonthPlanState.CreateEnd.WaiversChanged -> Bar.WaiversChanged
                null -> Bar.Creating
            }
        }
        val primary = when {
            state.ended != null -> Primary.Generate
            state.confirmingEdit -> Primary.Confirming
            state.unsettledEdit != null -> Primary.ConfirmEdit
            state.currentHandle != null -> Primary.Create(MonthPlanCopy.createLabel(state.creatable.size))
            plan.outcome == "store_failed" -> Primary.Generate
            else -> null
        }
        return Bar.Plan(barLines(state, plan), primary)
    }

    /** «Crear de todos modos»'s message: the server's list of forced seats. */
    fun waiversMessage(state: MonthPlanState): String {
        val end = state.create?.end as? MonthPlanState.CreateEnd.WaiversChanged ?: return ""
        return (listOf(ProposalEditCopy.WAIVERS_CHANGED) + end.list.map { it.line }).joinToString("\n")
    }

    /** The plan's cards grouped by month, sorted by date and then label. */
    fun groups(services: List<PlannedService>): List<Pair<String, List<PlannedService>>> {
        val sorted = services.sortedWith(compareBy<PlannedService> { it.date }.thenBy { it.service })
        val out = mutableListOf<Pair<String, MutableList<PlannedService>>>()
        for (service in sorted) {
            val month = service.date.take(7)
            if (out.lastOrNull()?.first == month) out.last().second.add(service) else out.add(month to mutableListOf(service))
        }
        return out
    }

    /** The booth's seats across the plan, so an empty one is shown under Cabina. */
    fun fohLabels(state: MonthPlanState): Set<String> = state.services.flatMap { s -> s.foh.map { it.seat } }.toSet()

    /** A card's create row, once a create answered. */
    fun row(state: MonthPlanState, service: PlannedService): AppliedService? =
        state.create?.rows?.firstOrNull { it.date == service.date && it.service == service.service }

    /** «3 personas · 1 lugar sin cubrir». */
    fun countLine(service: PlannedService, unfilled: List<String>): String {
        val n = service.people.toSet().size
        val people = if (n == 1) "1 persona" else "$n personas"
        val empty = unfilled.size
        if (empty == 0) return people
        return people + if (empty == 1) " · 1 lugar sin cubrir" else " · $empty lugares sin cubrir"
    }

    /** A create row's colour. */
    enum class Tone { Positive, Negative, Warning }

    fun statusTone(status: String): Tone = when (status) {
        "created", "already" -> Tone.Positive
        "refused", "blocked", "deleted" -> Tone.Negative
        else -> Tone.Warning
    }

    /** What a card shows at its right. */
    sealed interface CardStatus {
        data object Edit : CardStatus
        data object NotCreated : CardStatus
        data class Row(val word: String, val tone: Tone) : CardStatus
        data object Creating : CardStatus
    }

    fun cardStatus(state: MonthPlanState, service: PlannedService): CardStatus? {
        if (state.canEdit(service)) return CardStatus.Edit
        if (!service.planned) return CardStatus.NotCreated
        row(state, service)?.let { return CardStatus.Row(MonthPlanCopy.status(it.status), statusTone(it.status)) }
        if (state.create?.inFlight == true) return CardStatus.Creating
        return null
    }

    /** «Antes de tus cambios» under the solve's panels once the version was edited (A-M2 D6). */
    fun before(state: MonthPlanState): String? = if (state.edited == null) null else ProposalEditCopy.BEFORE_EDITS

    fun notPlannedLines(plan: MonthPlanAnswer): List<String> =
        plan.leftOut.map { "${it.service}: ${it.reasons.joinToString(" ")}" } +
            plan.refusedSpecials.map { "${it.name} (${ServiceDay.longLabel(it.date)}): ${it.reason}" }

    fun unavailableLines(plan: MonthPlanAnswer): List<String> = plan.unavailability.map {
        val leaf = ServiceDay.leaf(it.date)
        "${it.name} · ${it.service} ${leaf.second} ${leaf.third}"
    }

    fun fairnessLines(person: MonthPlanAnswer.Fairness): String =
        person.tabs.joinToString("\n") { "${it.tab} ${it.enEstePlan} en este plan · queda ${it.queda}" }

    fun detailLines(plan: MonthPlanAnswer): List<String> = (listOf(plan.runLine) + plan.stages + plan.notices).filter { it.isNotEmpty() }

    /** «0:23», «1:05»: how long a solve has been running. Real time, never a percentage nobody knows. */
    fun elapsed(since: Long, now: Long): String {
        val seconds = maxOf(0, now - since) / 1000
        return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
    }

    /** Under it: what to expect, and after a minute that this one is slow. */
    fun waitLine(since: Long, now: Long): String = if (now - since < 60_000) MonthPlanCopy.WAIT else MonthPlanCopy.LONG_WAIT

    /**
     * How visible the seat row [index] of [count] is once a plan lands, from the sequence's [progress] (0 to 1): each
     * row starts after the one before it, all within the same whole, however long the month.
     */
    fun fill(index: Int, count: Int, progress: Float): Float {
        if (count <= 0) return 1f
        val start = (1f - FILL_ROW) * index / count
        return ((progress - start) / FILL_ROW).coerceIn(0f, 1f)
    }

    /** The part of the sequence one row takes to appear. */
    private const val FILL_ROW = 0.35f

    /** One planned row, read aloud. */
    fun accessibility(row: PlannedRoles.Row): String {
        val parts = row.people.toMutableList()
        if (row.open > 0) parts.add(if (row.open == 1) "un lugar sin cubrir" else "${row.open} lugares sin cubrir")
        return "${row.label}: " + parts.joinToString(", ")
    }
}

/**
 * Photos by name across the services the app holds, only where a name has exactly one photo (`TeamEditContext`'s
 * rule): never a wrong face.
 */
object MonthPlanPhotos {
    fun from(services: List<AppService>): Map<String, String> {
        val seen = LinkedHashMap<String, MutableSet<String>>()
        for (person in services.flatMap { it.people }) seen.getOrPut(person.name) { mutableSetOf() }.add(person.photo ?: "")
        return seen.mapNotNull { (name, photos) -> photos.singleOrNull()?.takeIf { it.isNotEmpty() }?.let { name to it } }.toMap()
    }
}


// MARK: The controller (the iPhone's AppModel `monthPlan` and its calls)

/**
 * «Generar mes» and its proposal's edits (A-M1, A-M2): kept by the app, not the screen, so leaving and coming back shows
 * a create on its way or one that may continue (spec D5), and the Admin tab's row says «Creación sin terminar»
 * ([State.pending], for `AdminOptionsCopy.attention(generatePending = …)`).
 */
class MonthPlanController(
    private val calls: Calls,
    /** The phone's clock, for how long a solve has been running. */
    private val now: () -> Long = System::currentTimeMillis,
    /** The current CDMX month (`YYYY-MM`): the server's last `today`, else the phone's clock read in CDMX. */
    private val currentMonth: () -> String,
) {
    class Calls(
        /** One solve (10–50 s; the phone waits 75 s). A lost answer is `Failed`. */
        val solve: suspend (body: String) -> MonthSolveOutcome,
        /** One create call. A lost answer is `Unknown`; never resent by itself. */
        val apply: suspend (body: String) -> MonthApplyOutcome,
        /** «Confirmar cambio»: the unsettled proposal save again. A lost answer is `Unknown`. */
        val proposalSave: suspend (body: String) -> MonthProposalSaveOutcome,
        /** After a create settled: the drafts read again, with the toast when every draft exists. */
        val changed: suspend (toast: AppToast?) -> Unit,
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController, drafts: DraftServicesStore): Calls = Calls(
                solve = { body -> adminGuarded(app, MonthSolveOutcome.Failed) { api.solveMonth(body) } },
                apply = { body -> adminGuarded(app, MonthApplyOutcome.Unknown) { api.applyMonth(body) } },
                proposalSave = { body -> adminGuarded(app, MonthProposalSaveOutcome.Unknown) { api.proposalEditSave(body) } },
                changed = { toast -> if (toast != null) drafts.edited(toast) else drafts.publicationChanged() },
            )
        }
    }

    data class State(
        /** null until the screen first opens. */
        val plan: MonthPlanState? = null,
        /** When the solve on its way started (kept here, so leaving the page and coming back does not restart the count). */
        val solvingSince: Long? = null,
        /** «Cambio guardado en la propuesta» for a moment; the screen clears it. */
        val toast: AppToast? = null,
        /** Bumped when every draft was created: the success haptic. */
        val done: Int = 0,
    ) {
        /** A create on its way or one that may continue: the Admin row says «Creación sin terminar». */
        val pending: Boolean get() = plan?.pending != null
    }

    private var plan: MonthPlanState? = null
    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private fun publish(update: (State) -> State = { it }) {
        _state.value = update(_state.value).copy(plan = plan?.copy())
    }

    /** The plan, started on first use (or when the month it was made in has passed). */
    fun open() {
        val current = currentMonth()
        val existing = plan
        if (existing != null && (existing.form.current == current || existing.pending != null || !existing.canEdit)) return
        plan = MonthPlanState(current)
        publish()
    }

    /** «Planear enero»: its form on that month. A plan already solved or being created is left as it is. */
    fun openOn(month: String) {
        open()
        if (plan?.let { it.plan == null && it.create == null && it.canEdit } == true) chooseMonth(month)
    }

    // The form

    private fun form(change: (MonthPlanForm) -> MonthPlanForm) {
        val p = plan ?: return
        p.form = change(p.form)
        publish()
    }

    fun chooseMonth(month: String) = form { it.choose(month) }
    fun chooseLength(length: Int) = form { it.chooseLength(length) }
    fun toggle(date: String) = form { it.toggle(date) }
    fun addSpecial(special: MonthPlanSpecial) = form { it.add(special) }
    fun removeSpecial(id: String) = form { it.remove(id) }

    // The solve

    /** «Generar» (and «Intentar de nuevo»). */
    suspend fun generate() {
        val started = plan?.beginSolve() ?: return
        solve(started)
    }

    /** «Generar de nuevo» after a create: the same form, a new solve. */
    suspend fun regenerate() {
        val started = plan?.regenerate() ?: return
        solve(started)
    }

    private suspend fun solve(started: MonthPlanState.SolveTicket) {
        val since = now()
        publish { it.copy(solvingSince = since) }
        val outcome = calls.solve(started.request.encoded())
        plan?.solveLanded(outcome, started.ticket)
        publish { if (plan?.solving == true) it else it.copy(solvingSince = null) }
    }

    /** «Cambiar fechas». */
    fun backToForm() {
        plan?.backToForm()
        publish()
    }

    /** «Listo» / «Ver borradores»: a new month can start. */
    fun finish() {
        plan?.finish()
        publish()
    }

    // The create

    /** «Crear N borradores», after its confirmation. */
    suspend fun create() {
        val handle = plan?.beginCreate() ?: return
        apply(handle)
    }

    /** «Continuar»: the same proposal again. */
    suspend fun continueCreate() {
        val handle = plan?.continueCreate() ?: return
        apply(handle)
    }

    /** «Crear de todos modos» after the forced seats' names changed (A-M2 D5). */
    suspend fun acceptWaivers() {
        val handle = plan?.acceptWaivers() ?: return
        apply(handle)
    }

    /** One call, then the automatic continue (at most three in a row, D5). The drafts read again once it settles. */
    private suspend fun apply(first: String) {
        var handle: String? = first
        while (handle != null) {
            publish()
            // Every call of the version carries its waivers (A-M2 D5).
            val outcome = calls.apply(MonthApplyBody(handle, plan?.create?.waivers.orEmpty()).encoded())
            handle = plan?.createLanded(outcome)
        }
        val create = plan?.create
        val done = create?.end == MonthPlanState.CreateEnd.Done
        publish { if (done) it.copy(done = it.done + 1) else it }
        calls.changed(if (done) AppToast.good(MonthPlanCopy.done(create?.createdCount ?: 0)) else null)
    }

    // The proposal's edits (A-M2)

    /** «Editar» on a card: the sheet's target, or null when the card may not be edited now. */
    fun editTarget(service: PlannedService): TeamEditTarget.Proposal? {
        val p = plan ?: return null
        val handle = p.currentHandle
        val id = service.draftId
        if (!p.canEdit(service) || handle == null || id == null) return null
        return TeamEditTarget.Proposal(handle, id)
    }

    /** A sheet's save answered for [handle]: a landed version replaces the cards at once (only if still the plan's, D6). */
    fun proposalSaved(outcome: MonthProposalSaveOutcome, handle: String) {
        if (outcome is MonthProposalSaveOutcome.Saved && plan?.proposalEdited(outcome.answer, handle) == true) {
            publish { it.copy(toast = AppToast.good(ProposalEditCopy.SAVED)) }
        }
    }

    /** The sheet said the version is over: the plan shows the line and «Generar de nuevo». */
    fun proposalEnded(line: String, handle: String) {
        plan?.editEnded(line, handle)
        publish()
    }

    /** The sheet closed over a save whose answer never came: the plan keeps the body. */
    fun keepUnsettled(handle: String, service: String, body: String) {
        plan?.keepUnsettled(handle, service, body)
        publish()
    }

    /** «Confirmar cambio»: the unsettled body again. */
    suspend fun confirmUnsettledEdit() {
        val sent = plan?.beginConfirmEdit() ?: return
        val before = plan?.edited
        publish()
        val outcome = calls.proposalSave(sent.body)
        plan?.confirmEditLanded(outcome, sent)
        val now = plan?.edited
        publish { if (outcome is MonthProposalSaveOutcome.Saved && now != null && now != before) it.copy(toast = AppToast.good(ProposalEditCopy.SAVED)) else it }
    }

    fun clearToast() {
        _state.value = _state.value.copy(toast = null)
    }
}
