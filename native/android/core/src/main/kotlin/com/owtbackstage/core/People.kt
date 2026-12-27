package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.serializer

// «Personas» (ADR-0091 N-PE1; spec `docs/superpowers/specs/2026-12-10-native-people-design.md`), as the iPhone's
// API/People.swift plus the logic of Views/PeopleViews.swift (`PeopleController`, the person sheet, the form, the
// password sheet): the web's `/super-admin` people list for the super-admin. The doors live under
// `/api/app/v1/admin/people`; people cross as opaque tokens (never a member id), and the form sends ONLY the fields the
// person changed (D5, D6). The list carries other people's emails, so it is held in memory only, never written to disk
// (A8). A password the super-admin types for someone else goes straight into one request: never logged, kept in a
// state or persisted (D8).

// MARK: The wire

/** A leveled ministry's level for one person (Jóvenes: level, groups, the groups a leader leads). */
@Serializable
data class PersonLevel(
    val ministry: String,
    val level: String = "member",
    val groups: List<String> = emptyList(),
    val leaderOf: List<String> = emptyList(),
)

@Serializable
data class TeamPerson(
    val token: String,
    val name: String,
    val alias: String? = null,
    val email: String = "",
    val role: String = "member",
    val memberType: List<String> = emptyList(),
    val instruments: List<String> = emptyList(),
    val singsAndPlays: Boolean = false,
    val hasPassword: Boolean = false,
    val photoUrl: String? = null,
    val disabled: Boolean = false,
    val ministries: List<String> = emptyList(),
    val managesMinistries: List<String> = emptyList(),
    val ministryRoles: List<PersonLevel> = emptyList(),
    val emailPrefs: Map<String, Boolean> = emptyMap(),
    /** The caller themself: no delete, no access switch, no app-session close (D11, D12). */
    @SerialName("self") val isSelf: Boolean = false,
) {
    val id: String get() = token

    /** The name the list shows: the alias when there is one (the web's `displayName`). */
    val shownName: String get() = alias?.trim()?.takeIf { it.isNotEmpty() } ?: name
}

@Serializable
data class PeopleChoice(val value: String, val label: String)

@Serializable
data class PeopleLeveled(val value: String, val label: String, val groups: List<PeopleChoice> = emptyList())

@Serializable
data class PeoplePrefRow(val field: String, val label: String, val hint: String = "", val adminOnly: Boolean = false) {
    val id: String get() = this.field
}

/** The form's lists, from the server (D3), so the phone hard-codes none. */
@Serializable
data class PeopleOptions(
    val roles: List<PeopleChoice> = emptyList(),
    val roleWords: Map<String, String> = emptyMap(),
    val types: List<PeopleChoice> = emptyList(),
    val instruments: List<String> = emptyList(),
    val ministries: List<PeopleChoice> = emptyList(),
    val manageable: List<PeopleChoice> = emptyList(),
    val leveled: List<PeopleLeveled> = emptyList(),
    val levels: List<PeopleChoice> = emptyList(),
    val emailPrefs: List<PeoplePrefRow> = emptyList(),
) {
    fun typeWord(value: String): String = types.firstOrNull { it.value == value }?.label ?: value
    fun ministryWord(value: String): String = ministries.firstOrNull { it.value == value }?.label ?: value
    fun levelWord(value: String): String = levels.firstOrNull { it.value == value }?.label ?: value
    fun roleWord(value: String): String = roleWords[value] ?: value
    fun leveled(ministry: String): PeopleLeveled? = leveled.firstOrNull { it.value == ministry }

    fun groupWord(ministry: String, group: String): String =
        leveled(ministry)?.groups?.firstOrNull { it.value == group }?.label ?: group

    /** The leveled ministries' ids, in the options' order: what [PersonDraft]'s bodies take. */
    val leveledIds: List<String> get() = leveled.map { it.value }

    /** The email switches a person of [role] sees (the web's `visibleEmailPrefRows`). */
    fun prefRows(role: String): List<PeoplePrefRow> {
        val admin = role == "admin" || role == "super-admin"
        return emailPrefs.filter { admin || !it.adminOnly }
    }

    /** «Alabanza · Jóvenes (Líder de Invencibles)»: the person sheet's «Ministerios» line. */
    fun ministriesLine(person: TeamPerson): String = person.ministries.joinToString(" · ") { id ->
        val word = ministryWord(id)
        val level = person.ministryRoles.firstOrNull { it.ministry == id } ?: return@joinToString word
        var detail = levelWord(level.level)
        val groups = if (level.level == "leader") level.leaderOf else level.groups
        if (groups.isNotEmpty()) {
            detail += (if (level.level == "leader") " de " else " · ") + groups.joinToString(", ") { groupWord(id, it) }
        }
        "$word ($detail)"
    }
}

@Serializable
data class PeopleRead(val people: List<TeamPerson>, val options: PeopleOptions)

sealed interface PeopleLoad {
    data class Loaded(val read: PeopleRead) : PeopleLoad
    data object Forbidden : PeopleLoad
    /** 503, offline, or an answer the app cannot read (D14): its own state, never an empty list. */
    data object Failed : PeopleLoad

    companion object {
        fun from(status: Int, body: ByteArray): PeopleLoad = when (status) {
            200 -> runCatching { BackstageJson.decodeFromString(PeopleRead.serializer(), body.decodeToString()) }
                .getOrNull()?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            else -> Failed
        }
    }
}

// MARK: Write outcomes

@Serializable
data class PersonAnswer(
    /** Null when the re-read after the write found nobody: the list is read again. */
    val person: TeamPerson? = null,
)

@Serializable
data class PersonEditAnswer(
    val person: TeamPerson? = null,
    val ruleLines: List<String> = emptyList(),
    val ruleNotes: List<String> = emptyList(),
)

/** The person's new photo (144 px); null only if the stored asset had no URL: the list is read again. */
@Serializable
data class PersonPhotoAnswer(val photoUrl: String? = null)

