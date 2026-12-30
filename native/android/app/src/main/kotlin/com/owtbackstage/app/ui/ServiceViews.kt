package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import com.owtbackstage.core.HomeHead
import com.owtbackstage.core.ServiceKind
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import com.owtbackstage.core.AppPerson
import com.owtbackstage.core.AppSection
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppSong
import com.owtbackstage.core.RehearsalCopy
import com.owtbackstage.core.ServicePart
import com.owtbackstage.core.SongSeed
import androidx.compose.runtime.staticCompositionLocalOf
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.SongRun
import com.owtbackstage.core.Stage
import com.owtbackstage.core.Transpose
import com.owtbackstage.core.joinNames
import com.owtbackstage.core.uniqueFaces
import java.text.Normalizer

// A worship service as the web and the iPhone draw it (ADR-0088): one card with an edge, the date
// as a calendar leaf, the day as its title, the clock and the chips, then the songs with their
// covers and the team as faces.

private fun folded(text: String): String =
    Normalizer.normalize(text, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "").lowercase().trim()

/** The leaf, the day in the display face, the clock and the chips. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ServiceHead(service: AppService, today: String, trailing: (@Composable () -> Unit)? = null) {
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        DateLeaf(service.date, service.kind)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.Top) {
                Text(
                    service.title.uppercase(),
                    style = bsDisplay(22, tracking = 0.02.em),
                    color = BS.ink,
                    modifier = Modifier.weight(1f).padding(top = 2.dp),
                )
                if (trailing != null) {
                    Spacer(Modifier.width(8.dp))
                    trailing()
                }
            }
            service.time?.let { ClockLine(it) }
            // Only when the title doesn't already say it («Noche de alabanza» twice reads as a stutter).
            if (service.worshipNight && folded(service.title) != "noche de alabanza") {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.sparkles, 13.dp, BS.inkMuted)
                    Text("Noche de alabanza", style = bsBody(15), color = BS.inkMuted)
                }
            }
            val countdown = rememberCountdown(today, service.date, service.time) { ServiceDay.countdown(today, service.date, service.time, it) }
            if (countdown != null || service.isMine) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    countdown?.let { CountdownChip(it) }
                    if (service.isMine) MineChip(service.mySeats)
                }
            }
        }
    }
}

/** What a folded service says without a sentence: who leads as faces, the set as covers. */
@Composable
fun ServiceFacts(service: AppService, modifier: Modifier = Modifier) {
    val leads = uniqueFaces(service.leads)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (leads.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FaceStack(leads, max = 3, size = 24.dp)
                Text("Lead ${joinNames(leads.map { it.name })}", style = bsBody(14), color = BS.inkMuted, maxLines = 2)
            }
        }
        if (service.songs.isEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                LineIcon(LineIcons.note, 12.dp, BS.inkDim)
                Text("Setlist pendiente", style = bsBody(14), color = BS.inkDim)
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    service.songs.take(5).forEach { Cover(it.cover, 28.dp) }
                }
                val n = service.songs.size
                Text(if (n == 1) "1 canción" else "$n canciones", style = bsBody(14), color = BS.inkMuted)
            }
        }
    }
}

/** A service in the list; tapping it opens the service's page. */
@Composable
fun ServiceFoldedCard(service: AppService, today: String, onClick: () -> Unit) {
    val chosen = LocalChosenRow.current == service.id
    Column(
        Modifier
            .clickable(role = Role.Button, onClickLabel = "Abrir el servicio", onClick = onClick)
            .cardSurface(service.kind)
            .then(if (chosen) Modifier.border(2.dp, BS.accent, RoundedCornerShape(PanelRadius)).semantics { selected = true } else Modifier)
            .padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ServiceHead(service, today) {
            Box(
                Modifier.offset(4.dp, (-4).dp).size(34.dp).border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape),
                contentAlignment = Alignment.Center,
            ) { LineIcon(LineIcons.chevronRight, 15.dp, BS.inkMuted) }
        }
        ServiceFacts(service, Modifier.padding(start = 72.dp))
    }
}

/** The service as a card: the head, the messages, the setlist and the team by section. */
/** «Proponer setlist» for the service's Lead: how a card opens the composer; null where the card is only a preview. */
val LocalPropose = androidx.compose.runtime.compositionLocalOf<((AppService) -> Unit)?> { null }

