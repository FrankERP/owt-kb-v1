@file:OptIn(ExperimentalLayoutApi::class)

package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.KidsCopy
import com.owtbackstage.core.KidsMemberSunday
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.jovenesCountdown

/**
 * An Oasis Kids Sunday on the Kids page and in the Calendario (the iPhone's `KidsMemberSundayCard`): the seats and who
 * sits in each. The rail is a Sunday's accent (iOS `cardSurface(tone: .sunday)`), as its date leaf.
 */
@Composable
fun KidsSundayCard(sunday: KidsMemberSunday, today: String) {
    Row(Modifier.railSurface(BS.accent).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        ToneLeaf(sunday.date, BS.accent)
        Column(Modifier.weight(1f).padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(KidsCopy.sunday(sunday.date), style = bsDisplay(22), color = BS.ink)
                ServiceDay.countdown(today, sunday.date)?.let { Text(it, style = bsBody(14), color = BS.inkDim) }
            }
            if (sunday.mine.isNotEmpty()) {
                Text(
                    KidsCopy.turn(sunday.mine),
                    style = bsBody(14, BodyWeight.Semibold),
                    color = BS.positive,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(BS.positive.copy(alpha = 0.10f))
                        .border(1.dp, BS.positive.copy(alpha = 0.35f), CircleShape)
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                sunday.seats.forEach { seat ->
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            seat.label.uppercase(),
                            style = bsLabel(11, 0.13f),
                            color = if (seat.mine) BS.positive else BS.inkDim,
                            modifier = Modifier.width(112.dp),
                        )
                        val pair = seat.pair
                        if (pair != null) {
                            Text(
                                pair,
                                style = bsBody(16, if (seat.mine) BodyWeight.Semibold else BodyWeight.Regular),
                                color = if (seat.mine) BS.positive else BS.ink,
                            )
                        } else {
                            Text("Sin asignar", style = bsBody(16).copy(fontStyle = FontStyle.Italic), color = BS.inkDim)
                        }
                    }
                }
            }
        }
    }
}

/**
 * A Jóvenes meeting folded (the iPhone's `MeetingFoldedCard`): its head, the faces of who serves, how many parts and
 * whether it has a note. The rail has a band per audience in its group's colour. [held]: the last meeting held, with its
 * «Hace 5 días» and the rail faded. [countdown]: «En 3 días» on a meeting still to come. [onClick] null: a card to read
 * only.
 */
@Composable
fun JovenesMeetingCard(meeting: JovenesMeeting, today: String, countdown: Boolean = false, held: Boolean = false, onClick: (() -> Unit)? = null) {
    Column(
        (if (onClick != null) Modifier.clickable(role = Role.Button, onClickLabel = "Abrir la reunión", onClick = onClick) else Modifier)
            .jovenesCard(meeting, muted = held)
            .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        JovenesMeetingHead(meeting, today, countdown = countdown || held, chevron = onClick != null)
        val faces = meeting.seats.filter { it.name != null }
        if (faces.isNotEmpty() || meeting.program.isNotEmpty() || meeting.notes != null) {
            Row(Modifier.padding(start = 72.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (faces.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                        faces.take(5).forEach { seat -> Face(seat.name ?: "?", seat.photo, 28.dp, mine = seat.mine) }
                    }
                }
                if (meeting.program.isNotEmpty()) {
                    val n = meeting.program.size
                    Text(if (n == 1) "Programa · 1 parte" else "Programa · $n partes", style = bsBody(14), color = BS.inkDim)
                }
                if (meeting.notes != null) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        LineIcon(LineIcons.noteLines, 13.dp, BS.inkDim)
                        Text("Nota", style = bsBody(14), color = BS.inkDim)
                    }
                }
            }
        }
    }
}

/**
 * A meeting's head (the iPhone's `MeetingHead`): the date leaf in its first group's colour, the heading, the round › of a
 * card that opens, when and where, then the chips: who it is for, how soon ([countdown]) and the reader's part.
 */
@Composable
internal fun JovenesMeetingHead(meeting: JovenesMeeting, today: String, countdown: Boolean, chevron: Boolean) {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        ToneLeaf(meeting.date, JovenesTone.lead(meeting))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(
                    meeting.heading.uppercase(),
                    style = bsDisplay(22, tracking = 0.02.em),
                    color = BS.ink,
                    modifier = Modifier.weight(1f).padding(top = 2.dp),
                )
                if (chevron) {
                    Box(
                        Modifier.offset(4.dp, (-4).dp).size(34.dp).border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { LineIcon(LineIcons.chevronRight, 15.dp, BS.inkMuted) }
                }
            }
            MeetingMeta(meeting)
            JovenesMeetingChips(meeting, if (countdown) rememberMeetingCountdown(meeting, today) else null)
        }
    }
}

/** Who a meeting is for, then how soon, then «Tú · Encargado»: one wrapping row, in iOS's order. */
@Composable
internal fun JovenesMeetingChips(meeting: JovenesMeeting, soon: ServiceDay.Countdown?) {
    if (meeting.audience.isEmpty() && soon == null && !meeting.isMine) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        meeting.audience.forEach { AudienceChip(it) }
        soon?.let { CountdownChip(it) }
        if (meeting.isMine) MineChip(meeting.mine)
    }
}

/** How far away a Jóvenes meeting is; its own day by the hour, as a service's. */
@Composable
internal fun rememberMeetingCountdown(meeting: JovenesMeeting, today: String): ServiceDay.Countdown? =
    rememberCountdown(today, meeting.date, meeting.time) { jovenesCountdown(today, meeting.date, meeting.time, it) }

/** The clock, the arrival and the place, each optional (the web's `MeetingMeta`). */
@Composable
internal fun MeetingMeta(meeting: JovenesMeeting) {
    val time = meeting.time
    val arrival = meeting.arrival
    val place = meeting.place
    if (time == null && arrival == null && place == null) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (time != null || arrival != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LineIcon(LineIcons.clock, 13.dp, BS.inkDim)
                if (time != null) Text(time, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
                if (arrival != null) {
                    Text(if (time == null) "llegada $arrival" else "· llegada $arrival", style = bsBody(15), color = BS.inkMuted)
                }
            }
        }
        if (place != null) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LineIcon(LineIcons.mapPin, 13.dp, BS.inkDim)
                Text(place, style = bsBody(15), color = BS.inkMuted)
            }
        }
    }
}
