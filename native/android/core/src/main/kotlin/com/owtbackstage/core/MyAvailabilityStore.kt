package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.Instant

// «Mi disponibilidad»'s state (ADR-0091 M-D1, spec D5), the iPhone's store line by line: ONE store for the app,
// so the Calendario's (or Inicio's) row, the profile row and the screen read one truth. Edits are local
// `pending` end states over the last read's `base`; a save sends them as changes; the server applies them to a
// fresh read (D4), so nothing here ever discards the person's edits.
//
// The rules that keep a lost answer safe (D5 «The lock»): an answer that never came (or is not the door's JSON)
// may still commit, up to 60 s after the phone gave up. So from the first unknown outcome until a read that
// STARTED at or after `expiry` lands, the store is LOCKED: only the same body may be sent again (it is
// idempotent), nothing is pruned, and the reference the edits are compared with is `base ⊕ sent`.
//
// Runs on the app's one worker: every change happens between two suspensions, as on the iPhone's main actor.
// The screens read [state], an immutable snapshot with the same derived rules.

/** The store's calls, injected so the tests drive it without a network or a clock. */
class MyAvailabilityCalls(
    val read: suspend () -> MyAvailabilityReadOutcome,
    val save: suspend (MyAvailabilityBody) -> MyAvailabilitySaveOutcome,
    /** The signed-in member's id (null when signed out). */
    val memberId: () -> String?,
    val now: () -> Long,
    /** Runs `work` on the worker after `delayMillis` (the confirming read). */
    val after: (delayMillis: Long, work: suspend () -> Unit) -> Unit,
) {
    companion object {
        fun live(api: ApiClient, app: AppController, after: (Long, suspend () -> Unit) -> Unit): MyAvailabilityCalls = MyAvailabilityCalls(
            read = {
                try {
                    api.myAvailabilityRead()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    app.endIfSessionGone(e)
                    MyAvailabilityReadOutcome.Failed
                }
            },
            save = { body ->
                try {
                    api.myAvailabilitySave(body)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Only a session that ended reaches here (`myAvailabilitySave` answers everything else).
                    app.endIfSessionGone(e)
                    MyAvailabilitySaveOutcome.NotSent
                }
            },
            memberId = { (app.state.value.phase as? Phase.SignedIn)?.me?.id },
            now = System::currentTimeMillis,
            after = after,
        )
    }
}

/** The pending values an edit replaced, so «Deshacer» puts each back (A4): a null value = the day had none. */
data class MyAvailabilityUndo(val before: Map<String, DayEnd?>, val count: Int)

/** The save bar's line after a save that did not land. */
enum class SaveLine {
    /** 409 busy, 503, the guard's 403/404, or never sent: «No se pudo guardar.» · «Reintentar». */
    NotSaved,
    /** Two unknown outcomes in a row: «No pudimos confirmar el guardado.» · «Reintentar» (the same body). */
    Unconfirmed,
    /** 400: a bug, not the person's input. */
    Invalid,
}

/** What the Calendario's (or Inicio's) and the profile's rows say under «Mi disponibilidad» (UX §2). */
sealed interface AvailabilitySummary {
    data object Unknown : AvailabilitySummary
    data class Days(val count: Int) : AvailabilitySummary
    data class Unsaved(val count: Int) : AvailabilitySummary
}

enum class AvailabilityPhase {
    Idle,
    Loading,
    /** The first read failed: «SIN DATOS», never an empty calendar. */
    Failed,
    Ready,
}