/**
 * The service's day as one block in its colour: the number, the month, the day's name, the hour, in [BackstageColors.onDay].
 * On Inicio it is the top of the card; on the service's own page ([bleeds]) it stands at the top of the page, rounded
 * at its foot, and with [shaded] it starts in the deep colour the top bar and the phone's status bar have over it. One
 * element for TalkBack, with the words the leaf and the head used to say.
 */
@Composable
fun ServiceBand(service: AppService, today: String, bleeds: Boolean = false, shaded: Boolean = false) {
    val (weekday, day, month) = ServiceDay.leaf(service.date)
    val ink = BS.onDay
    // The biggest letters: one thing per line, nothing squeezed beside the number.
    val big = LocalDensity.current.fontScale >= 1.5f
    val spoken = listOfNotNull(service.title, ServiceDay.longLabel(service.date), service.time).joinToString(", ")
    // «ENE» over «SÁBADO»; a special service's name does not say its day, so «JUE · ENE» over it.
    val special = service.kind == ServiceKind.Special || service.kind == ServiceKind.Unknown
    val eyebrow = (if (special) "$weekday · $month" else month).uppercase()
    val shape = if (bleeds) RoundedCornerShape(bottomStart = PanelRadius, bottomEnd = PanelRadius) else RectangleShape
    val shade = toneShade(service.kind)
    val fade = with(LocalDensity.current) { 78.dp.toPx() }
    Box(
        Modifier
            .fillMaxWidth()
            .landing(ServicePart.Head, PanelRadius)
            .clip(shape)
            .background(toneAcrossSettling(service.kind))
            .then(if (shaded) Modifier.background(Brush.verticalGradient(listOf(shade, shade.copy(alpha = 0f)), endY = fade)) else Modifier)
            .clearAndSetSemantics {
                contentDescription = spoken
                heading()
            }
            .padding(start = 20.dp, end = 16.dp, top = if (bleeds) 18.dp else 14.dp, bottom = 14.dp),
    ) {
        if (big) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(eyebrow, style = bsLabel(12, 0.16f), color = ink, maxLines = 1)
                Text("$day · ${service.title.uppercase()}", style = bsDisplay(30), color = ink)
                service.time?.let { BandClock(it) }
            }
        } else {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                Text(day, style = bsDisplay(if (bleeds) 72 else 60), color = ink, maxLines = 1, softWrap = false)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(eyebrow, style = bsLabel(12, 0.16f), color = ink, maxLines = 1)
                    Text(
                        service.title.uppercase(),
                        style = bsDisplay(if (bleeds) 30 else 26, tracking = 0.02.em),
                        color = ink,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                service.time?.let { BandClock(it) }
            }
        }
    }
}

@Composable
private fun BandClock(time: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        LineIcon(LineIcons.clock, 14.dp, BS.onDay)
        Text(time, style = bsBody(17, BodyWeight.Semibold), color = BS.onDay, maxLines = 1)
    }
}

/** Under the band, on its light: when it starts, «Tú» and its seats, and a worship night the title does not already say. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ServiceChips(service: AppService, today: String) {
    val countdown = rememberCountdown(today, service.date, service.time) { ServiceDay.countdown(today, service.date, service.time, it) }
    // Only when the title doesn't already say it («Noche de alabanza» twice reads as a stutter).
    val night = service.worshipNight && folded(service.title) != "noche de alabanza"
    if (countdown != null || service.isMine || night) {
        FlowRow(
            Modifier.padding(start = 20.dp, end = 16.dp, top = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            countdown?.let { CountdownChip(it) }
            if (service.isMine) MineChip(service.mySeats)
            if (night) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    LineIcon(LineIcons.sparkles, 13.dp, BS.inkMuted)
                    Text("Noche de alabanza", style = bsBody(15), color = BS.inkMuted)
                }
            }
        }
    }
}

/**
 * Saturday and Sunday as the two tabs of the next service's card (`HomeHead`). The chosen day's tab is the top of its
 * block: the same colour as the band under it, in one piece, so the block itself goes from one day to the other and its
 * colour and its light change with it. The other day is only its words on the card, in its own colour. Each says «Tú»
 * when the person serves that day. Chosen or not is the filled block, never the colour alone. 48 dp to the finger.
 */
