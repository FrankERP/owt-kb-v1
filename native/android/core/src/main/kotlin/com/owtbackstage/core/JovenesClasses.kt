package com.owtbackstage.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

// «Clases del grupo» (J2b), the iPhone's API/JovenesClasses.swift ported: a group's class rosters
// (`GET /api/app/v1/jovenes/classes`), «Recorrer»'s preview (`GET …/classes/{token}/shift`) and the class writes
// (`POST …/classes`, `PATCH …/classes/{token}`, `POST …/{token}/done`, `POST …/classes/book`, `POST …/{token}/shift`,
// `POST …/{token}/swap`; delete is J2a's `DELETE …/meetings/{token}`). The phone sends the web's FORM with people as
// `app-jovenes` tokens; the door builds every body with the web's own functions. The checks and the «Nuevo libro» rows
// are the web's, run here only to say what is wrong sooner and to show the list before «Crear»
// (`native/contract/jovenes-classes-cases.json` pins them). The server sends classes from 12 months back (the web's
// window); anything older stays on the web, as on the iPhone. Held in memory only.

// The wire (D1)

/**
 * A responsable on the wire: a member token, a typed name («Todos»), or nobody. `storedName` only draws «(ya no está en
 * Jóvenes)» for a stored person the list no longer has. Every key is sent, `null` included.
 */
@Serializable
data class ClassResponsable(val member: String? = null, val name: String? = null, val storedName: String? = null) {
    fun picked(choice: PlannerChoice): ClassResponsable = when (choice) {
        PlannerChoice.Nobody -> copy(member = null, name = null)
        is PlannerChoice.Member -> copy(member = choice.token, name = null)
        PlannerChoice.Typed -> copy(member = null, name = "")
    }

    companion object {
        val NOBODY = ClassResponsable()
    }
}

/** One responsable of «Nuevo libro»'s rotation: `{member, name}` exactly. */
@Serializable
data class ClassPick(val member: String? = null, val name: String? = null) {
    companion object {
        val NOBODY = ClassPick()

        fun of(choice: PlannerChoice): ClassPick = when (choice) {
            PlannerChoice.Nobody -> NOBODY
            is PlannerChoice.Member -> ClassPick(member = choice.token)
            PlannerChoice.Typed -> ClassPick(name = "")
        }
    }
}

/** The class's track (`LESSON_TRACKS`) and its words (`TRACK_LABEL`). */
@Serializable
enum class ClassTrack(val label: String) {
    @SerialName("libro") Libro("Libro"),
    @SerialName("corazon") Corazon("Corazón"),
    @SerialName("sin_clase") SinClase("No hubo clase"),
}

/** The web's `ClassForm`, with the responsable as a token. */
@Serializable
data class ClassForm(
    val group: String = "",
    val series: String = "",
    val date: String = "",
    val time: String = "",
    val place: String = "",
    val title: String = "",
    val track: ClassTrack = ClassTrack.Libro,
    val done: Boolean = false,
    val responsable: ClassResponsable = ClassResponsable(),
    val notes: String = "",
    val published: Boolean = false,
)

/** The web's `BookForm`, with each rotation member as a token. */
@Serializable
data class BookForm(
    val group: String = "",
    val series: String = "",
    val firstChapter: Int = 1,
    val count: Int = 10,
    val firstDate: String = "",
    val everyDays: Int = 7,
    val time: String = "",
    val place: String = "",
    val rotation: List<ClassPick> = listOf(ClassPick()),
    val published: Boolean = false,
)

@Serializable
data class ClassFace(val name: String, val photo: String? = null, val mine: Boolean = false)

/** One class as the web's card draws it. */
@Serializable
data class ClassCard(
    val token: String,
    val rev: String? = null,
    val date: String,
    val title: String? = null,
    val time: String? = null,
    val place: String? = null,
    val notes: String? = null,
    val published: Boolean = false,
    val track: ClassTrack = ClassTrack.Libro,
    val done: Boolean = false,
    /** `isOpenClass`: not held and not «No hubo clase»; «Recorrer» and «Cambiar con…» need it. */
    val open: Boolean = false,
    val responsable: ClassFace? = null,
    /** The people on the class who marked its date (ADR-0090; empty unless this reader may see it). */
    val awayNames: List<String> = emptyList(),
    val form: ClassForm = ClassForm(),
) {
    val isGap: Boolean get() = track == ClassTrack.SinClase
    /** The heading: the title, or the track's name. */
    val heading: String get() = title ?: track.label
}