/** One moment of the store, with its rules: what the screens draw. */
data class MyAvailabilityState(
    val phase: AvailabilityPhase = AvailabilityPhase.Idle,
    /** The last answer's days: date → reason (`""` = marked with no reason). Past days included. */
    val base: Map<String, String> = emptyMap(),
    val pending: Map<String, DayEnd> = emptyMap(),
    /** The changes of the save in flight, or of an unconfirmed one. */
    val sent: Map<String, DayEnd> = emptyMap(),
    val lastBody: MyAvailabilityBody? = null,
    /** Set by an unknown outcome (epoch millis); cleared only by a read that started at or after it. */
    val expiry: Long? = null,
    val saving: Boolean = false,
    val saveLine: SaveLine? = null,
    /** «Guardado. Además cambiaron…» or, after a read, «Cambiaron…». */
    val mergeNotice: String? = null,
    /** The days the notice names (and pending days whose stored state moved), drawn with a pulse once. */
    val mergePulse: Set<String> = emptySet(),
    /** One-off lines under the bar: dropped changes. */
    val notes: List<String> = emptyList(),
    /** A refresh after a good read failed: the content stays. */
    val stale: Boolean = false,
    val readToday: String = "",
    val until: String = "",
    val readAt: Long? = null,
    /** date → tones (`sun`, `sat`, `special`, `jovenes`). */
    val services: Map<String, List<String>> = emptyMap(),
    val rehearsal: Boolean = false,
    val jovenesNotice: Boolean = false,
    /** Bumped by each save that landed, each failure: the screen's haptics. */
    val savedCount: Int = 0,
    val failedCount: Int = 0,
    /** «Guardado», shown once by the screen. */
    val toast: String? = null,
    /** CDMX today by the phone's clock when this snapshot was made. */
    val phoneToday: String = "",
) {
    val locked: Boolean get() = expiry != null

    /** CDMX today: the read's, advanced by the phone's clock at midnight. */
    val today: String get() = maxOf(readToday, phoneToday)

    /** What the edits are compared with: `base`, or `base ⊕ sent` while a save is in flight or unconfirmed. */
    fun reference(date: String): String? {
        if (saving || locked) sent[date]?.let { return drawn(it) }
        return base[date]
    }

    /** The day as shown: `base ⊕ pending`. */
    fun shown(date: String): String? = pending[date]?.let { drawn(it) } ?: if (date in pending) null else base[date]

    fun isMarked(date: String): Boolean = shown(date) != null

    /** A pending change that differs from the reference: drawn dashed, counted. */
    fun isUnsaved(date: String): Boolean {
        val end = pending[date] ?: return false
        return drawn(end) != reference(date)
    }

    /** The web's rule: a day marked and unmarked again counts zero. */
    val pendingCount: Int get() = pending.keys.count { isUnsaved(it) }

    /** Every day shown marked, sorted. */
    val markedDays: List<String> get() = (base.keys + pending.keys).filter { isMarked(it) }.sorted()

    val upcomingMarked: List<String> get() = today.let { t -> markedDays.filter { it >= t } }

    val summary: AvailabilitySummary
        get() {
            val unsaved = pendingCount
            if (unsaved > 0) return AvailabilitySummary.Unsaved(unsaved)
            if (phase != AvailabilityPhase.Ready) return AvailabilitySummary.Unknown
            return AvailabilitySummary.Days(upcomingMarked.size)
        }

    /** From today through the read's last day, and a real calendar day. */
    fun canEdit(date: String): Boolean =
        phase == AvailabilityPhase.Ready && date >= today && (until.isEmpty() || date <= until) && DayMath.isRealDay(date)

    /** A different body may be sent only when nothing is unconfirmed. */
    val canSave: Boolean
        get() {
            if (saving || !(pendingCount > 0 || (pending.isNotEmpty() && locked))) return false
            if (locked) return MyAvailabilityBody.of(pending) == lastBody
            return true
        }

    /** The value a new mark gets (D5 «Values»). */
    fun markValue(date: String): DayEnd {
        reference(date)?.let { return DayEnd.Marked(NoteValue.Set(it)) }
        if (pending[date] == DayEnd.Cleared) return DayEnd.Marked(NoteValue.Set(""))
        return DayEnd.Marked(NoteValue.Keep)
    }

    companion object {
        /** The drawn value of an end state: null = not marked; `""` = marked with no reason. */
        fun drawn(end: DayEnd): String? = when (end) {
            DayEnd.Cleared -> null
            is DayEnd.Marked -> when (val v = end.note) {
                NoteValue.Keep -> ""
                is NoteValue.Set -> JSTrim.trim(v.text)
            }
        }
    }
}

class MyAvailabilityStore(private val calls: MyAvailabilityCalls) {
    private var s = MyAvailabilityState()
    private val _state = MutableStateFlow(s)
    val state: StateFlow<MyAvailabilityState> = _state.asStateFlow()

    /** The member this store was loaded for: a save under anyone else is refused. */
    private var owner: String? = null
    private var generation = 0
    private var confirmTicket = 0
    private var wantsRead = false
    private var lastReadStart: Long? = null

    private fun change(block: (MyAvailabilityState) -> MyAvailabilityState) {
        s = block(s).copy(phoneToday = DayMath.cdmxToday(calls.now()))
        _state.value = s
    }

    // Edits