@Composable
fun WeekendTabs(days: List<AppService>, shown: String, pick: (AppService) -> Unit) {
    val index = days.indexOfFirst { it.id == shown }.coerceAtLeast(0)
    // The block crosses to the other day and takes its colour on the way, with the band under it ([toneAcrossSettling]).
    // With the phone's animations off the system gives these no time, and it is simply there.
    val across = toneAcrossSettling(days[index].kind)
    val at by animateFloatAsState(index.toFloat(), Motion.enter(Motion.SLOW), label = "weekend tab")
    val big = LocalDensity.current.fontScale >= 1.5f
    val say = rememberHaptics()
    Row(
        Modifier
            .fillMaxWidth()
            // What is not chosen is the card's own dark: the tab stands out of it, as a folder's does.
            .background(BS.base.copy(alpha = if (BS.isDark) 0.45f else 0.05f))
            .drawBehind {
                // The band's own paint, cut to the chosen tab: it is the same block, not a pill on top of it.
                val width = size.width / days.size
                val corner = CornerRadius(14.dp.toPx())
                val tab = Path().apply {
                    addRoundRect(RoundRect(Rect(at * width, 0f, (at + 1) * width, size.height), topLeft = corner, topRight = corner))
                }
                clipPath(tab) { drawRect(across) }
            }
            .selectableGroup(),
    ) {
        days.forEach { day ->
            val on = day.id == shown
            val words = if (on) BS.onDay else toneColor(day.kind)
            val mine = if (on) BS.onDay else BS.positive
            val spoken = HomeHead.spoken(day)
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .selectable(selected = on, role = Role.Tab) {
                        if (!on) {
                            say(Haptic.Pick)
                            pick(day)
                        }
                    }
                    .semantics { contentDescription = spoken }
                    .padding(start = 20.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                val name: @Composable () -> Unit = { Text(HomeHead.tab(day), style = bsLabel(14, 0.14f), color = words, maxLines = 1) }
                val you: @Composable () -> Unit = {
                    if (day.isMine) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            LineIcon(SeatGlyph.forSeat(day.mySeats.firstOrNull().orEmpty()), 12.dp, mine)
                            Text("Tú", style = bsBody(14, BodyWeight.Semibold), color = mine, maxLines = 1)
                        }
                    }
                }
                // The biggest letters: «Tú» under the day, never squeezed beside it.
                if (big) {
                    Column(Modifier.clearAndSetSemantics { }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        name()
                        you()
                    }
                } else {
                    Row(Modifier.clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        name()
                        you()
                    }
                }
            }
        }
    }
}

/** A finger lifted on anything inside, a tab's own press included, that did not turn into a scroll. It takes nothing. */
private fun Modifier.touchedInside(key: String, touched: () -> Unit): Modifier = pointerInput(key) {
    awaitEachGesture {
        awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        if (waitForUpOrCancellation(PointerEventPass.Initial) != null) touched()
    }
}

/**
 * The service whole: the band in the day's colour, then on its light the chips, the messages, the setlist and the team
 * by section. [page]: the service's own page, with no card (the band is the top of the page; [shaded] when the top bar
 * over it wears the day's colour). [days] and [pickDay]: Inicio on a weekend with two services, the Saturday and the
 * Sunday as tabs over the band and what a touch on one does. [touched]: a touch on anything of the day showing, which is
 * having seen it (`HomeHead.seenAfter`); a touch on the tabs is not, so they stay outside.
 */
