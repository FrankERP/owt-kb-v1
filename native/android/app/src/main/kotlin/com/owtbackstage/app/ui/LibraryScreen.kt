package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsBottomHeight
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.Catalogue
import com.owtbackstage.core.Library
import com.owtbackstage.core.LibraryFilters
import com.owtbackstage.core.LibrarySong
import com.owtbackstage.core.Moves
import com.owtbackstage.core.SongSeed
import com.owtbackstage.core.Transpose
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

// The Biblioteca, as the iPhone draws it (LibraryViews.swift): the title and how many songs, the search and
// «Filtros», then «Recién agregadas» on a shelf and every song by letter. Filters apply first, then the search.

/**
 * The rows are lazy: 170 songs drawn at once took the phone's whole first moment on this page, and every letter typed
 * drew them all again.
 */
@Composable
fun LibraryScreen(
    catalogue: Catalogue,
    query: String,
    setQuery: (String) -> Unit,
    filters: LibraryFilters,
    editFilters: () -> Unit,
    open: (SongSeed) -> Unit,
    retry: () -> Unit,
    scroll: LazyListState = rememberLazyListState(),
    banner: String? = null,
    /** A manager's «+» (Nueva canción); null for everyone else. */
    add: (() -> Unit)? = null,
    /** A manager's «sin letra» ids (the song catalogue); null for everyone else, or before it is read. */
    withoutLyrics: Set<String>? = null,
) {
    val page = LocalPageScroll.current
    val listed = (catalogue as? Catalogue.Loaded)?.let { rememberListed(it.songs, query, filters, withoutLyrics) }
    LazyColumn(
        state = scroll,
        modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal)),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 48.dp),
    ) {
        // The title, the search and its filters are one row, so the page knows where its title is ([PageScroll]).
        item(key = "head", contentType = "head") {
            Column(Modifier.fillMaxWidth().onPlaced { page?.content = it }) {
                banner?.let { Banner(it, Modifier.padding(top = 16.dp)) }
                Row(Modifier.fillMaxWidth().padding(top = 28.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Biblioteca", style = bsDisplay(52), color = BS.ink, modifier = Modifier.weight(1f).leavesUnderBar().semantics { heading() })
                    add?.let { LibraryAddButton(it) }
                }
                when (catalogue) {
                    Catalogue.Idle, Catalogue.Loading -> Column(
                        Modifier.padding(top = 28.dp).clearAndSetSemantics { contentDescription = "Cargando canciones" },
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        repeat(8) {
                            Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                                SkeletonBlock(48.dp, 48.dp, 8.dp)
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    SkeletonBlock(180.dp, 14.dp)
                                    SkeletonBlock(110.dp, 10.dp)
                                }
                            }
                        }
                    }
                    Catalogue.NotInWorship -> QuietState("La Biblioteca aparece aquí cuando formas parte del equipo de Alabanza.", QuietIcon.Closed)
                    is Catalogue.Failed -> QuietState(catalogue.message, QuietIcon.Failed, run = retry)
                    is Catalogue.Loaded -> {
                        LibraryLedeLine(catalogue.songs, withoutLyrics)
                        Row(Modifier.padding(top = 20.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            SearchLine(query, setQuery, Modifier.weight(1f))
                            FiltersPill(filters.count, editFilters)
                        }
                    }
                }
            }
        }
        when (listed) {
            null -> {}
            is Listed.Matches -> matches(listed, open)
            is Listed.Letters -> letters(listed, open)
        }
        // Under the phone's own buttons, where nothing else already stands on them (the tab bar does).
        item(key = "foot", contentType = "foot") { Spacer(Modifier.windowInsetsBottomHeight(WindowInsets.navigationBars)) }
    }
}

