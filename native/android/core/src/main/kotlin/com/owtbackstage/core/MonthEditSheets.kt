package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

// «Editar mes»'s second level without the drawing (the iPhone's Views/MonthEditSheets.swift and MonthEditViews.swift):
// the sheets that run their own calls («Nuevo servicio», «Intercambiar», «Limpiar mes», «Equidad», «Mover a otro mes»),
// the header sheet's rules, and the words and lists every screen of the month reads.

// MARK: «Editar fecha y datos» (UX §4, D4b)

/** The header sheet's fields, and what «Listo» does with them. */
data class MonthHeaderForm(
    val date: String,
    val name: String,
    val time: String,
    val counts: Boolean,
    /** What the sheet opened on: only a field the admin changes here goes into the step. */
    val shownName: String,
    val shownTime: String,
    val shownCounts: Boolean,
) {
    sealed interface Done {
        /** A date in another month leaves the draft: its own check and save (D4l). */
        data class MoveMonth(val date: String) : Done
        /** It cannot go now: the line goes under the month and the sheet closes. */
        data class Info(val line: String) : Done
        data class Header(val header: MonthHeader) : Done
    }

    /** «Listo» is on: a special needs its name, and a time only as `HH:mm`. */
    fun valid(service: MonthBoard.Service): Boolean {
        if (service.kind == MonthServiceKind.Special) {
            if (name.trim().isEmpty()) return false
            if (time.isNotEmpty() && !MonthEditViews.isTime(time)) return false
        }
        return true
    }

    fun done(service: MonthBoard.Service, state: MonthEditState, month: String): Done {
        // A date in another month leaves the draft: its own check and save (D4l), only with no steps.
        if (date.take(7) != month.take(7)) {
            if (!state.canWriteNow) return Done.Info(MonthEditCopy.finishFirst(state.steps.size, "moverlo a otro mes"))
            return Done.MoveMonth(date)
        }
        // The service's header step so far is the base; this sheet changes only what the admin touched.
        val kept = state.header(service.service)
        var header = kept ?: MonthHeader(service.service)
        val draftDate = kept?.date ?: service.storedDate
        if (date != draftDate) state.dateBlocker(service.service, service.label)?.let { return Done.Info(it) }
        header = header.copy(date = if (date != service.storedDate) date else null)
        // A re-shown move keeps the findings the admin already confirmed for it; another date asks again.
        if (header.date == null || header.date != kept?.date) header = header.copy(confirms = emptyList())
        if (service.kind == MonthServiceKind.Special) {
            val trimmed = name.trim()
            if (trimmed != shownName) header = header.copy(name = trimmed)
            if (time != shownTime) header = header.copy(time = time)
        }
        if (counts != shownCounts) header = header.copy(countsForFairness = counts)
        return Done.Header(header)
    }

    companion object {
        /** The sheet's fields as the board (the draft replayed) shows the service. */
        fun of(service: MonthBoard.Service): MonthHeaderForm {
            val name = service.name ?: ""
            val time = service.time ?: ""
            return MonthHeaderForm(service.date, name, time, service.countsForFairness, name, time, service.countsForFairness)
        }

        /**
         * The days this service may move to (D4b): today to the end of +3; a weekend service only to its own weekday, a
         * special to any day. Taken days of this month are left out. The stored date is always offered.
         */
        fun choices(service: MonthBoard.Service, board: MonthBoard?, months: List<String>, today: String): List<String> {
            val taken = board?.services.orEmpty()
                .filter { it.service != service.service && it.kind == service.kind && service.kind != MonthServiceKind.Special }
                .map { it.date }.toSet()
            val days = months.flatMap(MonthCalendar::days).filter { day ->
                if (day < today || day in taken) return@filter false
                when (service.kind) {
                    MonthServiceKind.Sunday -> MonthCalendar.weekday(day) == 0
                    MonthServiceKind.Saturday -> MonthCalendar.weekday(day) == 6
                    MonthServiceKind.Special -> true
                }
            }
            return if (service.storedDate in days) days else listOf(service.storedDate) + days
        }

        /** The month under a day of another month («ene»); blank for this month's. */
        fun monthTag(day: String, month: String, today: String): String =
            if (day.take(7) == month) " " else MonthCalendar.label(day.take(7), today.take(7)).take(3).lowercase()

        fun dateLine(service: MonthBoard.Service, date: String): String =
            "La fecha cambia del ${ServiceDay.longLabel(service.storedDate)} al ${ServiceDay.longLabel(date)}."

        const val TITLE = "Fecha y datos"
        const val DATE = "Fecha"
        const val DATE_LOCKED = "Algo depende de esta fecha (otro documento la nombra): no se puede cambiar desde aquí."
        const val NO_NOTICE = "Su equipo no recibe aviso del cambio de fecha."
        const val NAME_AND_TIME = "Nombre y hora"
        const val NAME = "Nombre"
        const val TIME = "Hora (HH:mm)"
        const val WORSHIP_NIGHT = "Es una Noche de alabanza: eso se decide al crearlo y no cambia."
        const val COUNTS = "Cuenta para equidad"
        const val COUNTS_DETAIL = "Entra al saldo de quien sirva ese día"
        const val DONE = "Listo"
        const val FOOTER = "Entra a tus cambios; se guarda con «Guardar»."

        /** «Es una Noche de alabanza…» under a special's name. */
        fun isWorshipNight(service: MonthBoard.Service): Boolean =
            service.type == "special_role" && service.label.lowercase().contains("noche de alabanza")
    }
}

// MARK: «Nuevo servicio» (D7)