@Serializable
data class RevokeAnswer(val revoked: Int)

data class PeopleRefusal(
    val text: String,
    val code: String? = null,
    /** The delete refused because the person is referenced: offer «Deshabilitar acceso» (D12). */
    val offerRetire: Boolean = false,
    /** The person was deleted but the rules' cleanup failed: offer «Reintentar» (D12). */
    val deleted: Boolean = false,
)

/** One write of a people door. Never repeated by itself (D4, D14). */
sealed interface PeopleWrite<out A> {
    data class Saved<A>(val answer: A) : PeopleWrite<A>
    /** 403 `reauth_required` (D7): nothing was written; «Volver a entrar», what was typed kept. */
    data object ReauthRequired : PeopleWrite<Nothing>
    /** 404 `gone`: the person no longer exists; the list is read again. */
    data object Gone : PeopleWrite<Nothing>
    /** The writer's or the door's own refusal, in Spanish. */
    data class Refused(val refusal: PeopleRefusal) : PeopleWrite<Nothing>
    /** The answer was lost or the writer threw: it may have landed. Never repeated; the list is read again. */
    data object Unknown : PeopleWrite<Nothing>
    /** Nothing was written (a read failed first, 503). */
    data object Failed : PeopleWrite<Nothing>

    companion object {
        fun <A> from(status: Int, body: ByteArray, decode: (ByteArray) -> A?): PeopleWrite<A> {
            if (status in 200..299) return decode(body)?.let { Saved(it) } ?: Unknown
            val error = runCatching { BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject }.getOrNull()
            fun text(key: String): String? = (error?.get(key) as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
            fun flag(key: String): Boolean = (error?.get(key) as? JsonPrimitive)?.booleanOrNull == true
            val code = text("code")
            if (status == 403 && code == "reauth_required") return ReauthRequired
            if (status == 403) return Refused(PeopleRefusal(PeopleCopy.FORBIDDEN, "forbidden"))
            // Only the door's own «gone» means the person no longer exists; any other 404 (a writer's
            // «Miembro no encontrado.», or a deployment without these routes) is said as it is, never «done».
            if (status == 404 && code == "gone") return Gone
            if (status == 503) return Failed
            if (status >= 500) return Unknown
            val line = text("error")?.trim().orEmpty()
            return Refused(
                PeopleRefusal(
                    text = line.ifEmpty { PeopleCopy.NOT_SAVED },
                    code = code,
                    offerRetire = flag("offerRetire"),
                    deleted = flag("deleted"),
                ),
            )
        }

        internal inline fun <reified A> decoding(): (ByteArray) -> A? = { bytes ->
            runCatching { BackstageJson.decodeFromString(serializer<A>(), bytes.decodeToString()) }.getOrNull()
        }
    }
}

// MARK: The list's rules (D13)

/** Which ministry's people the list shows. Alabanza first (the web's default view), then Todos. */
sealed interface PeopleScope {
    data class Ministry(val id: String) : PeopleScope
    data object All : PeopleScope
}

enum class PeopleOrder { Asc, Desc }

/** The «Filtros» sheet: Tipo, Rol, Orden (the web's). Empty = no filter. */
data class PeopleFilters(val type: String? = null, val role: String? = null, val sort: PeopleOrder = PeopleOrder.Asc) {
    val count: Int get() = (if (type == null) 0 else 1) + (if (role == null) 0 else 1) + (if (sort == PeopleOrder.Desc) 1 else 0)
    val isEmpty: Boolean get() = count == 0
}

/** One tab of the scope bar. */
data class PeopleScopeTab(val scope: PeopleScope, val label: String, val count: Int)

object PeopleList {
    const val WORSHIP = "worship"

    /** Case and accents folded, so «Ñ» and «N», «José» and «jose» meet. */
    fun fold(text: String): String = Library.fold(text)

    /** The scope bar: Alabanza, Todos, then the other ministries in the server's order, each with its count. */
    fun scopes(people: List<TeamPerson>, options: PeopleOptions): List<PeopleScopeTab> = buildList {
        add(PeopleScopeTab(PeopleScope.Ministry(WORSHIP), options.ministryWord(WORSHIP), people.count { WORSHIP in it.ministries }))
        add(PeopleScopeTab(PeopleScope.All, "Todos", people.size))
        for (ministry in options.ministries) {
            if (ministry.value == WORSHIP) continue
            add(PeopleScopeTab(PeopleScope.Ministry(ministry.value), ministry.label, people.count { ministry.value in it.ministries }))
        }
    }

    /**
     * Scope, then Tipo and Rol, then the search (a contains over alias, name and email, folded; not fuzzy: predictable
     * on a phone), sorted by the shown name.
     */
    fun shown(people: List<TeamPerson>, scope: PeopleScope, filters: PeopleFilters, query: String): List<TeamPerson> {
        var list = people
        if (scope is PeopleScope.Ministry) list = list.filter { scope.id in it.ministries }
        filters.type?.let { type -> list = list.filter { type in it.memberType } }
        filters.role?.let { role -> list = list.filter { it.role == role } }
        val q = fold(query.trim())
        if (q.isNotEmpty()) {
            list = list.filter { person -> listOf(person.alias.orEmpty(), person.name, person.email).any { fold(it).contains(q) } }
        }
        return list.sortedWith { a, b ->
            val x = fold(a.shownName)
            val y = fold(b.shownName)
            when {
                x == y -> a.token.compareTo(b.token)
                filters.sort == PeopleOrder.Asc -> x.compareTo(y)
                else -> y.compareTo(x)
            }
        }
    }

    data class LetterGroup(val letter: String, val people: List<TeamPerson>) {
        val id: String get() = letter
    }