/** What the page lists, worked out once for what is typed and filtered, never while it scrolls. */
private sealed interface Listed {
    /**
     * One list for the search and the filters, so a song already found stays the same row, and moves, when a word joins
     * them. [before]: the songs of this same list a moment ago; null when the page opens with it.
     */
    data class Matches(val typed: String, val songs: List<LibrarySong>, val before: Set<String>?) : Listed {
        /** Its rows were drawn: scrolled away and back, none of them comes in again. */
        var arrived = false
    }

    data class Letters(val recent: List<LibrarySong>, val groups: List<Library.LetterGroup>) : Listed
}

@Composable
private fun rememberListed(all: List<LibrarySong>, query: String, filters: LibraryFilters, withoutLyrics: Set<String>?): Listed {
    val last = remember { LastListed() }
    return remember(all, query, filters, withoutLyrics) {
        val songs = filters.apply(all, withoutLyricsIds = withoutLyrics.orEmpty())
        val typed = query.trim()
        val before = last.songs
        val now = when {
            typed.isNotEmpty() -> Listed.Matches(typed, Library.search(songs, query), before)
            !filters.isEmpty -> Listed.Matches(typed, songs.sortedWith(Library.byTitle), before)
            else -> Listed.Letters(Library.recent(songs), Library.byLetter(songs))
        }
        last.songs = (now as? Listed.Matches)?.songs?.mapTo(mutableSetOf()) { it.id }.orEmpty()
        now
    }
}

/** The songs of the last search or filter; null before the page has listed anything. No state: only the next list asks. */
private class LastListed {
    var songs: Set<String>? = null
}

private fun LazyListScope.matches(listed: Listed.Matches, open: (SongSeed) -> Unit) {
    val searching = listed.typed.isNotEmpty()
    val found = listed.songs
    item(key = "found", contentType = "title") {
        Column {
            SheetTitle(if (searching) "Resultados" else "Filtradas", Modifier.padding(top = 28.dp, bottom = 6.dp), hairline = true, count = found.size)
            if (found.isEmpty()) {
                QuietState(if (searching) "Ninguna canción coincide con «${listed.typed}»." else "Ninguna canción tiene esos filtros.", QuietIcon.NoMatch)
            }
        }
    }
    // Few enough to slide to their new place: together, since each one has to know where it was. A long list is lazy.
    if (Moves.slides(found.size)) item(key = "rows", contentType = "rows") { Rows(listed, open) } else songRows(found, open)
}

private fun LazyListScope.letters(listed: Listed.Letters, open: (SongSeed) -> Unit) {
    if (listed.recent.isNotEmpty()) {
        item(key = "recent", contentType = "shelf") {
            Column {
                SheetTitle("Recién agregadas", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true)
                Row(
                    // Out to the screen's edges, so the shelf scrolls under them.
                    Modifier.fillMaxWidth().padding(horizontal = 0.dp).horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    listed.recent.forEach { song -> ShelfTile(song) { open(SongSeed.of(song)) } }
                }
            }
        }
    }
    listed.groups.forEach { group ->
        item(key = "letter ${group.letter}", contentType = "title") {
            SheetTitle(group.letter, Modifier.padding(top = 28.dp, bottom = 6.dp), hairline = true, count = group.songs.size)
        }
        songRows(group.songs, open)
    }
}

private fun LazyListScope.songRows(songs: List<LibrarySong>, open: (SongSeed) -> Unit) {
    itemsIndexed(songs, key = { _, song -> "song ${song.id}" }, contentType = { _, _ -> "song" }) { index, song ->
        Column { SongRow(song, index > 0, open) }
    }
}

@Composable
private fun SongRow(song: LibrarySong, ruled: Boolean, open: (SongSeed) -> Unit) {
    if (ruled) Box(Modifier.padding(start = 62.dp).fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.06f)))
    LibraryRow(song) { open(SongSeed.of(song)) }
}

/** The rows of a short list that the search and the filters change: they make room for each other. */
@Composable
private fun Rows(listed: Listed.Matches, open: (SongSeed) -> Unit) {
    SideEffect { listed.arrived = true }
    Column {
        listed.songs.forEachIndexed { index, song ->
            key(song.id) {
                Column(Modifier.makesRoom(joins = !listed.arrived && listed.before != null && song.id !in listed.before)) { SongRow(song, index > 0, open) }
            }
        }
    }
}