@Composable
fun ServiceFullCard(
    service: AppService,
    today: String,
    page: Boolean = false,
    shaded: Boolean = false,
    days: List<AppService> = emptyList(),
    pickDay: ((AppService) -> Unit)? = null,
    touched: (() -> Unit)? = null,
    /** Inicio, for someone who reviews proposals: this service's «Setlist propuesto». Null everywhere else. */
    proposed: ProposedSetlistSlot? = null,
) {
    // No light from the card's corner: here it comes from the foot of the band.
    Column(if (page) Modifier.fillMaxWidth() else Modifier.cardSurface()) {
        if (days.size > 1 && pickDay != null) WeekendTabs(days, service.id, pickDay)
        Column(if (touched != null) Modifier.touchedInside(service.id, touched) else Modifier) {
            ServiceBand(service, today, bleeds = page, shaded = shaded)
            Column(Modifier.fillMaxWidth().dayLight(toneGlow(service.kind), if (page) 0.9f else 1f)) {
                ServiceChips(service, today)
                Column(Modifier.padding(start = if (page) 16.dp else 20.dp, end = 16.dp, top = 20.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                    if (service.pastorMessage != null || service.teamNotes != null) {
                        Column(Modifier.landing(ServicePart.Messages, 16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                            service.pastorMessage?.let { NoteBox("Mensaje del pastor", it, LineIcons.megaphone, pastor = true) }
                            service.teamNotes?.let { NoteBox("Notas para el equipo", it, LineIcons.message, pastor = false) }
                        }
                    }
                    LocalPropose.current?.let { open -> ProposeEntry(service) { open(service) } }
                    Box(Modifier.landing(ServicePart.Setlist, 16.dp, room = 8.dp)) { Setlist(service.songs, live = true, rehearse = LocalRehearse.current?.let { open -> { open(service) } }, proposed = proposed) }
                    if (service.sections.isNotEmpty()) {
                        val starting = service.openSections(all = LocalServiceAdmin.current != null)
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            SheetTitle("Equipo", Modifier.padding(bottom = 4.dp))
                            service.sections.forEachIndexed { index, section ->
                                if (index > 0) Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.06f)))
                                key(service.id, section.id) { TeamSection(section, startsOpen = section.id in starting) }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The pastor's message and the team notes: an icon tile, a small-caps title, the text (three lines until tapped). */
@Composable
fun NoteBox(title: String, text: String, icon: androidx.compose.ui.graphics.vector.ImageVector, pastor: Boolean) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    val shape = RoundedCornerShape(16.dp)
    val tint = if (pastor) BS.accent else BS.inkMuted
    Row(
        Modifier
            .fillMaxWidth()
            .clickable { expanded = !expanded }
            .clip(shape)
            .background(if (pastor) BS.accent.copy(alpha = 0.05f) else BS.ink.copy(alpha = 0.03f))
            .border(1.dp, if (pastor) BS.accent.copy(alpha = 0.25f) else BS.ink.copy(alpha = 0.10f), shape)
            .padding(horizontal = 14.dp, vertical = 12.dp)
            .animateContentSize(Motion.enter()),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).background(if (pastor) BS.accent.copy(alpha = 0.14f) else BS.ink.copy(alpha = 0.07f)),
            contentAlignment = Alignment.Center,
        ) { LineIcon(icon, 15.dp, tint) }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(title.uppercase(), style = bsLabel(11, 0.1f), color = if (pastor) BS.accent else BS.inkDim)
            Text(
                text,
                style = bsBody(15),
                color = BS.inkMuted,
                maxLines = if (expanded) Int.MAX_VALUE else 3,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.readable(),
            )
        }
    }
}

/** Opens «Ensayar el setlist» for a service; null where a sheet already covers the page, and the player with it. */
val LocalRehearse = androidx.compose.runtime.compositionLocalOf<((AppService) -> Unit)?> { null }

/** [live]: a service's own set, whose songs open with the rest behind them («Sigue», «Atril»); a past day's is only read. */
@Composable
internal fun Setlist(songs: List<AppSong>, live: Boolean = false, rehearse: (() -> Unit)? = null, proposed: ProposedSetlistSlot? = null) {
    val set = if (live) songs else emptyList()
    // Only where a tap on a song has a page to open: elsewhere (the calendar's day sheet) the set is a preview.
    val openStage = if (LocalOpenSong.current != null && set.any { !it.slug.isNullOrEmpty() }) LocalOpenStage.current else null
    Column(verticalArrangement = Arrangement.spacedBy(if (openStage != null) 2.dp else 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.sheetTitle, letterSpacing = 0.22.em)) { append("SETLIST") }
                    if (songs.isNotEmpty()) withStyle(SpanStyle(color = BS.inkDim)) { append(" · ${songs.size}") }
                },
                style = bsLabel(12, 0f),
                modifier = Modifier.weight(1f),
            )
            // The whole set on a stand, from its first song (ADR-0102).
            openStage?.let { open -> SongPill("Atril", { open(Stage(set)) }, icon = LineIcons.expand) }
        }
        // «Ensayar el setlist», the card's one filled button, as on the web's.
        if (rehearse != null && songs.isNotEmpty()) {
            BrandButton(RehearsalCopy.TITLE, rehearse, Modifier.padding(bottom = 6.dp), icon = LineIcons.headphones)
        }
        // «Setlist propuesto» stands where «Setlist pendiente» would; with a setlist it goes under it (below).
        val block = proposed?.takeIf { it.model.proposal != null }
        if (songs.isEmpty() && block != null) {
            block.model.notice?.let { ProposedSetlistNotice(it) }
            ProposedSetlistBlock(block.model, block.main, block.open)
        } else if (songs.isEmpty()) {
            Row(
                Modifier.fillMaxWidth().dashedBorder(BS.ink.copy(alpha = 0.14f), 16.dp).padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(12.dp)).background(BS.ink.copy(alpha = 0.07f)), contentAlignment = Alignment.Center) {
                    LineIcon(LineIcons.list, 17.dp, BS.inkMuted)
                }
                Text("Setlist pendiente", style = bsBody(15), color = BS.inkMuted)
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SongRun.runs(songs).forEach { run ->
                    if (run.songs.size > 1) {
                        val shape = RoundedCornerShape(16.dp)
                        Column(
                            Modifier
                                .fillMaxWidth()
                                .clip(shape)
                                .background(BS.ink.copy(alpha = 0.03f))
                                .border(1.dp, BS.ink.copy(alpha = 0.08f), shape)
                                .padding(start = 8.dp, end = 8.dp, top = 8.dp, bottom = 4.dp),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Row(
                                Modifier.padding(start = 6.dp, bottom = 2.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                LineIcon(LineIcons.link, 11.dp, BS.inkDim)
                                Text("MEDLEY · ${run.songs.size} CANCIONES SEGUIDAS", style = bsLabel(10, 0.18f), color = BS.inkDim)
                            }
                            run.songs.forEach { (number, song) -> SongRow(number, song, set) }
                        }
                    } else {
                        run.songs.firstOrNull()?.let { (number, song) -> SongRow(number, song, set) }
                    }
                }
            }
        }
        // Under the setlist it would replace, or alone: the line a decision left once the block is gone.
        if (proposed != null && !(songs.isEmpty() && block != null)) {
            Column(Modifier.padding(top = if (songs.isEmpty()) 0.dp else 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                proposed.model.notice?.let { ProposedSetlistNotice(it) }
                block?.let { ProposedSetlistBlock(it.model, it.main, it.open) }
            }
        }
    }
}