/** The «Nuevo servicio» sheet: the form, one create at a time, and «Crear de nuevo» with the same body. */
class MonthCreateSheet(private val controller: MonthEditController) {
    data class State(
        val form: MonthCreateForm = MonthCreateForm(),
        val sending: Boolean = false,
        /** The body of an attempt whose answer was lost: «Crear de nuevo» sends it again. */
        val unsettled: String? = null,
        val line: String? = null,
    ) {
        /** Nothing changes, and the sheet does not swipe away, while the answer may still be «created». */
        val locked: Boolean get() = unsettled != null
        val dismissible: Boolean get() = !sending && unsettled == null
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /** The month's days from today that fit the type. */
    val days: List<String>
        get() {
            val type = _state.value.form.type
            return MonthCalendar.days(controller.month).filter { day ->
                if (day < controller.today) return@filter false
                when (type) {
                    MonthCreateType.Sunday -> MonthCalendar.weekday(day) == 0
                    MonthCreateType.Saturday -> MonthCalendar.weekday(day) == 6
                    MonthCreateType.Special -> true
                }
            }
        }

    /** Why «Crear servicio» is off (shown once a date is chosen); null when the form can go. */
    val problem: String?
        get() {
            val form = _state.value.form
            return form.problem(controller.today)
                ?: if (form.type == MonthCreateType.Special && form.time.isNotEmpty() && !MonthEditViews.isTime(form.time)) "Escribe la hora como 18:30." else null
        }

    private fun edit(change: (MonthCreateForm) -> MonthCreateForm) {
        if (_state.value.locked) return
        _state.value = _state.value.copy(form = change(_state.value.form))
    }

    fun setType(type: MonthCreateType) {
        edit { it.copy(type = type, countsForFairness = type.countsByDefault) }
        val date = _state.value.form.date
        if (date.isNotEmpty() && date !in days) edit { it.copy(date = "") }
    }

    fun setDate(date: String) = edit { it.copy(date = date) }
    fun setName(name: String) = edit { it.copy(name = name) }
    fun setTime(time: String) = edit { it.copy(time = time) }
    fun setWorshipNight(on: Boolean) = edit { it.copy(worshipNight = on) }
    fun setCounts(on: Boolean) = edit { it.copy(countsForFairness = on) }

    /** «Crear servicio». */
    suspend fun create() {
        if (problem != null || _state.value.sending || _state.value.unsettled != null) return
        send(MonthEditBodies.create(_state.value.form))
    }

    /** «Crear de nuevo»: the same body. */
    suspend fun createAgain() {
        val body = _state.value.unsettled ?: return
        if (_state.value.sending) return
        send(body)
    }

    /** «Cerrar» over an unknown answer: the month reads again, which shows whether it was created. */
    suspend fun closeAndReload() {
        controller.close { controller.reopen() }
    }

    private suspend fun send(body: String) {
        _state.value = _state.value.copy(sending = true, line = null)
        val outcome = controller.calls.create(body)
        val form = _state.value.form
        _state.value = _state.value.copy(sending = false)
        when (outcome) {
            is MonthCreateOutcome.Created -> {
                _state.value = _state.value.copy(unsettled = null)
                controller.close {
                    controller.written(if (outcome.already) AppToast.info("Ese servicio ya estaba creado") else AppToast.good("Servicio creado"), outcome.service)
                }
            }
            MonthCreateOutcome.Unknown -> _state.value = _state.value.copy(unsettled = body, line = MonthEditCopy.CREATE_UNKNOWN)
            is MonthCreateOutcome.Refused ->
                _state.value = _state.value.copy(unsettled = null, line = MonthEditCopy.createRefusal(outcome.code, outcome.detail, form.type.title))
            MonthCreateOutcome.Invalid ->
                _state.value = _state.value.copy(unsettled = null, line = if (form.date < controller.today) MonthEditCopy.CREATE_PAST else "No se pudo crear el servicio.")
            MonthCreateOutcome.Forbidden -> _state.value = _state.value.copy(unsettled = null, line = MonthEditCopy.FORBIDDEN)
        }
    }

    companion object {
        const val TITLE = "Nuevo servicio"
        const val WORSHIP_NIGHT = "Noche de alabanza"
        const val WORSHIP_NIGHT_DETAIL = "Se decide al crearlo y no cambia después"
        const val DATE = "Fecha"
        const val NAME = "Nombre"
        const val TIME = "Hora (HH:mm), opcional"
        const val COUNTS = "Cuenta para equidad"
        const val COUNTS_DETAIL = "Entra al saldo de quien sirva ese día"
        const val DRAFT_NOTE = "Se crea vacío y como borrador: nadie recibe aviso hasta que lo publiques."
        const val CREATING = "Creando…"
        const val CREATE_AGAIN = "Crear de nuevo"
        const val CREATE = "Crear servicio"
        const val CLOSE = "Cerrar"
    }
}

// MARK: «Intercambiar» (D7)

/** The «Intercambiar» sheet: what moves, two services, the preview, and one swap that is never resent. */
class MonthSwapSheet(private val controller: MonthEditController, first: String?) {
    data class State(
        val kind: MonthSwapKind = MonthSwapKind.Team,
        val a: String? = null,
        val b: String? = null,
        val sending: Boolean = false,
        val line: String? = null,
        /** After a lost answer or a refusal: only «Volver a cargar» (never a resend, D7). */
        val settled: Boolean = false,
    ) {
        val dismissible: Boolean get() = !sending && !settled
    }

    /** One side of «Así quedaría»: the service and who it gets. */
    data class Side(val label: String, val line: String)

    data class Preview(val sides: List<Side>, val notices: List<String>)

    private val _state = MutableStateFlow(State(a = first))
    val state: StateFlow<State> = _state.asStateFlow()

    /** The services that may swap: editable and not past. */
    val services: List<MonthBoard.Service>
        get() = controller.state.value.edit.board?.services.orEmpty().filter { it.editable && !it.past(controller.today) }

    private fun pick(id: String?) = id?.let { want -> services.firstOrNull { it.service == want } }
    val first: MonthBoard.Service? get() = pick(_state.value.a)
    val second: MonthBoard.Service? get() = pick(_state.value.b)

    /** Why these two may not swap this way (said before the server does). */
    val blocked: String?
        get() {
            val sa = first ?: return null
            val sb = second ?: return null
            return _state.value.kind.refusal(sa.kind, sb.kind)
        }

    val canSwap: Boolean get() = first != null && second != null && blocked == null && !_state.value.settled && !_state.value.sending

    fun setKind(kind: MonthSwapKind) {
        if (_state.value.settled) return
        _state.value = _state.value.copy(kind = kind)
    }

    fun chosen(id: String): Boolean = id == _state.value.a || id == _state.value.b

    /** A service row is tappable unless two others are chosen (or the sheet settled). */
    fun enabled(id: String): Boolean = !_state.value.settled && (chosen(id) || _state.value.a == null || _state.value.b == null)

    fun toggle(id: String) {
        val st = _state.value
        if (st.settled) return
        _state.value = when {
            st.a == id -> st.copy(a = null)
            st.b == id -> st.copy(b = null)
            st.a == null -> st.copy(a = id)
            st.b == null -> st.copy(b = id)
            else -> st
        }.copy(line = null)
    }

    /** Who moves: the people in the rows this swap moves. */
    fun team(service: MonthBoard.Service): List<MonthBoard.Member> {
        val kind = _state.value.kind
        return service.seats.filter { kind.moves(it.row) }.flatMap { it.members }.distinctBy { it.token }
    }

    /** A service row's second line. */
    fun teamLine(service: MonthBoard.Service): String = team(service).takeIf { it.isNotEmpty() }?.joinToString(", ") { it.name } ?: "Nadie"

    /** «Así quedaría»: each side with who it gets, and who is told on a published one. */
    val preview: Preview?
        get() {
            val sa = first ?: return null
            val sb = second ?: return null
            if (blocked != null) return null
            val ta = team(sa)
            val tb = team(sb)
            val both = ta.map { it.token }.toSet().intersect(tb.map { it.token }.toSet())
            val kind = _state.value.kind
            fun side(service: MonthBoard.Service, gets: List<MonthBoard.Member>) = Side(
                service.label.capitalizedFirst(),
                if (gets.isEmpty()) "queda sin nadie en ${kind.title.lowercase()}"
                else gets.joinToString(", ") { if (it.token in both) "${it.name} (no cambia)" else it.name },
            )
            val notices = listOf(sa, sb).filter { it.published }.mapNotNull { service ->
                val names = (if (service.service == sa.service) ta + tb else tb + ta).filter { it.token !in both }.map { it.name }.distinct()
                if (names.isEmpty()) null
                else "${service.label.capitalizedFirst()} está publicado: ${MonthEditCopy.joined(names)} reciben el aviso del cambio."
            }
            return Preview(listOf(side(sa, tb), side(sb, ta)), notices)
        }

    suspend fun swap() {
        val sa = first ?: return
        val sb = second ?: return
        val ra = sa.rev ?: return
        val rb = sb.rev ?: return
        if (!canSwap) return
        val body = MonthEditBodies.swap(controller.month, _state.value.kind, sa.service to ra, sb.service to rb)
        _state.value = _state.value.copy(sending = true, line = null)
        val outcome = controller.calls.swap(body)
        _state.value = _state.value.copy(sending = false)
        when (outcome) {
            MonthSwapOutcome.Done -> controller.close { controller.written(AppToast.good("Intercambiado")) }
            MonthSwapOutcome.Unknown -> _state.value = _state.value.copy(settled = true, line = MonthEditCopy.SWAP_UNKNOWN)
            is MonthSwapOutcome.Refused -> {
                val label = outcome.service?.let { id -> listOf(sa, sb).firstOrNull { it.service == id }?.label?.capitalizedFirst() }
                _state.value = _state.value.copy(settled = outcome.code == "stale_revision", line = MonthEditCopy.swapRefusal(outcome.code, outcome.detail, label))
            }
            MonthSwapOutcome.Invalid ->
                _state.value = _state.value.copy(settled = true, line = "Esos servicios ya no se pueden intercambiar (uno pasó o cambió de mes).")
            MonthSwapOutcome.Forbidden -> _state.value = _state.value.copy(line = MonthEditCopy.FORBIDDEN)
        }
    }

    /** «Volver a cargar» after an answer that may have written (the board's revisions are old). */
    suspend fun reload() {
        controller.close { controller.reopen() }
    }