    /**
     * Letter sections in the list's order («#» for a name that starts with anything else, at the end of an A→Z list and
     * the start of a Z→A one, where the sort puts it).
     */
    fun byLetter(sorted: List<TeamPerson>): List<LetterGroup> {
        val groups = mutableListOf<LetterGroup>()
        for (person in sorted) {
            val first = fold(person.shownName).trim().firstOrNull()?.toString()?.uppercase().orEmpty()
            val letter = if (first.length == 1 && first[0] in 'A'..'Z') first else "#"
            val last = groups.lastOrNull()
            val index = groups.indexOfFirst { it.letter == letter }
            when {
                last != null && last.letter == letter -> groups[groups.size - 1] = LetterGroup(letter, last.people + person)
                index >= 0 -> groups[index] = LetterGroup(letter, groups[index].people + person)
                else -> groups.add(LetterGroup(letter, listOf(person)))
            }
        }
        return groups
    }

    /** The row's second line: Tipos (the web's words) and instruments, «Voz · Líder Dom · Guitarra». */
    fun facts(person: TeamPerson, options: PeopleOptions): String =
        (person.memberType.map(options::typeWord) + person.instruments).joinToString(" · ")

    /** The row's word on the right: «Sin acceso», else the role unless «Miembro». */
    fun status(person: TeamPerson, options: PeopleOptions): String? {
        if (person.disabled) return PeopleCopy.NO_ACCESS
        return if (person.role == "member") null else options.roleWord(person.role)
    }
}

// MARK: The form (D4, D5, D13)

/** One encodable value of a people body: the writer's keys, one shape each. */
sealed interface PeopleValue {
    data class Text(val value: String) : PeopleValue
    data class Flag(val value: Boolean) : PeopleValue
    data class Texts(val value: List<String>) : PeopleValue
    data class Levels(val value: List<PersonLevel>) : PeopleValue
    data class Prefs(val value: Map<String, Boolean>) : PeopleValue