@Serializable
data class ClassMonth(val month: String, val label: String = "", val classes: List<ClassCard> = emptyList())

/** One roster (`lesson.series`): «Anteriores» and the months to come (`splitRoster`). */
@Serializable
data class ClassRoster(
    val series: String,
    val held: Int = 0,
    val total: Int = 0,
    val past: List<ClassCard> = emptyList(),
    val months: List<ClassMonth> = emptyList(),
) {
    /** Every class of the roster, as the web's `r.classes` (past first). */
    val all: List<ClassCard> get() = past + months.flatMap { it.classes }
}

@Serializable
data class ClassesGroup(val id: String, val name: String, val monogram: String = "")

/** A member of the shown group. `away` crosses only where `awayVisibleTo` allows (D2). */
@Serializable
data class ClassesPerson(val token: String, val name: String, val away: List<String>? = null)

@Serializable
data class ClassesBody(
    val today: String,
    val group: String,
    val groups: List<ClassesGroup> = emptyList(),
    val rosters: List<ClassRoster> = emptyList(),
    val people: List<ClassesPerson> = emptyList(),
    val newClass: ClassForm = ClassForm(),
    val newBook: BookForm = BookForm(),
) {
    val groupName: String get() = groups.firstOrNull { it.id == group }?.name ?: group

    /** The person pickers' list, in J2a's shape (one group). */
    val pickerPeople: List<PlannerPerson> get() = people.map { PlannerPerson(it.token, it.name, listOf(group), it.away) }

    /** The roster on screen: the picked one while it exists, else the first (`groupRosters`' order). */
    fun roster(picked: String?): ClassRoster? = picked?.let { p -> rosters.firstOrNull { it.series == p } } ?: rosters.firstOrNull()

    fun personName(token: String?): String? = token?.let { t -> people.firstOrNull { it.token == t }?.name }
}

/** «Recorrer»'s preview (D3): the web's own `shiftPreview`, computed by the server. */
@Serializable
data class ShiftPreview(
    val rev: String? = null,
    val moves: List<Move> = emptyList(),
    val collisions: List<String> = emptyList(),
    val marker: String = "",
) {
    @Serializable
    data class Move(val token: String, val title: String? = null, val from: String, val to: String)
}

// Request bodies (D4)

private fun formJson(form: ClassForm) = PlannerWireJson.encodeToJsonElement(ClassForm.serializer(), form)

/** The token goes lower-case (the door's schema takes only `^[0-9a-f-]{36}$`). */
data class ClassCreateBody(val token: String, val form: ClassForm) {
    fun encoded(): ByteArray = JsonObject(mapOf("token" to JsonPrimitive(token.lowercase()), "form" to formJson(form))).toString().encodeToByteArray()
}

data class ClassUpdateBody(
    val rev: String,
    /** The stored class's date (the door reads that day to find it), never the form's new one. */
    val seenDate: String,
    val form: ClassForm,
) {
    fun encoded(): ByteArray = JsonObject(mapOf("rev" to JsonPrimitive(rev), "seenDate" to JsonPrimitive(seenDate), "form" to formJson(form))).toString().encodeToByteArray()
}

data class ClassDoneBody(val rev: String, val seenDate: String, val done: Boolean) {
    fun encoded(): ByteArray = JsonObject(mapOf("rev" to JsonPrimitive(rev), "seenDate" to JsonPrimitive(seenDate), "done" to JsonPrimitive(done))).toString().encodeToByteArray()
}

data class ClassShiftBody(val rev: String, val seenDate: String, val marker: String, val moves: List<String>) {
    fun encoded(): ByteArray = JsonObject(
        mapOf(
            "rev" to JsonPrimitive(rev),
            "seenDate" to JsonPrimitive(seenDate),
            "marker" to JsonPrimitive(marker),
            "moves" to JsonArray(moves.map(::JsonPrimitive)),
        ),
    ).toString().encodeToByteArray()
}

data class ClassSwapBody(val rev: String, val seenDate: String, val with: Other) {
    data class Other(val token: String, val rev: String, val seenDate: String)

