package com.owtbackstage.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// «Disponibilidad del equipo» (ADR-0091 A-M5, spec `2026-12-08-native-availability-design.md`), as the iPhone's
// API/Availability.swift. The phone is the second client of the web tab's functions (ADR-0079): one read carries the
// conflicts with their proposals, the kept and applied lists and the next 14 services; every write sends back exactly
// the option the read gave. People are opaque tokens (`people[token]` names them), never ids, and a fallback's waiver
// is a sealed string the phone only echoes. Every sentence is the server's except the few `AvailabilityCopy` words.
// The state machine is `AvailabilityController`.

// MARK: The read (D5)

@Serializable
data class AvailabilityPerson(val name: String = "", val photo: String? = null)

/** A conflict on the wire: the service, its day and the person's token. */
@Serializable
data class AvailabilityKey(val roleId: String, val date: String, val person: String) {
    /** List identity, stable across reads. */
    val id: String get() = "$roleId|$date|$person"

    fun json(): JsonObject = sortedObject("date" to JsonPrimitive(date), "person" to JsonPrimitive(person), "roleId" to JsonPrimitive(roleId))
}

/** One seat of an option: who takes it (`to`, null = left empty) and, for a moved-up singer, the seat they leave. */
@Serializable
data class AvailabilitySeat(val rowId: String, val seat: String = "", val to: String? = null, val movedFrom: String? = null) {
    val id: String get() = rowId
}

/** The body slice the apply door takes back for an option. `to` is always sent (`null` leaves the seat empty). */
@Serializable
data class AvailabilityReplacement(val rowId: String, val to: String? = null) {
    fun json(): JsonObject = sortedObject("rowId" to JsonPrimitive(rowId), "to" to (to?.let { JsonPrimitive(it) } ?: JsonNull))
}

@Serializable
data class AvailabilityOption(val replacements: List<AvailabilityReplacement> = emptyList(), val seats: List<AvailabilitySeat> = emptyList())

@Serializable
data class AvailabilityFallback(
    val replacements: List<AvailabilityReplacement> = emptyList(),
    val seats: List<AvailabilitySeat> = emptyList(),
    /** Sealed by the server; echoed verbatim, never read. */
    val waive: String = "",
    val breaks: List<Break> = emptyList(),
) {
    @Serializable
    data class Break(val line: String = "")
}

@Serializable
data class AvailabilityNone(
    /** `no_candidate`, `song_lead` or `unchecked`. */
    val reason: String = "",
    val message: String = "",
    val seats: List<Seat> = emptyList(),
) {
    @Serializable
    data class Seat(val rowId: String = "", val seat: String = "")
}

@Serializable
data class AvailabilityOpen(
    val key: AvailabilityKey,
    val roleRev: String = "",
    val recordRev: String? = null,
    val serviceKind: String = "",
    val published: Boolean = false,
    val service: String = "",
    val note: String? = null,
    val options: List<AvailabilityOption> = emptyList(),
    val none: AvailabilityNone? = null,
    val fallbacks: List<AvailabilityFallback>? = null,
) {
    val id: String get() = key.id
}

@Serializable
data class AvailabilityKept(
    val key: AvailabilityKey,
    val recordRev: String = "",
    val serviceKind: String = "",
    val published: Boolean = false,
    val service: String = "",
    val note: String? = null,
) {
    val id: String get() = key.id
}

@Serializable
data class AvailabilityApplied(val id: String = "", val service: String = "", val date: String = "", val seats: List<Seat> = emptyList()) {
    @Serializable
    data class Seat(val seat: String = "", val fromName: String = "", val toName: String? = null)
}

/** A service's day tone (the leaf's colour): Sunday, Saturday or a special. */
enum class AvailabilityTone { Sunday, Saturday, Special }

