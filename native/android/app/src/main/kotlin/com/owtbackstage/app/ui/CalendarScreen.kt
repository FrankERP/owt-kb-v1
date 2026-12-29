@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.owtbackstage.app.ui

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.key
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AppService
import com.owtbackstage.core.CalendarController
import com.owtbackstage.core.CalendarEntry
import com.owtbackstage.core.CalendarMath
import com.owtbackstage.core.CalendarMinistry
import com.owtbackstage.core.CalendarPick
import com.owtbackstage.core.CalendarTone
import com.owtbackstage.core.CalendarWindow
import com.owtbackstage.core.DayMath
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.ServiceDay
import com.owtbackstage.core.capitalizedFirst

/** «Agenda» or «Mes». */
enum class CalendarLens { Agenda, Month }

/** A day's colour in the Calendario (the iPhone's `CalendarTone.color`). */
@Composable
fun CalendarTone.color(): Color = when (this) {
    CalendarTone.Sunday -> BS.daySunday
    CalendarTone.Saturday -> BS.daySaturday
    CalendarTone.Special -> BS.daySpecial
    CalendarTone.Kids -> BS.ministryKids
    CalendarTone.Jovenes -> BS.ministryJovenes
}

/**
 * The Calendario tab (N-C1), as on the iPhone: the month as the header (a tap opens the month sheet), its year and
 * the count line, ‹ › to move a month and «Hoy» to come back; «Mi disponibilidad»; «Ministerio» for someone in
 * Kids or Jóvenes too; «Agenda · Mes»; and the window's three months. A service opens its page; a day on «Mes»
 * opens the day's sheet with everything on it. [openMeeting] opens a Jóvenes meeting's page; null (the person cannot
 * open Jóvenes) leaves its card to read only.
 *
 * On a tablet the list has [beside] it what was chosen (iOS 1.1.0): those entries wear the cyan edge, the day they are on
 * is marked in «Mes», and a day there goes to [pickDay] instead of opening a sheet over the split.
 */
@Composable
fun CalendarScreen(
    state: CalendarController.State,
    actions: AppActions,
    open: (AppService) -> Unit,
    availabilityEntry: (@Composable () -> Unit)?,
    initialLens: CalendarLens = CalendarLens.Agenda,
    openMeeting: ((String) -> Unit)? = null,
    beside: List<CalendarEntry>? = null,
    pickDay: ((String) -> Unit)? = null,
) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
    var ministryRaw by rememberCalendarMinistryRaw()
    var lens by rememberSaveable { mutableStateOf(initialLens) }
    var showPast by rememberSaveable { mutableStateOf(false) }
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    var picking by rememberSaveable { mutableStateOf(false) }
    // The tablet turned with a day's sheet up: the day goes beside the list, as the iPad carries it.
    LaunchedEffect(pickDay != null) {
        val carried = day
        if (pickDay != null && carried != null) {
            day = null
            pickDay(carried)
        }
    }

    val options = state.ministries
    val filter = calendarFilter(ministryRaw, options)
    val shown = remember(beside) { beside.orEmpty().map { it.id }.toSet() }
    val today = state.window?.today ?: DayMath.cdmxToday(System.currentTimeMillis())
    val anchor = state.anchor ?: today.take(7)

    Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        CalendarHeader(state, anchor, today, filter, pick = { picking = true }, move = { month -> actions.act { actions.calendar.show(month) } })
        if (availabilityEntry != null) {
            Box(Modifier.padding(top = 16.dp)) { availabilityEntry() }
        }
        if (options.isNotEmpty()) {
            MinistryRow(options, filter, Modifier.padding(top = 18.dp)) { picked ->
                ministryRaw = picked.name
                prefs.edit().putString(MINISTRY_KEY, picked.name).apply()
            }
        }
        Segments(
            listOf(Segment(CalendarLens.Agenda, "Agenda"), Segment(CalendarLens.Month, "Mes")),
            lens,
            { lens = it },
            Modifier.padding(top = 16.dp),
        )
        when (val phase = state.phase) {
            CalendarController.Phase.Loading -> CalendarSkeleton()
            CalendarController.Phase.Unavailable -> QuietState("Los servicios de Alabanza aparecen aquí cuando formas parte del equipo.", QuietIcon.Closed)
            CalendarController.Phase.Failed -> QuietState("No pudimos cargar el calendario. Revisa tu conexión.", QuietIcon.Failed) { actions.act { actions.calendar.retry() } }
            is CalendarController.Phase.Loaded -> {
                val window = phase.window
                Column(Modifier.alpha(if (state.switching != null) 0.55f else 1f)) {
                    if (state.reloadFailed) QuietLine("No se pudo actualizar. Lo que ves puede no estar al día.")
                    val entries = window.entries(filter)
                    when (lens) {
                        CalendarLens.Agenda -> Agenda(entries, window, showPast, { showPast = it }, open, openMeeting, shown)
                        CalendarLens.Month -> Months(entries, window, beside?.firstOrNull()?.date) { date -> if (pickDay != null) pickDay(date) else day = date }
                    }
                    if (window.kidsFailed && (filter == CalendarMinistry.All || filter == CalendarMinistry.Kids)) {
                        QuietLine("No pudimos leer los domingos de Kids en este momento.")
                    }
                    if (window.jovenesFailed && (filter == CalendarMinistry.All || filter == CalendarMinistry.Jovenes)) {
                        QuietLine("No pudimos leer las reuniones de Jóvenes en este momento.")
                    }
                }
            }
        }
    }

    val window = state.window
    val picked = day
    if (picked != null && window != null && pickDay == null) {
        BrandSheet(onDismissRequest = { day = null }) {
            CalendarDaySheet(
                picked,
                window.entries(filter).filter { it.date == picked },
                window.today,
                openMeeting = openMeeting?.let { go ->
                    { token: String ->
                        day = null
                        go(token)
                    }
                },
            ) { service ->
                day = null
                open(service)
            }
        }
    }
    if (picking) {
        BrandSheet(onDismissRequest = { picking = false }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
            CalendarMonthSheet(anchor, today) { month ->
                picking = false
                actions.act { actions.calendar.show(month) }
            }
        }
    }
}

