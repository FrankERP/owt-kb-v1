package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// «Jóvenes» for a member, the iPhone's Jovenes.swift and JovenesController.swift ported: Inicio, a meeting's page and
// «Mi parte». Two doors: `GET /api/app/v1/jovenes` (every meeting the reader may see, from 21 days back to a year
// ahead) and `PATCH /api/app/v1/jovenes/meetings/{token}/parts/{part}` (the web's «Mi parte» writer). The answer
// carries other people's names and photos, so it is held in memory only.

object JovenesCopy {
    const val TITLE = "Jóvenes"
    const val NOT_SAVED = "No se pudo guardar."
    const val STALE = "La reunión cambió mientras escribías. Revisa lo que dice arriba y guarda de nuevo."
    const val UNKNOWN = "No sabemos si se guardó. Revisa la reunión e intenta de nuevo."
    const val RELOAD_TO_FILL = "Vuelve a cargar la reunión para llenar esta parte."
    const val PART_LOST = "Ya no puedes editar esta parte."
    const val GONE = "Esa reunión ya no está disponible."
    const val UNAVAILABLE = "Jóvenes no está disponible para tu cuenta."
    const val FAILED = "No pudimos leer las reuniones en este momento. Intenta de nuevo más tarde."
    const val RELOAD_FAILED = "No pudimos actualizar las reuniones."
    const val NONE_YET = "Aún no hay reuniones publicadas."
    const val NONE_COMING = "No hay próximas reuniones publicadas."
    const val OTHERS_LEDE = "Cada responsable llena su parte desde su correo; tú también puedes hacerlo por ellos."
    const val ALABANZA_NOTICE = "Al guardar se le avisa a quien organiza al equipo de alabanza. Tú no eliges quién toca."
    const val DISCARD = "¿Descartar los cambios?"
    const val UNFILLED = "Aún sin llenar."

    /** Under the reader's own seat when it has no photo: the profile, where the photo is set. No-break space as iOS. */
    const val ADD_PHOTO = "+\u00a0FOTO"
    const val ADD_PHOTO_SPOKEN = "Agregar tu foto"

    /** A meeting's audience chip: «ON · Otro Nivel», the name alone where there is no monogram (ADR-0086). */
    fun audience(a: JovenesAudience): String = a.monogram?.let { "$it · ${a.label}" } ?: a.label

    /** Who sits in a seat or holds a step: «Tú · Frank» for the reader, the name, or «Sin asignar». */
    fun person(name: String?, mine: Boolean): String = when {
        mine -> "Tú · ${name.orEmpty()}"
        !name.isNullOrEmpty() -> name
        else -> "Sin asignar"
    }

    fun savedToast(mine: Boolean, label: String): String = if (mine) "Tu parte quedó guardada" else "$label guardada"

    /** «Ver el calendario · 3 reuniones más» only when there are more. */
    fun calendarButton(later: Int): String = when {
        later <= 0 -> "Ver el calendario"
        later == 1 -> "Ver el calendario · 1 reunión más"
        else -> "Ver el calendario · $later reuniones más"
    }

    fun programCount(n: Int): String = if (n == 1) "Programa · 1 parte" else "Programa · $n partes"

    /** «Parte de Pau y Mau» / «Sin asignar» over a part filled for someone else. */
    fun owner(form: JovenesForm): String = when {
        form.mine -> "Tu parte"
        !form.who.isNullOrEmpty() -> "Parte de ${form.who}"
        else -> "Sin asignar"
    }

    /** The form's button on the meeting page. */
    fun fillAction(form: JovenesForm): String = when {
        form.mine -> if (form.owes) "Llenar mi parte" else "Editar mi parte"
        else -> if (form.owes) "Llenar" else "Editar"
    }
}

/** JavaScript's `trim()` and `length`, so a count and a limit mean what the writer means. */
object JovenesText {
    /** ECMAScript WhiteSpace + LineTerminator: the Zs category, TAB, VT, FF, ZWNBSP, LF, CR, LS, PS (not U+0085). */
    fun isJsSpace(c: Int): Boolean = when (c) {
        0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0xFEFF, 0x2028, 0x2029 -> true
        else -> Character.getType(c) == Character.SPACE_SEPARATOR.toInt()
    }

    fun trim(text: String): String {
        val points = text.codePoints().toArray()
        val first = points.indexOfFirst { !isJsSpace(it) }
        if (first < 0) return ""
        val last = points.indexOfLast { !isJsSpace(it) }
        return String(points, first, last - first + 1)
    }