    /**
     * One pending entry. An entry equal to the reference is dropped, but only when nothing is in flight or
     * unconfirmed (otherwise it stays and costs one harmless change).
     */
    private fun put(st: MyAvailabilityState, date: String, end: DayEnd): MyAvailabilityState =
        if (!st.saving && !st.locked && MyAvailabilityState.drawn(end) == st.reference(date)) {
            st.copy(pending = st.pending - date)
        } else {
            st.copy(pending = st.pending + (date to end))
        }

    /** An edit clears a refusal's line, as on the web; an unconfirmed save keeps its «Reintentar». */
    private fun clearLineAfterEdit(st: MyAvailabilityState): MyAvailabilityState =
        if (st.saveLine == SaveLine.NotSaved || st.saveLine == SaveLine.Invalid) st.copy(saveLine = null) else st

    private fun edit(dates: List<String>, rule: (MyAvailabilityState, String) -> DayEnd?): MyAvailabilityUndo {
        change { it } // today by the phone's clock, before judging what can be edited
        val before = LinkedHashMap<String, DayEnd?>()
        var st = s
        for (date in dates) {
            if (!st.canEdit(date) || before.containsKey(date)) continue
            val end = rule(st, date) ?: continue
            before[date] = st.pending[date]
            st = put(st, date, end)
        }
        if (before.isNotEmpty()) st = clearLineAfterEdit(st)
        change { st }
        return MyAvailabilityUndo(before, before.size)
    }

    /** Marks every editable day not already marked (a hold, a run, a series); a marked day creates no entry. */
    fun mark(dates: List<String>): MyAvailabilityUndo = edit(dates) { st, d -> if (st.isMarked(d)) null else st.markValue(d) }

    /** «Quitar»: removes the day and its reason. */
    fun unmark(dates: List<String>): MyAvailabilityUndo = edit(dates) { st, d -> if (st.isMarked(d)) DayEnd.Cleared else null }

    /** The reason field, as typed, for every marked day given. */
    fun setReason(dates: List<String>, text: String): MyAvailabilityUndo =
        edit(dates) { st, d -> if (st.isMarked(d)) DayEnd.Marked(NoteValue.Set(text)) else null }

    /** «Repetir»'s «Marcar»: marks the series and writes `reason` only on the days this marks newly. */
    fun markSeries(dates: List<String>, reason: String): MyAvailabilityUndo {
        val trimmed = JSTrim.trim(reason)
        return edit(dates) { st, d ->
            when {
                st.isMarked(d) -> null
                trimmed.isEmpty() -> st.markValue(d)
                else -> DayEnd.Marked(NoteValue.Set(reason))
            }
        }
    }

    /** «Deshacer»: every day back to the pending value it had (A4). */
    fun restore(undo: MyAvailabilityUndo) = change { st ->
        var pending = st.pending
        for ((date, value) in undo.before) pending = if (value == null) pending - date else pending + (date to value)
        clearLineAfterEdit(st.copy(pending = pending))
    }

    /** «Descartar cambios» (A3): the pending edits only, never `sent`, never the lock. */
    fun discard() = change { clearLineAfterEdit(it.copy(pending = emptyMap())) }

    fun dismissMerge() = change { it.copy(mergeNotice = null, mergePulse = emptySet()) }

    fun dismissNotes() = change { it.copy(notes = emptyList()) }

    fun consumeToast() = change { it.copy(toast = null) }

    // Reads

    /** On Inicio's first appearance (and the Calendario's) and the screen's: one read when nothing was read yet. */
    suspend fun loadIfNeeded() {
        val me = calls.memberId() ?: return
        if (owner != me || s.phase == AvailabilityPhase.Idle || s.phase == AvailabilityPhase.Failed) read()
    }

    /** Back to the foreground: at most once a minute. */
    suspend fun refreshIfStale() {
        val last = lastReadStart ?: return
        if (s.phase != AvailabilityPhase.Ready || calls.now() - last < 60_000) return
        read()
    }

    suspend fun read() {
        val me = calls.memberId() ?: return
        if (owner != me) {
            reset()
            owner = me
        }
        // No read while a save is in flight: it would be overtaken anyway. It runs when the save ends.
        if (s.saving) {
            wantsRead = true
            return
        }
        generation += 1
        val mine = generation
        val started = calls.now()
        if (s.phase != AvailabilityPhase.Ready) change { it.copy(phase = AvailabilityPhase.Loading) }
        val outcome = calls.read()
        if (mine != generation || owner != me) return
        lastReadStart = started
        when (outcome) {
            is MyAvailabilityReadOutcome.Loaded -> land(outcome.read, started)
            MyAvailabilityReadOutcome.Failed -> {
                change { if (it.phase == AvailabilityPhase.Ready) it.copy(stale = true) else it.copy(phase = AvailabilityPhase.Failed) }
                val expiry = s.expiry
                if (expiry != null && calls.now() >= expiry) scheduleConfirm(CONFIRM_RETRY_MILLIS)
            }
        }
    }

