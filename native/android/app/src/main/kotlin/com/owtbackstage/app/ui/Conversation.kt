package com.owtbackstage.app.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.ConversationCopy
import com.owtbackstage.core.MessageOutbox
import com.owtbackstage.core.ProposalLimits
import com.owtbackstage.core.ProposalMessageOutcome
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.ThreadMessage
import kotlinx.coroutines.delay

// A conversation as a messaging app (the iPhone's ConversationViews.swift): the thread, the messages on their way and
// a composer that never locks. «Enviar» puts the message in the chat at once («Enviando…»), clears the field and frees
// it for the next one; the bubble then reads «Enviado», or says what went wrong and what can be done. The rules (one
// send at a time, never a blind resend of a lost answer) live in core's `MessageOutbox`.
//
// How the admin screens run work (this file and AdminScreens.kt, PublicationScreens.kt, ServiceMessagesSheet.kt,
// ServiceAdminRows.kt): every host composable takes the core object it drives (a store or a controller) and an
// [AdminRunner], collects the object's StateFlow itself, and hands every suspend call to the runner, which runs it on
// the app's worker and calls back on the main thread (`actions.adminRunner()` wraps `AppActions.perform`). The
// "content" composables below each host take plain values and lambdas only, so a test can draw them.

/**
 * Runs work where the controllers live: [perform] runs [work] on the app's worker, then [then] on the main thread with
 * its answer. The app passes `actions.adminRunner()`; a drawing test passes one that runs inline.
 */
interface AdminRunner {
    fun <T> perform(work: suspend () -> T, then: (T) -> Unit)
}

/** [AdminRunner.perform] with nothing to hand back. */
fun AdminRunner.act(work: suspend () -> Unit) = perform(work) {}

/** The app's [AppActions.perform] as an [AdminRunner]. */
fun AppActions.adminRunner(): AdminRunner {
    val actions = this
    return object : AdminRunner {
        override fun <T> perform(work: suspend () -> T, then: (T) -> Unit) = actions.perform(work, then)
    }
}

/** One thing a long press on a message offers («Editar», «Eliminar»). */
data class MessageAction(val title: String, val icon: ImageVector, val destructive: Boolean = false, val run: () -> Unit)

/**
 * A proposal's or a service's conversation: the thread, the outbox's bubbles and the composer.
 *
 * - [canCompose]: the composer shows (the conversation still takes messages).
 * - [canPostNow]: the screen can post this very moment; a message waits otherwise and goes when it turns true.
 * - [post] and [verify] run on [runner]'s worker: the send, and the read of the thread after a lost answer (null when
 *   that read fails).
 * - [actions]: what a long press on a message offers; [outboxChanged] hears every change to the messages on their way.
 */
