package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray

// «Planear Kids» (K2), the iPhone's API/Kids.swift (planner and manager parts) ported: the month
// (`GET /api/app/v1/kids/planner`), the generator (`POST …/kids/generate`), a Sunday's save (`PUT …/kids/sundays/{date}`),
// the pairs (`POST …/kids/pairs`, `PATCH …/kids/pairs/{id}`) and a volunteer's days
// (`POST …/kids/people/{token}/availability`). Pair ids cross; people cross as `app-kids` tokens, never ids. The planner's
// view is a twin of the web's `buildPlannerView` + `kidsPlannerLabels`, pinned by `native/contract/kids-planner-cases.json`;
// the server never trusts it, so a twin that drifts shows a wrong label, never a bad write. Held in memory only.

/** A Kids seat (`KIDS_SEATS`): «Enseñanza» and the three rooms. A room is a seat too. */
@Serializable
enum class KidsSeat(val wire: String, val label: String) {
    @SerialName("ensenanza") Ensenanza("ensenanza", "Enseñanza"),
    @SerialName("chiquitos") Chiquitos("chiquitos", "RG Chiquitos"),
    @SerialName("medianos") Medianos("medianos", "RG Medianos"),
    @SerialName("grandes") Grandes("grandes", "RG Grandes"),
    ;

    companion object {
        val rooms: List<KidsSeat> = listOf(Chiquitos, Medianos, Grandes)

        fun from(wire: String?): KidsSeat? = entries.firstOrNull { it.wire == wire }
    }
}

/** One Sunday's seats: seat → pair id; a missing key is an empty seat (`KidsAssignment.seats`). */
typealias KidsSeats = Map<String, String>

// The wire (D2, D3)

/** A saved Sunday's state: what the stale check compares (D4a). */
@Serializable
data class KidsSavedState(val seats: KidsSeats = emptyMap(), val published: Boolean = false) {
    fun json(): JsonObject = JsonObject(
        mapOf(
            "seats" to JsonObject(seats.mapValues { JsonPrimitive(it.value) }),
            "published" to JsonPrimitive(published),
        ),
    )
}

@Serializable
data class KidsSavedSunday(val date: String, val published: Boolean = false, val seats: KidsSeats = emptyMap()) {
    val state: KidsSavedState get() = KidsSavedState(seats, published)
}

@Serializable
data class KidsAssignment(val date: String, val seats: KidsSeats = emptyMap())

/**
 * A pair as the planner reads it: one slot per stored member, a token or null (left Kids, A8); `order` is the pair's rank
 * in the web's `localeCompare` order of ids, the twin's tie-break.
 */
@Serializable
data class KidsWirePair(
    val id: String,
    val name: String,
    /** Null only for a stored pair with no valid room; such a pair is in no pool. */
    val room: KidsSeat? = null,
    val active: Boolean = true,
    val order: Int = 0,
    val members: List<String?> = emptyList(),
) {
    /** The twin's member keys: the token, or `null:<pairId>` for a member who left Kids (A8). */
    val memberKeys: List<String> get() = members.map { it ?: "null:$id" }
}

@Serializable
data class KidsPerson(
    val token: String,
    val name: String,
    /** Every day this person marked as away (`unavailableDates`); never the note. */
    val away: List<String> = emptyList(),
)

@Serializable
data class KidsPlannerBody(
    val month: String,
    val today: String,
    val sundays: List<String> = emptyList(),
    val saved: List<KidsSavedSunday> = emptyList(),
    val history: List<KidsAssignment> = emptyList(),
    val pairs: List<KidsWirePair> = emptyList(),
    val people: List<KidsPerson> = emptyList(),
) {
    fun pair(id: String): KidsWirePair? = pairs.firstOrNull { it.id == id }
    fun person(token: String): KidsPerson? = people.firstOrNull { it.token == token }

    /**
     * How many people publishing [date] tells (`kidsSundayPush.ts`): everyone in its pairs, once each, and nobody for a
     * day that has gone.
     */
    fun told(date: String, seats: KidsSeats): Int =
        if (date < today) 0 else seats.values.mapNotNull(::pair).flatMap { it.members }.filterNotNull().distinct().size
}

@Serializable
data class KidsWarning(
    val date: String,
    val seat: KidsSeat,
    val pairId: String,
    /** The member serving worship that day, or null when they left Kids (A8: the pair's «—» slot). */
    val member: String? = null,
) {
    val memberKey: String get() = member ?: "null:$pairId"
}

@Serializable
data class KidsSlot(val date: String, val seat: KidsSeat)

@Serializable
data class KidsProposal(
    val proposal: List<KidsAssignment> = emptyList(),
    val warnings: List<KidsWarning> = emptyList(),
    val unfillable: List<KidsSlot> = emptyList(),
    val seed: Int = 0,
    val fingerprint: String? = null,
    val exhausted: Boolean = false,
)

// What the phone sends (D3, D4)

data class KidsGenerateBody(val month: String, val seed: Int, val exclude: List<String>) {
    fun encoded(): ByteArray = JsonObject(
        mapOf("month" to JsonPrimitive(month), "seed" to JsonPrimitive(seed), "exclude" to JsonArray(exclude.map(::JsonPrimitive))),
    ).toString().encodeToByteArray()
}