    private fun land(answer: MyAvailabilityRead, started: Long) {
        val wasReady = s.phase == AvailabilityPhase.Ready
        val oldBase = s.base
        val readAt = try {
            Instant.parse(answer.readAt).toEpochMilli()
        } catch (e: Exception) {
            started
        }
        var st = s.copy(
            base = dictionary(answer.days),
            readToday = answer.today,
            until = answer.until,
            services = answer.services.groupBy { it.date }.mapValues { it.value.first().tones },
            rehearsal = answer.rehearsal,
            jovenesNotice = answer.jovenesNotice,
            readAt = readAt,
            stale = false,
            phase = AvailabilityPhase.Ready,
            phoneToday = DayMath.cdmxToday(calls.now()),
        )
        // The person's own days are not «changed elsewhere».
        val own = st.pending.keys.toMutableSet()
        if (st.saving || st.locked) own += st.sent.keys
        val expiry = st.expiry
        if (expiry != null && started >= expiry) {
            // The confirming read: whatever the lost request did, it has done (D5 «The lock»).
            own += st.sent.keys
            st = st.copy(expiry = null, sent = emptyMap(), lastBody = null, saveLine = if (st.saveLine == SaveLine.Unconfirmed) null else st.saveLine)
        }
        if (!st.locked && !st.saving) {
            val base = st.base
            val kept = st.pending.filterNot { (date, end) ->
                MyAvailabilityState.drawn(end) == base[date] || (end == DayEnd.Marked(NoteValue.Keep) && base[date] != null)
            }
            st = st.copy(pending = kept)
            // A failed repeat of a request that had landed: nothing is left unsaved, so no failure line.
            if (kept.isEmpty() && st.saveLine == SaveLine.NotSaved) st = st.copy(saveLine = null)
        }
        if (wasReady) {
            val t = st.today
            val moved = (oldBase.keys + st.base.keys).filter { it >= t && oldBase[it] != st.base[it] }.toSet()
            val elsewhere = moved.filter { it !in own }.sorted()
            if (elsewhere.isNotEmpty()) st = st.copy(mergeNotice = MyAvailabilityCopy.merged(elsewhere, afterSave = false))
            val pulse = elsewhere.toSet() + moved.filter { it in st.pending }
            if (pulse.isNotEmpty()) st = st.copy(mergePulse = pulse)
        }
        change { st }
    }

    // Save

    /** «Guardar»: the pending changes from today on. While locked, only the unconfirmed body (D5). */
    suspend fun save() {
        val me = calls.memberId()
        if (s.saving || me == null || me != owner) return
        change { it }
        val t = s.today
        val past = s.pending.keys.filter { it < t }
        if (past.isNotEmpty()) change { it.copy(pending = it.pending - past.toSet(), notes = listOf(MyAvailabilityCopy.pastDropped(past.size))) }
        if (s.pending.isEmpty()) {
            if (s.saveLine == SaveLine.NotSaved) change { it.copy(saveLine = null) }
            return
        }
        val body = MyAvailabilityBody.of(s.pending)
        // A different body is refused locally until the unconfirmed one is settled.
        if (s.locked && body != s.lastBody) return
        send(body, s.pending)
    }

    /** «Reintentar»: the same body while locked, else a fresh save of everything pending. */
    suspend fun retry() {
        val last = s.lastBody
        if (s.locked && last != null) {
            val me = calls.memberId()
            if (s.saving || me == null || me != owner) return
            send(last, s.sent)
        } else {
            save()
        }
    }

    /** «Reintentar» on the stale strip, or the confirming read by hand. */
    suspend fun reread() = read()