/**
 * Opens a song's page from a setlist (the iPhone's `openSong` environment): set by a tab whose stack can show
 * one; null where a row has nowhere to go, so the row is not a button.
 */
val LocalOpenSong = staticCompositionLocalOf<((SongSeed) -> Unit)?> { null }

/** Opens Atril over everything (`StageScreen.kt`); null in a drawing test, where there is no button for it. */
val LocalOpenStage = staticCompositionLocalOf<((Stage) -> Unit)?> { null }

/** The song whose page a set was opened from: its row in that set is marked and opens nothing. */
val LocalCurrentSong = staticCompositionLocalOf<String?> { null }

/** A song on the setlist: cover with its place, title, author and tempo, who leads it, and the key. Its page keeps [set] and its place in it. */
@Composable
fun SongRow(number: Int, song: AppSong, set: List<AppSong> = emptyList()) {
    val openSong = LocalOpenSong.current
    val seed = remember(song, set, number) { SongSeed.of(song, set, if (set.isEmpty()) null else number - 1) }
    val current = LocalCurrentSong.current?.let { it == song.slug } == true
    val tap = if (!current && openSong != null && seed != null) Modifier.clickable(role = Role.Button, onClickLabel = "Abrir la canción") { openSong(seed) } else Modifier
    Row(Modifier.fillMaxWidth().then(tap).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Cover(song.cover, 52.dp, number)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(song.title, style = bsBody(17, BodyWeight.Semibold), color = if (current) BS.accent else BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            val key = song.key
            val original = song.songKey?.takeIf { key != null && !Transpose.same(it, key) }
            if (song.author != null || song.bpm != null || original != null) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    song.author?.let {
                        Text(it, style = bsBody(14), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    }
                    song.bpm?.let {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                            LineIcon(LineIcons.metronome, 11.dp, BS.tempo)
                            Text("$it", style = bsBody(14), color = BS.inkDim)
                        }
                    }
                    // Here and not beside the key: on a phone it cut a title as short as «Fuego nuevo».
                    original?.let { Text("orig. ${Transpose.shown(it)}", style = bsBody(14), color = BS.inkDim, maxLines = 1) }
                }
            }
            if (current) Text("Esta canción", style = bsBody(13, BodyWeight.Semibold), color = BS.accent)
            if (song.leads.isNotEmpty()) {
                Text("Dirige: ${joinNames(song.leads)}", style = bsBody(14), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        (song.key ?: song.songKey)?.let {
            // The key as the rose block it is everywhere else.
            KeyPill(it)
        }
    }
}

/**
 * A section (Voces, Banda, Cabina): an icon tile, «Voces · 8», then the people. Folds on a tap, and a tap wins over
 * [startsOpen] for as long as the page is open, a reload of the services included. Closed, it still names its people
 * (the web's `TeamSections`), so who plays bass needs no tap.
 */
@Composable
private fun TeamSection(section: AppSection, startsOpen: Boolean) {
    var chosen by rememberSaveable { mutableStateOf<Boolean?>(null) }
    val open = chosen ?: startsOpen
    val faces = uniqueFaces(section.people)
    val count = faces.size
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(role = Role.Button, onClickLabel = if (open) "Cerrar" else "Abrir") { chosen = !open }
                .padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // The section's own colour, on its sign and nowhere else.
            val tone = when (section.id) {
                "voces" -> BS.voces
                "cabina", "foh" -> BS.cabina
                else -> BS.banda
            }
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(12.dp)).background(tone.copy(alpha = 0.13f)), contentAlignment = Alignment.Center) {
                LineIcon(SeatGlyph.forSection(section.id), 16.dp, tone)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    buildAnnotatedString {
                        withStyle(SpanStyle(fontFamily = BackstageFonts.bodySemibold, color = BS.ink)) { append(section.label) }
                        withStyle(SpanStyle(color = BS.inkDim)) { append(" · $count") }
                    },
                    style = bsBody(17),
                )
                AnimatedVisibility(!open, enter = Motion.Unfold, exit = Motion.Fold) {
                    Text(joinNames(faces.map { it.name }), style = bsBody(13), color = BS.inkMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
            AnimatedVisibility(!open, Modifier.clearAndSetSemantics { }, enter = Motion.Appear, exit = Motion.Vanish) {
                FaceStack(section.people, max = 4, size = 24.dp)
            }
            Box(Modifier.size(28.dp).border(1.dp, BS.ink.copy(alpha = 0.10f), CircleShape), contentAlignment = Alignment.Center) {
                LineIcon(LineIcons.chevronDown, 13.dp, BS.inkDim, Modifier.turned(open))
            }
        }
        AnimatedVisibility(open, enter = Motion.Unfold, exit = Motion.Fold) {
            Column(Modifier.padding(bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (section.id == "voces") {
                    seatGroups(section.people).forEach { (seat, people) ->
                        TeamBox(if (people.size > 1) "$seat · ${people.size}" else seat) { PeopleGrid(people, section.id, showSeat = false) }
                    }
                } else {
                    TeamBox(null) { PeopleGrid(section.people, section.id, showSeat = true) }
                }
            }
        }
    }
}