@Composable
fun ConversationThread(
    messages: List<ThreadMessage>,
    canCompose: Boolean,
    canPostNow: Boolean,
    hint: String,
    post: suspend (String) -> ProposalMessageOutcome,
    verify: suspend () -> List<ThreadMessage>?,
    runner: AdminRunner,
    words: MessageOutbox.Words = MessageOutbox.Words.Proposal,
    title: String = ConversationCopy.TITLE,
    actions: (ThreadMessage) -> List<MessageAction> = { emptyList() },
    outboxChanged: ((MessageOutbox) -> Unit)? = null,
) {
    // The live outbox, changed only on the main thread; [shown] is the snapshot drawn.
    val box = remember { MessageOutbox() }
    var shown by remember { mutableStateOf(box.copy()) }
    var composer by remember { mutableStateOf("") }
    val draining = remember { mutableStateOf(false) }
    var sent by remember { mutableIntStateOf(0) }
    val focus = remember { FocusRequester() }
    val haptics = LocalHapticFeedback.current

    val latestPost by rememberUpdatedState(post)
    val latestVerify by rememberUpdatedState(verify)
    val latestWords by rememberUpdatedState(words)
    val latestCompose by rememberUpdatedState(canCompose)
    val latestChanged by rememberUpdatedState(outboxChanged)

    fun publish() {
        // A message still waiting when the conversation closes never goes, even if it opens again.
        if (!latestCompose) box.strand()
        val snapshot = box.copy()
        shown = snapshot
        latestChanged?.invoke(snapshot)
    }

    // Reads the thread until it shows the message or has missed it enough times to say so. The first read waits a
    // moment: a write whose answer was lost may still be reaching the database.
    fun checkLanded(id: Int, done: () -> Unit) {
        runner.perform({
            delay(MessageOutbox.CHECK_DELAY_MILLIS)
            latestVerify()
        }) { thread ->
            val again = box.checked(id, thread)
            publish()
            if (again) {
                checkLanded(id, done)
            } else {
                // Found in the thread: it was sent after all, and says so like any other.
                if (box.items.none { it.id == id }) sent++
                done()
            }
        }
    }

    // Sends the next waiting message, one at a time. A send the screen could not make now waits for [canPostNow].
    fun drain() {
        if (draining.value) return
        val item = box.next ?: return
        draining.value = true
        box.markSending(item.id)
        publish()
        runner.perform({ latestPost(item.body) }) { outcome ->
            val thread = (outcome as? ProposalMessageOutcome.Posted)?.answer?.messages
            if (outcome is ProposalMessageOutcome.Posted) sent++
            box.resolve(item.id, outcome, thread, latestWords)
            publish()
            if (outcome == ProposalMessageOutcome.Failed) {
                // A lost answer: it may have landed. Look before anything is offered again.
                checkLanded(item.id) {
                    draining.value = false
                    drain()
                }
            } else {
                draining.value = false
                if (outcome != ProposalMessageOutcome.NotSent) drain()
            }
        }
    }

    fun send() {
        if (!ConversationCopy.canSend(canCompose, composer)) return
        // The length is judged on the text as typed; the outbox keeps and sends it trimmed, as the server stores it.
        box.enqueue(composer, messages)
        composer = ""
        publish()
        drain()
    }

    fun recheck(id: Int) {
        if (draining.value) return
        box.recheck(id)
        publish()
        draining.value = true
        checkLanded(id) {
            draining.value = false
            drain()
        }
    }

    // The text back in the composer, when the composer is empty (nothing typed is overwritten).
    fun edit(id: Int) {
        if (composer.isNotEmpty()) return
        val body = box.remove(id) ?: return
        publish()
        composer = body
        runCatching { focus.requestFocus() }
    }

    LaunchedEffect(messages) {
        box.reconcile(messages)
        publish()
    }
    LaunchedEffect(canCompose) {
        if (!canCompose) publish()
    }
    LaunchedEffect(canPostNow, canCompose) {
        if (canPostNow && canCompose) drain()
    }
    LaunchedEffect(sent) {
        if (sent > 0) haptics.performHapticFeedback(HapticFeedbackType.Confirm)
    }

    Column(Modifier.fillMaxWidth().animateContentSize(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetTitle(title, count = messages.size)
        messages.forEach { message ->
            MessageBubble(message, sent = message.key in shown.sentKeys, actions = actions(message))
        }
        shown.items.forEach { item ->
            OutgoingBubble(
                item,
                // «Editar» and «Reintentar» need a conversation that still takes messages.
                canWrite = canCompose,
                act = { action ->
                    when (action) {
                        ConversationCopy.Action.Remove -> {
                            box.remove(item.id)
                            publish()
                        }
                        ConversationCopy.Action.Recheck -> recheck(item.id)
                        ConversationCopy.Action.Edit -> edit(item.id)
                        ConversationCopy.Action.Retry -> if (canCompose) {
                            box.retry(item.id)
                            publish()
                            drain()
                        }
                    }
                },
            )
        }
        if (canCompose) {
            Composer(
                composer,
                { composer = it },
                hint,
                canSend = ConversationCopy.canSend(canCompose, composer),
                send = { send() },
                focus = focus,
                topGap = messages.isNotEmpty() || shown.items.isNotEmpty(),
            )
        }
    }
}

@Composable
private fun Composer(
    text: String,
    onText: (String) -> Unit,
    hint: String,
    canSend: Boolean,
    send: () -> Unit,
    focus: FocusRequester,
    topGap: Boolean,
) {
    val shape = RoundedCornerShape(20.dp)
    val fits = ProposalLimits.fits(text)
    Column(Modifier.fillMaxWidth().padding(top = if (topGap) 4.dp else 0.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Box(
                Modifier
                    .weight(1f)
                    .clip(shape)
                    .background(BS.ink.copy(alpha = 0.05f))
                    .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                if (text.isEmpty()) Text(ConversationCopy.PLACEHOLDER, style = bsBody(16), color = BS.inkDim)
                BasicTextField(
                    value = text,
                    onValueChange = onText,
                    textStyle = bsBody(16).copy(color = BS.ink),
                    cursorBrush = SolidColor(BS.accent),
                    minLines = 1,
                    maxLines = 6,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth().focusRequester(focus).semantics { contentDescription = ConversationCopy.PLACEHOLDER },
                )
            }
            Box(
                Modifier
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(if (canSend) BS.accent else BS.ink.copy(alpha = 0.15f))
                    .clickable(enabled = canSend, role = Role.Button, onClick = send)
                    .semantics { contentDescription = "Enviar mensaje" },
                contentAlignment = Alignment.Center,
            ) { LineIcon(AdminIcons.arrowUp, 17.dp, BS.base) }
        }
        Text(
            ConversationCopy.composerHint(text, hint),
            style = bsBody(12),
            color = if (fits) BS.inkDim else BS.warning,
        )
    }
}

/** One message of the thread: who and when, the text, «Enviado» when it was sent from this screen. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun MessageBubble(message: ThreadMessage, sent: Boolean = false, actions: List<MessageAction> = emptyList()) {
    var menu by remember { mutableStateOf(false) }
    val mine = message.mine
    val shape = RoundedCornerShape(14.dp)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
        if (mine) Spacer(Modifier.width(40.dp))
        Box(Modifier.weight(1f, fill = false)) {
            Column(
                Modifier
                    .clip(shape)
                    .background(if (mine) BS.accent.copy(alpha = 0.10f) else BS.ink.copy(alpha = 0.05f))
                    .then(
                        if (actions.isEmpty()) {
                            Modifier
                        } else {
                            Modifier
                                .combinedClickable(onLongClickLabel = "Opciones del mensaje", onLongClick = { menu = true }, onClick = {})
                                .semantics {
                                    customActions = actions.map { action ->
                                        CustomAccessibilityAction(action.title) {
                                            action.run()
                                            true
                                        }
                                    }
                                }
                        },
                    )
                    .padding(horizontal = 12.dp, vertical = 9.dp),
                horizontalAlignment = if (mine) Alignment.End else Alignment.Start,
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(
                        if (mine) ConversationCopy.YOU else message.authorName ?: "Administración",
                        style = bsBody(12, BodyWeight.Semibold),
                        color = if (mine) BS.accent else BS.ink,
                    )
                    roleLabel(message.authorRole)?.let { Text(it, style = bsBody(11), color = BS.inkDim) }
                    dayLabel(message.at)?.let { Text(it, style = bsBody(11), color = BS.inkDim) }
                }
                Text(
                    message.body,
                    style = bsBody(15),
                    color = BS.inkMuted,
                    textAlign = if (mine) TextAlign.End else TextAlign.Start,
                )
                if (sent && mine) SentMark()
            }
            if (actions.isNotEmpty()) {
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }, containerColor = BS.raised) {
                    actions.forEach { action ->
                        val tint = if (action.destructive) BS.negative else BS.ink
                        DropdownMenuItem(
                            text = { Text(action.title, style = bsBody(16), color = tint) },
                            leadingIcon = { LineIcon(action.icon, 16.dp, tint) },
                            onClick = {
                                menu = false
                                action.run()
                            },
                        )
                    }
                }
            }
        }
        if (!mine) Spacer(Modifier.width(40.dp))
    }
}

private fun roleLabel(role: String?): String? = when (role) {
    "admin" -> "Admin"
    "pastor" -> "Pastor"
    "lead" -> "Lead"
    else -> null
}

/** «26 nov»: the day it was written, read from the ISO instant's date part. */
private fun dayLabel(at: String?): String? {
    if (at == null || at.length < 10) return null
    val (_, day, month) = ServiceDay.leaf(at.take(10))
    return if (day.isEmpty()) null else "$day $month"
}

/** «✓ Enviado» under a message sent from this screen. */
@Composable
fun SentMark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        LineIcon(LineIcons.check, 11.dp, BS.inkDim)
        Text(ConversationCopy.SENT, style = bsBody(11), color = BS.inkDim)
    }
}

