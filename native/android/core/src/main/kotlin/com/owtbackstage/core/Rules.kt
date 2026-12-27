package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

// «Reglas del planeador» (ADR-0091 A-M4, spec `2026-12-08-native-rules-design.md`), as the iPhone's API/Rules.swift.
// The phone is the second client of the chat's edit-by-parts check and save (ADR-0084): it reads the rules as the
// server draws them, keeps a map of what the admin wants for each clause it touched (D6b), derives the ops from that
// map against the rules as read (D6c), and shows the server's own words for every line. It composes no rule sentence:
// `ruleCopy.ts` is the one wording. The state machine is `RulesController`.

// MARK: The read (D4)

/** A place on the wire: `{ day, seat }` in the ops' words. */
@Serializable
data class RulePattern(val day: String, val seat: String) {
    fun json(): JsonObject = sortedObject("day" to JsonPrimitive(day), "seat" to JsonPrimitive(seat))
}

/** `true`, or `{ why }`: whether a `pool` op can name this member. */
@Serializable(with = RuleToggle.Serializer::class)
sealed interface RuleToggle {
    data object Ok : RuleToggle
    data class No(val reason: String) : RuleToggle

    val why: String? get() = (this as? No)?.reason

    object Serializer : KSerializer<RuleToggle> {
        override val descriptor = JsonElement.serializer().descriptor

        override fun deserialize(decoder: Decoder): RuleToggle {
            val element = (decoder as JsonDecoder).decodeJsonElement()
            (element as? JsonPrimitive)?.booleanOrNull?.let { return if (it) Ok else No("") }
            val why = ((element as? JsonObject)?.get("why") as? JsonPrimitive)?.contentOrNull
            return No(why ?: "")
        }

        override fun serialize(encoder: Encoder, value: RuleToggle) {
            val element = when (value) {
                Ok -> JsonPrimitive(true)
                is No -> JsonObject(mapOf("why" to JsonPrimitive(value.reason)))
            }
            (encoder as JsonEncoder).encodeJsonElement(element)
        }
    }
}

/** The rules as the server draws them. People are `pkey`s (stable, opaque) and `send` strings (what an op names). */
@Serializable
data class RulesView(
    val vocabulary: Vocabulary = Vocabulary(),
    val lists: List<RuleList> = emptyList(),
    val voices: List<Voice> = emptyList(),
    val cards: List<Card> = emptyList(),
    val pairs: List<Pair> = emptyList(),
    val groups: List<Group> = emptyList(),
    val instruments: List<Instrument> = emptyList(),
    val warnings: List<Warning> = emptyList(),
) {
    @Serializable
    data class Vocabulary(val patterns: List<Pattern> = emptyList(), val limits: List<Limit> = emptyList()) {
        @Serializable
        data class Pattern(val day: String, val seat: String, val code: String = "", val label: String = "", val pill: String = "") {
            val wire: RulePattern get() = RulePattern(day, seat)
            val id: String get() = code
        }

        @Serializable
        data class Limit(val limit: String, val op: String = "", val word: String = "")
    }

    @Serializable
    data class Person(val pkey: String, val send: String = "", val name: String = "", val photo: String? = null)

    @Serializable
    data class ListMember(
        val pkey: String,
        val send: String = "",
        val name: String = "",
        val photo: String? = null,
        val fits: Boolean = true,
        val toggle: RuleToggle = RuleToggle.No(""),
    )

    @Serializable
    data class Candidate(
        val pkey: String,
        val send: String = "",
        val name: String = "",
        val photo: String? = null,
        @SerialName("in") val isIn: Boolean = false,
        val toggle: RuleToggle = RuleToggle.No(""),
    )

    @Serializable
    data class RuleList(
        val list: String,
        val title: String = "",
        val members: List<ListMember> = emptyList(),
        val candidates: List<Candidate> = emptyList(),
        val outside: Int = 0,
    )

    @Serializable
    data class Voice(
        val pkey: String,
        val send: String = "",
        val name: String = "",
        val photo: String? = null,
        val card: Boolean = false,
        val addable: Boolean = false,
        val why: String? = null,
    )

    @Serializable
    data class Chip(val key: String = "", val tone: String = "", val text: String = "", val notation: String = "", val note: String? = null)

    @Serializable
    data class Week(val week: Int, val pattern: RulePattern)

    @Serializable
    data class Count(val pattern: RulePattern, val limit: String, val value: Int? = null, val minus: Int? = null) {
        val amount: RuleAmount get() = minus?.let { RuleAmount.Minus(it) } ?: RuleAmount.Value(value ?: 0)
    }

    @Serializable
    data class Clauses(
        val never: List<RulePattern> = emptyList(),
        val weeks: List<Week> = emptyList(),
        val counts: List<Count> = emptyList(),
        val cadence: Boolean = false,
        val exempt: Boolean = false,
        val slack: Double? = null,
    ) {
        val balance: RuleBalance get() = if (exempt) RuleBalance.Exempt else (slack?.let { RuleBalance.Slack(it) } ?: RuleBalance.Plain)
    }

    @Serializable
    data class Member(val name: String = "", val photo: String? = null)

    @Serializable
    data class Flags(val overlap: String? = null, val nameIssue: String? = null)

    @Serializable
    data class Card(
        val id: String = "",
        val pkey: String,
        val person: String = "",
        val member: Member? = null,
        val canAdd: Boolean = false,
        val whyNot: String? = null,
        val chips: List<Chip> = emptyList(),
        val clauses: Clauses = Clauses(),
        val keyless: Boolean = false,
        val locked: String? = null,
        val countsLocked: String? = null,
        val flags: Flags = Flags(),
    ) {
        val name: String get() = member?.name ?: person
    }

    @Serializable
    data class SentencePart(val text: String = "", val dim: Boolean? = null)

    @Serializable
    data class Pair(
        val id: String = "",
        val a: Person,
        val b: Person,
        val pattern: RulePattern? = null,
        val sentence: List<SentencePart> = emptyList(),
        val notation: String = "",
        val locked: String? = null,
    ) {
        val key: RuleKey? get() = pattern?.let { RuleKey.pair(a.pkey, b.pkey, it) }
    }

    @Serializable
    data class Group(
        val id: String = "",
        val persons: List<Person> = emptyList(),
        val pattern: RulePattern? = null,
        val sentence: List<SentencePart> = emptyList(),
        val notation: String = "",
        val locked: String? = null,
    ) {
        val key: RuleKey? get() = pattern?.let { RuleKey.group(persons.map { p -> p.pkey }, it) }
    }

    /**
     * How many people an instrument takes one weekend day, who goes first and who never plays it there
     * (ADR-0103). Shown here; changed on the web or from the chat.
     */
    @Serializable
    data class Instrument(
        val id: String = "",
        val sentence: List<SentencePart> = emptyList(),
        val notation: String = "",
        val warnings: List<String> = emptyList(),
    )

    @Serializable
    data class Warning(val kind: String = "", val text: String = "", val target: String? = null)

    fun card(pkey: String): Card? = cards.firstOrNull { it.pkey == pkey }
    fun voice(pkey: String): Voice? = voices.firstOrNull { it.pkey == pkey }
    fun list(list: String): RuleList? = lists.firstOrNull { it.list == list }

    /** A pattern's place in the vocabulary (D6c's sort key), or 99 for one it does not hold. */
    fun place(pattern: RulePattern): Int = vocabulary.patterns.indexOfFirst { it.wire == pattern }.let { if (it < 0) 99 else it }

    fun label(pattern: RulePattern): String = vocabulary.patterns.firstOrNull { it.wire == pattern }?.label ?: "${pattern.seat} ${pattern.day}"

    fun code(pattern: RulePattern): String = vocabulary.patterns.firstOrNull { it.wire == pattern }?.code ?: ""

    /** Who a key names, for a line on the phone: the voice, a list row, a card, or a rule's person. */
    fun name(pkey: String): String {
        voice(pkey)?.let { return it.name }
        card(pkey)?.let { return it.name }
        for (l in lists) {
            l.members.firstOrNull { it.pkey == pkey }?.let { return it.name }
            l.candidates.firstOrNull { it.pkey == pkey }?.let { return it.name }
        }
        for (p in pairs) {
            if (p.a.pkey == pkey) return p.a.name
            if (p.b.pkey == pkey) return p.b.name
        }
        for (g in groups) g.persons.firstOrNull { it.pkey == pkey }?.let { return it.name }
        return RulesCopy.SOMEONE
    }

    fun photo(pkey: String): String? {
        voice(pkey)?.let { return it.photo }
        card(pkey)?.let { return it.member?.photo }
        for (l in lists) l.members.firstOrNull { it.pkey == pkey }?.let { return it.photo }
        return null
    }
}