/**
 * `PUT …/sundays/{date}`: the on-screen seats, an optional `published`, and what the phone saw (`seen`, null when no
 * saved Sunday): the door refuses with `changed` when the stored Sunday differs (D4a).
 */
data class KidsSundayBody(val seats: KidsSeats, val published: Boolean? = null, val seen: KidsSavedState?) {
    fun json(): JsonObject = JsonObject(
        buildMap {
            put("seats", JsonObject(seats.mapValues { JsonPrimitive(it.value) }))
            published?.let { put("published", JsonPrimitive(it)) }
            // `null` is a statement («I saw no saved Sunday»), never an omission.
            put("seen", seen?.json() ?: JsonNull)
        },
    )

    fun encoded(): ByteArray = json().toString().encodeToByteArray()
}

data class KidsPairCreateBody(val name: String, val room: KidsSeat, val members: List<String>) {
    fun encoded(): ByteArray = JsonObject(
        mapOf("name" to JsonPrimitive(name), "room" to JsonPrimitive(room.wire), "members" to JsonArray(members.map(::JsonPrimitive))),
    ).toString().encodeToByteArray()
}

/** Only the fields that changed (D4c). */
data class KidsPairPatchBody(
    val name: String? = null,
    val room: KidsSeat? = null,
    val members: List<String>? = null,
    val active: Boolean? = null,
) {
    val isEmpty: Boolean get() = name == null && room == null && members == null && active == null

    fun json(): JsonObject = JsonObject(
        buildMap {
            name?.let { put("name", JsonPrimitive(it)) }
            room?.let { put("room", JsonPrimitive(it.wire)) }
            members?.let { put("members", JsonArray(it.map(::JsonPrimitive))) }
            active?.let { put("active", JsonPrimitive(it)) }
        },
    )

    fun encoded(): ByteArray = json().toString().encodeToByteArray()
}

data class KidsAwayChange(val date: String, val away: Boolean)

data class KidsAbsencesBody(val changes: List<KidsAwayChange>) {
    fun encoded(): ByteArray = JsonObject(
        mapOf(
            "changes" to JsonArray(changes.map { JsonObject(mapOf("date" to JsonPrimitive(it.date), "away" to JsonPrimitive(it.away))) }),
        ),
    ).toString().encodeToByteArray()
}

// Answers (D5). A read is a [CalendarRead]: 200 the body, 403/404 the account no longer here, anything else failed.

/** A write, in the phone's terms. `Done` is what each door answers on success. */
sealed interface KidsWrite<out T> {
    data class Done<T>(val value: T) : KidsWrite<T>
    /** 409 `changed` (D4a): the Sunday as stored now (null = no saved Sunday); nothing was written. */
    data class Changed(val current: KidsSavedState?) : KidsWrite<Nothing>
    /** 409 `busy` (D4d): two re-reads lost to another save. */
    data class Busy(val line: String) : KidsWrite<Nothing>
    /** 400 / 404 / 409 `duplicate`: the door's or the writer's words; nothing was written. */
    data class Refused(val line: String) : KidsWrite<Nothing>
    /** The guard's 403: this account no longer plans Kids. */
    data object NoAccess : KidsWrite<Nothing>
    /** 503 `temporarily_unavailable`: nothing ran. */
    data object NotRun : KidsWrite<Nothing>
    /** The answer was lost or the writer threw: it may have landed. Never repeated blindly. */
    data object Unknown : KidsWrite<Nothing>

    companion object {
        fun <T> from(status: Int, body: ByteArray, done: (JsonObject) -> T?): KidsWrite<T> {
            val obj = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) }.getOrNull() as? JsonObject
            if (status in 200..299) {
                val value = obj?.let(done) ?: return Unknown
                return Done(value)
            }
            val error = obj.text("error").orEmpty()
            val words = obj.text("message")?.trim().orEmpty()
            return when {
                status == 409 && error == "changed" -> Changed(
                    (obj?.get("current") as? JsonObject)?.let { runCatching { BackstageJson.decodeFromJsonElement(KidsSavedState.serializer(), it) }.getOrNull() },
                )
                status == 409 && error == "busy" -> Busy(words.ifEmpty { KidsCopy.BUSY })
                status == 409 || status == 400 -> Refused(words.ifEmpty { KidsCopy.NOT_SAVED })
                status == 404 && error == "gone" -> Refused(words.ifEmpty { KidsCopy.GONE })
                status == 403 || status == 404 -> NoAccess
                status == 503 && error == "unknown" -> Unknown
                status == 503 -> NotRun
                else -> Unknown
            }
        }
    }
}