    companion object {
        const val TITLE = "Intercambiar"
        const val TWO_SERVICES = "Dos servicios"
        const val PREVIEW = "Así quedaría"
        const val SWAPPING = "Intercambiando…"
        const val RELOAD = "Volver a cargar"
        const val SWAP = "Intercambiar"
        const val FOOTER = "Se escribe al momento. Las reglas se revisan después: el mes te muestra lo que rompa."
    }
}

// MARK: «Limpiar mes…» (D7)

/** «Limpiar mes»: the check of what would go, the hold to delete, one «Borrar de nuevo», then only a fresh check. */
class MonthDeletesSheet(private val controller: MonthEditController) {
    data class State(
        val includePublished: Boolean = false,
        val check: MonthDeletesCheck? = null,
        val raw: String? = null,
        val loading: Boolean = false,
        val sending: Boolean = false,
        val line: String? = null,
        /** The body of an attempt to repeat; one «Borrar de nuevo», then only a fresh check (the card's rule). */
        val unsettled: String? = null,
        val repeats: Int = 0,
        /** A delete was sent and did not finish cleanly: the month must be read again on the way out. */
        val touched: Boolean = false,
    ) {
        val dismissible: Boolean get() = !sending && !touched
    }

    /** The sheet's one action under the list. */
    sealed interface Action {
        data object Sending : Action
        data object DeleteAgain : Action
        data object CheckAgain : Action
        /** [label] is for a finger, which holds. TalkBack, a switch or a keyboard cannot: for them it is [plain], and it asks. */
        data class Hold(val label: String, val plain: String, val body: String) : Action
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    val action: Action?
        get() {
            val st = _state.value
            val check = st.check ?: return null
            val n = check.deletes.size
            return when {
                st.sending -> Action.Sending
                st.unsettled != null && st.repeats == 0 -> Action.DeleteAgain
                st.unsettled != null -> Action.CheckAgain
                n > 0 -> MonthEditBodies.delete(controller.month, st.raw ?: return null)?.let { Action.Hold(holdLabel(n), deleteLabel(n), it) }
                else -> null
            }
        }

    /** «Incluir los publicados»: a new check of the month's set. */
    suspend fun setIncludePublished(on: Boolean) {
        if (_state.value.sending || _state.value.unsettled != null || on == _state.value.includePublished) return
        _state.value = _state.value.copy(includePublished = on)
        runCheck()
    }

    suspend fun runCheck() {
        _state.value = _state.value.copy(loading = true, unsettled = null, repeats = 0)
        val outcome = controller.calls.deletesCheck(MonthEditBodies.deletesCheck(controller.month, _state.value.includePublished))
        _state.value = when (outcome) {
            is MonthDeletesCheckOutcome.Listed -> _state.value.copy(loading = false, check = outcome.check, raw = outcome.raw)
            is MonthDeletesCheckOutcome.Refused, MonthDeletesCheckOutcome.Failed ->
                _state.value.copy(loading = false, check = null, raw = null, line = "No se pudo revisar el mes. Intenta de nuevo.")
            MonthDeletesCheckOutcome.Forbidden -> _state.value.copy(loading = false, check = null, line = MonthEditCopy.FORBIDDEN)
        }
    }

    /** The hold finished: the check's list, untouched. */
    suspend fun delete() {
        val hold = action as? Action.Hold ?: return
        send(hold.body)
    }

    /** «Borrar de nuevo»: the same body, once. */
    suspend fun deleteAgain() {
        val body = _state.value.unsettled ?: return
        if (_state.value.repeats != 0 || _state.value.sending) return
        _state.value = _state.value.copy(repeats = _state.value.repeats + 1)
        send(body)
    }

    /** «Volver al mes» after a delete that did not finish cleanly. */
    suspend fun backToMonth() {
        controller.close { controller.written(null) }
    }

    private suspend fun send(body: String) {
        _state.value = _state.value.copy(sending = true, line = null)
        val outcome = controller.calls.delete(body)
        _state.value = _state.value.copy(sending = false, touched = _state.value.touched || outcome !is MonthDeleteOutcome.Done)
        when (outcome) {
            is MonthDeleteOutcome.Done ->
                controller.close { controller.written(AppToast.good(if (outcome.count == 1) "Se borró 1 servicio" else "Se borraron ${outcome.count} servicios")) }
            MonthDeleteOutcome.RepeatSame -> _state.value = _state.value.copy(unsettled = body, line = MonthEditCopy.DELETE_UNKNOWN)
            is MonthDeleteOutcome.Recheck -> {
                runCheck()
                _state.value = _state.value.copy(line = outcome.line)
            }
            is MonthDeleteOutcome.Refused -> {
                _state.value = _state.value.copy(line = "No se pudo borrar. Revisa de nuevo.")
                runCheck()
            }
            MonthDeleteOutcome.Forbidden -> _state.value = _state.value.copy(line = MonthEditCopy.FORBIDDEN)
        }
    }

    fun title(): String = "Limpiar ${controller.monthLabel(controller.month)}"

