package com.owtbackstage.core

/**
 * The messages the person has sent in a conversation that the thread on screen does not show yet, as a messaging app
 * shows them: in the chat at once, «Enviando…», then «Enviado», and the composer free the whole time (the iPhone's
 * API/MessageOutbox.swift).
 *
 * Its one hard rule comes from the server: a thread message has NO idempotency. A send whose answer was lost may have
 * landed, and sending it again would store a permanent duplicate and a second notice. So a lost answer is never retried
 * blindly: the thread is read again first ([checked]), and only a message that is provably not there is offered
 * «Reintentar». Pure (no network, no clock); [copy] gives the snapshot a screen observes.
 */
class MessageOutbox private constructor(private var s: Fields) {
    data class Item(
        val id: Int,
        val body: String,
        val state: State,
        /** The keys of the person's own messages the thread already held when this one was written. */
        val known: Set<String>,
        /** Reads after a lost answer that did not show it. One is not proof. */
        val misses: Int = 0,
    ) {
        sealed interface State {
            /** Waiting for the one send before it. */
            data object Queued : State
            /** On its way. */
            data object Sending : State
            /** The server stored it; the thread on screen does not show it yet. */
            data object Sent : State
            /** The answer was lost: the thread is being read to see whether it landed. */
            data object Checking : State
            /** The answer was lost and the thread could not be read either: nobody knows yet. */
            data object Unconfirmed : State
            /** Read again and not there: safe to send again. */
            data object NotDelivered : State
            /** The server refused it; sending it again would not help. */
            data class Refused(val why: String) : State
        }
    }

    /** The refusals that name what the conversation belongs to: a proposal or a service (A-W2). */
    data class Words(val forbidden: String, val refused: String) {
        companion object {
            val Proposal = Words(
                forbidden = "Ya no puedes escribir en esta propuesta.",
                refused = "No se pudo enviar: esta propuesta ya no existe o necesita que un admin la revise.",
            )
            val Service = Words(
                forbidden = "Ya no puedes escribir en este servicio.",
                refused = "No se pudo enviar: este servicio ya no existe o hay que corregirlo en la web.",
            )
        }
    }

    private data class Fields(
        val items: List<Item> = emptyList(),
        val sentKeys: Set<String> = emptySet(),
        val nextId: Int = 1,
    )

    constructor() : this(Fields())

    val items: List<Item> get() = s.items
    /** The thread keys of the messages sent from this screen, for their «Enviado». */
    val sentKeys: Set<String> get() = s.sentKeys

    // Sending

    /** «Enviar»: the message joins the chat at once, kept and sent trimmed as the server stores it. */
    fun enqueue(body: String, thread: List<ThreadMessage>): Int {
        val id = s.nextId
        s = s.copy(nextId = id + 1, items = s.items + Item(id, trimmed(body), Item.State.Queued, ownKeys(thread)))
        return id
    }

    /** The one message to send now, or null: one at a time, in order, waiting while an earlier one's fate is read. */
    val next: Item?
        get() = if (inFlight) null else s.items.firstOrNull { it.state == Item.State.Queued }

    fun markSending(id: Int) = set(id, Item.State.Sending)

    /** A message is on its way or its fate is being read: nothing else may write meanwhile. */
    val inFlight: Boolean get() = s.items.any { it.state == Item.State.Sending || it.state == Item.State.Checking }

    /** A message the screen must not forget: closing it then could lose it, or invite a retype that duplicates it. */
    val unsettled: Boolean
        get() = s.items.any {
            when (it.state) {
                Item.State.Queued, Item.State.Sending, Item.State.Checking, Item.State.Unconfirmed -> true
                else -> false
            }
        }

    /** What the send answered. [thread] is the conversation the answer brought, when it brought one. */
    fun resolve(id: Int, outcome: ProposalMessageOutcome, thread: List<ThreadMessage>?, words: Words = Words.Proposal) {
        when (outcome) {
            is ProposalMessageOutcome.Posted -> {
                set(id, Item.State.Sent)
                if (thread == null) return
                // This message first: an earlier one with the same text must not take its key.
                val index = s.items.indexOfFirst { it.id == id }
                if (index >= 0) claim(index, thread)
                reconcile(thread)
            }
            ProposalMessageOutcome.Failed -> set(id, Item.State.Checking)
            // Nothing left the phone: it goes again when the screen can post.
            ProposalMessageOutcome.NotSent -> set(id, Item.State.Queued)
            ProposalMessageOutcome.Forbidden -> set(id, Item.State.Refused(words.forbidden))
            ProposalMessageOutcome.Closed -> set(id, Item.State.Refused(ConversationCopy.CLOSED))
            ProposalMessageOutcome.Full -> set(id, Item.State.Refused("Esta conversación llegó a su límite de mensajes."))
            ProposalMessageOutcome.Invalid -> set(id, Item.State.Refused("El servidor no aceptó este mensaje."))
            ProposalMessageOutcome.Refused -> set(id, Item.State.Refused(words.refused))
        }
    }