private fun JsonObject?.text(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

private fun JsonObject.ok(): Boolean = (this["ok"] as? JsonPrimitive)?.booleanOrNull == true

object KidsAnswers {
    /** `{ ok, saved: { seats, published } }` (D4a). */
    fun sunday(status: Int, body: ByteArray): KidsWrite<KidsSavedState> = KidsWrite.from(status, body) { obj ->
        val saved = obj["saved"] as? JsonObject
        if (!obj.ok() || saved == null) null
        else runCatching { BackstageJson.decodeFromJsonElement(KidsSavedState.serializer(), saved) }.getOrNull()
    }

    fun created(status: Int, body: ByteArray): KidsWrite<String> = KidsWrite.from(status, body) { obj ->
        if (obj.ok()) obj.text("id") else null
    }

    fun edited(status: Int, body: ByteArray): KidsWrite<Boolean> = KidsWrite.from(status, body) { obj -> if (obj.ok()) true else null }

    fun away(status: Int, body: ByteArray): KidsWrite<List<String>> = KidsWrite.from(status, body) { obj ->
        val away = obj["away"] as? JsonArray
        if (!obj.ok() || away == null) null
        else away.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return@from null }
    }
}

// The words

object KidsCopy {
    const val TITLE = "Oasis Kids"
    const val NO_SUNDAYS = "Aún no hay domingos publicados"
    const val FAILED = "No pudimos leer los domingos en este momento. Intenta de nuevo más tarde."
    const val UNAVAILABLE = "Oasis Kids ya no está disponible para tu cuenta."
    const val MONTH_FAILED = "No se pudo cargar el mes."
    const val LOST_ACCESS = "Ya no tienes acceso a planear Kids."
    const val NOT_SAVED = "No se pudo guardar. Intenta de nuevo."
    const val GONE = "Eso ya no existe. Vuelve a cargar el mes."
    const val BUSY = "Alguien más está guardando estos días. Intenta de nuevo."
    const val UNKNOWN = "No se pudo confirmar si se guardó."
    const val UNKNOWN_CREATE = "No se pudo confirmar si se creó la pareja. Revisa la lista antes de crearla otra vez."
    const val CHANGED = "Este domingo cambió mientras lo editabas. Revisa y guarda otra vez."
    const val UNSAVED = "Cambios sin guardar"
    const val LEAVE = "¿Salir sin guardar?"
    const val NO_MONTH_SUNDAYS = "Este mes no tiene domingos que planear."
    const val GENERATOR_MISSED = "El generador no pudo llenar este lugar."
    const val OUT_OF_ROTATION = "Fuera de la rotación"
    const val EXHAUSTED = "No hay más opciones distintas por ahora. Mueve una pareja a mano, cambia disponibilidades o inténtalo otra vez."
    const val PROPOSED = "Propuesta lista. Revísala y guarda los borradores."
    const val ANOTHER = "Otra opción lista. Si no te convence, pide una más."
    const val EXPLAIN = "«Generar mes» y «Otra opción» solo proponen: ambas reemplazan todo lo que ves en pantalla, incluidos los cambios que hayas hecho a mano, y nada se guarda hasta que guardas o publicas. Publicar un domingo también guarda sus parejas. «Generar mes» siempre da el reparto más justo; «Otra opción» acomoda distinto a las parejas que llevan un descanso parecido, y solo repite a la que sirvió el domingo pasado cuando no queda nadie más disponible en esa sala."
    const val PUBLISH_FIRST = "Asigna al menos una pareja antes de publicar"
    const val ROOM_EMPTY = "Esta sala no tiene parejas registradas."
    const val ALL_PLACED = "Todas colocadas este mes."
    const val MANY_SEATS = "Tiene más de un domingo: cámbiala desde su domingo."
    const val NO_PEOPLE = "Todavía no hay miembros de Oasis Kids. Asígnales el ministerio desde el panel de equipo antes de armar parejas."
    const val MEMBERS_CHANGE = "Si la pareja ya está en domingos publicados, se le avisa a quien entra y a quien sale."
    const val PAIR_CREATED = "Pareja creada."
    const val PAIR_SAVED = "Pareja guardada."
    const val PAIR_RETIRED = "Pareja retirada."
    const val PAIR_BACK = "Pareja reactivada."

    /** The pair sheet's own checks (KidsPlannerViews.swift `KidsPairSheet.problem`). */
    const val PAIR_NEEDS_NAME = "La pareja necesita un nombre."
    const val PAIR_NEEDS_TWO = "Elige dos personas distintas de Oasis Kids."

    fun retireNote(name: String): String = "$name saldrá de todas las rotaciones futuras. Su historial se conserva y puedes reactivarla después."

    /** «Te toca — RG Medianos». */
    fun turn(seats: List<String>): String = "Te toca — ${joinNames(seats)}"

    /** «Domingo 14 de diciembre» (the web's `formatSunday`). */
    fun sunday(iso: String): String = ServiceDay.longLabel(iso).capitalizedFirst()

    /** «Diciembre 2026». */
    fun monthTitle(month: String): String = ServiceDay.monthHeader("$month-01")

    const val BACK_TO_DRAFT = "Domingo vuelto a borrador."

    /** [published]: some of them were already published, so they are not drafts. */
    fun saved(count: Int, published: Boolean = false): String =
        "${if (published) "Cambios guardados" else "Borradores guardados"} ($count domingo(s))."

    // Since 2026-12-21 a Kids Sunday pushes (`app/utils/kidsSundayPush.ts`): publishing tells everyone on it, changing
    // a published one tells who enters and who leaves; an unpublish and a day already past tell nobody.