/** The GET's answer (D4). */
sealed interface RulesRead {
    /** No rules document yet (A13). */
    data object Absent : RulesRead

    /** `editable: false` comes with the server's reason; the view is shown, nothing can change. */
    data class Present(val editable: Boolean, val message: String?, val rev: String?, val view: RulesView) : RulesRead

    @Serializable
    private data class Body(
        val present: Boolean? = null,
        val editable: Boolean? = null,
        val message: String? = null,
        val rev: String? = null,
        val view: RulesView? = null,
    )

    companion object {
        fun decode(body: ByteArray): RulesRead? {
            val read = try {
                BackstageJson.decodeFromString(Body.serializer(), body.decodeToString())
            } catch (e: Exception) {
                return null
            }
            val present = read.present ?: return null
            if (!present) return Absent
            val view = read.view ?: return null
            return Present(read.editable ?: false, read.message, read.rev, view)
        }
    }
}

sealed interface RulesReadOutcome {
    data class Loaded(val read: RulesRead) : RulesReadOutcome
    data object Forbidden : RulesReadOutcome
    data object Failed : RulesReadOutcome

    companion object {
        /** A `503`, any other status, or a body that does not decode is `Failed`. */
        fun from(status: Int, body: ByteArray): RulesReadOutcome = when (status) {
            in 200..299 -> RulesRead.decode(body)?.let { Loaded(it) } ?: Failed
            403 -> Forbidden
            else -> Failed
        }
    }
}

// MARK: The ops (the chat's wire, `CHECK_RULE_EDITS_INPUT`)