    companion object {
        const val INCLUDE_PUBLISHED = "Incluir los publicados"
        const val PUBLISHED_ON = "Su equipo recibe el correo «ya no participas»."
        const val PUBLISHED_OFF = "Solo se borran los borradores."
        const val KEPT = "No se borran"
        const val NEVER_PAST = "Los servicios que ya pasaron nunca se borran. No se puede deshacer."
        const val DELETING = "Borrando…"
        const val DELETE_AGAIN = "Borrar de nuevo"
        const val CHECK_AGAIN = "Revisar de nuevo"
        const val TRY_AGAIN = "Intentar de nuevo"
        const val BACK = "Volver al mes"

        fun headline(n: Int): String = if (n == 0) "No hay nada que borrar." else "Se ${if (n == 1) "borra 1 servicio" else "borran $n servicios"}:"
        fun overflow(n: Int): String = "Y $n más. Borra estos primero y vuelve a abrir «Limpiar mes»."
        fun publishedSkipped(n: Int): String = "$n ${if (n == 1) "publicado se queda" else "publicados se quedan"}."
        fun kept(kept: MonthDeletesCheck.Kept): String = "${kept.label}: ${kept.reason}"
        fun holdLabel(n: Int): String = "Mantén para borrar ${services(n)}"
        fun deleteLabel(n: Int): String = "Borrar ${services(n)}"
        private fun services(n: Int) = "$n ${if (n == 1) "servicio" else "servicios"}"
        const val ASK_HINT = "Pide confirmar"
        const val FOR_GOOD = "No se puede deshacer."
    }
}

// MARK: «Equidad» and «Registrar elegibilidad» (D11)

/** The «Equidad» sheet: the month's ledger, and «Registrar elegibilidad» exactly when the web offers it. */
class MonthFairnessSheet(private val controller: MonthEditController) {
    data class State(
        val load: MonthFairnessOutcome? = null,
        val tab: String = "DL",
        val registering: Boolean = false,
        val line: String? = null,
        val lines: List<String> = emptyList(),
    ) {
        val fairness: MonthFairness? get() = (load as? MonthFairnessOutcome.Loaded)?.fairness

        /** The tab on screen: the chosen one, else the first. */
        val current: MonthFairness.Tab? get() = fairness?.let { f -> f.tabs.firstOrNull { it.tab == tab } ?: f.tabs.firstOrNull() }

        /** The longest bar's balance (at least 1). */
        val top: Int get() = current?.let { t -> maxOf(1, (t.rows + t.out).maxOfOrNull { kotlin.math.abs(it.balance) } ?: 1) } ?: 1

        /** «Registrado ✓» reads as good news; any other line as a warning. */
        val lineIsGood: Boolean get() = line?.startsWith("Registrado") == true
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private val monthWord: String get() = controller.monthLabel(controller.month).lowercase()

    fun selectTab(tab: String) {
        _state.value = _state.value.copy(tab = tab)
    }

    suspend fun read() {
        val load = controller.calls.fairness(controller.month)
        _state.value = _state.value.copy(load = load)
    }

    /** «Registrar elegibilidad» is tappable only with an empty draft (D7). */
    val canRegister: Boolean get() = controller.state.value.edit.canWriteNow

    /** Why it is not, under the button. */
    val registerWait: String?
        get() {
            val edit = controller.state.value.edit
            return if (!edit.canWriteNow && edit.steps.isNotEmpty()) MonthEditCopy.finishFirst(edit.steps.size, "registrar") else null
        }

    val title: String get() = "Equidad · ${controller.monthLabel(controller.month)}"
    val confirmTitle: String get() = "¿Registrar la elegibilidad de $monthWord?"
    val registerButton: String get() = "Registrar elegibilidad de $monthWord"

    /** The line over the button: missing, or registered and replaceable. */
    val registerLead: String?
        get() {
            val f = _state.value.fairness ?: return null
            if (!f.offersRegister) return null
            return if (f.record == null) "Falta registrar la elegibilidad de $monthWord" else "Elegibilidad registrada; puedes reemplazarla"
        }

    /** The confirmation's message. */
    val confirmation: String
        get() {
            val f = _state.value.fairness ?: return ""
            val parts = mutableListOf(MonthEditCopy.REGISTER_BODY, MonthEditCopy.REGISTER_SAVED_RULES)
            f.record?.let { parts.add(MonthEditCopy.registerReplace(it.recordedAt)) }
            if (f.storedServices > 0) parts.add(MonthEditCopy.REGISTER_FROZEN)
            if (f.environment == "preview" || f.environment == "development") parts.add(MonthEditCopy.REGISTER_DEV)
            return parts.joinToString("\n\n")
        }

    /** «2025-11 a 2026-10 · chip · chip». */
    val spanLine: String?
        get() {
            val f = _state.value.fairness ?: return null
            if (f.span.isEmpty() && f.chips.isEmpty()) return null
            return (listOf(f.span) + f.chips).filter { it.isNotEmpty() }.joinToString(" · ")
        }

    suspend fun register() {
        val f = _state.value.fairness ?: return
        if (!canRegister || _state.value.registering) return
        val body = MonthEditBodies.register(controller.month, f.record?.rev)
        _state.value = _state.value.copy(registering = true, line = null, lines = emptyList())
        val outcome = controller.calls.register(body)
        _state.value = when (outcome) {
            MonthRegisterOutcome.Done -> _state.value.copy(registering = false, line = "Registrado ✓")
            is MonthRegisterOutcome.Eligibility -> _state.value.copy(registering = false, lines = outcome.lines)
            is MonthRegisterOutcome.Refused -> _state.value.copy(registering = false, line = MonthEditCopy.registerRefusal(outcome.code, outcome.detail))
            MonthRegisterOutcome.Unknown -> _state.value.copy(registering = false, line = MonthEditCopy.REGISTER_UNKNOWN)
            MonthRegisterOutcome.Invalid -> _state.value.copy(registering = false, line = "No se pudo registrar.")
            MonthRegisterOutcome.Forbidden -> _state.value.copy(registering = false, line = MonthEditCopy.FORBIDDEN)
        }
        // Never retried on the refused revision (WR-15): the sheet reads the record again first.
        read()
        // The month's check judges fairness against the record: read the month again under the sheet.
        if (outcome == MonthRegisterOutcome.Done || outcome == MonthRegisterOutcome.Unknown) controller.reopen()
    }

    companion object {
        const val EYEBROW = "Según lo guardado"
        const val READ_FAILED = "No se pudo leer la equidad."
        const val TRY_AGAIN = "Intentar de nuevo"
        const val REGISTERING = "Registrando…"
        const val REGISTER = "Registrar"
        const val CANCEL = "Cancelar"
        const val OUT = "Fuera de la fila"

        /** «Le tocaba 2.5 · tuvo 3 · motivo». */
        fun rowLine(row: MonthFairness.Row): String =
            "Le tocaba ${row.leTocaba} · tuvo ${row.tuvo}" + if (row.motivo.isEmpty()) "" else " · ${row.motivo}"
    }
}

// MARK: To another month (D4l)

/**
 * A service's date in another month: its own check and save at the destination month's door, with the service as
 * `incoming`, the forcing question if the move breaks a rule there, and D6's answers. The source month re-opens from
 * stored after it.
 */
class MonthMoveSheet(private val controller: MonthEditController, val service: String, val date: String) {
    data class State(val dest: MonthEditState? = null) {
        val dismissible: Boolean get() = dest?.saving != true && dest?.pending == null
    }

    /** What the sheet offers under the lines. */
    sealed interface Action {
        data object SaveAgain : Action
        data object TryAgain : Action
        data object FinishSaving : Action
        data object Back : Action
        data class Move(val enabled: Boolean) : Action
    }

    private var dest: MonthEditState? = null
    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private fun publish() {
        _state.value = State(dest?.copy())
    }

    private val label: String get() = controller.label(service)

    val title: String get() = "Mover a ${MonthCalendar.label(date.take(7), controller.today.take(7)).lowercase()}"
    val lead: String get() = "${label.capitalizedFirst()} pasa al ${ServiceDay.longLabel(date)}."

    val action: Action?
        get() {
            val d = dest ?: return null
            return when (d.saveResult) {
                MonthEditState.SaveResult.Unknown -> Action.SaveAgain
                MonthEditState.SaveResult.Retry -> Action.TryAgain
                is MonthEditState.SaveResult.Unfinished -> Action.FinishSaving
                null -> if (d.ask == null && !d.checking) Action.Move(d.canSave) else null
                else -> Action.Back
            }
        }

    /** The sheet opened: the move checked at the destination month. */
    suspend fun start() {
        if (dest != null) return
        dest = MonthEditState(date.take(7), controller.today, incoming = service)
        check(listOf(MonthStep(MonthStep.Kind.Date, listOf(MonthEdit.Header(MonthHeader(service, date = date))))))
    }

    private suspend fun check(steps: List<MonthStep>) {
        var list = steps
        while (true) {
            val d = dest ?: return
            val ticket = d.begin(list)
            publish()
            ticket ?: return
            val outcome = controller.calls.check(MonthEditBodies.check(d.month, ticket.steps.flatMap { it.edits }, incoming = service))
            val again = d.land(ticket, outcome)
            publish()
            if (again.isNullOrEmpty()) return
            list = again
        }
    }

    /** «Mover de todos modos» (or «No mover», which closes the sheet). */
    suspend fun answer(yes: Boolean) {
        if (!yes) return controller.close()
        val next = dest?.answerAsk(true) ?: return
        check(next)
    }

    suspend fun save() {
        val body = dest?.beginSave() ?: return
        send(body)
    }

    suspend fun resend() {
        val body = dest?.resendSave() ?: return
        send(body)
    }

    private suspend fun send(body: String) {
        publish()
        val outcome = controller.calls.save(body)
        val d = dest ?: return
        d.settle(outcome)
        publish()
        if (d.saveResult is MonthEditState.SaveResult.Done) {
            val month = MonthCalendar.label(date.take(7), controller.today.take(7))
            finish(AppToast.good("${label.capitalizedFirst()} pasó al ${ServiceDay.longLabel(date)}. Míralo en ${month.lowercase()}."))
        }
    }

    /** The source month re-opens from stored: it shows whether the service left. */
    suspend fun finish(toast: AppToast? = null) {
        controller.close { controller.written(toast) }
    }

    companion object {
        const val MOVING = "Moviendo…"
        const val REVISING = "Revisando…"
        const val BREAKS = "Con la fecha nueva rompe reglas con quien ya sirve ahí:"
        const val MOVE_ANYWAY = "Mover de todos modos"
        const val DONT_MOVE = "No mover"
        const val NO_NOTICE = "Su equipo no recibe aviso del cambio de fecha."
        const val SAVE_AGAIN = "Guardar de nuevo"
        const val DISCARD = "Descartar y volver a cargar"
        const val TRY_AGAIN = "Intentar de nuevo"
        const val FINISH_SAVING = "Terminar de guardar"
        const val BACK = "Volver al mes"
        const val MOVE = "Mover"
        const val CANCEL = "Cancelar"

        fun finding(f: MonthCheckAnswer.Unconfirmed): String = "⚠ " + listOfNotNull(f.where, f.sentence).joinToString(": ")
    }
}

// MARK: The month's words and lists (Views/MonthEditViews.swift, MonthEditSheets.swift)

/** «Servicios · Lugares · Personas». */
enum class MonthLens(val title: String) { Servicios("Servicios"), Lugares("Lugares"), Personas("Personas") }

/** What a tap on another month in the header does. */
sealed interface MonthTap {
    /** The same month, or a save in the way: nothing. */
    data object Stay : MonthTap
    data class Open(val month: String) : MonthTap
    /** A draft would be lost: «¿Descartar…?» first. */
    data class Ask(val month: String) : MonthTap
}

/** «Servicios»'s filter chips. */
enum class MonthServicesFilter { All, Uncovered, Changed }

/** «Personas»'s groups and orders. */
enum class MonthPeopleGroup { Voces, Banda }
enum class MonthPeopleSort(val title: String) { Most("Más carga"), Least("Menos carga"), Name("A–Z") }

object MonthEditViews {
    private val timePattern = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")