    /** «¿Publicar el domingo 13 de diciembre?» / «¿Despublicar …?». */
    fun askPublish(date: String, next: Boolean): String = "¿${if (next) "Publicar" else "Despublicar"} el ${ServiceDay.longLabel(date)}?"

    /** Who hears about it, under [askPublish]. [today]: Mexico City's day. */
    fun publishNotice(date: String, next: Boolean, today: String): String = when {
        !next -> "Los voluntarios dejan de verlo y no se avisa a nadie. Si lo vuelves a publicar, se les avisa otra vez."
        date < today -> "Los voluntarios ya lo van a ver. Ese domingo ya pasó: no se avisa a nadie."
        else -> "Los voluntarios ya lo van a ver, y a quienes les toca les llega una notificación."
    }

    /** The web's words for a save that left Sundays behind. */
    fun notSavedSundays(dates: List<String>): String = "No se guardaron ${dates.size} domingo(s): ${dates.joinToString(", ") { sunday(it) }}."

    fun publishedWarning(count: Int): String =
        "${if (count == 1) "1 domingo ya está publicado" else "$count domingos ya están publicados"}: los voluntarios verán el cambio al momento, y a quien entra o sale le llega una notificación."

    fun active(count: Int): String = "$count activa(s)"

    fun upcomingAway(count: Int): String =
        if (count == 0) "Sin fechas próximas marcadas como no disponible." else "$count fecha(s) próxima(s) marcada(s) como no disponible."

    fun awaySaved(name: String): String = "Disponibilidad de $name guardada."
}

// The planner's view (the web's `buildPlannerView`, D6)

/** Why a pair cannot take a seat (`PairBlock`). */
@Serializable(with = KidsBlockSerializer::class)
sealed interface KidsBlock {
    data class Unavailable(val memberNames: List<String>) : KidsBlock
    data class Seated(val seat: KidsSeat) : KidsBlock
    data class WrongRoom(val room: KidsSeat) : KidsBlock
    data object Retired : KidsBlock
    data object AwayAllMonth : KidsBlock
}

object KidsBlockSerializer : KSerializer<KidsBlock> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("KidsBlock")

    override fun deserialize(decoder: Decoder): KidsBlock {
        val obj = (decoder as JsonDecoder).decodeJsonElement() as? JsonObject ?: throw kotlinx.serialization.SerializationException("block")
        fun seat(key: String) = KidsSeat.from(obj.text(key)) ?: throw kotlinx.serialization.SerializationException("seat")
        return when (obj.text("kind")) {
            "unavailable" -> KidsBlock.Unavailable(obj["memberNames"]?.jsonArray?.map { (it as JsonPrimitive).content }.orEmpty())
            "seated" -> KidsBlock.Seated(seat("seat"))
            "wrong-room" -> KidsBlock.WrongRoom(seat("room"))
            "retired" -> KidsBlock.Retired
            "away-all-month" -> KidsBlock.AwayAllMonth
            else -> throw kotlinx.serialization.SerializationException("unknown block")
        }
    }

    override fun serialize(encoder: Encoder, value: KidsBlock) {
        val obj: JsonElement = when (value) {
            is KidsBlock.Unavailable -> JsonObject(mapOf("kind" to JsonPrimitive("unavailable"), "memberNames" to JsonArray(value.memberNames.map(::JsonPrimitive))))
            is KidsBlock.Seated -> JsonObject(mapOf("kind" to JsonPrimitive("seated"), "seat" to JsonPrimitive(value.seat.wire)))
            is KidsBlock.WrongRoom -> JsonObject(mapOf("kind" to JsonPrimitive("wrong-room"), "room" to JsonPrimitive(value.room.wire)))
            KidsBlock.Retired -> JsonObject(mapOf("kind" to JsonPrimitive("retired")))
            KidsBlock.AwayAllMonth -> JsonObject(mapOf("kind" to JsonPrimitive("away-all-month")))
        }
        (encoder as JsonEncoder).encodeJsonElement(obj)
    }
}

/** A pair as the view takes it (`RotationPair & { active }`, plus the server's `order`). */
@Serializable
data class KidsViewPair(
    val id: String,
    val name: String,
    val room: KidsSeat,
    val memberIds: List<String>,
    val active: Boolean,
    val order: Int,
)

@Serializable
data class KidsViewInput(
    val sundays: List<String>,
    val pairs: List<KidsViewPair>,
    val assignments: List<KidsAssignment>,
    val unavailable: Map<String, List<String>> = emptyMap(),
    val memberNames: Map<String, String> = emptyMap(),
    val history: List<KidsAssignment> = emptyList(),
    val worshipAssignments: Map<String, List<String>>? = null,
)

@Serializable
data class KidsPairOption(
    val pairId: String,
    val name: String,
    val room: KidsSeat,
    val memberIds: List<String>,
    val weeksSince: Int? = null,
    val weeksSinceLabel: String,
    val block: KidsBlock? = null,
    val worshipOverlap: List<String> = emptyList(),
)