/** One edit by parts. Encodes only the fields its `op` carries. */
data class RuleOp(
    val op: String,
    val person: String? = null,
    val pool: String? = null,
    val add: List<String>? = null,
    val remove: List<String>? = null,
    val week: Int? = null,
    val limit: String? = null,
    val value: Int? = null,
    /** «los domingos del mes menos N»: `{ minus }`. */
    val relativeMinus: Int? = null,
    val alternate: Boolean? = null,
    val exempt: Boolean? = null,
    val a: String? = null,
    val b: String? = null,
    val persons: List<String>? = null,
    val pattern: RulePattern? = null,
) {
    /** Keys sorted, absent fields left out (the iPhone's `JSONEncoder` with `.sortedKeys`). */
    fun json(): JsonObject {
        val out = sortedMapOf<String, JsonElement>()
        out["op"] = JsonPrimitive(op)
        person?.let { out["person"] = JsonPrimitive(it) }
        pool?.let { out["pool"] = JsonPrimitive(it) }
        add?.let { out["add"] = JsonArray(it.map(::JsonPrimitive)) }
        remove?.let { out["remove"] = JsonArray(it.map(::JsonPrimitive)) }
        week?.let { out["week"] = JsonPrimitive(it) }
        limit?.let { out["limit"] = JsonPrimitive(it) }
        value?.let { out["value"] = JsonPrimitive(it) }
        relativeMinus?.let { out["relative"] = sortedObject("minus" to JsonPrimitive(it)) }
        alternate?.let { out["alternate"] = JsonPrimitive(it) }
        exempt?.let { out["exempt"] = JsonPrimitive(it) }
        a?.let { out["a"] = JsonPrimitive(it) }
        b?.let { out["b"] = JsonPrimitive(it) }
        persons?.let { out["persons"] = JsonArray(it.map(::JsonPrimitive)) }
        pattern?.let { out["pattern"] = it.json() }
        return JsonObject(out)
    }

    companion object {
        fun named(op: String, person: String, pattern: RulePattern? = null): RuleOp = RuleOp(op = op, person = person, pattern = pattern)
    }
}

/** The body of a check (`{ edits }`) or a save (`{ edits, token }`), keys sorted so the same ops are the same bytes. */
object RulesBody {
    fun check(ops: List<RuleOp>): ByteArray = sortedObject("edits" to JsonArray(ops.map { it.json() })).toString().encodeToByteArray()

    fun save(ops: List<RuleOp>, token: String): ByteArray =
        sortedObject("edits" to JsonArray(ops.map { it.json() }), "token" to JsonPrimitive(token)).toString().encodeToByteArray()
}

internal fun sortedObject(vararg entries: kotlin.Pair<String, JsonElement>): JsonObject = JsonObject(sortedMapOf(*entries))

// MARK: The draft (D6b, D6c)

/** A count's number: fixed, or «los domingos del mes menos N». */
sealed interface RuleAmount {
    data class Value(val n: Int) : RuleAmount
    data class Minus(val n: Int) : RuleAmount
}

/** «Fuera del balance total», nothing, or a stored «Holgura» (a base value only: the phone never sets one). */
sealed interface RuleBalance {
    data object Plain : RuleBalance
    data object Exempt : RuleBalance
    data class Slack(val value: Double) : RuleBalance
}

/** One clause the admin can want: the draft's key. */
sealed interface RuleKey {
    data class Pool(val list: String, val pkey: String) : RuleKey
    data class Never(val pkey: String, val pattern: RulePattern) : RuleKey
    data class Week(val pkey: String, val week: Int, val pattern: RulePattern) : RuleKey
    data class Count(val pkey: String, val pattern: RulePattern, val limit: String) : RuleKey
    data class Cadence(val pkey: String) : RuleKey
    data class Balance(val pkey: String) : RuleKey
    /** The two keys sorted: build it with [pair]. */
    data class PairKey(val a: String, val b: String, val pattern: RulePattern) : RuleKey
    /** The keys sorted: build it with [group]. */
    data class GroupKey(val pkeys: List<String>, val pattern: RulePattern) : RuleKey

    /** The card a clause key belongs to. */
    val cardPkey: String?
        get() = when (this) {
            is Never -> pkey
            is Week -> pkey
            is Count -> pkey
            is Cadence -> pkey
            is Balance -> pkey
            else -> null
        }

    /** Every person the key names. */
    val people: List<String>
        get() = when (this) {
            is Pool -> listOf(pkey)
            is Never -> listOf(pkey)
            is Week -> listOf(pkey)
            is Count -> listOf(pkey)
            is Cadence -> listOf(pkey)
            is Balance -> listOf(pkey)
            is PairKey -> listOf(a, b)
            is GroupKey -> pkeys
        }

    companion object {
        fun pair(x: String, y: String, pattern: RulePattern): RuleKey = if (x <= y) PairKey(x, y, pattern) else PairKey(y, x, pattern)

        fun group(keys: List<String>, pattern: RulePattern): RuleKey = GroupKey(keys.sorted(), pattern)
    }
}

/** What the admin wants for one key. */
sealed interface RuleValue {
    /** A list membership, a «nunca», a week, «Mes por medio», a pair or a group: on or off. */
    data class Flag(val on: Boolean) : RuleValue
    /** A count's number, or none. */
    data class Amount(val amount: RuleAmount?) : RuleValue
    data class Balance(val balance: RuleBalance) : RuleValue
}

/** A key the draft holds but cannot send on the current rules (D6c): who, and the server's reason. */
data class RuleBlocked(val key: RuleKey, val name: String, val why: String)

/** The ops a draft derives against a base, and the keys it cannot send. */
data class RulesDerivation(
    val ops: List<RuleOp> = emptyList(),
    val blocked: List<RuleBlocked> = emptyList(),
    /** Cards the draft removes whole (`removePerson`), by `pkey`. */
    val removedCards: Set<String> = emptySet(),
)

/**
 * The draft: a map of intents keyed per clause (D6b), and one snapshot per «Listo» for undo. Immutable: every change
 * answers a new draft (the same one when nothing moved, so `next == draft` says «nothing to check»).
 */