    /** The writer's length: UTF-16 code units of the trimmed text (a Kotlin String's own length). */
    fun length(text: String): Int = trim(text).length

    /** Input past the limit stops: whole characters come off the end until it fits. */
    fun clip(text: String, limit: Int): String {
        if (length(text) <= limit) return text
        var out = text
        while (length(out) > limit && out.isNotEmpty()) {
            val end = out.offsetByCodePoints(out.length, -1)
            out = out.substring(0, end)
        }
        return out
    }

    /** One line (the helpers field): a pasted line break becomes a space (the writer refuses one). */
    fun oneLine(text: String): String = buildString {
        text.codePoints().forEach { c -> if (c == 0x0A || c == 0x0D || c == 0x2028 || c == 0x2029 || c == 0x85) append(' ') else appendCodePoint(c) }
    }
}

/** A part's values. «Changed» and «Guardado» compare them TRIMMED (the body sends trimmed text or null). */
data class JovenesPartValues(val note: String = "", val music: String? = null, val helpers: String = "") {
    val trimmed: JovenesPartValues get() = JovenesPartValues(JovenesText.trim(note), music, JovenesText.trim(helpers))

    /** The door's body: `_rev`, `note` (null to clear), and `music`/`helpers` only for a part that has them. */
    fun body(rev: String, words: JovenesPartWords): ByteArray {
        val t = trimmed
        val fields = linkedMapOf<String, kotlinx.serialization.json.JsonElement>(
            "_rev" to JsonPrimitive(rev),
            "note" to (t.note.takeIf { it.isNotEmpty() }?.let(::JsonPrimitive) ?: JsonNull),
        )
        if (words.music != null) fields["music"] = music?.let(::JsonPrimitive) ?: JsonNull
        if (words.helpers) fields["helpers"] = t.helpers.takeIf { it.isNotEmpty() }?.let(::JsonPrimitive) ?: JsonNull
        return JsonObject(fields).toString().encodeToByteArray()
    }
}

/** The part door's answer. */
sealed interface JovenesPartSave {
    /** Stored; the answered revision (null: saved, revision unknown, the reload decides). */
    data class Saved(val rev: String?) : JovenesPartSave
    /** 409: the meeting changed since the form opened. */
    data object Stale : JovenesPartSave
    /** 404 `gone`: the meeting is not there for this reader. */
    data object Gone : JovenesPartSave
    /** 403 `part_forbidden`: the writer's own words. */
    data class PartForbidden(val line: String) : JovenesPartSave
    /** The guard's 403 or the rollout's 404: Jóvenes is no longer this account's. */
    data object NoAccess : JovenesPartSave
    /** 400: the door's Spanish. */
    data class Refused(val line: String) : JovenesPartSave
    /** The answer was lost or the writer threw (503): it may have landed. Never repeated. */
    data object Unknown : JovenesPartSave

    companion object {
        fun from(status: Int, body: ByteArray): JovenesPartSave {
            val obj = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject
            fun text(key: String) = (obj?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            if (status in 200..299) {
                if ((obj?.get("ok") as? JsonPrimitive)?.booleanOrNull != true) return Unknown
                return Saved(text("rev"))
            }
            val message = text("message")?.trim().orEmpty()
            return when {
                status == 409 -> Stale
                status == 404 -> if (text("error") == "gone") Gone else NoAccess
                status == 403 -> if (text("error") == "part_forbidden") PartForbidden(message.ifEmpty { JovenesCopy.NOT_SAVED }) else NoAccess
                status in 400..499 -> Refused(message.ifEmpty { JovenesCopy.NOT_SAVED })
                else -> Unknown
            }
        }
    }
}

/** After an unknown outcome or a 409, the reloaded part against what the form opened with and what was typed. */
enum class JovenesReconcile {
    /** reloaded == typed: the write landed («Guardado»). */
    Landed,
    /** reloaded == base: nothing changed that part; the form stays dirty and a second «Guardar» sends again. */
    Untouched,
    /** Someone else saved that part meanwhile: the stale path (look, then save again). */
    Other;