/** The people grouped by seat, in the order the seats first appear. */
fun seatGroups(people: List<AppPerson>): List<Pair<String, List<AppPerson>>> {
    val groups = LinkedHashMap<String, MutableList<AppPerson>>()
    people.forEach { groups.getOrPut(it.seat.ifEmpty { "Sin nombre" }) { mutableListOf() }.add(it) }
    return groups.map { it.key to it.value }
}

@Composable
private fun TeamBox(title: String?, content: @Composable () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(BS.ink.copy(alpha = 0.04f))
            .padding(start = 12.dp, end = 12.dp, top = if (title == null) 12.dp else 8.dp, bottom = 12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        title?.let { Text(it, style = bsBody(14), color = BS.inkMuted) }
        content()
    }
}

/** Faces with names, as many to a row as fit at 130dp or more each. */
@Composable
private fun PeopleGrid(people: List<AppPerson>, section: String, showSeat: Boolean) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = maxOf(1, ((maxWidth + 12.dp) / (130.dp + 12.dp)).toInt())
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            people.chunked(columns).forEach { row ->
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    row.forEach { Box(Modifier.weight(1f)) { PersonCell(it, section, showSeat) } }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun PersonCell(person: AppPerson, section: String, showSeat: Boolean) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Face(person.name, person.photo, 40.dp, person.mine, badge = if (section == "voces") null else SeatGlyph.forSeat(person.seat, section))
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(person.name, style = bsBody(15, BodyWeight.Semibold), color = if (person.mine) BS.positive else BS.ink, maxLines = 2)
            val seat = person.seat.takeIf { showSeat && it.isNotEmpty() }
            if (person.mine || seat != null) {
                Text(listOfNotNull(if (person.mine) "Tú" else null, seat).joinToString(" · "), style = bsBody(12), color = if (person.mine) BS.positive else BS.inkDim)
            }
        }
    }
}
