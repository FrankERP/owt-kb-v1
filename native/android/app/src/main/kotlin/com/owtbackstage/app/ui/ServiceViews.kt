package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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

@Composable
fun ServiceFullCard(service: AppService, today: String) {
    Column(Modifier.cardSurface(service.kind)) {
        val wash = Brush.verticalGradient(listOf(BS.ink.copy(alpha = 0.06f), Color.Transparent), endY = 144 * 3f)
        Box(Modifier.fillMaxWidth().landing(ServicePart.Head, PanelRadius).background(wash).padding(start = 20.dp, end = 16.dp, top = 16.dp, bottom = 16.dp)) {
            ServiceHead(service, today)
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
        Column(Modifier.padding(start = 20.dp, end = 16.dp, top = 20.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            if (service.pastorMessage != null || service.teamNotes != null) {
                Column(Modifier.landing(ServicePart.Messages, 16.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
                    service.pastorMessage?.let { NoteBox("Mensaje del pastor", it, LineIcons.megaphone, pastor = true) }
                    service.teamNotes?.let { NoteBox("Notas para el equipo", it, LineIcons.message, pastor = false) }
                }
            }
            LocalPropose.current?.let { open -> ProposeEntry(service) { open(service) } }
            Box(Modifier.landing(ServicePart.Setlist, 16.dp, room = 8.dp)) { Setlist(service.songs, live = true, rehearse = LocalRehearse.current?.let { open -> { open(service) } }) }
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
internal fun Setlist(songs: List<AppSong>, live: Boolean = false, rehearse: (() -> Unit)? = null) {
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
        if (songs.isEmpty()) {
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
                            LineIcon(LineIcons.metronome, 11.dp, BS.inkDim)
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
            Text(
                Transpose.shown(it),
                style = bsLabel(14, 0f),
                color = BS.ink,
                modifier = Modifier.border(1.dp, BS.ink.copy(alpha = 0.18f), CircleShape).padding(horizontal = 10.dp, vertical = 4.dp),
            )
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
            Box(Modifier.size(36.dp).clip(RoundedCornerShape(12.dp)).background(BS.ink.copy(alpha = 0.07f)), contentAlignment = Alignment.Center) {
                LineIcon(SeatGlyph.forSection(section.id), 16.dp, BS.inkMuted)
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