data class RulesDraft(
    val values: Map<RuleKey, RuleValue> = emptyMap(),
    val history: List<Map<RuleKey, RuleValue>> = emptyList(),
) {
    val isEmpty: Boolean get() = values.isEmpty()
    val canUndo: Boolean get() = history.isNotEmpty()

    /** A sheet's «Listo»: each key takes its value, or leaves the map when the value is the base's. Same draft when unmoved. */
    fun apply(changes: Map<RuleKey, RuleValue>, base: RulesView): RulesDraft {
        val next = LinkedHashMap(values)
        for ((key, value) in changes) {
            if (value == baseValue(key, base)) next.remove(key) else next[key] = value
        }
        if (next == values) return this
        return RulesDraft(next, history + listOf(values))
    }

    /** Drops these keys (a row's «Deshacer», a blocked key's «Quitar») as one step. */
    fun drop(keys: Collection<RuleKey>): RulesDraft {
        val next = values.filterKeys { it !in keys }
        if (next == values) return this
        return RulesDraft(next, history + listOf(values))
    }

    fun undo(): RulesDraft = if (history.isEmpty()) this else RulesDraft(history.last(), history.dropLast(1))

    fun cleared(): RulesDraft = RulesDraft()

    /** The value a key has with the draft over the base. */
    fun value(key: RuleKey, base: RulesView): RuleValue = values[key] ?: baseValue(key, base)

    /** The keys whose value still differs from this base. */
    fun live(base: RulesView): Map<RuleKey, RuleValue> = values.filter { it.value != baseValue(it.key, base) }

    /** The keys that touch a person. */
    fun keys(naming: String): List<RuleKey> = values.keys.filter { naming in it.people }

    // MARK: Ops (D6c)

    private enum class Bucket {
        RemoveNotTogether, RemoveTogether, AllowAgain, WeekOn, RemoveCount, RemovePerson,
        Pool,
        Never, WeekOff, Count, Cadence, Balance, NotTogether, Together,
    }

    private data class Made(val bucket: Bucket, val sort: String, val op: RuleOp)

    private data class AddSend(val send: String?, val why: String)

    /**
     * The ops this map means on [v]: removals, one `pool` op per list, additions; inside a kind, by key. Keys equal to
     * the base emit nothing; strings come from the base.
     */
    fun ops(v: RulesView): RulesDerivation {
        val made = mutableListOf<Made>()
        val blocked = mutableListOf<RuleBlocked>()
        val removedCards = mutableSetOf<String>()
        fun add(bucket: Bucket, sort: String, op: RuleOp) {
            made.add(Made(bucket, sort, op))
        }
        val wanted = live(v)
        fun pad(n: Int): String = if (n < 10) "0$n" else "$n"
        fun limitPlace(limit: String): Int = v.vocabulary.limits.indexOfFirst { it.limit == limit }.let { if (it < 0) 9 else it }
        fun block(key: RuleKey, why: String) {
            blocked.add(RuleBlocked(key, key.people.joinToString(", ") { v.name(it) }, why))
        }
        /** The text an ADD names this person by, or why it cannot. */
        fun addSend(pkey: String): AddSend {
            val voice = v.voice(pkey)
            if (voice != null) {
                return if (voice.addable) AddSend(voice.send, "") else AddSend(null, voice.why ?: RulesCopy.NO_VOICE)
            }
            return AddSend(null, v.card(pkey)?.whyNot ?: RulesCopy.NO_VOICE)
        }

        // Pools: one op per list, in the view's order.
        for ((index, list) in v.lists.withIndex()) {
            val adds = mutableListOf<String>()
            val removes = mutableListOf<String>()
            for ((key, value) in wanted) {
                if (key !is RuleKey.Pool || key.list != list.list || value !is RuleValue.Flag) continue
                if (value.on) {
                    val row = list.candidates.firstOrNull { it.pkey == key.pkey }
                    if (row != null && row.toggle == RuleToggle.Ok) adds.add(row.send) else block(key, row?.toggle?.why ?: RulesCopy.NOT_THIS_LIST)
                } else {
                    val row = list.members.firstOrNull { it.pkey == key.pkey }
                    if (row != null && row.toggle == RuleToggle.Ok) removes.add(row.send) else block(key, row?.toggle?.why ?: RulesCopy.NOT_THIS_LIST)
                }
            }
            if (adds.isNotEmpty() || removes.isNotEmpty()) {
                add(
                    Bucket.Pool,
                    pad(index),
                    RuleOp(op = "pool", pool = list.list, add = adds.sorted().ifEmpty { null }, remove = removes.sorted().ifEmpty { null }),
                )
            }
        }

        // Cards: per person, so an emptied card becomes one `removePerson`.
        val byCard = LinkedHashMap<String, MutableList<kotlin.Pair<RuleKey, RuleValue>>>()
        for ((key, value) in wanted) {
            key.cardPkey?.let { byCard.getOrPut(it) { mutableListOf() }.add(key to value) }
        }
        for ((pkey, entries) in byCard) {
            val card = v.card(pkey)
            val locked = card?.locked
            if (locked != null) {
                for ((key, _) in entries) block(key, locked)
                continue
            }
            if (card != null && !card.keyless && emptied(card, entries)) {
                add(Bucket.RemovePerson, pkey, RuleOp.named("removePerson", card.person))
                removedCards.add(pkey)
                continue
            }
            for ((key, value) in entries) {
                when {
                    key is RuleKey.Never && value is RuleValue.Flag -> {
                        val sort = "$pkey|${pad(v.place(key.pattern))}"
                        if (value.on) {
                            val a = addSend(pkey)
                            if (a.send != null) add(Bucket.Never, sort, RuleOp.named("never", a.send, key.pattern)) else block(key, a.why)
                        } else if (card != null) {
                            add(Bucket.AllowAgain, sort, RuleOp.named("allowAgain", card.person, key.pattern))
                        }
                    }
                    key is RuleKey.Week && value is RuleValue.Flag -> {
                        val sort = "$pkey|${key.week}|${pad(v.place(key.pattern))}"
                        if (value.on) {
                            val a = addSend(pkey)
                            if (a.send != null) {
                                add(Bucket.WeekOff, sort, RuleOp(op = "weekOff", person = a.send, week = key.week, pattern = key.pattern))
                            } else {
                                block(key, a.why)
                            }
                        } else if (card != null) {
                            add(Bucket.WeekOn, sort, RuleOp(op = "weekOn", person = card.person, week = key.week, pattern = key.pattern))
                        }
                    }
                    key is RuleKey.Count && value is RuleValue.Amount -> {
                        val sort = "$pkey|${pad(v.place(key.pattern))}|${limitPlace(key.limit)}"
                        val countsLocked = card?.countsLocked
                        val amount = value.amount
                        if (countsLocked != null) {
                            block(key, countsLocked)
                        } else if (amount != null) {
                            val a = addSend(pkey)
                            if (a.send == null) {
                                block(key, a.why)
                            } else {
                                val op = RuleOp(op = "count", person = a.send, limit = key.limit, pattern = key.pattern)
                                add(
                                    Bucket.Count,
                                    sort,
                                    when (amount) {
                                        is RuleAmount.Value -> op.copy(value = amount.n)
                                        is RuleAmount.Minus -> op.copy(relativeMinus = amount.n)
                                    },
                                )
                            }
                        } else if (card != null) {
                            add(Bucket.RemoveCount, sort, RuleOp(op = "removeCount", person = card.person, limit = key.limit, pattern = key.pattern))
                        }
                    }
                    key is RuleKey.Cadence && value is RuleValue.Flag -> {
                        if (value.on) {
                            val a = addSend(pkey)
                            if (a.send != null) add(Bucket.Cadence, pkey, RuleOp(op = "cadence", person = a.send, alternate = true)) else block(key, a.why)
                        } else if (card != null) {
                            add(Bucket.Cadence, pkey, RuleOp(op = "cadence", person = card.person, alternate = false))
                        }
                    }
                    key is RuleKey.Balance && value is RuleValue.Balance -> {
                        if (value.balance == RuleBalance.Exempt) {
                            val a = addSend(pkey)
                            if (a.send != null) add(Bucket.Balance, pkey, RuleOp(op = "balance", person = a.send, exempt = true)) else block(key, a.why)
                        } else if (card != null) {
                            add(Bucket.Balance, pkey, RuleOp(op = "balance", person = card.person, exempt = false))
                        }
                    }
                }
            }
        }

        // Pairs and groups.
        for ((key, value) in wanted) {
            if (value !is RuleValue.Flag) continue
            when (key) {
                is RuleKey.PairKey -> {
                    val sort = "${key.a}|${key.b}|${pad(v.place(key.pattern))}"
                    if (value.on) {
                        val x = addSend(key.a)
                        val y = addSend(key.b)
                        if (x.send != null && y.send != null) {
                            add(Bucket.NotTogether, sort, RuleOp(op = "notTogether", a = x.send, b = y.send, pattern = key.pattern))
                        } else {
                            block(key, if (x.send == null) x.why else y.why)
                        }
                    } else {
                        v.pairs.firstOrNull { it.key == key }?.let { pair ->
                            add(Bucket.RemoveNotTogether, sort, RuleOp(op = "removeNotTogether", a = pair.a.send, b = pair.b.send, pattern = key.pattern))
                        }
                    }
                }
                is RuleKey.GroupKey -> {
                    val sort = "${key.pkeys.joinToString(",")}|${pad(v.place(key.pattern))}"
                    if (value.on) {
                        val sends = key.pkeys.map { addSend(it) }
                        val failed = sends.firstOrNull { it.send == null }
                        if (failed != null) {
                            block(key, failed.why)
                        } else {
                            add(Bucket.Together, sort, RuleOp(op = "together", persons = sends.mapNotNull { it.send }, pattern = key.pattern))
                        }
                    } else {
                        v.groups.firstOrNull { it.key == key }?.let { group ->
                            add(Bucket.RemoveTogether, sort, RuleOp(op = "removeTogether", persons = group.persons.map { it.send }, pattern = key.pattern))
                        }
                    }
                }
                else -> Unit
            }
        }

        return RulesDerivation(
            ops = made.sortedWith(compareBy<Made> { it.bucket.ordinal }.thenBy { it.sort }).map { it.op },
            // The iPhone breaks a tie on the same name with the key's own description; Kotlin's `toString` stands in.
            blocked = blocked.sortedWith(compareBy<RuleBlocked> { it.name }.thenBy { it.key.toString() }),
            removedCards = removedCards,
        )
    }

    companion object {
        const val MAX_OPS = 30

        /** The value a key has on the rules as read: the table's «absent» column for what is not there. */
        fun baseValue(key: RuleKey, v: RulesView): RuleValue = when (key) {
            is RuleKey.Pool -> RuleValue.Flag(v.list(key.list)?.members?.any { it.pkey == key.pkey } ?: false)
            is RuleKey.Never -> RuleValue.Flag(v.card(key.pkey)?.clauses?.never?.contains(key.pattern) ?: false)
            is RuleKey.Week -> RuleValue.Flag(v.card(key.pkey)?.clauses?.weeks?.contains(RulesView.Week(key.week, key.pattern)) ?: false)
            is RuleKey.Count -> RuleValue.Amount(
                v.card(key.pkey)?.clauses?.counts?.firstOrNull { it.pattern == key.pattern && it.limit == key.limit }?.amount,
            )
            is RuleKey.Cadence -> RuleValue.Flag(v.card(key.pkey)?.clauses?.cadence ?: false)
            is RuleKey.Balance -> RuleValue.Balance(v.card(key.pkey)?.clauses?.balance ?: RuleBalance.Plain)
            is RuleKey.PairKey -> RuleValue.Flag(v.pairs.any { it.key == key })
            is RuleKey.GroupKey -> RuleValue.Flag(v.groups.any { it.key == key })
        }

        /** `applyRuleEdits`' emptiness test, on the card as these keys leave it. */
        private fun emptied(card: RulesView.Card, entries: List<kotlin.Pair<RuleKey, RuleValue>>): Boolean {
            val never = card.clauses.never.toMutableSet()
            val weeks = card.clauses.weeks.toMutableSet()
            val counts = card.clauses.counts.map { "${it.pattern.day}|${it.pattern.seat}|${it.limit}" }.toMutableSet()
            var cadence = card.clauses.cadence
            var balance = card.clauses.balance
            for ((key, value) in entries) {
                when {
                    key is RuleKey.Never && value is RuleValue.Flag -> if (value.on) never.add(key.pattern) else never.remove(key.pattern)
                    key is RuleKey.Week && value is RuleValue.Flag -> {
                        val week = RulesView.Week(key.week, key.pattern)
                        if (value.on) weeks.add(week) else weeks.remove(week)
                    }
                    key is RuleKey.Count && value is RuleValue.Amount -> {
                        val id = "${key.pattern.day}|${key.pattern.seat}|${key.limit}"
                        if (value.amount != null) counts.add(id) else counts.remove(id)
                    }
                    key is RuleKey.Cadence && value is RuleValue.Flag -> cadence = value.on
                    key is RuleKey.Balance && value is RuleValue.Balance -> balance = value.balance
                }
            }
            return never.isEmpty() && weeks.isEmpty() && counts.isEmpty() && !cadence && balance == RuleBalance.Plain
        }
    }
}