    /** `HH:mm`. */
    fun isTime(text: String): Boolean = timePattern.matches(text)

    /** A tap on [chosen] in the month strip. */
    fun monthTap(state: MonthEditController.State, chosen: String): MonthTap = when {
        chosen == state.month -> MonthTap.Stay
        state.edit.pending != null || state.edit.saving -> MonthTap.Stay
        state.edit.steps.isEmpty() -> MonthTap.Open(chosen)
        else -> MonthTap.Ask(chosen)
    }

    /** A person's name by token, from the board or the participation. */
    fun name(state: MonthEditState, token: String): String =
        state.board?.services?.flatMap { s -> s.seats.flatMap { it.members } }?.firstOrNull { it.token == token }?.name
            ?: state.answer?.participation?.people?.firstOrNull { it.token == token }?.name ?: ""

    fun highlighting(name: String): String = "Resaltando a $name"
    fun loading(monthLabel: String): String = "Cargando ${monthLabel.lowercase()}"
    fun empty(monthLabel: String): String = "$monthLabel no tiene servicios guardados."
    const val EMPTY_HINT = "Para planear el mes completo, usa «Generar mes» en Admin."
    const val NEW_SERVICE = "Nuevo servicio"
    const val TRY_AGAIN = "Intentar de nuevo"
    const val DISCARD = "Descartar"
    const val KEEP_EDITING = "Seguir editando"
    const val BACK = "Admin"
    fun stayIn(monthLabel: String): String = "Seguir en ${monthLabel.lowercase()}"

    // The banner (D6's table)

    /** A save that went through says so in the toast; the banner stays quiet. */
    fun bannerShows(result: MonthEditState.SaveResult): Boolean = result !is MonthEditState.SaveResult.Done

    /** A partial or unfinished save's per-service lines. */
    fun bannerLines(result: MonthEditState.SaveResult): List<String> = when (result) {
        is MonthEditState.SaveResult.Partial -> result.lines
        is MonthEditState.SaveResult.Unfinished -> result.lines
        else -> emptyList()
    }

    /** What the banner lets the admin do next. */
    enum class BannerAction(val title: String) {
        SaveAgain("Guardar de nuevo"),
        DiscardPending("Descartar y volver a cargar"),
        TryAgain("Intentar de nuevo"),
        FinishSaving("Terminar de guardar"),
        CheckAgain("Revisar de nuevo"),
        Discard("Descartar y volver a cargar"),
    }

    fun bannerActions(result: MonthEditState.SaveResult): List<BannerAction> = when (result) {
        MonthEditState.SaveResult.Unknown -> listOf(BannerAction.SaveAgain, BannerAction.DiscardPending)
        MonthEditState.SaveResult.Retry -> listOf(BannerAction.TryAgain)
        is MonthEditState.SaveResult.Unfinished -> listOf(BannerAction.FinishSaving)
        is MonthEditState.SaveResult.Stale -> listOf(BannerAction.CheckAgain, BannerAction.Discard)
        is MonthEditState.SaveResult.Refused -> listOf(BannerAction.CheckAgain)
        else -> emptyList()
    }

    // Lens «Servicios»

    fun past(services: List<MonthBoard.Service>, today: String) = services.filter { it.past(today) }
    fun upcoming(services: List<MonthBoard.Service>, today: String) = services.filter { !it.past(today) }

    /** The «Sin cubrir» queue: every empty place of an editable upcoming service. */
    fun uncovered(services: List<MonthBoard.Service>, today: String): List<Pair<MonthBoard.Service, MonthBoard.Seat>> =
        upcoming(services, today).filter { it.editable }.flatMap { service -> service.seats.filter { it.missing > 0 }.map { service to it } }

    fun uncoveredCount(services: List<MonthBoard.Service>, today: String): Int = uncovered(services, today).sumOf { it.second.missing }

    /** «Reglas · N»: the open seat findings and the month's rules. */
    fun ruleCount(state: MonthEditState): Int =
        state.answer?.seatFindings.orEmpty().count { !it.waived } + (state.answer?.monthCheck?.rules?.size ?: 0)

    fun totalChip(n: Int): String = "$n ${if (n == 1) "servicio" else "servicios"}"
    fun uncoveredChip(n: Int): String = "Sin cubrir · $n"
    fun rulesChip(n: Int): String = "Reglas · $n"
    fun changedChip(n: Int): String = "Con cambios · $n"
    const val UNCOVERED_TITLE = "Lugares sin cubrir"
    const val ALL_COVERED = "Todo cubierto."
    fun pastFold(n: Int): String = "Ya pasaron · $n · solo lectura"
    fun uncoveredLine(service: MonthBoard.Service, seat: MonthBoard.Seat): String =
        "${service.label.capitalizedFirst()} · ${seat.members.size} de ${seat.target ?: 0}"
    const val ADD = "Añadir"

    /** The services the list shows for a filter. */
    fun listed(state: MonthEditState, today: String, filter: MonthServicesFilter): List<MonthBoard.Service> {
        val upcoming = upcoming(state.shown?.board?.services.orEmpty(), today)
        return if (filter == MonthServicesFilter.Changed) upcoming.filter { state.changedServices[it.service] != null } else upcoming
    }

    /** A card's notes: its seat findings, and «No cuenta para equidad». */
    fun findings(service: MonthBoard.Service, state: MonthEditState): List<String> {
        val out = state.answer?.seatFindings.orEmpty().filter { it.service == service.service }.map { finding ->
            val names = finding.members.mapNotNull { token -> service.seats.flatMap { it.members }.firstOrNull { it.token == token }?.name }
            val who = if (names.isEmpty()) "" else MonthEditCopy.joined(names) + ": "
            (if (finding.waived) "Regla anulada — " else "⚠ ") + who + finding.sentence
        }.toMutableList()
        if (!service.countsForFairness) out.add("No cuenta para equidad")
        return out
    }

    /** A service's title: a special's name, else its kind. */
    fun title(service: MonthBoard.Service): String {
        service.name?.takeIf { it.isNotEmpty() }?.let { return it }
        return when (service.kind) {
            MonthServiceKind.Sunday -> "Domingo"
            MonthServiceKind.Saturday -> "Sábado"
            MonthServiceKind.Special -> "Especial"
        }
    }

    fun publication(service: MonthBoard.Service): String = if (service.published) "Publicado" else "Borrador"
    fun changesPill(n: Int): String = "$n ${if (n == 1) "cambio" else "cambios"}"
    const val MOVED_PILL = "Cambia de fecha"
    const val REVISING = "Revisando…"

    /** A card dims while someone else is highlighted. */
    fun dims(service: MonthBoard.Service, highlight: String?): Boolean =
        highlight != null && service.seats.none { seat -> seat.members.any { it.token == highlight } }

    fun revising(service: MonthBoard.Service, revising: Set<MonthCell>): Boolean = revising.any { it.service == service.service }

    /** A card's first thing wrong: the empty places, then a rule. */
    fun problem(service: MonthBoard.Service, findings: List<String>, today: String): String? {
        val empty = service.seats.filter { it.missing > 0 }
        val parts = mutableListOf<String>()
        if (empty.isNotEmpty() && !service.past(today)) {
            val n = empty.sumOf { it.missing }
            parts.add("$n ${if (n == 1) "lugar sin cubrir" else "lugares sin cubrir"} · " + empty.joinToString(", ") { it.label })
        }
        parts += findings.take(1)
        return if (parts.isEmpty()) null else parts.joinToString("\n")
    }