    fun json(): JsonElement = when (this) {
        is Text -> JsonPrimitive(value)
        is Flag -> JsonPrimitive(value)
        is Texts -> JsonArray(value.map(::JsonPrimitive))
        // Keys sorted, as the iPhone's `.sortedKeys` writes them.
        is Levels -> JsonArray(
            value.map { level ->
                JsonObject(
                    linkedMapOf(
                        "groups" to JsonArray(level.groups.map(::JsonPrimitive)),
                        "leaderOf" to JsonArray(level.leaderOf.map(::JsonPrimitive)),
                        "level" to JsonPrimitive(level.level),
                        "ministry" to JsonPrimitive(level.ministry),
                    ),
                )
            },
        )
        is Prefs -> JsonObject(value.toSortedMap().mapValues { JsonPrimitive(it.value) })
    }
}

/** A people body: the writer's keys. */
typealias PeopleBody = Map<String, PeopleValue>

object PeopleBodies {
    /** The body as the iPhone sends it: keys sorted at every level. */
    fun encoded(body: PeopleBody): ByteArray =
        JsonObject(body.toSortedMap().mapValues { it.value.json() }).toString().encodeToByteArray()
}

/** The keys whose change needs a recent sign-in (D7), the server's `ACCESS_KEYS`. */
object PeopleAccessKeys {
    val all: Set<String> = setOf("email", "role", "ministries", "ministryRoles", "managesMinistries")
    fun carried(body: PeopleBody): Boolean = body.keys.any { it in all }
}

/**
 * What the form holds. Made from the person as read (an edit) or empty (a create); the body is the diff against that
 * original (an edit) or the whole form (a create). Immutable: each edit answers the new draft.
 */
data class PersonDraft(
    val name: String = "",
    val alias: String = "",
    val email: String = "",
    val role: String = "member",
    val memberType: List<String> = emptyList(),
    /** Kept while «Instrumento» is unticked, so re-ticking restores it (the web's). */
    val instruments: List<String> = emptyList(),
    val singsAndPlays: Boolean = false,
    val ministries: List<String> = listOf(PeopleList.WORSHIP),
    val managesMinistries: List<String> = emptyList(),
    /** Per leveled ministry, kept while it is unticked; only ticked ones are sent. */
    val levels: Map<String, Level> = emptyMap(),
    val emailPrefs: Map<String, Boolean> = emptyMap(),
) {
    data class Level(val level: String = "member", val groups: List<String> = emptyList(), val leaderOf: List<String> = emptyList())

    // Edits (the web form's rules)

    fun level(ministry: String): Level = levels[ministry] ?: Level()

    /** Changing the level clears «Lidera» (an explicit choice, fail closed). */
    fun setLevel(ministry: String, next: String): PersonDraft {
        val current = level(ministry)
        if (current.level == next) return this
        return copy(levels = levels + (ministry to current.copy(level = next, leaderOf = emptyList())))
    }

    /** Unticking a group drops it from «Lidera» too (`leaderOf` ⊆ `groups`). */
    fun toggleGroup(ministry: String, group: String): PersonDraft {
        val current = level(ministry)
        val next = if (group in current.groups) {
            current.copy(groups = current.groups - group, leaderOf = current.leaderOf - group)
        } else {
            current.copy(groups = current.groups + group)
        }
        return copy(levels = levels + (ministry to next))
    }

    fun toggleLed(ministry: String, group: String): PersonDraft {
        val current = level(ministry)
        if (group !in current.groups) return this
        return copy(levels = levels + (ministry to current.copy(leaderOf = toggled(current.leaderOf, group))))
    }

    fun toggleType(value: String): PersonDraft = copy(memberType = toggled(memberType, value))
    fun toggleInstrument(value: String): PersonDraft = copy(instruments = toggled(instruments, value))
    fun toggleMinistry(value: String): PersonDraft = copy(ministries = toggled(ministries, value))
    fun toggleManaged(value: String): PersonDraft = copy(managesMinistries = toggled(managesMinistries, value))

    /** A switch reads as on until it is set (the web's `optedIn`). */
    fun emailPref(field: String): Boolean = emailPrefs[field] ?: true
    fun setEmailPref(field: String, on: Boolean): PersonDraft = copy(emailPrefs = emailPrefs + (field to on))

    /** «Instrumentos» shows with «Instrumento» ticked; «Canta y toca a la vez» with «Voz» and «Instrumento». */
    val showsInstruments: Boolean get() = "instrumento" in memberType
    val showsSingsAndPlays: Boolean get() = "voz" in memberType && "instrumento" in memberType

    /** The `ministryRoles` sent beside `ministries`: one per TICKED leveled ministry, in the options' order. */
    fun ministryRoles(leveled: List<String>): List<PersonLevel> = leveled.filter { it in ministries }.map { id ->
        val l = level(id)
        PersonLevel(id, l.level, l.groups, l.leaderOf)
    }

    private val trimmedName: String get() = name.trim()
    private val trimmedAlias: String get() = alias.trim()
    private val trimmedEmail: String get() = email.trim()

    // The client checks (D13; the server judges everything again)

    /**
     * The first problem, in the web's words, or null, judged on what travels: the email only when it is sent (a create,
     * or an edit that changes it), the levels only when `ministries` is sent.
     */
    fun problem(body: PeopleBody, leveled: List<String>): String? {
        if (trimmedName.codePointCount(0, trimmedName.length) < 2) return PeopleCopy.NAME_SHORT
        if (body["email"] != null && !looksLikeEmail(trimmedEmail)) return PeopleCopy.BAD_EMAIL
        val sendsMinistries = body["ministries"] != null
        if (sendsMinistries && ministries.isEmpty()) return PeopleCopy.NO_MINISTRY
        if (sendsMinistries && ministryRoles(leveled).any { it.level == "leader" && it.leaderOf.isEmpty() }) {
            return PeopleCopy.LEADER_WITHOUT_GROUP
        }
        return null
    }

    // The bodies

    /** «Agregar» (D4): the whole form; the switches are not on a create (the web's). */
    fun createBody(leveled: List<String>): PeopleBody = buildMap {
        put("member_name", PeopleValue.Text(trimmedName))
        put("email", PeopleValue.Text(trimmedEmail))
        put("role", PeopleValue.Text(role))
        put("memberType", PeopleValue.Texts(memberType))
        put("ministries", PeopleValue.Texts(ministries))
        put("ministryRoles", PeopleValue.Levels(ministryRoles(leveled)))
        put("managesMinistries", PeopleValue.Texts(managesMinistries))
        if (trimmedAlias.isNotEmpty()) put("alias", PeopleValue.Text(trimmedAlias))
        if (instruments.isNotEmpty()) put("instruments", PeopleValue.Texts(instruments))
        if (singsAndPlays) put("singsAndPlays", PeopleValue.Flag(true))
    }

    /**
     * «Editar» (D5): only what differs from the person as read. Lists compare as sets (the stored order is not the
     * form's); `ministries` and `ministryRoles` travel together; an untouched form sends nothing.
     */
    fun editBody(original: TeamPerson, leveled: List<String>): PeopleBody = buildMap {
        val base = from(original)
        if (trimmedName != original.name) put("member_name", PeopleValue.Text(trimmedName))
        if (trimmedAlias != original.alias.orEmpty()) put("alias", PeopleValue.Text(trimmedAlias))
        if (trimmedEmail != original.email) put("email", PeopleValue.Text(trimmedEmail))
        if (role != original.role) put("role", PeopleValue.Text(role))
        if (memberType.toSet() != original.memberType.toSet()) put("memberType", PeopleValue.Texts(memberType))
        if (instruments.toSet() != original.instruments.toSet()) put("instruments", PeopleValue.Texts(instruments))
        if (singsAndPlays != original.singsAndPlays) put("singsAndPlays", PeopleValue.Flag(singsAndPlays))
        val rolesNow = comparable(ministryRoles(leveled))
        val rolesBefore = comparable(base.ministryRoles(leveled))
        if (ministries.toSet() != original.ministries.toSet() || rolesNow != rolesBefore) {
            put("ministries", PeopleValue.Texts(ministries))
            put("ministryRoles", PeopleValue.Levels(ministryRoles(leveled)))
        }
        if (managesMinistries.toSet() != original.managesMinistries.toSet()) put("managesMinistries", PeopleValue.Texts(managesMinistries))
        val prefs = emailPrefs.filter { (field, on) -> original.emailPrefs[field] != on }
        if (prefs.isNotEmpty()) put("emailPrefs", PeopleValue.Prefs(prefs))
    }

    companion object {
        fun from(person: TeamPerson): PersonDraft = PersonDraft(
            name = person.name,
            alias = person.alias.orEmpty(),
            email = person.email,
            role = person.role,
            memberType = person.memberType,
            instruments = person.instruments,
            singsAndPlays = person.singsAndPlays,
            ministries = person.ministries,
            managesMinistries = person.managesMinistries,
            levels = person.ministryRoles.associate { it.ministry to Level(it.level, it.groups, it.leaderOf) },
            emailPrefs = person.emailPrefs,
        )

        fun toggled(list: List<String>, value: String): List<String> = if (value in list) list.filter { it != value } else list + value

        fun looksLikeEmail(text: String): Boolean {
            val parts = text.split("@")
            if (parts.size != 2 || parts[0].isEmpty() || text.contains(" ")) return false
            val domain = parts[1].split(".")
            return domain.size >= 2 && domain.all { it.isNotEmpty() }
        }

        /** A level list compared without its arrays' order. */
        private fun comparable(roles: List<PersonLevel>): Map<String, List<String>> = roles.associate { role ->
            role.ministry to listOf(role.level, role.groups.sorted().joinToString(","), role.leaderOf.sorted().joinToString(","))
        }
    }
}

// MARK: The words

object PeopleCopy {
    const val TITLE = "Personas"
    const val EYEBROW = "SUPER ADMIN"
    const val ENTRY_SUBTITLE = "Agrega y edita al equipo, su acceso y sus contraseñas."
    const val FORBIDDEN = "Personas es para el super admin."
    const val FAILED = "No se pudo cargar la lista."
    const val RETRY = "Intentar de nuevo"
    const val EMPTY = "Sin resultados"
    fun emptyFor(query: String): String = "Sin resultados para «$query»"
    const val SEARCH_PROMPT = "Buscar por nombre, alias o email"
    const val NO_ACCESS = "Sin acceso"
    const val WITH_PASSWORD = "Con contraseña"
    const val SSO_ONLY = "Solo SSO"
    const val LEGEND_DESCRIPTION = "Punto verde: con contraseña. Punto gris: solo SSO."
    const val IMPERSONATION = "«Ver como este miembro» está en la web."
    const val NOT_SAVED = "No se pudo guardar. Intenta de nuevo."
    const val UNKNOWN = "No sabemos si se guardó. Revisa la lista."
    const val GONE = "Esta persona ya no existe."
    const val REAUTH = "Por seguridad, vuelve a entrar para hacer este cambio."