@Serializable
data class AvailabilityOverview(
    val services: List<Service> = emptyList(),
    val people: List<Person> = emptyList(),
    val unassignedUnmarked: Map<String, Int> = emptyMap(),
) {
    @Serializable
    data class SeatLabel(
        val label: String = "",
        /** `voz`, `instrumento` or `foh`. */
        val category: String = "",
    )

    @Serializable
    data class Assigned(val person: String, val seats: List<SeatLabel> = emptyList())

    @Serializable
    data class Marked(val person: String, val note: String? = null, val assigned: Boolean = false, val kept: Boolean = false)

    @Serializable
    data class Service(
        val roleId: String,
        val date: String = "",
        /** `sunday_role`, `saturday_role` or `special_role`. */
        val kind: String = "",
        val service: String = "",
        val published: Boolean = false,
        val editable: Boolean = false,
        val assigned: List<Assigned> = emptyList(),
        val marked: List<Marked> = emptyList(),
    ) {
        val id: String get() = roleId

        val tone: AvailabilityTone
            get() = when (kind) {
                "sunday_role" -> AvailabilityTone.Sunday
                "saturday_role" -> AvailabilityTone.Saturday
                else -> AvailabilityTone.Special
            }

        val conflicts: List<Marked> get() = marked.filter { it.assigned }
        val away: List<Marked> get() = marked.filter { !it.assigned }
        fun seats(person: String): List<SeatLabel> = assigned.firstOrNull { it.person == person }?.seats.orEmpty()
    }

    @Serializable
    data class Day(val date: String, val note: String? = null)

    @Serializable
    data class RunPart(val text: String = "", val iso: String? = null)

    @Serializable
    data class Person(val person: String, val marked: List<Day> = emptyList(), val run: List<RunPart> = emptyList()) {
        val id: String get() = person
    }
}

@Serializable
data class AvailabilityAnswer(
    val readAt: String = "",
    /** `incoherent` or `engine`: the server read everything but cannot judge proposals. */
    val blocked: String? = null,
    val blockedMessage: String? = null,
    val counts: Counts = Counts(),
    val people: Map<String, AvailabilityPerson> = emptyMap(),
    val open: List<AvailabilityOpen> = emptyList(),
    val kept: List<AvailabilityKept> = emptyList(),
    val applied: List<AvailabilityApplied> = emptyList(),
    val overview: AvailabilityOverview = AvailabilityOverview(),
) {
    @Serializable
    data class Counts(val toResolve: Int = 0, val kept: Int = 0)

    fun person(token: String?): AvailabilityPerson? = token?.let { people[it] }
    fun name(token: String): String = people[token]?.name ?: AvailabilityCopy.NOBODY

    /** The one state of a person on a service (UX §6). */
    fun state(person: String, service: AvailabilityOverview.Service): AvailabilityMark {
        val assigned = service.assigned.any { it.person == person }
        val away = service.marked.any { it.person == person }
        return when {
            assigned && away -> AvailabilityMark.Conflict
            assigned -> AvailabilityMark.Assigned
            away -> AvailabilityMark.Away
            else -> AvailabilityMark.None
        }
    }
}

/** The four marks of the matrix (UX §6), each with a shape and words so colour is never the only signal. */
enum class AvailabilityMark(val words: String) {
    Conflict("Asignado y no disponible"),
    Assigned("Asignado"),
    Away("No disponible"),
    None("Sin asignar y sin marcar"),
}

sealed interface AvailabilityReadOutcome {
    data class Loaded(val answer: AvailabilityAnswer) : AvailabilityReadOutcome
    /** `503`: the server could not read its sources (the server's sentence, when it gave one). */
    data class Unavailable(val message: String?) : AvailabilityReadOutcome
    data object Forbidden : AvailabilityReadOutcome
    /** A lost answer or anything unreadable. */
    data object Failed : AvailabilityReadOutcome

    companion object {
        fun from(status: Int, body: ByteArray): AvailabilityReadOutcome = when (status) {
            in 200..299 -> try {
                Loaded(BackstageJson.decodeFromString(AvailabilityAnswer.serializer(), body.decodeToString()))
            } catch (e: Exception) {
                Failed
            }
            403 -> Forbidden
            503 -> Unavailable(jsonObject(body)?.text("message"))
            else -> Failed
        }
    }
}

// MARK: The writes (D6, D7, D8)