@Serializable
data class KidsSeatView(
    val date: String,
    val seat: KidsSeat,
    val assignedPairId: String? = null,
    val options: List<KidsPairOption> = emptyList(),
    val unfillableReason: String? = null,
) {
    /** The first selectable option: «le toca». */
    val nextUpId: String? get() = options.firstOrNull { it.block == null }?.pairId
}

@Serializable
data class KidsBenchSeat(val date: String, val seat: KidsSeat)

@Serializable
data class KidsBenchEntry(
    val pairId: String,
    val name: String,
    val room: KidsSeat,
    val memberIds: List<String>,
    val weeksSince: Int? = null,
    val weeksSinceLabel: String,
    val block: KidsBlock? = null,
    val worshipOverlap: List<String> = emptyList(),
    val nextUp: Boolean = false,
    val monthSeats: List<KidsBenchSeat> = emptyList(),
    val unavailableSundays: Int = 0,
)

@Serializable
data class KidsRoomBench(val disponibles: List<KidsBenchEntry> = emptyList(), val colocadas: List<KidsBenchEntry> = emptyList())

@Serializable
data class KidsPlannerView(
    val sundays: List<String>,
    val seats: List<KidsSeatView>,
    /** Keyed by room (`chiquitos`, `medianos`, `grandes`). */
    val bench: Map<String, KidsRoomBench>,
    val monthLoad: Map<String, Int>,
) {
    fun seat(date: String, seat: KidsSeat): KidsSeatView? = seats.firstOrNull { it.date == date && it.seat == seat }

    fun bench(room: KidsSeat): KidsRoomBench = bench[room.wire] ?: KidsRoomBench()
}

object KidsPlannerViewBuilder {
    /** Days since 1970-01-01 (Hinnant's days-from-civil), as the web's `epochDay`. */
    fun epochDay(iso: String): Int {
        val parts = iso.take(10).split("-").filter { it.isNotEmpty() }.map { it.toIntOrNull() ?: 0 }
        if (parts.size != 3) return 0
        val (year, month, day) = parts
        val shifted = year - if (month <= 2) 1 else 0
        val era = Math.floorDiv(shifted, 400)
        val yearOfEra = shifted - era * 400
        val dayOfYear = (153 * (month + if (month > 2) -3 else 9) + 2) / 5 + day - 1
        val dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear
        return era * 146_097 + dayOfEra - 719_468
    }

    /** `Math.round` of the week count (half up, as JavaScript rounds). */
    fun weeksBetween(from: String, to: String): Int = Math.floor((epochDay(to) - epochDay(from)).toDouble() / 7 + 0.5).toInt()

    fun weeksSinceLabel(weeks: Int?): String = when (weeks) {
        null -> "nunca"
        1 -> "hace 1 semana"
        else -> "hace $weeks semanas"
    }

    private fun unavailable(pair: KidsViewPair, date: String, away: Map<String, List<String>>): Boolean =
        pair.memberIds.any { away[it]?.contains(date) == true }