    const val NAME_SHORT = "Escribe el nombre completo (al menos 2 letras)."
    const val BAD_EMAIL = "Escribe un correo válido."
    const val NO_MINISTRY = "Elige al menos un ministerio."
    const val LEADER_WITHOUT_GROUP = "Un líder necesita liderar al menos un grupo."
    const val PASSWORD_SHORT = "Mínimo 8 caracteres."
    const val PASSWORD_MISMATCH = "Las contraseñas no coinciden."

    const val ADDED = "Miembro agregado."
    const val DELETED = "Miembro eliminado."
    const val PASSWORD_SET = "Contraseña establecida."
    const val PHOTO_CHANGED = "Foto actualizada."
    const val ACCESS_OFF = "Acceso deshabilitado."
    const val ACCESS_ON = "Acceso restaurado."

    /** The web's «Miembro actualizado; N reglas cambiaron de nombre.» plus the writer's notes. */
    fun updated(ruleLines: List<String>, notes: List<String>): String {
        val n = ruleLines.size
        val head = if (n == 0) "Miembro actualizado." else "Miembro actualizado; ${if (n == 1) "1 regla cambió" else "$n reglas cambiaron"} de nombre."
        return (listOf(head) + notes).joinToString(" ")
    }

    fun revoked(n: Int): String = when (n) {
        0 -> "No tenía sesiones abiertas."
        1 -> "Se cerró 1 sesión."
        else -> "Se cerraron $n sesiones."
    }

    fun people(n: Int): String = if (n == 1) "1 persona" else "$n personas"

    fun disableQuestion(name: String): String = "¿Deshabilitar el acceso de $name?"
    const val DISABLE_DETAIL = "No podrá iniciar sesión. No cambia su Tipo, sus asignaciones ni su historial."
    fun deleteQuestion(name: String): String = "¿Eliminar a $name?"
    const val DELETE_DETAIL = "Esta acción no se puede deshacer."
    fun revokeQuestion(name: String): String = "¿Cerrar las sesiones de la app de $name?"
    const val REVOKE_DETAIL = "Tendrá que volver a entrar en su iPhone. La web no se cierra."

    // The person sheet (Views/PeopleViews.swift)
    const val CLOSE = "Cerrar"
    const val CANCEL = "Cancelar"
    const val EDIT = "Editar"
    const val PASSWORD = "Contraseña"
    const val CHANGE_PHOTO = "Cambiar foto"
    const val PHOTO_FROM_LIBRARY = "Elegir de tus fotos"
    const val PHOTO_FROM_CAMERA = "Tomar foto"
    const val PHOTO_DETAIL = "Se recorta cuadrada, como se ve en el equipo."
    const val REVOKE = "Cerrar sesiones de la app"
    const val REVOKE_CONFIRM = "Cerrar sesiones"
    const val ENABLE = "Habilitar acceso"
    const val DISABLE = "Deshabilitar acceso"
    const val DISABLE_CONFIRM = "Deshabilitar"
    const val DELETE = "Eliminar"
    const val RETRY_DELETE = "Reintentar"
    const val FACT_EMAIL = "Email"
    const val FACT_TYPE = "Tipo"
    const val NO_TYPE = "Sin Tipo"
    const val FACT_MINISTRIES = "Ministerios"
    const val FACT_MANAGES = "Administra"
    const val FACT_PASSWORD = "Contraseña"

    // «Agregar» / «Editar»
    const val ADD_TITLE = "Agregar miembro"
    const val EDIT_TITLE = "Editar miembro"
    const val SAVE = "Guardar"
    const val FIELD_NAME = "Nombre"
    const val NAME_PLACEHOLDER = "Nombre completo"
    const val FIELD_ALIAS = "Alias"
    const val ALIAS_PLACEHOLDER = "Nombre corto o apodo (opcional)"
    const val FIELD_EMAIL = "Email"
    const val EMAIL_PLACEHOLDER = "correo@ejemplo.com"
    const val FIELD_ROLE = "Rol en Alabanza"
    const val FIELD_TYPES = "Tipo"
    const val FIELD_INSTRUMENTS = "Instrumentos"
    const val INSTRUMENTS_HINT = "Vacío = no se asigna en automático; el planner lo sigue listando como «sin declarar»."
    const val SINGS_AND_PLAYS = "Canta y toca a la vez"
    const val SINGS_AND_PLAYS_HINT = "Sin marcar, nunca tiene una voz y un instrumento en el mismo servicio."
    const val FIELD_MINISTRIES = "Ministerios"
    const val FIELD_MANAGES = "Administra ministerios"
    const val MANAGES_HINT = "Otorga administración del ministerio. No implica membresía."
    const val FIELD_GROUPS = "Grupos"
    const val FIELD_LEADS = "Lidera"
    const val LEADS_FIRST = "Marca primero sus grupos."
    fun levelHint(ministry: String): String =
        "Admin administra todo $ministry. Un líder planea solo los grupos que lidera; en los demás es miembro. No da acceso a Alabanza."
    const val EMAILS = "Correos"