    /**
     * The thread read after a lost answer, or null when that read failed too. True when another read is needed: a
     * message is «No se envió» only after [MISSES_BEFORE_RETRY] reads that do not show it.
     */
    fun checked(id: Int, thread: List<ThreadMessage>?): Boolean {
        val index = s.items.indexOfFirst { it.id == id }
        if (index < 0 || s.items[index].state != Item.State.Checking) return false
        if (thread == null) {
            update(index) { it.copy(state = Item.State.Unconfirmed) }
            return false
        }
        if (claim(index, thread)) return false
        val misses = s.items[index].misses + 1
        if (misses < MISSES_BEFORE_RETRY) {
            update(index) { it.copy(misses = misses) }
            return true
        }
        update(index) { it.copy(misses = misses, state = Item.State.NotDelivered) }
        return false
    }

    /** «Revisar» on an unconfirmed message: read the thread again, from the start. */
    fun recheck(id: Int) {
        val index = s.items.indexOfFirst { it.id == id }
        if (index < 0 || s.items[index].state != Item.State.Unconfirmed) return
        update(index) { it.copy(state = Item.State.Checking, misses = 0) }
    }

    /** «Reintentar»: only a message the thread provably does not hold. */
    fun retry(id: Int) {
        val index = s.items.indexOfFirst { it.id == id }
        if (index < 0 || s.items[index].state != Item.State.NotDelivered) return
        update(index) { it.copy(state = Item.State.Queued) }
    }

    /** The conversation stopped taking messages: every message still waiting says so and never goes. */
    fun strand() {
        s = s.copy(items = s.items.map { if (it.state == Item.State.Queued) it.copy(state = Item.State.Refused(STRANDED_REASON)) else it })
    }

    /** «Quitar» (or «Editar», which puts the text back): never a message on its way, being checked, or sent. */
    fun remove(id: Int): String? {
        val index = s.items.indexOfFirst { it.id == id }
        if (index < 0) return null
        return when (s.items[index].state) {
            Item.State.Sending, Item.State.Checking, Item.State.Sent -> null
            else -> s.items[index].body.also { s = s.copy(items = s.items.filterIndexed { i, _ -> i != index }) }
        }
    }

    // The thread on screen

    /**
     * A new thread on screen: a sent message it now shows leaves the outbox (the thread's own bubble keeps its
     * «Enviado»); so does a lost one that turns out to be there, even one already called «No se envió». The messages
     * the server confirmed claim first.
     */
    fun reconcile(thread: List<ThreadMessage>) {
        claimAll(thread) { it == Item.State.Sent }
        claimAll(thread) { it == Item.State.Checking || it == Item.State.Unconfirmed || it == Item.State.NotDelivered }
    }

    private fun claimAll(thread: List<ThreadMessage>, which: (Item.State) -> Boolean) {
        var index = 0
        while (index < s.items.size) {
            if (which(s.items[index].state) && claim(index, thread)) continue
            index++
        }
    }

    /** The thread's own copy of the item at [index], if it holds one: the item leaves and its key is taken. */
    private fun claim(index: Int, thread: List<ThreadMessage>): Boolean {
        val item = s.items[index]
        val body = trimmed(item.body)
        val match = thread.firstOrNull {
            it.mine && trimmed(it.body) == body && it.key !in item.known && it.key !in s.sentKeys
        } ?: return false
        val rest = s.items.filterIndexed { i, _ -> i != index }.map { it.copy(known = it.known + match.key) }
        s = s.copy(items = rest, sentKeys = s.sentKeys + match.key)
        return true
    }

    private fun set(id: Int, state: Item.State) {
        val index = s.items.indexOfFirst { it.id == id }
        if (index >= 0) update(index) { it.copy(state = state) }
    }

    private fun update(index: Int, change: (Item) -> Item) {
        s = s.copy(items = s.items.mapIndexed { i, item -> if (i == index) change(item) else item })
    }

    fun copy(): MessageOutbox = MessageOutbox(s)

    override fun equals(other: Any?): Boolean = other is MessageOutbox && other.s == s

    override fun hashCode(): Int = s.hashCode()