// MARK: The answers (D5)

/** A line of a check or a save, typed (D5a). Labels come from `kind`; texts are the server's. */
@Serializable
data class RuleLineItem(
    val kind: String = "",
    val list: String? = null,
    val sign: String? = null,
    val person: String? = null,
    val effect: String? = null,
    val text: String? = null,
    val before: String? = null,
    val after: String? = null,
) {
    /** The line as the chat words it (`lineText`). */
    val line: String
        get() = when (kind) {
            "pool" -> "${list ?: ""}: ${sign ?: ""} ${person ?: ""} (${effect ?: ""})"
            "removed" -> "Se quita: «${text ?: ""}»"
            "changed" -> "Regla: «${before ?: ""}» → «${after ?: ""}»"
            else -> "Nueva regla: «${text ?: ""}»"
        }

    /** The bar's short form. */
    val short: String
        get() = when (kind) {
            "pool" -> "${list ?: ""}: ${sign ?: ""} ${person ?: ""}"
            "removed" -> "Se quita: ${text ?: ""}"
            "changed" -> after ?: ""
            else -> text ?: ""
        }
}

/** A check that would change something: everything S4 shows, and the token that saves exactly it. */
data class RulesCheckResult(
    val rev: String,
    val items: List<RuleLineItem>,
    val noops: List<String>,
    val notes: List<String>,
    val existing: List<String>,
    val token: String,
    val after: RulesView,
)