    // «Contraseña»
    const val PASSWORD_TITLE = "Establecer contraseña"
    fun passwordIntro(name: String): String = "Para que $name entre con su correo además de Google. Sus sesiones abiertas no se cierran."
    const val NEW_PASSWORD = "Nueva contraseña"
    const val NEW_PASSWORD_HINT = "Mínimo 8 caracteres"
    const val CONFIRM_PASSWORD = "Confirmar contraseña"
    const val CONFIRM_PLACEHOLDER = "Repetir contraseña"
}

// MARK: The state (Views/PeopleViews.swift's `PeopleController` and its sheets)

/**
 * «Personas»'s list and what its sheets change: one per visit. The list, the search, the scope and filters, the open
 * person (its writes, its line), the form and the password sheet. Every write goes once; an unknown answer is never
 * repeated: the list is read again (D4, D14). In memory only (A8).
 */
class PeopleController(private val calls: Calls) {
    class Calls(
        val read: suspend () -> PeopleLoad,
        val create: suspend (PeopleBody) -> PeopleWrite<PersonAnswer>,
        val edit: suspend (token: String, PeopleBody) -> PeopleWrite<PersonEditAnswer>,
        val delete: suspend (token: String) -> PeopleWrite<Unit>,
        val setAccess: suspend (token: String, disabled: Boolean) -> PeopleWrite<PersonAnswer>,
        /** The password goes straight into the request: never logged, echoed or kept (D8). */
        val setPassword: suspend (token: String, password: String) -> PeopleWrite<Unit>,
        val uploadPhoto: suspend (token: String, jpeg: ByteArray) -> PeopleWrite<PersonPhotoAnswer>,
        val revoke: suspend (token: String) -> PeopleWrite<RevokeAnswer>,
    ) {
        companion object {
            /** A session that ended mid-call goes to sign-in, as on every call; a write then reads as unknown. */
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                read = { adminGuarded(app, PeopleLoad.Failed) { api.people() } },
                create = { body -> adminGuarded(app, PeopleWrite.Unknown) { api.createPerson(body) } },
                edit = { token, body -> adminGuarded(app, PeopleWrite.Unknown) { api.editPerson(token, body) } },
                delete = { token -> adminGuarded(app, PeopleWrite.Unknown) { api.deletePerson(token) } },
                setAccess = { token, disabled -> adminGuarded(app, PeopleWrite.Unknown) { api.setPersonAccess(token, disabled) } },
                setPassword = { token, password -> adminGuarded(app, PeopleWrite.Unknown) { api.setPersonPassword(token, password) } },
                uploadPhoto = { token, jpeg -> adminGuarded(app, PeopleWrite.Unknown) { api.uploadPersonPhoto(token, jpeg) } },
                revoke = { token -> adminGuarded(app, PeopleWrite.Unknown) { api.revokePersonSessions(token) } },
            )
        }
    }

    data class Line(val text: String, val good: Boolean)

    /** The write a person sheet is running (one at a time). */
    enum class Busy { Access, Revoke, Delete, Photo }

    /** The open person's sheet. */
    data class Panel(
        val token: String,
        val busy: Busy? = null,
        val line: Line? = null,
        val refusal: PeopleRefusal? = null,
        val needsReauth: Boolean = false,
    )

    /** «Agregar» (`original` null) or «Editar». */
    data class Form(
        val original: TeamPerson?,
        val draft: PersonDraft,
        val saving: Boolean = false,
        val line: Line? = null,
        val needsReauth: Boolean = false,
    )

    /** «Contraseña» for one person. Holds no password: the screen keeps what is typed and hands it to [savePassword]. */
    data class Password(
        val token: String,
        val name: String,
        val saving: Boolean = false,
        val line: Line? = null,
        val needsReauth: Boolean = false,
        /** Bumped after a re-entry: the screen clears both fields (as in Perfil). */
        val cleared: Int = 0,
    )