    /** One section's faces on a card: the first five, «+N», and a dashed circle when a place is missing. */
    data class FaceStack(val faces: List<Pair<MonthBoard.Seat, MonthBoard.Member>>, val more: Int, val missing: Boolean, val empty: Boolean)

    fun stack(service: MonthBoard.Service, section: TeamSection, today: String): FaceStack? {
        val seats = service.seats.filter { TeamSection.of(it.row) == section }
        if (seats.isEmpty()) return null
        val people = seats.flatMap { seat -> seat.members.map { seat to it } }
        val missing = seats.sumOf { it.missing }
        return FaceStack(people.take(5), maxOf(0, people.size - 5), missing > 0 && !service.past(today), people.isEmpty() && missing == 0)
    }

    // The service page

    /** «18:00 · 6 personas · Cuenta para equidad». */
    fun facts(service: MonthBoard.Service): String {
        val parts = mutableListOf<String>()
        service.time?.let(parts::add)
        parts.add("${service.people} ${if (service.people == 1) "persona" else "personas"}")
        parts.add(if (service.countsForFairness) "Cuenta para equidad" else "No cuenta para equidad")
        return parts.joinToString(" · ")
    }

    fun before(service: MonthBoard.Service): String = "Antes: ${ServiceDay.longLabel(service.storedDate)}"
    const val SERVICE_GONE = "Este servicio ya no está en este mes."
    const val EDIT_HEADER = "Editar fecha y datos"
    const val SWAP_WITH = "Intercambiar con otro servicio…"
    const val NOTES = "Notas"

    /** What the page's board does not draw: a Tipo that does not fit, an undeclared instrument, a rule. */
    fun pageNotes(service: MonthBoard.Service, state: MonthEditState): List<String> {
        val people = service.seats.flatMap { seat ->
            seat.members.mapNotNull { member ->
                if (member.unavailable) return@mapNotNull null
                val note = MonthPersonNote.of(member, false, seat.label) ?: return@mapNotNull null
                "⚠ ${member.name} (${seat.label}): ${note.text.lowercase()}"
            }
        }
        val findings = state.answer?.seatFindings.orEmpty().filter { it.service == service.service }.map { finding ->
            val names = finding.members.mapNotNull { token -> service.seats.flatMap { it.members }.firstOrNull { it.token == token }?.name }
            (if (finding.waived) "Regla anulada — " else "⚠ ") + (if (names.isEmpty()) "" else MonthEditCopy.joined(names) + ": ") + finding.sentence
        }
        return people + findings
    }

    /** The page's board as «Editar equipo» draws it: read-only when past or not editable. */
    fun pageBoard(service: MonthBoard.Service, state: MonthEditState, today: String): TeamEditState.Shown {
        val editable = service.editable && !service.past(today)
        val team = TeamCheckAnswer.Service(service.service, service.label, service.date, editable, service.seats.map { it.team })
        val revising = state.shown?.revising.orEmpty().filter { it.service == service.service }.map { it.row }.toSet()
        return TeamEditState.Shown(team, revising)
    }

    /** Who the landed answer brings into this service, as the shared board marks them. */
    fun pageEntering(service: MonthBoard.Service, state: MonthEditState): Set<TeamSeatRef> =
        state.entering.filter { it.service == service.service }.map { TeamSeatRef(it.row, it.member) }.toSet()

    fun readOnlyLine(service: MonthBoard.Service, today: String): String =
        if (service.past(today)) MonthEditCopy.PAST_SERVICE else TeamEditCopy.READ_ONLY

    // Lens «Lugares»

    data class RowItem(val row: String, val label: String, val section: TeamSection)

    /** Every row of the month, voices first, in the board's order. */
    fun rows(services: List<MonthBoard.Service>): List<RowItem> {
        val seen = mutableSetOf<String>()
        val out = mutableListOf<RowItem>()
        for (service in services) for (seat in service.seats) if (seen.add(seat.row)) out.add(RowItem(seat.row, seat.label, TeamSection.of(seat.row)))
        val order = listOf(TeamSection.Voces, TeamSection.Banda, TeamSection.Cabina)
        return out.sortedBy { order.indexOf(it.section) }
    }

    fun missing(services: List<MonthBoard.Service>, row: String): Int = services.mapNotNull { s -> s.seats.firstOrNull { it.row == row } }.sumOf { it.missing }

    fun holders(services: List<MonthBoard.Service>, row: String): List<MonthBoard.Service> = services.filter { s -> s.seats.any { it.row == row } }

    /** «Banda · 3 de 4 cubiertos». */
    fun rowLine(item: RowItem, services: List<MonthBoard.Service>): String {
        val holders = holders(services, item.row)
        val filled = holders.count { s -> (s.seats.firstOrNull { it.row == item.row }?.missing ?: 0) == 0 }
        return "${item.section.title} · $filled de ${holders.size} cubiertos"
    }

    /** «Copiar a todo el mes desde»: the editable services whose row has someone. */
    fun copySources(services: List<MonthBoard.Service>, row: String): List<MonthBoard.Service> =
        holders(services, row).filter { s -> s.editable && s.seats.firstOrNull { it.row == row }?.members?.isNotEmpty() == true }

    /** «Quitar {lugar} del mes»: only a row this draft added, and only while nobody holds it. */
    fun canRemoveRow(state: MonthEditState, services: List<MonthBoard.Service>, row: String): Boolean =
        row in state.addedRows && holders(services, row).none { s -> s.seats.firstOrNull { it.row == row }?.members?.isNotEmpty() == true }

    /** A place offers «Añadir» while it is short, or has no target. */
    fun offersAdd(seat: MonthBoard.Seat): Boolean = seat.missing > 0 || seat.target == null

    const val PLACE = "Lugar"
    const val COPY_ALL = "Copiar a todo el mes"
    const val COPY_FROM = "Copiar a todo el mes desde"
    fun removeRow(label: String): String = "Quitar $label del mes"
    const val UNASSIGNED = "Sin asignar"

    // Lens «Personas»

    /** One person's load: their parts (label and count) and the total. */
    data class LoadRow(val person: MonthCheckAnswer.Participation.Person, val parts: List<Pair<String, Int>>, val value: Int)

    fun loadRows(p: MonthCheckAnswer.Participation, group: MonthPeopleGroup, sort: MonthPeopleSort, withSpecials: Boolean): List<LoadRow> {
        val source = if (group == MonthPeopleGroup.Voces && !withSpecials) p.weekendPeople ?: p.people else p.people
        val list = source.mapNotNull { person ->
            when (group) {
                MonthPeopleGroup.Voces -> {
                    val lead = person.sunLead + person.satLead
                    val bgv = person.sunBGV + person.satBGV
                    val especial = if (withSpecials) person.especial else 0
                    val total = lead + bgv + person.coro + especial
                    if (total <= 0) null else LoadRow(person, listOf("Líder" to lead, "BGV" to bgv, "Coro" to person.coro, "Especial" to especial), total)
                }
                MonthPeopleGroup.Banda -> {
                    val total = person.instrWeeks + person.fohWeeks
                    if (total <= 0) null else LoadRow(person, listOf("Instr" to person.instrWeeks, "FOH" to person.fohWeeks), total)
                }
            }
        }
        return when (sort) {
            MonthPeopleSort.Most -> list.sortedWith(compareByDescending<LoadRow> { it.value }.thenBy { it.person.name })
            MonthPeopleSort.Least -> list.sortedWith(compareBy<LoadRow> { it.value }.thenBy { it.person.name })
            MonthPeopleSort.Name -> list.sortedWith(compareBy(java.text.Collator.getInstance(java.util.Locale.forLanguageTag("es"))) { it.person.name })
        }
    }

    /** «Promedio 2.5». */
    fun average(rows: List<LoadRow>): String {
        val avg = if (rows.isEmpty()) 0.0 else rows.sumOf { it.value }.toDouble() / rows.size
        return "Promedio " + String.format(java.util.Locale.ROOT, "%.1f", avg)
    }

    /** «Sin participar este mes»: the pool of the group with no load. */
    fun idle(p: MonthCheckAnswer.Participation, rows: List<LoadRow>, group: MonthPeopleGroup): List<MonthCheckAnswer.Participation.PoolMember> {
        val busy = rows.map { it.person.token }.toSet()
        return p.pool.filter { (if (group == MonthPeopleGroup.Voces) it.voces else it.instrumentos) && it.token !in busy }
    }