    companion object {
        fun compare(reloaded: JovenesPartValues, base: JovenesPartValues, typed: JovenesPartValues): JovenesReconcile {
            val r = reloaded.trimmed
            return when (r) {
                typed.trimmed -> Landed
                base.trimmed -> Untouched
                else -> Other
            }
        }
    }
}

/** After a 200: the SENT values and the answered revision, in memory, before the reload (the reload fixes `owes`). */
fun JovenesBody.applySaved(token: String, part: String, values: JovenesPartValues, rev: String?): JovenesBody {
    val words = words(part)
    val note = values.note.ifEmpty { null }
    val helpers = values.helpers.ifEmpty { null }
    return copy(
        meetings = meetings.map { m ->
            if (m.token != token) return@map m
            m.copy(
                rev = rev ?: m.rev,
                forms = m.forms.map { f ->
                    if (f.part != part) f
                    else f.copy(
                        note = note,
                        music = if (words?.music != null) values.music else f.music,
                        helpers = if (words?.helpers == true) helpers else f.helpers,
                    )
                },
                program = m.program.map { s ->
                    if (s.part != part) s
                    else s.copy(
                        note = note,
                        music = words?.music?.let { choices -> choices.firstOrNull { it.value == values.music }?.chip } ?: s.music,
                        helpers = if (words?.helpers == true) helpers else s.helpers,
                    )
                },
            )
        },
    )
}

/** What a ministry's page reads: the skeleton, the answer, «not yours», or a failure with no list to keep. */
sealed interface MinistryPhase<out T> {
    data object Loading : MinistryPhase<Nothing>
    data class Loaded<T>(val body: T) : MinistryPhase<T>
    data object Unavailable : MinistryPhase<Nothing>
    data object Failed : MinistryPhase<Nothing>
}

data class MinistryState<T>(
    val phase: MinistryPhase<T> = MinistryPhase.Loading,
    /** A reload failed while a list was on screen: the list stays, and a line says so. */
    val reloadFailed: Boolean = false,
) {
    val body: T? get() = (phase as? MinistryPhase.Loaded<T>)?.body
}

/**
 * One ministry's page data (Jóvenes or Kids): loaded when the page first shows, on pull to refresh, after a save, and on
 * coming back after five minutes or on another CDMX day than the answer's. Only the newest read lands.
 */
class MinistryStore<T>(
    private val read: suspend () -> CalendarRead<T>,
    private val today: (T) -> String,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val _state = MutableStateFlow(MinistryState<T>())
    val state: StateFlow<MinistryState<T>> = _state.asStateFlow()
    private var loadedAt: Long? = null
    private var started = false
    private var reads = 0

    suspend fun loadIfNeeded() {
        if (started) return
        started = true
        reload()
    }

    /** Reads again. True when this read's answer is the one on screen now. */
    suspend fun reload(): Boolean {
        val ticket = ++reads
        val answer = try {
            read()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            CalendarRead.Failed
        }
        if (ticket != reads) return false
        return when (answer) {
            is CalendarRead.Loaded -> {
                _state.value = MinistryState(MinistryPhase.Loaded(answer.body))
                loadedAt = now()
                true
            }
            CalendarRead.NoAccess -> {
                _state.value = MinistryState(MinistryPhase.Unavailable)
                false
            }
            CalendarRead.Failed -> {
                _state.update { if (it.phase is MinistryPhase.Loaded) it.copy(reloadFailed = true) else MinistryState(MinistryPhase.Failed) }
                false
            }
        }
    }

    /** «Intentar de nuevo»: the skeleton while it tries. */
    suspend fun retry() {
        _state.value = MinistryState(MinistryPhase.Loading)
        reload()
    }

    /** Back in the foreground: five minutes, or another CDMX day than the answer's `today`. */
    suspend fun refreshIfStale() {
        val body = _state.value.body ?: return
        val at = loadedAt ?: return
        if (now() - at >= STALE_MILLIS || AppController.cdmxDay(now()) != today(body)) reload()
    }

    /** A save landed: what was sent, in memory, before the reload. */
    fun change(update: (T) -> T) = _state.update { s -> s.body?.let { s.copy(phase = MinistryPhase.Loaded(update(it))) } ?: s }

    /** The door said this ministry is no longer the account's. */
    fun lostAccess() {
        _state.value = MinistryState(MinistryPhase.Unavailable)
    }

    fun reset() {
        reads++
        started = false
        loadedAt = null
        _state.value = MinistryState()
    }

    companion object {
        const val STALE_MILLIS = 5L * 60 * 1000

        fun <T> fixture(state: MinistryState<T>, today: (T) -> String): MinistryStore<T> =
            MinistryStore<T>({ CalendarRead.Failed }, today).also { it._state.value = state }
    }
}

/** «Mi parte»: the form's state, from opening to «Guardado» (the iPhone's `PartFormSheet`). */
data class PartFormState(
    val typed: JovenesPartValues,
    /** What the form opened with (trimmed), and the revision that came with it. */
    val base: JovenesPartValues,
    val rev: String?,
    val saving: Boolean = false,
    val message: String? = null,
    val landed: Boolean = false,
    /** The part is no longer the reader's to fill; the text stays, to copy. */
    val partLost: Boolean = false,
    /** A 200: the page shows the toast and closes the form. */
    val closed: Boolean = false,
) {
    val changed: Boolean get() = typed.trimmed != base
}

/** The form's steps. [save] sends; [reload] reads Jóvenes again and answers whether the read landed. */
class PartForm(
    private val token: String,
    private val form: JovenesForm,
    private val words: JovenesPartWords,
    rev: String?,
    private val store: MinistryStore<JovenesBody>,
    private val send: suspend (token: String, part: String, body: ByteArray) -> JovenesPartSave,
) {
    private val _state = MutableStateFlow(PartFormState(typed = form.values, base = form.values, rev = rev))
    val state: StateFlow<PartFormState> = _state.asStateFlow()

    fun type(change: (JovenesPartValues) -> JovenesPartValues) = _state.update {
        val next = change(it.typed)
        it.copy(
            typed = next.copy(
                note = JovenesText.clip(next.note, words.noteLimit),
                helpers = JovenesText.clip(JovenesText.oneLine(next.helpers), words.helpersLimit),
            ),
            landed = false,
        )
    }

    private enum class After { Stale, Unknown, Gone, Forbidden }

    suspend fun save() {
        val s = _state.value
        if (s.saving || s.partLost) return
        val rev = s.rev ?: run {
            _state.update { it.copy(message = JovenesCopy.RELOAD_TO_FILL) }
            return
        }
        _state.update { it.copy(saving = true, message = null, landed = false) }
        val sent = s.typed.trimmed
        val outcome = try {
            send(token, form.part, s.typed.body(rev, words))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            JovenesPartSave.Unknown
        }
        when (outcome) {
            is JovenesPartSave.Saved -> {
                store.change { it.applySaved(token, form.part, sent, outcome.rev) }
                _state.update { it.copy(saving = false, base = sent, rev = outcome.rev ?: rev, closed = true) }
                store.reload()
            }
            JovenesPartSave.Stale -> settle(After.Stale, sent, null)
            JovenesPartSave.Unknown -> settle(After.Unknown, sent, null)
            JovenesPartSave.Gone -> settle(After.Gone, sent, null)
            is JovenesPartSave.PartForbidden -> settle(After.Forbidden, sent, outcome.line)
            JovenesPartSave.NoAccess -> {
                store.lostAccess()
                _state.update { it.copy(saving = false, message = JovenesCopy.UNAVAILABLE) }
            }
            is JovenesPartSave.Refused -> _state.update { it.copy(saving = false, message = outcome.line) }
        }
    }

    private fun line(after: After, forbidden: String?): String = when (after) {
        After.Stale -> JovenesCopy.STALE
        After.Unknown -> JovenesCopy.UNKNOWN
        After.Gone -> JovenesCopy.NOT_SAVED
        After.Forbidden -> forbidden ?: JovenesCopy.NOT_SAVED
    }

    /**
     * After a 409, an unknown outcome or a 404: read again, then compare the reloaded part with what the form opened
     * with and what was sent. A failed reload leaves the old revision.
     */
    private suspend fun settle(after: After, sent: JovenesPartValues, forbidden: String?) {
        if (!store.reload()) {
            _state.update { it.copy(saving = false, message = line(after, forbidden)) }
            return
        }
        val meeting = store.state.value.body?.meeting(token)
        if (meeting == null) {
            _state.update { it.copy(saving = false, message = JovenesCopy.GONE, partLost = true) }
            return
        }
        val stored = meeting.forms.firstOrNull { it.part == form.part }
        if (stored == null) {
            _state.update { it.copy(saving = false, message = JovenesCopy.PART_LOST, partLost = true) }
            return
        }
        when (JovenesReconcile.compare(stored.values, _state.value.base, sent)) {
            JovenesReconcile.Landed -> _state.update { it.copy(saving = false, base = stored.values, rev = meeting.rev, message = null, landed = true) }
            JovenesReconcile.Untouched -> _state.update { it.copy(saving = false, rev = meeting.rev, message = line(after, forbidden)) }
            JovenesReconcile.Other -> _state.update { it.copy(saving = false, base = stored.values, rev = meeting.rev, message = JovenesCopy.STALE) }
        }
    }
}