    data class State(
        /** Null while the first read is in flight. */
        val load: PeopleLoad? = null,
        val scope: PeopleScope = PeopleScope.Ministry(PeopleList.WORSHIP),
        val filters: PeopleFilters = PeopleFilters(),
        val query: String = "",
        val panel: Panel? = null,
        val form: Form? = null,
        val password: Password? = null,
        /** A refresh that failed over a list already shown: the list stays, with this line. */
        val banner: String? = null,
        /** A toast the screen hands to the app once ([consumeToast]). */
        val toast: AppToast? = null,
    ) {
        val read: PeopleRead? get() = (load as? PeopleLoad.Loaded)?.read

        fun person(token: String): TeamPerson? = read?.people?.firstOrNull { it.token == token }

        /** The open person, or null when they are gone («Esta persona ya no existe.»). */
        val panelPerson: TeamPerson? get() = panel?.let { person(it.token) }

        val scopes: List<PeopleScopeTab> get() = read?.let { PeopleList.scopes(it.people, it.options) }.orEmpty()

        val shown: List<TeamPerson> get() = read?.let { PeopleList.shown(it.people, scope, filters, query) }.orEmpty()

        val searching: Boolean get() = query.trim().isNotEmpty()

        /** Searching, the rows stand alone; otherwise in letter sections. */
        val letters: List<PeopleList.LetterGroup> get() = PeopleList.byLetter(shown)

        /** The empty list's line. */
        val emptyLine: String get() = if (searching) PeopleCopy.emptyFor(query.trim()) else PeopleCopy.EMPTY

        /** The form's body: the diff for an edit, the whole form for a create. */
        val pendingBody: PeopleBody?
            get() {
                val f = form ?: return null
                val leveled = read?.options?.leveledIds.orEmpty()
                return f.original?.let { f.draft.editBody(it, leveled) } ?: f.draft.createBody(leveled)
            }

        /** «Guardar» waits on an untouched edit (and on a save in flight). */
        val canSaveForm: Boolean get() = form?.let { !it.saving && (it.original == null || pendingBody?.isNotEmpty() == true) } ?: false

        /** Something typed or ticked that closing would lose: on «Agregar», anything at all; on an edit, a change. */
        val formDirty: Boolean get() = form?.let { if (it.original == null) it.draft != PersonDraft() else pendingBody?.isNotEmpty() == true } ?: false

        /** The form cannot be swiped away while saving or with anything typed; «Cancelar» asks first ([formDirty]). */
        val formLocked: Boolean get() = form?.let { it.saving || formDirty } ?: false
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    // The list

    /** One read. A failure after a list was shown keeps that list and says so, never an empty list (D14). True when a read landed. */
    suspend fun reload(): Boolean {
        val answer = calls.read()
        if (answer is PeopleLoad.Loaded) {
            _state.update { it.copy(load = answer, banner = null) }
            return true
        }
        if (_state.value.read != null) {
            _state.update { it.copy(banner = PeopleCopy.FAILED) }
            return false
        }
        _state.update { it.copy(load = answer) }
        return false
    }

    /** Pull to refresh: one read. */
    suspend fun refresh() {
        reload()
    }

    fun setScope(scope: PeopleScope) = _state.update { it.copy(scope = scope) }
    fun setFilters(filters: PeopleFilters) = _state.update { it.copy(filters = filters) }
    fun setQuery(query: String) = _state.update { it.copy(query = query) }
    fun consumeToast() = _state.update { it.copy(toast = null) }
    fun consumeBanner() = _state.update { it.copy(banner = null) }

    /** A write's answer, shown at once (the read after it confirms). */
    private fun adopt(person: TeamPerson) = _state.update { s ->
        val read = s.read ?: return@update s
        s.copy(load = PeopleLoad.Loaded(read.copy(people = read.people.filter { it.token != person.token } + person)))
    }

    private fun drop(token: String) = _state.update { s ->
        val read = s.read ?: return@update s
        s.copy(load = PeopleLoad.Loaded(read.copy(people = read.people.filter { it.token != token })))
    }

    // The person sheet

    fun open(token: String) = _state.update { it.copy(panel = Panel(token)) }

    /** The sheet closes; a delete whose cleanup failed left the person deleted, so the list follows (D12). */
    suspend fun closePanel() {
        val panel = _state.value.panel ?: return
        if (panel.busy != null) return
        _state.update { it.copy(panel = null) }
        if (panel.refusal?.deleted == true) reload()
    }

    /** After «Volver a entrar»: every open sheet may try again (the password sheet clears its fields). */
    fun renewed() = _state.update { s ->
        s.copy(
            panel = s.panel?.copy(needsReauth = false),
            form = s.form?.copy(needsReauth = false),
            password = s.password?.let { it.copy(needsReauth = false, cleared = if (it.needsReauth) it.cleared + 1 else it.cleared) },
        )
    }

    private fun panel(token: String, change: (Panel) -> Panel) = _state.update { s ->
        if (s.panel?.token == token) s.copy(panel = change(s.panel)) else s
    }

    /** One write at a time; a new one clears the last line. */
    private fun begin(busy: Busy): String? {
        val panel = _state.value.panel ?: return null
        if (panel.busy != null) return null
        _state.update { it.copy(panel = panel.copy(busy = busy, line = null, refusal = null)) }
        return panel.token
    }

    private fun end(token: String) = panel(token) { it.copy(busy = null) }

    /** The shared reading of an outcome that is not a success. */
    private suspend fun settle(token: String, outcome: PeopleWrite<*>) {
        when (outcome) {
            is PeopleWrite.Saved -> Unit
            PeopleWrite.ReauthRequired -> panel(token) { it.copy(needsReauth = true, line = Line(PeopleCopy.REAUTH, false)) }
            PeopleWrite.Gone -> {
                _state.update { s -> s.copy(toast = AppToast.bad(PeopleCopy.GONE), panel = s.panel?.takeIf { it.token != token }) }
                reload()
            }
            is PeopleWrite.Refused -> panel(token) { it.copy(line = Line(outcome.refusal.text, false), refusal = outcome.refusal) }
            PeopleWrite.Unknown -> {
                panel(token) { it.copy(line = Line(PeopleCopy.UNKNOWN, false)) }
                reload()
            }
            PeopleWrite.Failed -> panel(token) { it.copy(line = Line(PeopleCopy.NOT_SAVED, false)) }
        }
    }

    /** «Deshabilitar acceso» (after its question) or «Habilitar acceso». */
    suspend fun setAccess(disabled: Boolean) {
        val token = begin(Busy.Access) ?: return
        val outcome = calls.setAccess(token, disabled)
        end(token)
        if (outcome is PeopleWrite.Saved) {
            outcome.answer.person?.let(::adopt)
            panel(token) { it.copy(line = Line(if (disabled) PeopleCopy.ACCESS_OFF else PeopleCopy.ACCESS_ON, true)) }
            reload()
            return
        }
        settle(token, outcome)
    }

    /** «Cerrar sesiones de la app» (after its question). */
    suspend fun revoke() {
        val token = begin(Busy.Revoke) ?: return
        val outcome = calls.revoke(token)
        end(token)
        if (outcome is PeopleWrite.Saved) {
            panel(token) { it.copy(line = Line(PeopleCopy.revoked(outcome.answer.revoked), true)) }
            return
        }
        settle(token, outcome)
    }

    /** «Eliminar» (after its question), or «Reintentar» after a cleanup that failed. A 404 after a delete is done (D12). */
    suspend fun delete() {
        val token = begin(Busy.Delete) ?: return
        val outcome = calls.delete(token)
        end(token)
        when (outcome) {
            is PeopleWrite.Saved, PeopleWrite.Gone -> {
                _state.update { s -> s.copy(toast = AppToast.good(PeopleCopy.DELETED), panel = s.panel?.takeIf { it.token != token }) }
                drop(token)
                reload()
            }
            else -> settle(token, outcome)
        }
    }

    /** «Cambiar foto»: the square JPEG the screen made (HEIC never leaves the phone). */
    suspend fun uploadPhoto(jpeg: ByteArray) {
        val token = begin(Busy.Photo) ?: return
        val outcome = calls.uploadPhoto(token, jpeg)
        end(token)
        if (outcome is PeopleWrite.Saved) {
            panel(token) { it.copy(line = Line(PeopleCopy.PHOTO_CHANGED, true)) }
            reload()
            return
        }
        settle(token, outcome)
    }

    // «Agregar» / «Editar»

    fun openAdd() = _state.update { it.copy(form = Form(original = null, draft = PersonDraft())) }

    /** «Editar» on the open person. */
    fun openEdit() = _state.update { s ->
        val person = s.panelPerson ?: return@update s
        s.copy(form = Form(original = person, draft = PersonDraft.from(person)))
    }

    fun editDraft(change: (PersonDraft) -> PersonDraft) = _state.update { s ->
        s.form?.let { s.copy(form = it.copy(draft = change(it.draft))) } ?: s
    }

    fun closeForm() = _state.update { s -> if (s.form?.saving == true) s else s.copy(form = null) }

    private fun form(change: (Form) -> Form) = _state.update { s -> s.form?.let { s.copy(form = change(it)) } ?: s }

    /** «Guardar». A client check stops it first; what was typed stays in every case but a success. */
    suspend fun saveForm() {
        val s = _state.value
        val form = s.form ?: return
        if (form.saving) return
        val body = s.pendingBody ?: return
        if (form.original != null && body.isEmpty()) return
        form.draft.problem(body, s.read?.options?.leveledIds.orEmpty())?.let { problem ->
            form { it.copy(line = Line(problem, false)) }
            return
        }
        form { it.copy(saving = true, line = null) }
        val original = form.original
        if (original != null) {
            val outcome = calls.edit(original.token, body)
            form { it.copy(saving = false) }
            if (outcome is PeopleWrite.Saved) {
                outcome.answer.person?.let(::adopt)
                val text = PeopleCopy.updated(outcome.answer.ruleLines, outcome.answer.ruleNotes)
                _state.update { st ->
                    st.copy(form = null, panel = st.panel?.let { if (it.token == original.token) it.copy(line = Line(text, true)) else it })
                }
                reload()
                return
            }
            settleForm(outcome)
        } else {
            val outcome = calls.create(body)
            form { it.copy(saving = false) }
            if (outcome is PeopleWrite.Saved) {
                outcome.answer.person?.let(::adopt)
                _state.update { it.copy(form = null, toast = AppToast.good(PeopleCopy.ADDED)) }
                reload()
                return
            }
            settleForm(outcome)
        }
    }

    /** What was typed stays in every case; an unknown outcome is never repeated (D4): the list is read again. */
    private suspend fun settleForm(outcome: PeopleWrite<*>) {
        when (outcome) {
            is PeopleWrite.Saved -> Unit
            PeopleWrite.ReauthRequired -> form { it.copy(needsReauth = true, line = Line(PeopleCopy.REAUTH, false)) }
            PeopleWrite.Gone -> {
                // The person no longer exists: nothing here can be saved. The sheet below says so.
                _state.update { it.copy(form = null, toast = AppToast.bad(PeopleCopy.GONE)) }
                reload()
            }
            is PeopleWrite.Refused -> form { it.copy(line = Line(outcome.refusal.text, false)) }
            PeopleWrite.Unknown -> {
                form { it.copy(line = Line(PeopleCopy.UNKNOWN, false)) }
                reload()
            }
            PeopleWrite.Failed -> form { it.copy(line = Line(PeopleCopy.NOT_SAVED, false)) }
        }
    }

    // «Contraseña»

    /** «Contraseña» on the open person. */
    fun openPassword() = _state.update { s ->
        val person = s.panelPerson ?: return@update s
        s.copy(password = Password(person.token, person.shownName))
    }

    fun closePassword() = _state.update { s -> if (s.password?.saving == true) s else s.copy(password = null) }

    /** «Guardar» waits until both fields hold something. */
    fun canSavePassword(password: String, confirm: String): Boolean =
        _state.value.password?.saving == false && password.isNotEmpty() && confirm.isNotEmpty()

    private fun passwordSheet(change: (Password) -> Password) = _state.update { s -> s.password?.let { s.copy(password = change(it)) } ?: s }

    /**
     * Sets [password] for the person. The value goes into the one request and nowhere else: not into the state, not into
     * a log. Checked here first (8 characters, the two equal), as the iPhone's sheet.
     */
    suspend fun savePassword(password: String, confirm: String) {
        val sheet = _state.value.password ?: return
        if (sheet.saving) return
        if (password.length < 8) return passwordSheet { it.copy(line = Line(PeopleCopy.PASSWORD_SHORT, false)) }
        if (password != confirm) return passwordSheet { it.copy(line = Line(PeopleCopy.PASSWORD_MISMATCH, false)) }
        passwordSheet { it.copy(saving = true, line = null) }
        val outcome = calls.setPassword(sheet.token, password)
        passwordSheet { it.copy(saving = false) }
        when (outcome) {
            is PeopleWrite.Saved -> {
                _state.update { s ->
                    s.copy(
                        password = null,
                        panel = s.panel?.let { if (it.token == sheet.token) it.copy(line = Line(PeopleCopy.PASSWORD_SET, true)) else it },
                    )
                }
                reload()
            }
            PeopleWrite.ReauthRequired -> passwordSheet { it.copy(needsReauth = true, line = Line(PeopleCopy.REAUTH, false)) }
            PeopleWrite.Gone -> passwordSheet { it.copy(line = Line(PeopleCopy.GONE, false)) }
            is PeopleWrite.Refused -> passwordSheet { it.copy(line = Line(outcome.refusal.text, false)) }
            PeopleWrite.Unknown -> passwordSheet { it.copy(line = Line(PeopleCopy.UNKNOWN, false)) }
            PeopleWrite.Failed -> passwordSheet { it.copy(line = Line(PeopleCopy.NOT_SAVED, false)) }
        }
    }
}