    fun encoded(): ByteArray = JsonObject(
        mapOf(
            "rev" to JsonPrimitive(rev),
            "seenDate" to JsonPrimitive(seenDate),
            "with" to JsonObject(mapOf("token" to JsonPrimitive(with.token), "rev" to JsonPrimitive(with.rev), "seenDate" to JsonPrimitive(with.seenDate))),
        ),
    ).toString().encodeToByteArray()
}

data class BookChunkBody(val form: BookForm, val tokens: List<String>, val from: Int) {
    fun encoded(): ByteArray = JsonObject(
        mapOf(
            "form" to PlannerWireJson.encodeToJsonElement(BookForm.serializer(), form),
            "tokens" to JsonArray(tokens.map(::JsonPrimitive)),
            "from" to JsonPrimitive(from),
        ),
    ).toString().encodeToByteArray()
}

/** One class write, as the controller hands it to the client. */
sealed interface ClassWriteRequest {
    data class Create(val body: ClassCreateBody) : ClassWriteRequest
    data class Update(val token: String, val body: ClassUpdateBody) : ClassWriteRequest
    data class Done(val token: String, val body: ClassDoneBody) : ClassWriteRequest
    data class Shift(val token: String, val body: ClassShiftBody) : ClassWriteRequest
    data class Swap(val token: String, val body: ClassSwapBody) : ClassWriteRequest
    /** J2a's meeting DELETE (D4g). */
    data class Delete(val token: String, val body: PlannerDeleteBody) : ClassWriteRequest
}

// Answers (D5)