    fun build(input: KidsViewInput): KidsPlannerView {
        val pairs = input.pairs
        val byId = LinkedHashMap<String, KidsViewPair>().also { m -> pairs.forEach { m.putIfAbsent(it.id, it) } }
        val order = LinkedHashMap<String, Int>().also { m -> pairs.forEach { m.putIfAbsent(it.id, it.order) } }
        val seatsByDate = HashMap<String, KidsSeats>()
        for (a in input.assignments) seatsByDate[a.date] = a.seats
        val nameOf: (String) -> String = { input.memberNames[it] ?: it }

        // seat::pair → the dates it held that seat (history, then the window).
        val served = HashMap<String, MutableList<String>>()
        for (record in input.history + input.assignments) {
            for (seat in KidsSeat.entries) {
                val pairId = record.seats[seat.wire]
                if (pairId.isNullOrEmpty()) continue
                served.getOrPut("${seat.wire}::$pairId") { mutableListOf() }.add(record.date)
            }
        }
        fun lastServedBefore(seat: KidsSeat, pairId: String, date: String): String? {
            var latest: String? = null
            for (seen in served["${seat.wire}::$pairId"].orEmpty()) {
                if (seen < date && (latest == null || seen > latest)) latest = seen
            }
            return latest
        }

        fun option(pair: KidsViewPair, seat: KidsSeat, date: String): KidsPairOption {
            val weeks = lastServedBefore(seat, pair.id, date)?.let { weeksBetween(it, date) }
            val today = seatsByDate[date].orEmpty()
            val worship = input.worshipAssignments?.get(date).orEmpty()
            val block: KidsBlock? = when {
                !pair.active -> KidsBlock.Retired
                seat != KidsSeat.Ensenanza && pair.room != seat -> KidsBlock.WrongRoom(pair.room)
                unavailable(pair, date, input.unavailable) ->
                    KidsBlock.Unavailable(pair.memberIds.filter { input.unavailable[it]?.contains(date) == true }.map(nameOf))
                else -> KidsSeat.entries.firstOrNull { it != seat && today[it.wire] == pair.id }?.let { KidsBlock.Seated(it) }
            }
            return KidsPairOption(
                pairId = pair.id, name = pair.name, room = pair.room, memberIds = pair.memberIds,
                weeksSince = weeks, weeksSinceLabel = weeksSinceLabel(weeks), block = block,
                worshipOverlap = pair.memberIds.filter { it in worship }.map(nameOf),
            )
        }

        // Selectable first, then the longest wait («nunca» first), then the server's id order.
        fun compare(aBlocked: Boolean, aWeeks: Int?, aId: String, bBlocked: Boolean, bWeeks: Int?, bId: String): Int {
            if (aBlocked != bBlocked) return if (!aBlocked) -1 else 1
            val waitA = aWeeks?.toDouble() ?: Double.POSITIVE_INFINITY
            val waitB = bWeeks?.toDouble() ?: Double.POSITIVE_INFINITY
            if (waitA != waitB) return if (waitA > waitB) -1 else 1
            return (order[aId] ?: 0).compareTo(order[bId] ?: 0)
        }
        val optionOrder = Comparator<KidsPairOption> { a, b -> compare(a.block != null, a.weeksSince, a.pairId, b.block != null, b.weeksSince, b.pairId) }
        val benchOrder = Comparator<KidsBenchEntry> { a, b -> compare(a.block != null, a.weeksSince, a.pairId, b.block != null, b.weeksSince, b.pairId) }

        val seats = mutableListOf<KidsSeatView>()
        for (date in input.sundays) {
            for (seat in KidsSeat.entries) {
                val assigned = seatsByDate[date]?.get(seat.wire)
                val pool = pairs.filter { seat == KidsSeat.Ensenanza || it.room == seat }
                val candidates = pool.toMutableList()
                val stored = assigned?.let { byId[it] }
                if (stored != null && pool.none { it.id == stored.id }) candidates.add(stored)
                val options = candidates.map { option(it, seat, date) }.sortedWith(optionOrder)
                seats.add(
                    KidsSeatView(
                        date = date, seat = seat, assignedPairId = assigned, options = options,
                        unfillableReason = if (assigned == null && options.none { it.block == null }) "Sin parejas disponibles para ${seat.label}" else null,
                    ),
                )
            }
        }

        // The bench, scoped to the whole month.
        fun monthSeats(pairId: String): List<KidsBenchSeat> = buildList {
            for (date in input.sundays) {
                val today = seatsByDate[date].orEmpty()
                for (seat in KidsSeat.entries) if (today[seat.wire] == pairId) add(KidsBenchSeat(date, seat))
            }
        }
        val bench = LinkedHashMap<String, KidsRoomBench>()
        for (room in KidsSeat.rooms) {
            val anchor = input.sundays.firstOrNull()
            if (anchor == null) {
                bench[room.wire] = KidsRoomBench()
                continue
            }
            val entries = pairs.filter { it.room == room }.map { pair ->
                val weeks = lastServedBefore(pair.room, pair.id, anchor)?.let { weeksBetween(it, anchor) }
                val away = input.sundays.count { unavailable(pair, it, input.unavailable) }
                val block: KidsBlock? = if (!pair.active) KidsBlock.Retired else if (away == input.sundays.size) KidsBlock.AwayAllMonth else null
                KidsBenchEntry(
                    pairId = pair.id, name = pair.name, room = pair.room, memberIds = pair.memberIds,
                    weeksSince = weeks, weeksSinceLabel = weeksSinceLabel(weeks), block = block, worshipOverlap = emptyList(),
                    nextUp = false, monthSeats = monthSeats(pair.id), unavailableSundays = away,
                )
            }.sortedWith(benchOrder)
            val free = entries.filter { it.monthSeats.isEmpty() }
            val nextUp = free.firstOrNull { it.block == null }?.pairId
            bench[room.wire] = KidsRoomBench(
                disponibles = free.map { it.copy(nextUp = it.pairId == nextUp) },
                colocadas = entries.filter { it.monthSeats.isNotEmpty() },
            )
        }

        val load = LinkedHashMap<String, Int>()
        for (pair in pairs) load[pair.id] = 0
        val window = input.sundays.toSet()
        for (a in input.assignments) {
            if (a.date !in window) continue
            for (seat in KidsSeat.entries) {
                val pairId = a.seats[seat.wire]
                if (!pairId.isNullOrEmpty()) load[pairId] = (load[pairId] ?: 0) + 1
            }
        }
        return KidsPlannerView(input.sundays, seats, bench, load)
    }
}

/** The web's `kidsPlannerLabels`. */
object KidsLabels {
    fun block(block: KidsBlock): String = when (block) {
        is KidsBlock.Unavailable -> when (block.memberNames.size) {
            0 -> "No disponible ese domingo"
            1 -> "${block.memberNames[0]} no disponible"
            else -> "${block.memberNames.joinToString(" y ")} no disponibles"
        }
        is KidsBlock.Seated -> "Ya tiene ${block.seat.label}"
        is KidsBlock.WrongRoom -> "Es de ${block.room.label}"
        KidsBlock.Retired -> "Pareja retirada"
        KidsBlock.AwayAllMonth -> "No disponible este mes"
    }

    fun overlap(names: List<String>): String? = if (names.isEmpty()) null else "También en alabanza: ${names.joinToString(" y ")}"