    const val FAIRNESS_ENTRY = "Equidad · saldo acumulado"
    const val FAIRNESS_ENTRY_DETAIL = "Quién lleva de más o de menos, y registrar elegibilidad"
    const val VOICES = "Voces"
    const val BAND = "Banda y cabina"
    const val ORDER = "Orden"
    const val WITH_SPECIALS = "Incluir especiales"
    const val IDLE = "Sin participar este mes"

    // The bar (UX §7)

    /** The bar's first line, and the first change and «y N más» under it when the draft is current. */
    data class BarSummary(val headline: String, val first: String?, val more: String?, val waiting: Boolean)

    fun bar(state: MonthEditState): BarSummary {
        val changes = state.changes
        val lines = changes.flatMap { it.lines }
        return when {
            state.saving -> BarSummary("Guardando…", null, null, true)
            state.checking -> BarSummary("Revisando…", null, null, true)
            lines.isNotEmpty() && state.current -> BarSummary(
                "${lines.size} ${if (lines.size == 1) "cambio" else "cambios"} en ${changes.size} ${if (changes.size == 1) "servicio" else "servicios"}",
                lines[0],
                if (lines.size > 1) "y ${lines.size - 1} más" else null,
                false,
            )
            else -> BarSummary(if (state.steps.isEmpty()) "Sin cambios todavía" else "Nada que guardar", null, null, false)
        }
    }

    /** The warnings, then the month's rules (shown while the answer is current). */
    fun warnings(state: MonthEditState): List<String> =
        if (!state.current) emptyList() else state.answer?.warnings.orEmpty().map { it.sentence } + state.answer?.monthCheck?.rules.orEmpty()

    fun warningsHead(n: Int): String = "$n ${if (n == 1) "aviso" else "avisos"}"

    /** The line over the bar: the state's notice, else why «Guardar» stays off. */
    fun barLine(state: MonthEditState): String? = state.notice ?: state.saveBlocker

    /** «Deshacer» / «Descartar» are offered with steps, and work with nothing on its way. */
    fun canUndo(state: MonthEditState): Boolean = state.steps.isNotEmpty() && !state.checking && !state.saving && state.pending == null

    const val UNDO = "Deshacer el último cambio"
    const val DISCARD_ALL = "Descartar todos los cambios"
    const val SAVE = "Guardar"

    // The person sheet

    /** Everyone seated in ANOTHER row of this service: «Intercambiar lugar con». */
    fun partners(open: MonthPersonOpen): List<Pair<MonthBoard.Seat, MonthBoard.Member>> =
        open.service.seats.filter { it.row != open.seat.row }.flatMap { seat -> seat.members.filter { it.token != open.member.token }.map { seat to it } }

    /** «3 veces en noviembre» under «Ver a {nombre} en el mes». */
    fun personCount(state: MonthEditState, token: String, monthLabel: String): String? {
        val n = state.answer?.participation?.people?.firstOrNull { it.token == token }?.total ?: return null
        return "$n ${if (n == 1) "vez" else "veces"} en ${monthLabel.lowercase()}"
    }

    fun personEyebrow(open: MonthPersonOpen): String = "${open.seat.label} · ${open.service.label}"
    fun changeDetail(open: MonthPersonOpen): String = "Sale ${open.member.name} y eliges quién entra a ${open.seat.label}"
    fun seeInMonth(name: String): String = "Ver a $name en el mes"
    fun removeFrom(label: String): String = "Quitar de $label"
    const val UNAVAILABLE = "Marcó que no está disponible ese día."
    const val CHANGE = "Cambiar por otra persona"
    const val SWAP_HERE = "Intercambiar lugar con · este servicio"
    const val MOVE_ELSEWHERE = "Llevar a otro servicio"
    const val MOVE_ELSEWHERE_DETAIL = "A un lugar libre, o intercambiar con quien esté ahí"

    // «¿A dónde va?» (UX §5)

    /** The targets the sheet lists: never the person's own place, nor where they already are. */
    fun targets(open: MonthPersonOpen, targets: List<MonthCheckAnswer.Target>): List<MonthCheckAnswer.Target> =
        targets.filter { !(it.service == open.service.service && it.row == open.seat.row) && open.member.token !in it.occupants }

    /** One target row: who is there, whether it is free, and the notes. */
    data class TargetRow(
        val service: MonthBoard.Service?,
        val title: String,
        val there: String,
        val occupants: List<MonthBoard.Member>,
        val free: Boolean,
        val blocked: String?,
        val notes: List<String>,
    )

    fun targetRow(state: MonthEditState, open: MonthPersonOpen, target: MonthCheckAnswer.Target): TargetRow {
        val service = state.board?.service(target.service)
        val seat = service?.seats?.firstOrNull { it.row == target.row }
        val occupants = target.occupants.mapNotNull { token -> seat?.members?.firstOrNull { it.token == token } }
        val name = open.member.name
        val notes = mutableListOf<String>()
        if (target.blocked == null) {
            if (!target.available) notes.add("$name marcó «No disponible» ese día")
            if (target.undeclared) notes.add("$name no declara ${seat?.label ?: "ese lugar"}")
            target.rule?.let { notes.add("Te pregunta antes: $it") }
        }
        return TargetRow(
            service = service,
            title = (service?.label ?: "").capitalizedFirst(),
            there = if (occupants.isEmpty()) "Libre" else "Ahí: " + MonthEditCopy.joined(occupants.map { it.name }),
            occupants = occupants,
            free = (seat?.missing ?: 0) > 0 || occupants.isEmpty(),
            blocked = target.blocked,
            notes = notes,
        )
    }

    fun targetsTitle(name: String): String = "¿A dónde va $name?"
    const val NO_TARGETS = "No hay otro servicio con ese lugar este mes."
    const val TARGETS_FOOTER = "La revisión final la hace el servidor al tocar; nada se guarda hasta «Guardar»."
    const val MOVE_HERE = "Mover aquí"
    fun swapWith(name: String): String = "Intercambiar con $name"
    const val REPLACE = "Reemplazarlo"

    // The confirmation (UX §7, D8)

    fun confirmEyebrow(state: MonthEditState): String {
        val groups = state.confirmationGroups
        val lines = groups.sumOf { it.lines.size }
        return "$lines ${if (lines == 1) "cambio" else "cambios"} · ${groups.size} ${if (groups.size == 1) "servicio" else "servicios"}"
    }

    fun confirmTitle(monthLabel: String): String = "Guardar $monthLabel"

    /** A group's lines, trimmed of the service they all name. */
    fun confirmLines(group: MonthEditState.ConfirmationGroup): List<String> = group.lines.map { TeamEditBar.trim(it, group.service?.label ?: "") }

    fun confirmWarnings(state: MonthEditState): List<String> = state.answer?.warnings.orEmpty().map { it.sentence }

    /** «Quién recibe aviso»: who is told on each published service, and the moved ones' teams that are not. */
    fun notifiedLines(state: MonthEditState): List<String> = state.notified.flatMap { entry ->
        listOfNotNull(
            if (entry.names.isEmpty()) null
            else "${entry.label.capitalizedFirst()} está publicado: ${MonthEditCopy.joined(entry.names)} ${if (entry.names.size == 1) "recibe" else "reciben"} el aviso del cambio.",
            if (entry.moved) "${entry.label.capitalizedFirst()}: su equipo no recibe aviso del cambio de fecha." else null,
        )
    }

    fun saveButton(state: MonthEditState): String {
        val n = state.confirmationGroups.size
        return "Guardar $n ${if (n == 1) "servicio" else "servicios"}"
    }

    const val WARNINGS = "Avisos"
    const val WHO_IS_TOLD = "Quién recibe aviso"
    const val DRAFTS_NOBODY = "Son borradores: nadie recibe aviso."
    const val SAVING = "Guardando…"
    const val CONFIRM_FOOTER = "Se guarda todo junto y se revisa otra vez al guardar; si algo cambió mientras tanto, te decimos qué."

    // «Acciones del mes» (UX §8)