    private suspend fun send(body: MyAvailabilityBody, ends: Map<String, DayEnd>) {
        val me = owner
        change { it.copy(saving = true, saveLine = null, sent = ends, lastBody = body) }
        generation += 1
        val mine = generation
        var outcome = calls.save(body)
        if (mine != generation || owner != me) return
        if (outcome == MyAvailabilitySaveOutcome.Unknown) {
            lockAfterUnknown()
            // A repeat of the same body is harmless (D4): once, by itself.
            outcome = calls.save(body)
            if (mine != generation || owner != me) return
        }
        when (outcome) {
            is MyAvailabilitySaveOutcome.Saved -> landSave(outcome.saved)
            MyAvailabilitySaveOutcome.Unknown -> {
                lockAfterUnknown()
                change { it.copy(saving = false, saveLine = SaveLine.Unconfirmed, failedCount = it.failedCount + 1) }
            }
            MyAvailabilitySaveOutcome.Invalid -> failed(SaveLine.Invalid)
            MyAvailabilitySaveOutcome.Busy, MyAvailabilitySaveOutcome.Unavailable,
            MyAvailabilitySaveOutcome.Refused, MyAvailabilitySaveOutcome.NotSent -> failed(SaveLine.NotSaved)
        }
        afterSave()
    }

    private fun failed(line: SaveLine) = change {
        it.copy(saving = false, saveLine = line, sent = if (it.locked) it.sent else emptyMap(), failedCount = it.failedCount + 1)
    }

    private fun lockAfterUnknown() {
        change { it.copy(expiry = calls.now() + LOCK_MILLIS) }
        scheduleConfirm(LOCK_MILLIS)
    }

    private fun landSave(answer: MyAvailabilitySaved) {
        val oldBase = s.base
        var st = s.copy(base = dictionary(answer.days), phoneToday = DayMath.cdmxToday(calls.now()))
        val dropped = (answer.droppedPast + answer.droppedOutside).toSet()
        if (!st.locked) {
            // Not edited during the flight: compared by REPRESENTATION (A9), so `Keep` ≠ `Set("")`.
            var pending = st.pending.filterNot { (date, end) -> st.sent[date] == end }
            pending = pending.filterNot { (date, end) -> MyAvailabilityState.drawn(end) == st.base[date] }
            st = st.copy(pending = pending)
        }
        // What the phone expected: its last read plus what it sent, minus what the server dropped.
        val t = st.today
        val expected = HashMap<String, String?>(oldBase)
        for ((date, end) in st.sent) if (date !in dropped) expected[date] = MyAvailabilityState.drawn(end)
        val differing = (expected.keys + st.base.keys).filter { it >= t && expected[it] != st.base[it] }.sorted()
        st = if (differing.isEmpty()) {
            st.copy(mergeNotice = null, toast = MyAvailabilityCopy.SAVED)
        } else {
            st.copy(mergeNotice = MyAvailabilityCopy.merged(differing, afterSave = true), mergePulse = differing.toSet())
        }
        val lines = buildList {
            if (answer.droppedPast.isNotEmpty()) add(MyAvailabilityCopy.droppedPast(answer.droppedPast.size))
            if (answer.droppedOutside.isNotEmpty()) add(MyAvailabilityCopy.droppedOutside(answer.droppedOutside.size))
        }
        st = st.copy(notes = lines)
        if (!st.locked) st = st.copy(sent = emptyMap(), lastBody = null)
        st = st.copy(saving = false, saveLine = null, savedCount = st.savedCount + 1)
        change { st }
    }

    private fun afterSave() {
        val expiry = s.expiry
        if (wantsRead) {
            wantsRead = false
            calls.after(0) { read() }
        } else if (expiry != null && calls.now() >= expiry) {
            calls.after(0) { confirmIfDue() }
        }
    }

    // The confirming read

    private fun scheduleConfirm(delayMillis: Long) {
        confirmTicket += 1
        val ticket = confirmTicket
        calls.after(delayMillis) { if (ticket == confirmTicket) confirmIfDue() }
    }

    /** At `expiry`, a read; it lifts the lock if it started at or after `expiry` (D5). */
    suspend fun confirmIfDue() {
        val expiry = s.expiry ?: return
        if (calls.now() < expiry || s.saving) return
        read()
    }

    // Ownership

    /** Sign-out and the session's end: everything goes, and an answer in flight is dropped by the generation. */
    fun reset() {
        generation += 1
        confirmTicket += 1
        owner = null
        wantsRead = false
        lastReadStart = null
        change { MyAvailabilityState() }
    }

    companion object {
        /** The time an unknown attempt keeps the store locked (the door's 60 s plus 30 s of margin). */
        const val LOCK_MILLIS = 90_000L
        /** A failed confirming read is retried after this long. */
        const val CONFIRM_RETRY_MILLIS = 30_000L

        fun dictionary(days: List<MyAvailabilityDay>): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            for (day in days) if (day.date !in out) out[day.date] = day.note ?: ""
            return out
        }
    }
}