/**
 * A row of a list that a filter changes: the ones that stay slide from where they were to their new place, the ones that
 * join it appear, and the ones that leave are gone at once. The layout says its place, once per change; the slide only
 * draws. A letter typed halfway goes on from where the row is. With the phone's animations off, the list is simply the new
 * one.
 */
@Composable
private fun Modifier.makesRoom(joins: Boolean): Modifier {
    val row = remember { SlidingRow(joins) }
    SideEffect { row.joins = false }
    if (!ValueAnimator.areAnimatorsEnabled()) return this
    val scope = rememberCoroutineScope()
    val shown = remember { Animatable(if (row.joins) 0f else 1f) }
    LaunchedEffect(shown) { if (shown.value < 1f) shown.animateTo(1f, Motion.enter()) }
    return this
        // Told before what is inside it is placed, so the row is never seen in its new place first.
        .onPlaced { at ->
            val top = at.positionInParent().y
            val was = row.top
            row.top = top
            if (was == null || was == top) return@onPlaced
            // Read apart from the layout, or every frame of the slide would place the list again.
            Snapshot.withoutReadObservation { row.away += was - top }
            row.going?.cancel()
            row.going = scope.launch { animate(row.away, 0f, animationSpec = Motion.enter()) { value, _ -> row.away = value } }
        }
        .graphicsLayer {
            translationY = row.away
            alpha = shown.value
        }
}

/** Where a row is, and how far from there it is drawn while it slides. [joins]: it was not in the list a moment ago. */
private class SlidingRow(var joins: Boolean) {
    var top: Float? = null
    var away by mutableFloatStateOf(0f)
    var going: Job? = null
}