    fun load(count: Int): String? = when {
        count <= 0 -> null
        count == 1 -> "1 domingo este mes"
        else -> "$count domingos este mes"
    }

    fun monthSeats(seats: List<KidsBenchSeat>): String? =
        if (seats.isEmpty()) null else seats.joinToString(" · ") { "Dom ${it.date.takeLast(2).toIntOrNull() ?: 0} (${it.seat.label})" }

    fun absence(count: Int): String? = when {
        count <= 0 -> null
        count == 1 -> "No disponible 1 domingo"
        else -> "No disponible $count domingos"
    }

    data class Placement(val ok: Boolean, val reason: String?)

    /** May this pair take this seat (the web's `canPlace`): a move out of another seat of the SAME Sunday is allowed. */
    fun canPlace(seatView: KidsSeatView, pairId: String, from: KidsBenchSeat?): Placement {
        val option = seatView.options.firstOrNull { it.pairId == pairId } ?: return Placement(false, "Esa pareja no pertenece a este lugar")
        val block = option.block ?: return Placement(true, null)
        if (block is KidsBlock.Seated && from != null && from.date == seatView.date && from.seat == block.seat) return Placement(true, null)
        return Placement(false, block(block))
    }
}

// The board (K2's state, pure)

/**
 * «Domingos»: the saved state, the seats on screen, the generator's state. Immutable (every edit answers a new board), so
 * the save loop's rules are tested without a network (D4a, A9).
 */
data class KidsBoard(
    val body: KidsPlannerBody,
    /** The Sunday as stored, per date (absent = never saved). */
    val saved: Map<String, KidsSavedState>,
    /** What the screen shows, per date. */
    val screen: Map<String, KidsSeats>,
    val warnings: List<KidsWarning> = emptyList(),
    val unfillable: Set<KidsSlot> = emptySet(),
    /** «Opción N»: 0 = nothing proposed yet. */
    val option: Int = 0,
    val nextSeed: Int = 1,
    /** Every fingerprint shown for this month, oldest first; the door gets the last 50 (A17). */
    val shown: List<String> = emptyList(),
) {
    constructor(body: KidsPlannerBody) : this(body, savedOf(body), savedOf(body).mapValues { it.value.seats })

    val month: String get() = body.month
    val sundays: List<String> get() = body.sundays

    fun seats(date: String): KidsSeats = screen[date].orEmpty()
    fun published(date: String): Boolean = saved[date]?.published ?: false

    /** A Sunday whose screen differs from its stored state. An empty never-saved Sunday is not dirty (A9). */
    fun isDirty(date: String): Boolean {
        val now = seats(date)
        val stored = saved[date] ?: return now.isNotEmpty()
        return now != stored.seats
    }

    val dirtyDates: List<String> get() = sundays.filter(::isDirty)
    val isDirty: Boolean get() = dirtyDates.isNotEmpty()
    /** The changed Sundays that volunteers already see. */
    val dirtyPublished: List<String> get() = dirtyDates.filter(::published)

    /** What a save of this Sunday sends (the published flag only for «Publicar/Despublicar»). */
    fun request(date: String, published: Boolean? = null): KidsSundayBody = KidsSundayBody(seats(date), published, saved[date])

    // The view.

    val memberNames: Map<String, String>
        get() {
            val names = LinkedHashMap<String, String>()
            body.people.forEach { names.putIfAbsent(it.token, it.name) }
            for (pair in body.pairs) for (key in pair.memberKeys) if (key.startsWith("null:")) names[key] = "—"
            return names
        }

    val viewInput: KidsViewInput
        get() {
            val worship = LinkedHashMap<String, MutableList<String>>()
            for (w in warnings) worship.getOrPut(w.date) { mutableListOf() }.add(w.memberKey)
            return KidsViewInput(
                sundays = sundays,
                // A pair that is not exactly two people is not in the pool, as on the web.
                pairs = body.pairs.mapNotNull { pair ->
                    val room = pair.room
                    if (pair.members.size != 2 || room == null) null
                    else KidsViewPair(pair.id, pair.name, room, pair.memberKeys, pair.active, pair.order)
                },
                assignments = sundays.map { KidsAssignment(it, seats(it)) },
                unavailable = LinkedHashMap<String, List<String>>().also { m -> body.people.forEach { m.putIfAbsent(it.token, it.away) } },
                memberNames = memberNames,
                history = body.history.filter { it.date < "$month-01" }.sortedBy { it.date },
                worshipAssignments = worship,
            )
        }

    val view: KidsPlannerView get() = KidsPlannerViewBuilder.build(viewInput)

    fun pairName(id: String): String = body.pair(id)?.name ?: "Pareja"

    /** The line under a seat: the view's reason, or the generator's miss. */
    fun note(view: KidsPlannerView, date: String, seat: KidsSeat): String? {
        view.seat(date, seat)?.unfillableReason?.let { return it }
        return if (KidsSlot(date, seat) in unfillable) KidsCopy.GENERATOR_MISSED else null
    }

    // Edits.

    /** Set or clear one seat (the picker's only write). */
    fun choose(date: String, seat: KidsSeat, pairId: String?): KidsBoard {
        val next = seats(date).toMutableMap()
        if (pairId != null) next[seat.wire] = pairId else next.remove(seat.wire)
        return copy(screen = screen + (date to next), unfillable = unfillable - KidsSlot(date, seat))
    }

    /** The generator's request: «Generar mes» is seed 0 and forgets; «Otra opción» asks past what was shown. */
    fun generateRequest(fresh: Boolean): KidsGenerateBody =
        if (fresh) KidsGenerateBody(month, 0, emptyList()) else KidsGenerateBody(month, nextSeed, shown.takeLast(MAX_EXCLUDE))

    /** Adopts a proposal; `adopted` false when the door said nothing new is left (the seed still moves on). */
    fun adopt(proposal: KidsProposal, fresh: Boolean): Adoption {
        if (proposal.exhausted) return Adoption(copy(nextSeed = proposal.seed), false)
        val nextScreen = screen.toMutableMap()
        for (a in proposal.proposal) nextScreen[a.date] = a.seats
        val base = if (fresh) emptyList() else shown
        return Adoption(
            copy(
                screen = nextScreen,
                warnings = proposal.warnings,
                unfillable = proposal.unfillable.toSet(),
                option = if (fresh) 1 else option + 1,
                nextSeed = proposal.seed + 1,
                shown = proposal.fingerprint?.let { base + it } ?: base,
            ),
            true,
        )
    }

    data class Adoption(val board: KidsBoard, val adopted: Boolean)

    // Answers.

    /** A Sunday the door stored: its answer becomes both the saved and the shown state. */
    fun landed(date: String, state: KidsSavedState): KidsBoard = copy(saved = saved + (date to state), screen = screen + (date to state.seats))

    /** 409 `changed`: the fresh stored state becomes the saved one; the screen keeps the person's seats. */
    fun changed(date: String, current: KidsSavedState?): KidsBoard = copy(
        saved = if (current == null) saved - date else saved + (date to current),
        screen = if (screen[date] == null) screen + (date to emptyMap()) else screen,
    )

    /**
     * A fresh read of the month. With `keepScreen`, a Sunday that was dirty keeps its on-screen seats (a re-read never
     * discards them, D4a); every other Sunday shows the new stored state.
     */
    fun reread(fresh: KidsPlannerBody, keepScreen: Boolean): KidsBoard {
        val sameMonth = fresh.month == month
        val keep = if (keepScreen && sameMonth) dirtyDates.associateWith { seats(it) } else emptyMap()
        val nextSaved = savedOf(fresh)
        val nextScreen = nextSaved.mapValues { it.value.seats }.toMutableMap()
        nextScreen.putAll(keep)
        val base = copy(body = fresh, saved = nextSaved, screen = nextScreen)
        return if (sameMonth) base else base.copy(warnings = emptyList(), unfillable = emptySet(), option = 0, nextSeed = 1, shown = emptyList())
    }

    /** A pair's or a person's change, read again, without touching the screen. */
    fun replaceRoster(fresh: KidsPlannerBody): KidsBoard = if (fresh.month != month) this else reread(fresh, keepScreen = true)

    companion object {
        const val MAX_EXCLUDE = 50

        private fun savedOf(body: KidsPlannerBody): Map<String, KidsSavedState> =
            LinkedHashMap<String, KidsSavedState>().also { m -> body.saved.forEach { m.putIfAbsent(it.date, it.state) } }
    }
}