private const val PREFS = "backstage.ui"
private const val MINISTRY_KEY = "calendar.ministry"

/**
 * The remembered «Ministerio» (the web keeps it in a cookie), read again whenever it changes: the list and, on a tablet,
 * what stands beside it ([rememberCalendarBeside]) read the same one. Setting it keeps it.
 */
@Composable
private fun rememberCalendarMinistryRaw(): MutableState<String?> {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
    val raw = remember { mutableStateOf(prefs.getString(MINISTRY_KEY, null)) }
    DisposableEffect(prefs) {
        // Held here while the screen shows: the preferences keep only a weak hold on a listener.
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { changed, key ->
            if (key == MINISTRY_KEY) raw.value = changed.getString(MINISTRY_KEY, null)
        }
        prefs.registerOnSharedPreferenceChangeListener(listener)
        onDispose { prefs.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    return raw
}

private fun calendarFilter(raw: String?, options: List<CalendarMinistry>): CalendarMinistry =
    CalendarMinistry.valid(CalendarMinistry.entries.firstOrNull { it.name == raw } ?: CalendarMinistry.All, options)

/**
 * What stands beside a tablet's list for [pick] (iOS `CalendarMath.beside`): the chosen entry, the chosen day's, else the
 * next day that has anything, under the same «Ministerio» as the list. Null while there is no window: the list says why.
 */
@Composable
fun rememberCalendarBeside(state: CalendarController.State, pick: CalendarPick?): List<CalendarEntry>? {
    val raw by rememberCalendarMinistryRaw()
    val window = state.window
    return window?.let { CalendarMath.beside(pick, it.entries(calendarFilter(raw, state.ministries)), it.today) }
}

@Composable
private fun CalendarHeader(
    state: CalendarController.State,
    anchor: String,
    today: String,
    filter: CalendarMinistry,
    pick: () -> Unit,
    move: (String) -> Unit,
) {
    Column(Modifier.padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(role = Role.Button, onClick = pick)
                    .semantics {
                        heading()
                        contentDescription = "${CalendarMath.monthName(anchor)} ${anchor.take(4)}, elegir otro mes"
                    },
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    CalendarMath.monthName(anchor),
                    style = bsDisplay(46),
                    color = BS.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                LineIcon(LineIcons.chevronDown, 15.dp, BS.inkMuted)
            }
            if (state.switching != null) {
                CircularProgressIndicator(Modifier.size(18.dp).padding(end = 4.dp), color = BS.inkMuted, strokeWidth = 2.dp)
            }
            MonthArrow(LineIcons.chevronLeft, "Mes anterior", CalendarMath.addMonths(anchor, -1), move)
            MonthArrow(LineIcons.chevronRight, "Mes siguiente", CalendarMath.addMonths(anchor, 1), move)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            val year = anchor.take(4)
            val window = state.window
            val text = if (window != null && window.month == anchor) {
                val line = CalendarMath.countLine(window.entries(filter), anchor, window.today)
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.inkMuted)) { append("$year · ${line.services}") }
                    line.mine?.let { withStyle(SpanStyle(color = BS.positive)) { append(" · $it") } }
                }
            } else {
                buildAnnotatedString { withStyle(SpanStyle(color = BS.inkMuted)) { append(year) } }
            }
            Text(text, style = bsBody(15), modifier = Modifier.weight(1f))
            if (anchor != today.take(7)) QuietChip("Hoy", { move(today.take(7)) })
        }
    }
}