private fun JsonObject?.word(key: String): String? = (this?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull

object ClassesAnswer {
    /**
     * J2a's table, except «Recorrer»'s held later class: the writer's words, said on the preview. `shift_changed` stays
     * J2a's `stale` (close and read again).
     */
    fun write(status: Int, body: ByteArray): PlannerWrite {
        if (status == 409) {
            val obj = jsonObjectOf(body)
            if (obj.word("error") == "shift_done") return PlannerWrite.Refused(obj.word("message")?.trim().orEmpty().ifEmpty { ClassesCopy.SHIFT_DONE })
        }
        return PlannerWrite.from(status, body)
    }

    /** The preview's read: J2a's, except a 400 (`invalid_shift`, the class can no longer be moved) says why. */
    fun preview(status: Int, body: ByteArray): PlannerRead<ShiftPreview> {
        if (status == 400) {
            return PlannerRead.NotAllowed(jsonObjectOf(body).word("message")?.trim().orEmpty().ifEmpty { ClassesCopy.CANNOT_SHIFT })
        }
        return PlannerRead.from(status, body, ShiftPreview.serializer())
    }
}

/** One «Nuevo libro» chunk's answer (D4d step 5). */
sealed interface BookAnswer {
    /** `{ok: true, created}`: rows before `created` are stored. */
    data class Progress(val created: Int) : BookAnswer
    /** `{ok: false, created, message}`: a writer refusal stopped the chunk at row `created`. */
    data class Stopped(val created: Int, val message: String) : BookAnswer
    /** A refusal before any write (no `created`): the form, the group, the tokens. */
    data class Refused(val line: String) : BookAnswer
    /** 503 `temporarily_unavailable`: a read failed before the chunk's first write; nothing ran. */
    data object NotRun : BookAnswer
    /** The guard's 403 or the rollout's 404: Jóvenes is no longer this account's. */
    data object NoAccess : BookAnswer
    /** Lost, or the writer threw: some rows may have landed. Repeated with the same tokens, never fresh ones. */
    data object Unknown : BookAnswer

    companion object {
        fun from(status: Int, body: ByteArray): BookAnswer {
            val obj = jsonObjectOf(body)
            val message = obj.word("message")?.trim().orEmpty()
            val created = (obj?.get("created") as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull
            if (status in 200..299) {
                val ok = (obj?.get("ok") as? JsonPrimitive)?.booleanOrNull == true
                if (!ok || created == null) return Unknown
                return Progress(created)
            }
            if (created != null) return Stopped(created, message.ifEmpty { PlannerCopy.NOT_SAVED })
            val error = obj.word("error")
            return when (status) {
                503 -> if (error == "temporarily_unavailable") NotRun else Unknown
                403 -> if (error == "not_allowed") Refused(message.ifEmpty { ClassesCopy.NOT_PLANNABLE }) else NoAccess
                404 -> NoAccess
                400, 409 -> Refused(message.ifEmpty { PlannerCopy.NOT_SAVED })
                else -> Unknown
            }
        }
    }
}

/**
 * «Nuevo libro»'s run (D4d, D5, A2–A4): one token per row, minted once; chunk after chunk from `created`. The ONLY way to
 * duplicate a book is to unfreeze after a row may have landed, so the rule for that lives here, tested.
 */
class BookRun(val tokens: List<String>) {
    /** The rows known stored (the next chunk's `from`). */
    var created: Int = 0
        private set

    /** A lost answer: some rows may have landed although `created` does not say so. */
    var sawUnknown: Boolean = false
        private set

    val total: Int get() = tokens.size

    sealed interface Step {
        /** Send the next chunk from here. */
        data class Next(val from: Int) : Step
        /** Every row is stored: close, «N clases creadas». */
        data class Finished(val count: Int) : Step
        /** Stay frozen with these words; «Intentar de nuevo» resumes at `created` with the same tokens. */
        data class Stopped(val line: String) : Step
        /** Nothing was written: the form opens again and the tokens go (the person fixes the form). */
        data class Unfrozen(val line: String) : Step
        /** Jóvenes is no longer this account's. */
        data object Lost : Step
    }

    /** True while nothing can have been written (A4). */
    private val untouched: Boolean get() = created == 0 && !sawUnknown

    fun land(answer: BookAnswer): Step = when (answer) {
        is BookAnswer.Progress -> {
            // A3: every ok answer moves forward. One that does not breaks the contract: stop (frozen) rather than send the
            // same chunk forever.
            if (answer.created > created || answer.created >= total) {
                created = maxOf(created, minOf(answer.created, total))
                if (created >= total) Step.Finished(total) else Step.Next(created)
            } else {
                sawUnknown = true
                Step.Stopped(ClassesCopy.BOOK_UNKNOWN)
            }
        }
        is BookAnswer.Stopped -> {
            created = maxOf(created, minOf(answer.created, total))
            if (untouched) Step.Unfrozen(answer.message) else Step.Stopped(ClassesCopy.stoppedAt(created, total, answer.message))
        }
        is BookAnswer.Refused -> when {
            untouched -> Step.Unfrozen(answer.line)
            created > 0 -> Step.Stopped(ClassesCopy.stoppedAt(created, total, answer.line))
            else -> Step.Stopped(answer.line)
        }
        BookAnswer.NotRun -> if (untouched) Step.Unfrozen(ClassesCopy.BOOK_NOT_RUN) else Step.Stopped(ClassesCopy.BOOK_NOT_RUN)
        BookAnswer.Unknown -> {
            sawUnknown = true
            Step.Stopped(ClassesCopy.BOOK_UNKNOWN)
        }
        BookAnswer.NoAccess -> Step.Lost
    }
}

// The web's checks (D7: `jovenes-classes-cases.json`)

object ClassesChecks {
    const val MAX_NEW_CLASSES = 60

    /** `^\d{4}-\d{2}-\d{2}$`: the shape only (the web's class checks never ask for a real day). */
    fun isDayShaped(v: String): Boolean {
        val p = v.split("-")
        return p.size == 3 && p[0].length == 4 && p[1].length == 2 && p[2].length == 2 && p.all { part -> part.all { it in '0'..'9' } }
    }

    private fun badClock(time: String): Boolean = time.isNotEmpty() && !PlannerChecks.isClock(time)

    /** The web's `classProblem`. */
    fun classProblem(f: ClassForm): String? {
        if (JovenesText.trim(f.series).isEmpty()) return "Escribe el nombre del rol (por ejemplo, el libro)."
        if (JovenesText.length(f.series) > 80) return "El nombre del rol es demasiado largo."
        if (!isDayShaped(f.date)) return "Elige la fecha."
        if (badClock(f.time)) return "La hora debe ser HH:mm, por ejemplo 11:40."
        val name = f.responsable.name
        if (name != null && JovenesText.trim(name).isEmpty()) return "Escribe el nombre o elige a una persona."
        return null
    }

    /** The web's `bookProblem`. */
    fun bookProblem(f: BookForm): String? {
        if (JovenesText.trim(f.series).isEmpty()) return "Escribe el nombre del libro."
        if (JovenesText.length(f.series) > 80) return "El nombre del libro es demasiado largo."
        if (f.firstChapter < 1 || f.firstChapter > 999) return "El primer capítulo debe ser un número."
        if (f.count < 1 || f.count > MAX_NEW_CLASSES) return "Entre 1 y $MAX_NEW_CLASSES clases."
        if (!isDayShaped(f.firstDate)) return "Elige la fecha de la primera clase."
        if (f.everyDays < 1 || f.everyDays > 60) return "Cada cuántos días: entre 1 y 60."
        if (badClock(f.time)) return "La hora debe ser HH:mm, por ejemplo 11:40."
        if (f.rotation.any { p -> p.name?.let { JovenesText.trim(it).isEmpty() } == true }) return "Escribe el nombre o elige a una persona."
        return null
    }

    /** The web's `bookRows`: «Cap N», a date every N days, the rotation by index. */
    fun bookRows(f: BookForm): List<ClassForm> {
        val people = f.rotation.ifEmpty { listOf(ClassPick.NOBODY) }
        val count = f.count.coerceIn(0, MAX_NEW_CLASSES)
        return (0 until count).map { i ->
            val p = people[i % people.size]
            ClassForm(
                group = f.group,
                series = JovenesText.trim(f.series),
                date = DayMath.add(f.firstDate, i * f.everyDays),
                time = f.time,
                place = f.place,
                title = "Cap ${f.firstChapter + i}",
                track = ClassTrack.Libro,
                done = false,
                responsable = ClassResponsable(p.member, p.name, null),
                notes = "",
                published = f.published,
            )
        }
    }

    /** The web's `swapCandidates`: the roster's other open classes. */
    fun swapCandidates(roster: ClassRoster, card: ClassCard): List<ClassCard> = roster.all.filter { it.token != card.token && it.open }
}

// Words

object ClassesCopy {
    const val NOT_PLANNABLE = "No planeas las clases de este grupo."
    const val CREATED = "Clase creada"
    const val SAVED = "Clase guardada"
    const val SAVED_DRAFT = "Clase guardada como borrador: ${PlannerCopy.DRAFT_UNSEEN}"
    const val DELETED = "Clase borrada"
    const val SHIFTED = "Rol recorrido una semana"
    const val SWAPPED = "Clases cambiadas"
    const val FAILED = "No pudimos leer las clases en este momento. Intenta de nuevo más tarde."
    const val RELOAD_FAILED = "No pudimos actualizar las clases."
    const val NOTHING_AHEAD = "No hay clases por venir en este rol."
    const val STALE = "Alguien más cambió esta clase. Ábrela de nuevo para ver los cambios."
    const val GONE = "La clase cambió o ya no existe."
    const val ALREADY_CREATED = "Esta clase ya estaba creada. Ábrela de nuevo para ver cómo quedó."
    const val NO_REV = "Recarga las clases para editar esta."
    const val SHIFT_DONE = "Hay clases marcadas como hechas después de esta fecha; quítales la palomita o muévelas a mano."
    const val CANNOT_SHIFT = "Esta clase ya no se puede recorrer."
    const val SHIFT_CHANGED = "El rol cambió. Ábrelo de nuevo para ver los cambios."
    const val SHIFT_UNDO = "No se puede deshacer de un toque; para regresarlo hay que mover las fechas a mano."
    const val SWAP_ASK = "¿Con quién cambia? Cada quien toma el día y el capítulo del otro."
    const val UNKNOWN_WRITE = "No pudimos confirmar si se guardó. Revisa el rol antes de intentarlo de nuevo."
    const val BOOK_NOT_RUN = "No se pudo crear ahora. Intenta de nuevo."
    const val BOOK_UNKNOWN = "No pudimos confirmar cuántas se crearon. Intenta de nuevo: no se duplica ninguna."
    const val CORAZON_HELP = "Un mensaje que no está basado en el libro, sino en lo que Dios haya hablado a tu corazón en las semanas previas."
    const val PUBLISHED = "La ven los pastores del grupo"

    fun empty(group: String): String = "$group todavía no tiene clases. Empieza con «Nuevo libro»."

    fun held(held: Int, of: Int): String = "$held de $of ${if (of == 1) "clase hecha" else "clases hechas"}"

    fun booked(n: Int): String = if (n == 1) "1 clase creada" else "$n clases creadas"

    fun bookPublished(n: Int): PublishedResult =
        PublishedResult(if (n == 1) "Clase publicada" else "$n clases publicadas")

    fun stoppedAt(created: Int, of: Int, words: String): String = "Se crearon $created de $of. $words"

    fun willCreate(n: Int): String = "Se crearán $n ${if (n == 1) "clase" else "clases"} (máximo ${ClassesChecks.MAX_NEW_CLASSES})"

    /** The preview's first sentence (GroupClasses.tsx). */
    fun shiftLead(anchor: String, moves: Int): String {
        val what = if (moves == 1) "esta clase se mueve" else "estas $moves clases se mueven"
        return "El ${ServiceDay.longLabel(anchor)} queda como «No hubo clase» (solo lo ven los líderes), y $what una semana, cada una con su responsable:"
    }

    fun collisions(dates: List<String>): String? {
        if (dates.isEmpty()) return null
        return "Ojo: ${dates.joinToString(", ") { ServiceDay.longLabel(it) }} ya ${if (dates.size == 1) "tiene" else "tienen"} otra reunión del grupo."
    }

    fun swapLead(card: ClassCard): String =
        "${card.responsable?.name ?: "Sin responsable"} da ${card.title ?: "la clase"} el ${ServiceDay.longLabel(card.date)}. $SWAP_ASK"

    /** A «Nuevo libro» row's responsable, as the list names it. */
    fun rowName(r: ClassResponsable, names: Map<String, String>): String =
        r.name?.let { JovenesText.trim(it) } ?: r.member?.let { names[it] } ?: "Sin responsable"
}

/** How a class write ends (D5). */
object ClassesEnd {
    /** The class sheet's save or delete: J2a's table in a class's words. [published]: the form's, so a draft says nobody sees it. */
    fun sheet(write: PlannerWrite, created: Boolean, deleting: Boolean, published: Boolean = true): PlannerSheetEnd = when (write) {
        is PlannerWrite.Saved -> PlannerSheetEnd.Close(
            AppToast.good(
                when {
                    deleting -> ClassesCopy.DELETED
                    !published -> ClassesCopy.SAVED_DRAFT
                    created -> ClassesCopy.CREATED
                    else -> ClassesCopy.SAVED
                },
            ),
            null,
        )
        PlannerWrite.AlreadyCreated -> PlannerSheetEnd.Close(AppToast.info(ClassesCopy.ALREADY_CREATED), null)
        PlannerWrite.Stale -> PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.STALE), null)
        PlannerWrite.Gone -> PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.GONE), null)
        is PlannerWrite.NotAllowed -> PlannerSheetEnd.Stay(write.line)
        is PlannerWrite.Refused -> PlannerSheetEnd.Stay(write.line)
        PlannerWrite.NotRun -> PlannerSheetEnd.Stay(PlannerCopy.NOT_RUN)
        PlannerWrite.NoAccess -> PlannerSheetEnd.Lost
        PlannerWrite.Unknown -> if (created && !deleting) PlannerSheetEnd.Frozen(PlannerCopy.UNKNOWN_CREATE) else PlannerSheetEnd.Settled(PlannerCopy.UNKNOWN_EDIT)
    }

    /**
     * «Recorrer» and «Cambiar con…»: a held later class or a class that can no longer move stays on the sheet with the
     * writer's words; a changed roster closes and reads again; a lost answer is NEVER repeated (a repeated shift answers
     * 409, a repeated swap would trade back): it closes and reads.
     */
    fun action(write: PlannerWrite, success: String): PlannerSheetEnd = when (write) {
        is PlannerWrite.Saved -> PlannerSheetEnd.Close(AppToast.good(success), null)
        PlannerWrite.AlreadyCreated, PlannerWrite.Stale -> PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.SHIFT_CHANGED), null)
        PlannerWrite.Gone -> PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.GONE), null)
        is PlannerWrite.NotAllowed -> PlannerSheetEnd.Stay(write.line)
        is PlannerWrite.Refused -> PlannerSheetEnd.Stay(write.line)
        PlannerWrite.NotRun -> PlannerSheetEnd.Stay(PlannerCopy.NOT_RUN)
        PlannerWrite.NoAccess -> PlannerSheetEnd.Lost
        PlannerWrite.Unknown -> PlannerSheetEnd.Close(AppToast.bad(ClassesCopy.UNKNOWN_WRITE), null)
    }
}