/** The «Disponibilidad» section's edit: a volunteer's days as they stand and as the screen shows them (D4d). */
data class KidsAwayEdit(val token: String, val stored: Set<String>, val screen: Set<String>) {
    constructor(token: String, away: List<String>) : this(token, away.toSet(), away.toSet())

    val isDirty: Boolean get() = stored != screen

    fun toggle(date: String): KidsAwayEdit = copy(screen = if (date in screen) screen - date else screen + date)

    /** The changes by day, as end states, sorted. */
    val changes: List<KidsAwayChange>
        get() = ((screen - stored).map { KidsAwayChange(it, true) } + (stored - screen).map { KidsAwayChange(it, false) }).sortedBy { it.date }

    fun landed(away: List<String>): KidsAwayEdit = copy(stored = away.toSet(), screen = away.toSet())

    fun upcoming(today: String): Int = screen.count { it >= today }
}

/** A month grid, Monday first, with blanks before the 1st (the web's `KidsAvailabilityPanel`). Strings only. */
object KidsMonthGrid {
    val WEEKDAYS = listOf("L", "M", "M", "J", "V", "S", "D")

    fun shift(month: String, delta: Int): String {
        val parts = month.split("-").mapNotNull { it.toIntOrNull() }
        if (parts.size != 2) return month
        val zero = parts[0] * 12 + (parts[1] - 1) + delta
        val year = Math.floorDiv(zero, 12)
        return "%04d-%02d".format(year, zero - year * 12 + 1)
    }

    /** Null cells are the blanks before the first day. */
    fun cells(month: String): List<String?> {
        val first = ServiceDay.parse("$month-01") ?: return emptyList()
        val blanks = first.dayOfWeek.value - 1
        val days = first.lengthOfMonth()
        return List(blanks) { null } + (1..days).map { "$month-%02d".format(it) }
    }
}