/** A message of the person's that the thread does not show yet, with where it is and what can be done. */
@Composable
private fun OutgoingBubble(item: MessageOutbox.Item, canWrite: Boolean, act: (ConversationCopy.Action) -> Unit) {
    val problem = ConversationCopy.problem(item.state)
    val shape = RoundedCornerShape(14.dp)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Spacer(Modifier.width(40.dp))
        Column(
            Modifier
                .weight(1f, fill = false)
                .clip(shape)
                .background(if (problem) BS.warning.copy(alpha = 0.10f) else BS.accent.copy(alpha = 0.10f))
                .border(1.dp, if (problem) BS.warning.copy(alpha = 0.35f) else Color.Transparent, shape)
                .padding(horizontal = 12.dp, vertical = 9.dp),
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(ConversationCopy.YOU, style = bsBody(12, BodyWeight.Semibold), color = BS.accent)
            Text(
                item.body,
                style = bsBody(15),
                color = BS.inkMuted.copy(alpha = if (ConversationCopy.onItsWay(item.state)) 0.75f else 1f),
                textAlign = TextAlign.End,
            )
            OutgoingStatus(item.state)
            val offered = ConversationCopy.actions(item.state, canWrite)
            if (offered.isNotEmpty()) {
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    offered.forEach { (action, strong) ->
                        Text(
                            action.label,
                            style = bsBody(13, if (strong) BodyWeight.Semibold else BodyWeight.Regular),
                            color = if (strong) BS.accent else BS.inkMuted,
                            textAlign = TextAlign.Center,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(role = Role.Button) { act(action) }
                                .defaultMinSize(minWidth = 44.dp, minHeight = 44.dp)
                                .padding(horizontal = 4.dp, vertical = 13.dp),
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun OutgoingStatus(state: MessageOutbox.Item.State) {
    val announce = ConversationCopy.announcement(state)
    val live = Modifier.semantics {
        liveRegion = LiveRegionMode.Polite
        if (announce != null) contentDescription = announce
    }
    when {
        state == MessageOutbox.Item.State.Sent -> Box(live) { SentMark() }
        ConversationCopy.onItsWay(state) -> Row(live, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            CircularProgressIndicator(Modifier.size(10.dp), color = BS.inkDim, strokeWidth = 1.5.dp)
            Text(ConversationCopy.status(state), style = bsBody(11), color = BS.inkDim)
        }
        else -> Row(live.widthIn(max = 280.dp), verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            LineIcon(AdminIcons.alertCircle, 12.dp, BS.warning, Modifier.padding(top = 1.dp))
            Text(ConversationCopy.status(state), style = bsBody(11), color = BS.warning, textAlign = TextAlign.End)
        }
    }
}

/**
 * The admin screens' extra line icons, drawn like [LineIcons] (24×24 lucide paths, a 2px round stroke, no fill), kept
 * here so the shared icon file stays as it is.
 */
internal object AdminIcons {
    private fun circle(cx: Float, cy: Float, r: Float) = "M${cx - r},${cy}a$r,$r 0 1,0 ${2 * r},0a$r,$r 0 1,0 ${-2 * r},0"

    private fun icon(name: String, vararg paths: String): ImageVector {
        val builder = ImageVector.Builder(name = name, defaultWidth = 24.dp, defaultHeight = 24.dp, viewportWidth = 24f, viewportHeight = 24f)
        for (d in paths) {
            builder.addPath(
                pathData = addPathNodes(d),
                fill = null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    val arrowUp = icon("arrow-up", "m5 12 7-7 7 7", "M12 19V5")
    val alertCircle = icon("alert-circle", circle(12f, 12f, 10f), "M12 8v4", "M12 16h.01")
    val info = icon("info", circle(12f, 12f, 10f), "M12 16v-4", "M12 8h.01")
    val eye = icon("eye", "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z", circle(12f, 12f, 3f))
    val eyeOff = icon(
        "eye-off",
        "M9.88 9.88a3 3 0 1 0 4.24 4.24",
        "M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68",
        "M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61",
        "m2 2 20 20",
    )
    val send = icon("send", "m22 2-7 20-4-9-9-4Z", "M22 2 11 13")
    val pencil = icon("pencil", "M17 3a2.85 2.85 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z", "m15 5 4 4")
    val hourglass = icon(
        "hourglass",
        "M5 22h14",
        "M5 2h14",
        "M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22",
        "M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2",
    )
    val badgeCheck = icon(
        "badge-check",
        "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z",
        "m9 12 2 2 4-4",
    )
    val messages = icon(
        "messages-square",
        "M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z",
        "M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1",
    )
    val inbox = icon(
        "inbox",
        "M22 12h-6l-2 3h-4l-2-3H2",
        "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
    )
    val moreCircle = icon("more-circle", circle(12f, 12f, 10f), "M8 12h.01", "M12 12h.01", "M16 12h.01")
    val help = icon("help-circle", circle(12f, 12f, 10f), "M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3", "M12 17h.01")
}