/** «Aplicar», «Aplicar esta», «Aplicar de todos modos»: the read's option, echoed. */
data class AvailabilityApplyBody(
    val key: AvailabilityKey,
    val rev: String,
    val replacements: List<AvailabilityReplacement>,
    val waive: String?,
) {
    /** Keys sorted; `waive` only for a fallback. */
    fun encoded(): ByteArray {
        val out = sortedMapOf<String, JsonElement>(
            "key" to key.json(),
            "rev" to JsonPrimitive(rev),
            "replacements" to JsonArray(replacements.map { it.json() }),
        )
        waive?.let { out["waive"] = JsonPrimitive(it) }
        return JsonObject(out).toString().encodeToByteArray()
    }

    companion object {
        fun of(conflict: AvailabilityOpen, option: AvailabilityOption): AvailabilityApplyBody =
            AvailabilityApplyBody(conflict.key, conflict.roleRev, option.replacements, null)

        fun of(conflict: AvailabilityOpen, fallback: AvailabilityFallback): AvailabilityApplyBody =
            AvailabilityApplyBody(conflict.key, conflict.roleRev, fallback.replacements, fallback.waive)
    }
}

/** «Mantener así» (`kept: true`) and «Deshacer» (`kept: false`). `rev` is the RECORD's revision, absent with no record. */
data class AvailabilityKeepBody(
    val key: AvailabilityKey,
    val serviceKind: String,
    val published: Boolean,
    val kept: Boolean,
    val rev: String?,
) {
    fun encoded(): ByteArray {
        val out = sortedMapOf<String, JsonElement>(
            "key" to key.json(),
            "serviceKind" to JsonPrimitive(serviceKind),
            "published" to JsonPrimitive(published),
            "kept" to JsonPrimitive(kept),
        )
        rev?.let { out["rev"] = JsonPrimitive(it) }
        return JsonObject(out).toString().encodeToByteArray()
    }

    companion object {
        fun keep(conflict: AvailabilityOpen): AvailabilityKeepBody =
            AvailabilityKeepBody(conflict.key, conflict.serviceKind, conflict.published, true, conflict.recordRev)

        fun undo(kept: AvailabilityKept): AvailabilityKeepBody =
            AvailabilityKeepBody(kept.key, kept.serviceKind, kept.published, false, kept.recordRev)
    }
}

sealed interface AvailabilityWriteOutcome {
    data object Done : AvailabilityWriteOutcome
    /** `409 changed`: the service moved under the screen. */
    data class Changed(val message: String) : AvailabilityWriteOutcome
    /** Any other refusal, in the server's words (`unjudgeable`, a seat clash, `refused`). */
    data class Refused(val message: String) : AvailabilityWriteOutcome
    data object Forbidden : AvailabilityWriteOutcome
    /** `503`: refused before the writer ran: nothing was written. */
    data object NotSaved : AvailabilityWriteOutcome
    /** No answer, a timeout, a `500 unknown`, a `502`/`504`, or a body that is not the door's: only a reread can tell. */
    data object Unknown : AvailabilityWriteOutcome

    companion object {
        fun from(status: Int, body: ByteArray): AvailabilityWriteOutcome {
            val answer = jsonObject(body)
            return when (status) {
                in 200..299 -> if (answer?.flag("ok") == true) Done else Unknown
                403 -> Forbidden
                503 -> NotSaved
                in 400..499 -> when {
                    answer == null -> Unknown
                    answer.text("code") == "changed" -> Changed(answer.text("message") ?: AvailabilityCopy.CHANGED)
                    else -> Refused(answer.text("message") ?: AvailabilityCopy.NOT_SAVED)
                }
                else -> Unknown
            }
        }
    }
}

sealed interface AvailabilitySweepOutcome {
    data class Done(val message: String) : AvailabilitySweepOutcome
    data class Failed(val message: String) : AvailabilitySweepOutcome
    data object Forbidden : AvailabilitySweepOutcome

    companion object {
        fun from(status: Int, body: ByteArray): AvailabilitySweepOutcome {
            if (status == 403) return Forbidden
            val answer = jsonObject(body)
            if (status in 200..299 && answer?.flag("ok") == true) return Done(answer.text("message") ?: AvailabilityCopy.SWEPT)
            return Failed(answer?.text("message") ?: AvailabilityCopy.SWEEP_FAILED)
        }
    }
}