@Serializable
private data class RulesAnswerBody(
    val ok: Boolean? = null,
    val unchanged: Boolean? = null,
    val saved: Boolean? = null,
    val rev: String? = null,
    val items: List<RuleLineItem>? = null,
    val noops: List<String>? = null,
    val notes: List<String>? = null,
    val existing: List<String>? = null,
    val token: String? = null,
    val after: RulesView? = null,
    val code: String? = null,
    val message: String? = null,
) {
    companion object {
        fun decode(body: ByteArray): RulesAnswerBody? = try {
            BackstageJson.decodeFromString(serializer(), body.decodeToString()).takeIf { it.ok != null }
        } catch (e: Exception) {
            null
        }
    }
}

sealed interface RulesCheckOutcome {
    data class Changed(val result: RulesCheckResult) : RulesCheckOutcome
    data class Unchanged(val rev: String, val noops: List<String>, val notes: List<String>, val existing: List<String>) : RulesCheckOutcome
    /** The plan's refusal: `edit`, `changed`, `absent`, `lossy`. The message is shown verbatim (never `changed`'s). */
    data class Refused(val code: String, val message: String) : RulesCheckOutcome
    /** `400`: a body the door refused (a phone bug). */
    data object Invalid : RulesCheckOutcome
    data object Forbidden : RulesCheckOutcome
    /** A lost answer, `503`, or anything unreadable: nothing was judged. */
    data object Failed : RulesCheckOutcome