/** A song in the list: its cover, its title, who it is by, its tempo and its key in rose. */
@Composable
fun LibraryRow(song: LibrarySong, onClick: () -> Unit) {
    val chosen = LocalChosenRow.current == song.slug
    val words = listOfNotNull(song.title, song.byline, song.key?.let { "tono ${Transpose.spoken(it)}" }).joinToString(", ")
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = words
                role = Role.Button
                if (chosen) selected = true
            }
            .padding(vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Cover(song.cover, 48.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(song.title, style = bsBody(17, BodyWeight.Semibold), color = if (chosen) BS.accent else BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            song.byline?.let { Text(it, style = bsBody(14), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        song.bpm?.let { Text("$it", style = bsLabel(12), color = BS.inkDim) }
        song.key?.let { KeyPill(it) }
    }
}

/**
 * The musical key, the one place rose appears (ADR-0071): a solid block with the note on it, so a column of keys reads
 * at a glance and never looks like something to press (what is pressed is cyan).
 */
@Composable
fun KeyPill(key: String, large: Boolean = false) {
    Text(
        Transpose.shown(key),
        style = bsLabel(if (large) 16 else 13),
        color = BS.onKey,
        maxLines = 1,
        modifier = Modifier
            .defaultMinSize(minWidth = if (large) 44.dp else 34.dp)
            .clip(RoundedCornerShape(if (large) 10.dp else 8.dp))
            .background(BS.keyFill)
            .padding(horizontal = if (large) 12.dp else 8.dp, vertical = if (large) 6.dp else 4.dp),
        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
    )
}

/** A recent song on the shelf: the record's sleeve, then its name. */
@Composable
private fun ShelfTile(song: LibrarySong, onClick: () -> Unit) {
    Column(
        Modifier
            .width(132.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button, onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(Modifier.shadow(8.dp, RoundedCornerShape(10.dp))) { Cover(song.coverLarge ?: song.cover, 132.dp) }
        Text(song.title, style = bsBody(15, BodyWeight.Semibold), color = BS.ink, maxLines = 2, overflow = TextOverflow.Ellipsis)
        song.artist?.let { Text(it, style = bsBody(13), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
}

/** The web's hairline search: a glass, the words, a line under them. */
@Composable
fun SearchLine(query: String, setQuery: (String) -> Unit, modifier: Modifier = Modifier, prompt: String = "Buscar por título, artista o tono") {
    var focused by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LineIcon(LineIcons.search, 16.dp, if (focused) BS.accent else BS.inkDim)
            Box(Modifier.weight(1f)) {
                if (query.isEmpty()) Text(prompt, style = bsBody(17), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                BasicTextField(
                    value = query,
                    onValueChange = setQuery,
                    singleLine = true,
                    textStyle = bsBody(17).copy(color = BS.ink),
                    cursorBrush = SolidColor(BS.accent),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    // The list already filtered as they typed: the key only puts the keyboard away to see it.
                    keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                    modifier = Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }.semantics { contentDescription = prompt },
                )
            }
            if (query.isNotEmpty()) {
                Box(
                    Modifier.size(32.dp).clip(CircleShape).clickable(role = Role.Button) { setQuery("") }.semantics { contentDescription = "Borrar la búsqueda" },
                    contentAlignment = Alignment.Center,
                ) { LineIcon(LineIcons.clear, 18.dp, BS.inkDim) }
            }
        }
        SweepLine(focused)
    }
}

/** «Filtros», with how many are on; the count pops when the first one is. */
@Composable
private fun FiltersPill(count: Int, onClick: () -> Unit) {
    val on = count > 0
    Row(
        Modifier
            .clickable(role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(if (on) BS.accent.copy(alpha = 0.12f) else BS.ink.copy(alpha = 0.06f))
            .border(1.dp, if (on) BS.accent.copy(alpha = 0.4f) else BS.ink.copy(alpha = 0.12f), CircleShape)
            .semantics { contentDescription = if (on) "Filtros, $count activos" else "Filtros" }
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LineIcon(LineIcons.filters, 14.dp, if (on) BS.accent else BS.ink)
        Text("Filtros", style = bsBody(15, BodyWeight.Semibold), color = if (on) BS.accent else BS.ink)
        // What it said stays drawn while it leaves.
        var last by remember { mutableIntStateOf(count) }
        if (on) last = count
        AnimatedVisibility(on, enter = Motion.PopIn, exit = Motion.PopOut) {
            Text(
                "$last",
                style = bsBody(12, BodyWeight.Semibold),
                color = BS.onBrand,
                modifier = Modifier.brandFill(CircleShape).padding(horizontal = 6.dp, vertical = 1.dp),
            )
        }
    }
}

/** «Filtros» (the iPhone's LibraryFiltersSheet): Tipo, Temas, Artista and Tonalidad. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun LibraryFiltersSheet(
    songs: List<LibrarySong>,
    filters: LibraryFilters,
    set: (LibraryFilters) -> Unit,
    close: () -> Unit,
    withoutLyrics: Set<String>? = null,
) {
    var themeQuery by remember { mutableStateOf("") }
    var artistQuery by remember { mutableStateOf("") }
    val shown = filters.apply(songs, withoutLyricsIds = withoutLyrics.orEmpty())
    Column(Modifier.fillMaxWidth().navigationBarsPadding()) {
        Text("Filtros", style = bsDisplay(32), color = BS.ink, modifier = Modifier.padding(horizontal = 20.dp).semantics { heading() })
        Column(
            Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(30.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Tipo", hairline = true)
                Segments(
                    listOf(Segment<String?>(null, "Todas")) + LibraryFilters.tipos.map { Segment<String?>(it.slug, it.label) },
                    filters.tipo,
                    { set(filters.copy(tipo = it)) },
                )
            }
            val themes = LibraryFilters.themes(songs)
            val tq = Library.fold(themeQuery.trim())
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Temas", hairline = true, count = themes.size)
                SearchLine(themeQuery, { themeQuery = it }, prompt = "Buscar un tema")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    themes.filter { it.tag.slug in filters.themes || tq.isEmpty() || Library.fold(it.tag.name).contains(tq) }.forEach { item ->
                        val on = item.tag.slug in filters.themes
                        SongChip(item.tag.name, item.count, on) {
                            set(filters.copy(themes = if (on) filters.themes - item.tag.slug else filters.themes + item.tag.slug))
                        }
                    }
                }
            }
            val artists = LibraryFilters.artists(songs)
            val aq = Library.fold(artistQuery.trim())
            // The busiest twelve before typing; every match after. The chosen one stays on screen.
            val listed = (if (aq.isEmpty()) artists.take(12) else artists.filter { Library.fold(it.name).contains(aq) }).let { list ->
                val chosen = filters.artist?.let { name -> artists.firstOrNull { it.name == name } }
                if (chosen != null && list.none { it.name == chosen.name }) listOf(chosen) + list else list
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Artista", hairline = true, count = artists.size)
                SearchLine(artistQuery, { artistQuery = it }, prompt = "Buscar un artista")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    listed.forEach { item ->
                        val on = filters.artist == item.name
                        SongChip(item.name, item.count, on) { set(filters.copy(artist = if (on) null else item.name)) }
                    }
                }
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                SheetTitle("Tonalidad", hairline = true)
                KeyMenu(LibraryFilters.keys(songs), filters.key) { set(filters.copy(key = it)) }
            }
            if (withoutLyrics != null) LibraryWithoutLyricsToggle(filters.withoutLyrics) { set(filters.copy(withoutLyrics = it)) }
        }
        Column(
            Modifier.fillMaxWidth().background(BS.base).padding(horizontal = 20.dp, vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BrandButton(if (shown.size == 1) "Ver 1 canción" else "Ver ${shown.size} canciones", close)
            if (!filters.isEmpty) TextAction("Limpiar filtros", { set(LibraryFilters()) })
        }
    }
}

@Composable
private fun SongChip(text: String, count: Int, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .clickable(role = Role.Checkbox, onClick = felt(Haptic.Pick, onClick))
            .chosen(selected)
            .semantics { contentDescription = "$text, $count" + if (selected) ", elegido" else "" }
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(text, style = bsBody(14, if (selected) BodyWeight.Semibold else BodyWeight.Regular), color = chosenInk(selected))
        Text("$count", style = bsLabel(11), color = if (selected) BS.onBrand.copy(alpha = 0.75f) else BS.inkDim)
    }
}

@Composable
private fun KeyMenu(keys: List<String>, chosen: String?, pick: (String?) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 48.dp)
                .clickable(role = Role.DropdownList) { open = true }
                .clip(RoundedCornerShape(12.dp))
                .background(BS.card)
                .border(1.dp, BS.ink.copy(alpha = 0.10f), RoundedCornerShape(12.dp))
                .semantics { contentDescription = "Tonalidad, ${chosen?.let(Transpose::spoken) ?: "cualquiera"}" }
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(chosen?.let(Transpose::shown) ?: "Cualquiera", style = bsLabel(16), color = if (chosen == null) BS.inkMuted else BS.key)
            Spacer(Modifier.weight(1f))
            LineIcon(LineIcons.chevronDown, 14.dp, BS.inkDim)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
            DropdownMenuItem(text = { Text("Cualquiera", style = bsBody(16), color = BS.ink) }, onClick = felt(Haptic.Pick) { pick(null); open = false })
            keys.forEach { k ->
                DropdownMenuItem(text = { Text(Transpose.shown(k), style = bsLabel(16), color = BS.key) }, onClick = felt(Haptic.Pick) { pick(k); open = false })
            }
        }
    }
}

/** What the Biblioteca's right side shows on a tablet before a song is chosen. */
@Composable
fun LibraryEmptyDetail(modifier: Modifier = Modifier) =
    QuietState("Elige una canción para ver aquí su letra, acordes y mezclas.", LineIcons.list, modifier)