private fun jsonObject(body: ByteArray): JsonObject? =
    runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun JsonObject.flag(key: String): Boolean? = (this[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

/** «Sábado 12 dic» → «sábado 12 dic», for «no puede el …». */
fun String.lowercasedFirst(): String = if (isEmpty()) this else substring(0, 1).lowercase() + substring(1)

// MARK: Copy (the phone's own words, copied exactly from the iPhone; every other sentence is the server's)

object AvailabilityCopy {
    const val TITLE = "Disponibilidad del equipo"
    const val ENTRY_SUBTITLE = "Quién no puede y quién lo cubre"
    const val LOADING = "Cargando disponibilidad"
    const val NO_DATA = "SIN DATOS"
    const val LOAD_FAILED = "No se pudo cargar la disponibilidad. No podemos confirmar si hay conflictos."
    const val RETRY = "Reintentar"
    const val FORBIDDEN = "Ya no tienes acceso de administrador."
    const val NOBODY = "alguien que ya no está en la lista"
    const val LEDE = "No cambio ningún servicio por mi cuenta: tú decides. «Aplicar» guarda el cambio como si lo hicieras en Servicios."
    const val EMPTY_CONFLICTS = "Nadie asignado tiene marcada una fecha en la que le toca servir."
    const val FALLBACK_INTRO = "Nadie pasa todas las reglas. Estas opciones rompen alguna; aplícala solo si estás de acuerdo:"
    const val EMPTY_SEAT = "queda vacío"
    const val CHANGED = "El servicio cambió; vuelve a revisar."
    const val NOT_SAVED = "No se pudo guardar. Intenta de nuevo."
    const val UNKNOWN = "No sabemos si se guardó."
    const val CHECK = "Comprobar"
    const val SETTLED = "Ya no está pendiente."
    const val KEPT_TOAST = "Se queda así; no te lo vuelvo a proponer."
    const val UNDONE_TOAST = "Listo: la próxima revisión lo vuelve a juzgar."
    const val SWEPT = "Revisado."
    const val SWEEP_FAILED = "No se pudo revisar. Intenta de nuevo."
    const val SWEEP_HINT = "Vuelve a juzgar todos los conflictos y avisa de los nuevos."
    const val SWEEP_TITLE = "Revisar ahora"
    const val SWEEPING = "Revisando…"
    const val SAVING = "Guardando…"
    const val STALE_WRITES = "Actualiza antes de aplicar."
    const val UNCHECKED_FOOT = "Algunos servicios quedaron sin revisar. «Revisar ahora» o volver a cargar los retoma."
    const val APPLIED_LEDE = "Solo servicios por venir."
    const val NO_OTHER = "No hay otra opción que pase las reglas."
    const val CONFIRM_FOOT = "Se vuelve a revisar al guardar; si algo cambió, no se aplica."
    const val NO_SERVICES = "No hay servicios próximos."
    const val NO_PEOPLE = "Sin datos para mostrar."
    const val NO_MATCH = "Nadie se llama así."
    const val OPEN_SERVICE = "Abrir el servicio"
    const val KEEP = "Mantener así"

    fun applied(service: String): String = "Aplicado en el ${service.lowercasedFirst()}."

    fun stale(time: String): String = "No se pudo actualizar. Lo que ves es de las $time."

    fun keepDetail(name: String): String = "$name sirve ese día aunque lo marcó. No te lo vuelvo a proponer mientras ese conflicto siga."

    fun keptRow(name: String, service: String): String = "$name sirve el ${service.lowercasedFirst()} aunque lo marcó como no disponible."

    fun publishedLine(published: Boolean): String =
        if (published) "El servicio está publicado: el equipo ve el cambio en cuanto se guarda." else "El servicio es un borrador."

    fun state(published: Boolean): String = if (published) "publicado" else "borrador"

    /** «1 conflicto», «3 conflictos». */
    fun conflicts(n: Int): String = if (n == 1) "1 conflicto" else "$n conflictos"

    /** «Anel y Lia no pueden», «Anel, Lia y 2 más no pueden». */
    fun cannot(names: List<String>): String {
        if (names.size <= 3) return "${joinNames(names)} ${if (names.size == 1) "no puede" else "no pueden"}"
        return "${names.take(2).joinToString(", ")} y ${names.size - 2} más no pueden"
    }

    fun otherPeople(n: Int): String =
        if (n == 1) "Otra persona no está asignada ni marcó este día." else "Los otros $n no están asignados ni marcaron este día."
}