    companion object {
        fun from(status: Int, body: ByteArray): RulesCheckOutcome = when (status) {
            400 -> Invalid
            403 -> Forbidden
            in 200..299, 404, 409, 422 -> {
                val answer = RulesAnswerBody.decode(body)
                when {
                    answer == null -> Failed
                    answer.ok == false -> answer.code?.let { Refused(it, answer.message ?: "") } ?: Failed
                    answer.rev == null -> Failed
                    answer.unchanged == true -> Unchanged(answer.rev, answer.noops.orEmpty(), answer.notes.orEmpty(), answer.existing.orEmpty())
                    answer.items == null || answer.token == null || answer.after == null -> Failed
                    else -> Changed(
                        RulesCheckResult(
                            answer.rev, answer.items, answer.noops.orEmpty(), answer.notes.orEmpty(), answer.existing.orEmpty(), answer.token, answer.after,
                        ),
                    )
                }
            }
            else -> Failed
        }
    }
}

sealed interface RulesSaveOutcome {
    data class Saved(val items: List<RuleLineItem>) : RulesSaveOutcome
    data object Unchanged : RulesSaveOutcome
    /** `edit`, `changed`, `not_the_checked`, `expired`, `absent`, `lossy`: nothing was written. */
    data class Refused(val code: String, val message: String) : RulesSaveOutcome
    data object Invalid : RulesSaveOutcome
    data object Forbidden : RulesSaveOutcome
    /** `503`: refused before any read (nothing written). */
    data object Failed : RulesSaveOutcome
    /** A lost answer or a `500`: only a reread can tell (D6h). */
    data object Unknown : RulesSaveOutcome

    companion object {
        fun from(status: Int, body: ByteArray): RulesSaveOutcome = when (status) {
            400 -> Invalid
            403 -> Forbidden
            503 -> Failed
            in 200..299, 404, 409, 422 -> {
                val answer = RulesAnswerBody.decode(body)
                when {
                    answer == null -> Unknown
                    answer.ok == false -> answer.code?.let { Refused(it, answer.message ?: "") } ?: Unknown
                    answer.saved == true -> Saved(answer.items.orEmpty())
                    else -> Unchanged
                }
            }
            else -> Unknown
        }
    }
}

// MARK: Copy (copied exactly from the iPhone's `RulesCopy`)

object RulesCopy {
    const val TITLE = "Reglas del planeador"
    const val ENTRY_SUBTITLE = "Quién puede dirigir y qué respeta Auto"
    const val LOADING = "Cargando las reglas"
    const val LOAD_FAILED = "No se pudieron cargar las reglas."
    const val RETRY = "Intentar de nuevo"
    const val ABSENT = "Todavía no hay reglas guardadas. Se crean en la web, en Admin → Generar mes."
    const val FORBIDDEN = "Ya no tienes permiso para cambiar las reglas."
    const val SOMEONE = "alguien"
    const val NO_VOICE = "Ya no está entre quienes cantan en Alabanza."
    const val NOT_THIS_LIST = "Su Tipo ya no corresponde a esta lista."
    const val CHECKING = "Revisando…"
    const val CHECK_FAILED = "No se pudo revisar."
    const val INVALID = "No se pudo revisar este cambio."
    const val NOTHING = "Nada que guardar"
    const val REBASED = "Las reglas cambiaron mientras editabas. Repetimos tus cambios sobre las nuevas: revísalos otra vez."
    const val CHURNING = "Las reglas están cambiando ahora mismo; intenta en un momento."
    const val TOO_MANY = "Llegaste a 30 cambios: guarda estos antes de seguir."
    const val POOL_LIMIT = "Como máximo 40 a la vez en una lista."
    const val UNDO_LAST = "Deshacer el último cambio"
    const val UNDO_THAT = "Deshacer ese cambio"
    const val DISCARD_ALL = "Descartar todos mis cambios"
    const val REVIEW = "Revisar y guardar"
    const val SAVE = "Guardar reglas"
    const val SAVING = "Guardando…"
    const val KEEP_EDITING = "Seguir editando"
    const val SAVED = "Reglas guardadas"
    const val ALREADY_SO = "Ya estaba así"
    const val SAVED_STALE = "Reglas guardadas. No se pudieron volver a cargar: desliza hacia abajo para verlas."
    const val UNKNOWN = "No sabemos si se guardó."
    const val VERIFY = "Comprobar"
    const val VERIFIED = "Sí se guardó."
    const val EXPIRED_CHANGED = "La revisión venció y algo cambió."
    const val SAVE_FAILED = "No se pudo guardar. No se escribió nada; intenta de nuevo."
    const val WHO_HEARS = "A nadie se le avisa. Valen desde el próximo Auto. Si hay una propuesta de mes sin crear, hay que generarla de nuevo: se hizo con las reglas de antes."
    const val NO_NOTES = "Ninguno. Auto puede correr con estas reglas."
    const val EXISTING_LEDE = "No los causan estos cambios, y guardar no los arregla."
    const val LISTS_FOOTNOTE = "Un mes que ya tiene guardado su registro de equidad conserva sus listas como estaban."
    const val INSTRUMENTS = "Instrumentos"
    const val INSTRUMENTS_LEDE = "Cuántas personas pone Auto en un instrumento, quién va primero y quién no lo toca ese día. Se cambian en la web, en Admin → Generar mes → Reglas."
    const val RULES_FOOTNOTE = "Las reglas son las mismas para todos los administradores. «Nunca…», las semanas libres y «no coinciden» también se revisan cuando editas un servicio a mano; los números al mes y «cada semana» solo los sigue Auto."
    const val SAVE_FOOTNOTE = "Se revisa otra vez al guardar; si alguien más cambió las reglas mientras tanto, te lo decimos."
    const val DRAFT_FOOTNOTE = "Nada se guarda todavía: después falta «Revisar y guardar»."