    companion object {
        /** Reads of the thread, after a lost answer, that must all miss the message before it is offered again. */
        const val MISSES_BEFORE_RETRY = 2

        /** Why a message waiting for a conversation that stopped taking them was never sent. */
        const val STRANDED_REASON = "No se envió: la conversación ya no acepta mensajes."

        /** The first read after a lost answer waits a moment: the write may still be reaching the database. */
        const val CHECK_DELAY_MILLIS = 2_500L

        /** What the server's `trim()` removes: every white space and line end, plus U+FEFF, which JavaScript counts too. */
        fun trimmed(text: String): String = text.trim { it.isWhitespace() || it == '\uFEFF' }

        private fun ownKeys(thread: List<ThreadMessage>): Set<String> = thread.filter { it.mine }.map { it.key }.toSet()
    }
}

/** The conversation's words (the iPhone's ConversationViews.swift), shared by the admin's two conversations. */
object ConversationCopy {
    const val TITLE = "Conversación"
    const val PLACEHOLDER = "Escribe un mensaje"
    val tooLong: String = "Un mensaje puede tener hasta ${ProposalLimits.NOTES_MAX} caracteres."
    const val YOU = "Tú"
    const val SENDING = "Enviando…"
    const val CHECKING = "Confirmando si llegó…"
    const val SENT = "Enviado"
    const val UNCONFIRMED = "No se pudo confirmar si llegó."
    const val NOT_DELIVERED = "No se envió."
    const val CLOSED = "La conversación de este servicio ya cerró."
    const val REMOVE = "Quitar"
    const val RECHECK = "Revisar"
    const val EDIT = "Editar"
    const val RETRY = "Reintentar"
    const val ANNOUNCE_SENT = "Mensaje enviado"

    /** The composer's send button is enabled. */
    fun canSend(canCompose: Boolean, composer: String): Boolean =
        canCompose && MessageOutbox.trimmed(composer).isNotEmpty() && ProposalLimits.fits(composer)

    /** The line under the composer. */
    fun composerHint(composer: String, hint: String): String = if (ProposalLimits.fits(composer)) hint else tooLong

    /** The status line under one of the person's own bubbles. */
    fun status(state: MessageOutbox.Item.State): String = when (state) {
        MessageOutbox.Item.State.Queued, MessageOutbox.Item.State.Sending -> SENDING
        MessageOutbox.Item.State.Checking -> CHECKING
        MessageOutbox.Item.State.Sent -> SENT
        MessageOutbox.Item.State.Unconfirmed -> UNCONFIRMED
        MessageOutbox.Item.State.NotDelivered -> NOT_DELIVERED
        is MessageOutbox.Item.State.Refused -> state.why
    }

    /** Dimmed while it is on its way. */
    fun onItsWay(state: MessageOutbox.Item.State): Boolean =
        state == MessageOutbox.Item.State.Queued || state == MessageOutbox.Item.State.Sending || state == MessageOutbox.Item.State.Checking

    /** Drawn as a problem (warning tint). */
    fun problem(state: MessageOutbox.Item.State): Boolean =
        state == MessageOutbox.Item.State.Unconfirmed || state == MessageOutbox.Item.State.NotDelivered || state is MessageOutbox.Item.State.Refused

    /** What a screen reader announces when a bubble changes (its «Mensaje enviado» comes from the conversation). */
    fun announcement(state: MessageOutbox.Item.State): String? = when (state) {
        MessageOutbox.Item.State.NotDelivered -> "El mensaje no se envió"
        MessageOutbox.Item.State.Unconfirmed -> "No se pudo confirmar si el mensaje llegó"
        is MessageOutbox.Item.State.Refused -> state.why
        else -> null
    }

    /** One button under a bubble; the strong one is the main action. */
    enum class Action(val label: String) { Remove(REMOVE), Recheck(RECHECK), Edit(EDIT), Retry(RETRY) }

    /**
     * The buttons under a bubble, in order, and which is strong. «Editar» and «Reintentar» need a conversation that
     * still takes messages ([canWrite]).
     */
    fun actions(state: MessageOutbox.Item.State, canWrite: Boolean): List<Pair<Action, Boolean>> = when {
        state == MessageOutbox.Item.State.Unconfirmed -> listOf(Action.Remove to false, Action.Recheck to true)
        state == MessageOutbox.Item.State.NotDelivered && canWrite -> listOf(Action.Remove to false, Action.Edit to false, Action.Retry to true)
        state is MessageOutbox.Item.State.Refused && canWrite -> listOf(Action.Remove to false, Action.Edit to true)
        state == MessageOutbox.Item.State.NotDelivered || state is MessageOutbox.Item.State.Refused -> listOf(Action.Remove to true)
        else -> emptyList()
    }
}