@Composable
internal fun MonthArrow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, target: String, move: (String) -> Unit) {
    val enabled = CalendarMath.isValid(target)
    Box(
        Modifier
            .size(44.dp)
            .enabledLook(enabled)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button) { move(target) }
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(36.dp).border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape), contentAlignment = Alignment.Center) {
            LineIcon(icon, 16.dp, BS.ink)
        }
    }
}

/** «Ministerio»: the brand's one segmented control, the same cyan as «Agenda · Mes» under it (iOS `BrandSegments`). */
@Composable
private fun MinistryRow(options: List<CalendarMinistry>, active: CalendarMinistry, modifier: Modifier, pick: (CalendarMinistry) -> Unit) {
    Segments(
        options.map { Segment(it, it.label) },
        active,
        pick,
        modifier.semantics { contentDescription = "Ministerio" },
    )
}

@Composable
private fun CalendarSkeleton() {
    Column(Modifier.padding(top = 28.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SkeletonBlock(120.dp, 12.dp)
        repeat(3) { SkeletonCard(2) }
    }
}

private fun emptyLine(window: CalendarWindow): String =
    if (window.month == window.today.take(7)) "No hay servicios próximos." else CalendarMath.emptyWindow(window.month)

@Composable
private fun Agenda(
    entries: List<CalendarEntry>,
    window: CalendarWindow,
    showPast: Boolean,
    setShowPast: (Boolean) -> Unit,
    open: (AppService) -> Unit,
    openMeeting: ((String) -> Unit)?,
    shown: Set<String>,
) {
    val current = window.month == window.today.take(7)
    val agenda = CalendarMath.agenda(entries, window.today, !current || showPast)
    if (current && agenda.past > 0) {
        TextAction(
            CalendarMath.pastToggle(agenda.past, showPast),
            { setShowPast(!showPast) },
            Modifier.padding(top = 12.dp),
            icon = if (showPast) LineIcons.chevronUp else LineIcons.history,
            color = BS.inkMuted,
        )
    }
    if (agenda.months.isEmpty()) QuietState(emptyLine(window), LineIcons.calendar)
    agenda.months.forEach { month ->
        SheetTitle(month.title, Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true, count = month.entries.size)
        AdaptiveCards(month.entries) { entry ->
            Box(Modifier.alpha(if (entry.date < window.today) 0.6f else 1f).shownBeside(entry.id in shown)) { EntryCard(entry, window.today, open, openMeeting) }
        }
    }
}

@Composable
private fun EntryCard(entry: CalendarEntry, today: String, open: (AppService) -> Unit, openMeeting: ((String) -> Unit)?) {
    when (entry) {
        is CalendarEntry.Service -> ServiceFoldedCard(entry.service, today) { open(entry.service) }
        is CalendarEntry.Kids -> KidsSundayCard(entry.sunday, today)
        is CalendarEntry.Jovenes -> JovenesMeetingCard(entry.meeting, today, onClick = openMeeting?.let { go -> { go(entry.meeting.token) } })
    }
}

@Composable
private fun Months(entries: List<CalendarEntry>, window: CalendarWindow, chosen: String?, pick: (String) -> Unit) {
    if (entries.isEmpty()) {
        QuietState(emptyLine(window), LineIcons.calendar)
        return
    }
    val marks = CalendarMath.dayMarks(entries)
    Column(Modifier.padding(top = 24.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
        AdaptiveCards(CalendarMath.months(window.month), minWidth = 300.dp, spacing = 28.dp) { month ->
            MonthGrid(month, marks, window.today, chosen, pick)
        }
        Legend(entries)
    }
}

private val WEEK_LETTERS = listOf("L", "M", "M", "J", "V", "S", "D")

@Composable
private fun MonthGrid(month: String, marks: Map<String, CalendarMath.DayMark>, today: String, chosen: String?, pick: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("${CalendarMath.monthName(month)} ${month.take(4)}", style = bsDisplay(24), color = BS.ink, modifier = Modifier.semantics { heading() })
        Row {
            WEEK_LETTERS.forEach { d ->
                Text(d, style = bsLabel(11), color = BS.inkDim, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            }
        }
        CalendarMath.grid(month).forEach { week ->
            Row {
                week.forEach { date ->
                    Box(Modifier.weight(1f)) {
                        if (date != null) DayCell(date, marks[date], today, date == chosen, pick) else Spacer(Modifier.height(48.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun DayCell(date: String, mark: CalendarMath.DayMark?, today: String, chosen: Boolean, pick: (String) -> Unit) {
    val isToday = date == today
    val past = date < today
    val lit = mark != null
    val spoken = buildList {
        add(ServiceDay.longLabel(date))
        if (isToday) add("hoy")
        if (mark != null) {
            addAll(mark.labels)
            if (mark.mine) add("te toca")
        }
    }.joinToString(", ")
    Column(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .alpha(if (past && !isToday) 0.5f else 1f)
            .clickable(enabled = lit, role = Role.Button) { pick(date) }
            // The day shown beside the grid, on a tablet.
            .clip(RoundedCornerShape(10.dp))
            .background(if (chosen) BS.accent.copy(alpha = 0.16f) else Color.Transparent)
            .semantics(mergeDescendants = true) {
                contentDescription = spoken
                if (chosen) selected = true
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        val fill = when {
            mark?.mine == true -> BS.positive.copy(alpha = 0.16f)
            lit -> BS.ink.copy(alpha = 0.06f)
            else -> Color.Transparent
        }
        Box(
            Modifier
                .size(34.dp)
                .clip(CircleShape)
                .background(fill)
                .border(if (isToday) 1.5.dp else 0.dp, if (isToday) BS.accent else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                date.takeLast(2).trimStart('0'),
                style = bsBody(15, if (lit) BodyWeight.Semibold else BodyWeight.Regular),
                color = if (lit) BS.ink else BS.inkDim,
            )
        }
        Row(Modifier.height(5.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            // The shape says it too: round is a service of Alabanza, square another ministry's, a short bar «te toca».
            mark?.tones?.take(3)?.forEach { tone ->
                val other = tone == CalendarTone.Kids || tone == CalendarTone.Jovenes
                Box(Modifier.size(5.dp).clip(if (other) RoundedCornerShape(1.dp) else CircleShape).background(tone.color()))
            }
            if (mark?.mine == true) Box(Modifier.size(9.dp, 3.dp).clip(CircleShape).background(BS.positive))
        }
    }
}

@Composable
private fun Legend(entries: List<CalendarEntry>) {
    val legend = CalendarMath.legend(entries)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // Each with the shape its mark has under a day: round, square, and the short bar of «te toca».
        legend.tones.forEach { LegendItem(it.color(), it.label, if (it == CalendarTone.Kids || it == CalendarTone.Jovenes) RoundedCornerShape(1.5.dp) else CircleShape) }
        if (legend.mine) LegendItem(BS.positive, "Te toca", CircleShape, bar = true)
    }
}

@Composable
private fun LegendItem(color: Color, label: String, shape: androidx.compose.ui.graphics.Shape, bar: Boolean = false) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box((if (bar) Modifier.size(11.dp, 4.dp) else Modifier.size(7.dp)).clip(shape).background(color))
        Text(label, style = bsBody(13), color = BS.inkMuted)
    }
}

/** One day's sheet («Mes»): everything on that day. */
@Composable
fun CalendarDaySheet(
    date: String,
    entries: List<CalendarEntry>,
    today: String,
    openMeeting: ((String) -> Unit)? = null,
    open: (AppService) -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(start = 16.dp, end = 16.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(ServiceDay.longLabel(date).capitalizedFirst(), style = bsDisplay(28), color = BS.ink, modifier = Modifier.semantics { heading() })
            if (entries.size == 1) {
                val time = entries[0].time
                val countdown = rememberCountdown(today, date, time) { ServiceDay.countdown(today, date, time, it) }
                val parts = listOfNotNull(time, if (time == null) countdown?.text else countdown?.inline)
                if (parts.isNotEmpty()) Text(parts.joinToString(" · "), style = bsBody(17), color = BS.inkMuted)
            }
        }
        CalendarDayEntries(entries, today, openMeeting, open)
    }
}

/**
 * Everything on one day, whole, each with the way to its page (iOS `CalendarDayEntries`): the day's sheet on a phone, and
 * a day beside the list on a tablet. A service shown whole counts as opened («Quién ya lo vio»), as on the iPhone.
 */
@Composable
private fun CalendarDayEntries(entries: List<CalendarEntry>, today: String, openMeeting: ((String) -> Unit)?, open: (AppService) -> Unit) {
    entries.forEach { entry ->
        when (entry) {
            is CalendarEntry.Service -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val opened = LocalServiceOpened.current
                LaunchedEffect(entry.service.id) { opened(entry.service.id) }
                // «Proponer setlist» and «Ensayar el setlist» live on the service's own page.
                CompositionLocalProvider(LocalPropose provides null, LocalRehearse provides null) { ServiceFullCard(entry.service, today) }
                QuietChip("Abrir el servicio", { open(entry.service) })
            }
            is CalendarEntry.Kids -> KidsSundayCard(entry.sunday, today)
            is CalendarEntry.Jovenes -> Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                JovenesMeetingCard(entry.meeting, today, held = true)
                if (openMeeting != null) QuietChip("Abrir la reunión", { openMeeting(entry.meeting.token) })
            }
        }
    }
}

/**
 * The other side of a tablet's Calendario (iOS `CalendarBesideContent`): one service's page ([service]), one meeting's
 * ([meeting]), or a day with several things on it (Kids' Sunday among them), under its long date, each with «Abrir…»,
 * which chooses it alone ([open], [openMeeting]). The same pages a phone pushes, with no way back: the list is beside them.
 */
@Composable
fun CalendarBeside(
    shown: List<CalendarEntry>,
    today: String,
    open: (AppService) -> Unit,
    openMeeting: (String) -> Unit,
    service: @Composable (AppService) -> Unit,
    meeting: @Composable (JovenesMeeting) -> Unit,
) {
    val one = shown.singleOrNull()
    val first = shown.firstOrNull()
    when {
        one is CalendarEntry.Service -> key(one.id) { service(one.service) }
        one is CalendarEntry.Jovenes -> key(one.id) { meeting(one.meeting) }
        first != null -> key(first.date) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .navigationBarsPadding()
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                Text(ServiceDay.longLabel(first.date).capitalizedFirst(), style = bsDisplay(28), color = BS.ink, modifier = Modifier.semantics { heading() })
                CalendarDayEntries(shown, today, openMeeting, open)
            }
        }
        else -> QuietState(CALENDAR_CHOOSE, LineIcons.calendar, Modifier.fillMaxSize())
    }
}

/** The web's month sheet: a year with ‹ › and its twelve months. */
@Composable
fun CalendarMonthSheet(current: String, today: String, pick: (String) -> Unit) {
    var year by remember { mutableIntStateOf(current.take(4).toIntOrNull() ?: 2026) }
    Column(
        Modifier.fillMaxWidth().navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            YearArrow(LineIcons.chevronLeft, "Año anterior", year > CalendarMath.MIN_YEAR) { year -= 1 }
            Text("$year", style = bsDisplay(30), color = BS.ink, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            YearArrow(LineIcons.chevronRight, "Año siguiente", year < CalendarMath.MAX_YEAR) { year += 1 }
        }
        (1..12).chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                row.forEach { m ->
                    val month = "%04d-%02d".format(year, m)
                    val on = month == current
                    val now = month == today.take(7)
                    val shape = RoundedCornerShape(12.dp)
                    Text(
                        CalendarMath.monthName(month).take(3),
                        style = bsBody(16, if (on) BodyWeight.Semibold else BodyWeight.Regular),
                        color = if (on) BS.ink else BS.inkMuted,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .weight(1f)
                            .clickable(role = Role.Button) { pick(month) }
                            .clip(shape)
                            .background(if (on) BS.accent.copy(alpha = 0.16f) else BS.ink.copy(alpha = 0.04f))
                            .border(if (now) 1.5.dp else 1.dp, if (now) BS.accent else BS.ink.copy(alpha = 0.10f), shape)
                            .semantics {
                                selected = on
                                contentDescription = "${CalendarMath.monthName(month)} $year"
                            }
                            .padding(vertical = 14.dp),
                    )
                }
            }
        }
        QuietChip("Ir a hoy", { pick(today.take(7)) })
    }
}

@Composable
private fun YearArrow(icon: androidx.compose.ui.graphics.vector.ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .size(44.dp)
            .enabledLook(enabled)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 18.dp, BS.ink) }
}

/** What the Calendario's right side says on a tablet when the window has nothing to show (iOS words). */
const val CALENDAR_CHOOSE = "Elige un día para verlo aquí."