    fun changes(n: Int): String = if (n == 1) "1 cambio sin guardar" else "$n cambios sin guardar"
    fun remaining(n: Int): String = "Te quedan $n cambios antes de guardar."
    fun overCap(n: Int): String = "Sobre las reglas nuevas tus cambios suman $n; el máximo es 30. Deshaz algunos."
    fun discard(n: Int): String = if (n == 1) "¿Descartar el cambio?" else "¿Descartar los $n cambios?"
    fun cannotApply(name: String, why: String): String = "No se puede aplicar: $name. $why"
    fun emptied(name: String): String = "$name queda sin reglas: se quita de la lista."

    /** What each list means (UX §4; the facts of `noEffectWhy`). */
    fun listMeaning(list: String): String = when (list) {
        "líder domingo" -> "Dirigen domingo. También pueden dirigir sábado y cantar BGV y coro."
        "líder sábado" -> "Dirigen sábado y cantan BGV y coro. Quien está en Líder Domingo ya puede dirigir sábados: no hace falta marcarlo aquí."
        else -> "Cantan BGV y coro. Quien está en una lista de líderes ya puede hacerlo."
    }
}

// MARK: One person's sheet (S1)

/** A count's key on a card: its place and its limit. */
data class RulesCountID(val pattern: RulePattern, val limit: String)

/**
 * What S1 shows and edits: the card as read with the draft laid over it (A2). «Listo» turns it back into per-clause
 * keys; `RulesDraft.apply` drops the ones equal to the base.
 */
data class RulesPersonDraft(
    val never: Set<RulePattern> = emptySet(),
    val weeks: Set<RulesView.Week> = emptySet(),
    val counts: Map<RulesCountID, RuleAmount> = emptyMap(),
    val cadence: Boolean = false,
    val balance: RuleBalance = RuleBalance.Plain,
) {
    val isEmpty: Boolean get() = never.isEmpty() && weeks.isEmpty() && counts.isEmpty() && !cadence && balance == RuleBalance.Plain

    /** Every clause this sheet showed or now shows, as keys with the value the sheet wants. */
    fun changes(pkey: String, initial: RulesPersonDraft): Map<RuleKey, RuleValue> {
        val out = LinkedHashMap<RuleKey, RuleValue>()
        for (p in initial.never + never) out[RuleKey.Never(pkey, p)] = RuleValue.Flag(p in never)
        for (w in initial.weeks + weeks) out[RuleKey.Week(pkey, w.week, w.pattern)] = RuleValue.Flag(w in weeks)
        for (id in initial.counts.keys + counts.keys) out[RuleKey.Count(pkey, id.pattern, id.limit)] = RuleValue.Amount(counts[id])
        out[RuleKey.Cadence(pkey)] = RuleValue.Flag(cadence)
        out[RuleKey.Balance(pkey)] = RuleValue.Balance(balance)
        return out
    }

    /** «Quitar todas las reglas»: every clause the sheet showed, off. */
    fun cleared(): RulesPersonDraft = RulesPersonDraft()

    // The sheet's toggles

    fun toggleNever(pattern: RulePattern): RulesPersonDraft = copy(never = if (pattern in never) never - pattern else never + pattern)

    /** «Fuera del balance total»: off goes back to a stored «Holgura», else to nothing. */
    fun exempt(on: Boolean, initial: RulesPersonDraft): RulesPersonDraft = copy(
        balance = when {
            on -> RuleBalance.Exempt
            initial.balance is RuleBalance.Slack -> initial.balance
            else -> RuleBalance.Plain
        },
    )

    /** The «Holgura»'s «Quitar». */
    fun removeSlack(): RulesPersonDraft = copy(balance = RuleBalance.Plain)

    companion object {
        fun shown(pkey: String, base: RulesView, draft: RulesDraft): RulesPersonDraft {
            val never = mutableSetOf<RulePattern>()
            val weeks = mutableSetOf<RulesView.Week>()
            val counts = LinkedHashMap<RulesCountID, RuleAmount>()
            var cadence = false
            var balance: RuleBalance = RuleBalance.Plain
            base.card(pkey)?.let { card ->
                never.addAll(card.clauses.never)
                weeks.addAll(card.clauses.weeks)
                for (count in card.clauses.counts) counts[RulesCountID(count.pattern, count.limit)] = count.amount
                cadence = card.clauses.cadence
                balance = card.clauses.balance
            }
            for ((key, value) in draft.values) {
                if (key.cardPkey != pkey) continue
                when {
                    key is RuleKey.Never && value is RuleValue.Flag -> if (value.on) never.add(key.pattern) else never.remove(key.pattern)
                    key is RuleKey.Week && value is RuleValue.Flag -> {
                        val week = RulesView.Week(key.week, key.pattern)
                        if (value.on) weeks.add(week) else weeks.remove(week)
                    }
                    key is RuleKey.Count && value is RuleValue.Amount -> {
                        val id = RulesCountID(key.pattern, key.limit)
                        val amount = value.amount
                        // The iPhone's `counts[id] = nil` removes the entry.
                        if (amount == null) counts.remove(id) else counts[id] = amount
                    }
                    key is RuleKey.Cadence && value is RuleValue.Flag -> cadence = value.on
                    key is RuleKey.Balance && value is RuleValue.Balance -> balance = value.balance
                }
            }
            return RulesPersonDraft(never, weeks, counts, cadence, balance)
        }
    }
}