    enum class Action { Create, Swap, Fill, NewRow, Fairness, Deletes }

    data class ActionRow(val action: Action, val title: String, val detail: String, val enabled: Boolean, val destructive: Boolean = false)

    fun actions(state: MonthEditState, monthLabel: String): List<ActionRow> {
        val now = state.canWriteNow
        fun wait(action: String) = if (now) null else MonthEditCopy.finishFirst(state.steps.size, action)
        return listOf(
            ActionRow(Action.Create, "Nuevo servicio", wait("crear un servicio") ?: "Domingo, sábado o especial, vacío y como borrador", now),
            ActionRow(Action.Swap, "Intercambiar", wait("intercambiar") ?: "El equipo completo o una sección entre dos servicios", now),
            ActionRow(Action.Fill, "Llenar especiales…", "Propone gente para los lugares vacíos de los especiales", state.canEdit),
            ActionRow(Action.NewRow, "Nuevo instrumento o rol FOH", "Un lugar nuevo en todo el mes", state.canEdit),
            ActionRow(Action.Fairness, "Equidad · saldo acumulado", "Y registrar la elegibilidad de ${monthLabel.lowercase()}", true),
            ActionRow(Action.Deletes, "Limpiar mes…", wait("limpiar el mes") ?: "Borra los servicios que aún no pasan", now, destructive = true),
        )
    }

    const val ACTIONS_TITLE = "Acciones del mes"
    const val ACTIONS_FOOTER = "«Nuevo servicio», «Intercambiar» y «Limpiar mes…» escriben al momento; todo lo demás entra a tus cambios y espera a «Guardar»."

    // «Nuevo instrumento o rol FOH» (D4a)

    fun newRowValid(label: String): Boolean = label.trim().let { it.isNotEmpty() && it.length <= 80 }
    const val NEW_ROW_TITLE = "Nuevo lugar"
    const val NEW_ROW_INSTRUMENT = "Instrumento"
    const val NEW_ROW_FOH = "Rol FOH"
    const val NEW_ROW_NAME = "Nombre"
    const val NEW_ROW_HINT = "Aparece como un lugar vacío en cada servicio del mes que se pueda editar."
    const val NEW_ROW_ADD = "Añadir al mes"

    // «Llenar especiales…» (D4d)

    /** The specials that may be filled: editable and not past. */
    fun fillable(state: MonthEditState, today: String): List<MonthBoard.Service> =
        state.board?.services.orEmpty().filter { it.kind == MonthServiceKind.Special && it.editable && !it.past(today) }

    /** The ones chosen when the sheet opens: those with empty places, up to ten. */
    fun fillDefault(specials: List<MonthBoard.Service>): Set<String> = specials.filter { it.missing > 0 }.take(10).map { it.service }.toSet()

    /** A tap on a special: on, or off; never more than ten. */
    fun fillToggle(chosen: Set<String>, id: String): Set<String> = when {
        id in chosen -> chosen - id
        chosen.size < 10 -> chosen + id
        else -> chosen
    }

    /** The chosen ones, in the month's order. */
    fun fillOrder(specials: List<MonthBoard.Service>, chosen: Set<String>): List<String> = specials.map { it.service }.filter { it in chosen }

    fun fillTitle(service: MonthBoard.Service): String = (service.name ?: service.label).capitalizedFirst()
    fun fillLine(service: MonthBoard.Service): String =
        if (service.missing == 0) "Completo" else "${service.missing} ${if (service.missing == 1) "lugar vacío" else "lugares vacíos"}"
    fun fillButton(n: Int): String = "Llenar $n ${if (n == 1) "especial" else "especiales"}"
    const val FILL_TITLE = "Llenar especiales"
    const val FILL_HINT = "El servidor propone gente para los lugares vacíos, con las reglas del planeador. Entra a tus cambios para revisarlo antes de guardar."
    const val FILL_NONE = "Este mes no tiene especiales que se puedan llenar."

    // «Copiar a todo el mes» (D4d)

    /** One place the copy fills: the service and who already sits there. */
    data class CopyPlace(val service: MonthBoard.Service, val member: String, val beside: String?)

    fun copyPlaces(state: MonthEditState, open: MonthCopyOpen): List<CopyPlace> {
        val board = state.board
        return open.edits.mapNotNull { edit ->
            val place = edit as? MonthEdit.Place ?: return@mapNotNull null
            val service = board?.service(place.service) ?: return@mapNotNull null
            val beside = service.seats.firstOrNull { it.row == place.row }?.members?.firstOrNull { it.token != place.member }?.name
            CopyPlace(service, place.member, beside)
        }
    }

    fun copyHeadline(state: MonthEditState, places: List<CopyPlace>): String {
        val who = places.firstOrNull()?.let { p -> state.board?.services?.flatMap { s -> s.seats.flatMap { it.members } }?.firstOrNull { it.token == p.member }?.name } ?: ""
        return "$who entra en ${places.size} ${if (places.size == 1) "servicio" else "servicios"}."
    }

    fun copyButton(n: Int): String = "Copiar a $n ${if (n == 1) "servicio" else "servicios"}"
    fun beside(name: String): String = "junto a $name"
    const val COPY_SKIPPED = "No se copia a"
    const val COPY_PAST = "Los servicios que ya pasaron no se tocan."
    const val CANCEL = "Cancelar"

    // «Reglas que el mes rompe» (UX §3)

    fun findingLine(state: MonthEditState, finding: MonthCheckAnswer.SeatFinding): String {
        val service = state.board?.service(finding.service)
        val names = finding.members.mapNotNull { token -> service?.seats?.flatMap { it.members }?.firstOrNull { it.token == token }?.name }
        return if (names.isEmpty()) finding.sentence else MonthEditCopy.joined(names) + ": " + finding.sentence
    }

    const val RULES_TITLE = "Reglas que el mes rompe"
    const val RULES_WAIVED = "Reglas anuladas"
    const val RULES_NONE = "El mes no rompe ninguna regla."

    // One person in the month (UX §9)

    fun personPlaces(state: MonthEditState, token: String): List<Pair<MonthBoard.Service, MonthBoard.Seat>> =
        state.shown?.board?.services.orEmpty().flatMap { service -> service.seats.filter { seat -> seat.members.any { it.token == token } }.map { service to it } }

    fun personName(state: MonthEditState, token: String): String {
        val member = personPlaces(state, token).firstOrNull()?.second?.members?.firstOrNull { it.token == token }
        val participation = state.answer?.participation
        return member?.name ?: participation?.people?.firstOrNull { it.token == token }?.name ?: participation?.pool?.firstOrNull { it.token == token }?.name ?: ""
    }

    fun personSummary(state: MonthEditState, token: String): String? {
        val p = state.answer?.participation?.people?.firstOrNull { it.token == token } ?: return null
        return "Lead ${p.sunLead + p.satLead} · BGV ${p.sunBGV + p.satBGV} · Coro ${p.coro} · Especial ${p.especial} · Banda ${p.instrWeeks} · FOH ${p.fohWeeks}"
    }

    fun personPlaceLine(seat: MonthBoard.Seat, token: String): String =
        seat.label + if (seat.members.firstOrNull { it.token == token }?.unavailable == true) " · No disponible" else ""

    fun highlightButton(highlighted: Boolean): String = if (highlighted) "Dejar de resaltar" else "Resaltar en el mes"
    const val PERSON_NONE = "No sirve en ningún servicio de este mes."
}

/**
 * The one thing to know about a seated person (UX §4): «No disponible», «Tipo: no es…», «no declara {instrumento}»,
 * «Entra».
 */
object MonthPersonNote {
    enum class Tone { Warning, Positive }

    data class Note(val text: String, val tone: Tone)

    fun of(member: MonthBoard.Member, entering: Boolean, label: String): Note? = when {
        member.unavailable -> Note("No disponible", Tone.Warning)
        member.unknown -> Note("Ya no está en el equipo", Tone.Warning)
        member.tipoMismatch -> Note("Su Tipo no incluye este lugar", Tone.Warning)
        member.undeclared -> Note("No declara $label", Tone.Warning)
        entering -> Note("Entra", Tone.Positive)
        else -> null
    }
}
