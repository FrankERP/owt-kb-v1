package com.owtbackstage.app.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.referentialEqualityPolicy
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.owtbackstage.core.SongPart
import com.owtbackstage.core.sectionAt
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// The sliding menu over a song's page (Frank, 2026-12-27: «Con saltos»), as on the web (`SectionStrip`) and the iPhone:
// the sections this song has, the one being read marked, always at hand while the page moves. The first tab also says
// which part of the words that is, and opens the list to jump to another one.

/** How far down the screen a section, and a part of the words, count as being read. */
private const val SECTION_LINE = 0.30f
private const val PART_LINE = 0.22f

/** What stands between the menu and what it went to. */
internal val MENU_AIR = 12.dp

/** Where the sections and the parts of the words stand in the page, and which ones are being read. One per song page. */
@Stable
internal class SongPlaces(private val auto: Autoscroll, private val air: Int) {
    private val sections = mutableStateMapOf<Int, Int>()
    private val parts = mutableStateMapOf<Int, Int>()
    private var menuTop by mutableIntStateOf(0)
    private var menuHeight by mutableIntStateOf(0)

    /** A heading the menu just went to: lit for a moment, since the page moved under the eye. */
    var lit by mutableStateOf<Int?>(null)
        private set

    /** What was tapped keeps the mark while the page travels ([at] null) and until the person moves it from there. */
    private data class Picked(val section: Int, val part: Int?, val at: Int?)

    private var picked by mutableStateOf<Picked?>(null, referentialEqualityPolicy())
    private val held: Picked? get() = picked?.takeIf { it.at == null || it.at == auto.scroll.value }

    val section by derivedStateOf { held?.section ?: read(sections, auto.scroll.viewportSize * SECTION_LINE) }
    val part by derivedStateOf { held?.part ?: read(parts, maxOf(auto.scroll.viewportSize * PART_LINE, menuHeight + air + 1f)) }

    private fun read(tops: Map<Int, Int>, line: Float): Int {
        val scroll = auto.scroll
        val order = tops.keys.sorted()
        val atEnd = scroll.value > 0 && scroll.value >= scroll.maxValue
        return order.getOrElse(sectionAt(order.map { (tops.getValue(it) - scroll.value).toFloat() }, line, atEnd)) { 0 }
    }

    /** How far the menu is pushed down to stay on the screen. */
    fun pushed(): Int = (auto.scroll.value - menuTop).coerceAtLeast(0)
    val stuck by derivedStateOf { auto.scroll.value > menuTop }

    private fun top(of: LayoutCoordinates): Int? = auto.page?.takeIf { it.isAttached && of.isAttached }?.localPositionOf(of, Offset.Zero)?.y?.toInt()

    fun menuStands(at: LayoutCoordinates) {
        top(at)?.let { menuTop = it }
        menuHeight = at.size.height
    }

    fun sectionStands(index: Int, at: LayoutCoordinates) { top(at)?.let { sections[index] = it } }
    fun partStands(index: Int, at: LayoutCoordinates) { top(at)?.let { parts[index] = it } }

    /** Another version of the words has fewer of them. */
    fun partGone(index: Int) {
        parts.remove(index)
        picked = null
    }

    suspend fun goToSection(index: Int) = go(Picked(index, null, null), sections[index])

    suspend fun goToPart(section: Int, index: Int) {
        lit = index
        try {
            go(Picked(section, index, null), parts[index])
            delay(LIT)
        } finally {
            // Also when a finger stops the page halfway.
            if (lit == index) lit = null
        }
    }

    private suspend fun go(to: Picked, top: Int?) {
        if (top == null) return
        // It would carry the page away from where the person asked to be.
        auto.stop()
        picked = to
        try {
            auto.scroll.animateScrollTo((top - menuHeight - air).coerceIn(0, auto.scroll.maxValue), Motion.enter(Motion.SLOW))
        } finally {
            // Also when a finger stops it halfway: from there the page says where it is.
            if (picked === to) picked = to.copy(at = auto.scroll.value)
        }
    }

    private companion object {
        const val LIT = 1_000L
    }
}

/** The page's own, for the headings of its words; null in Atril, which has no menu. */
internal val LocalSongPlaces = staticCompositionLocalOf<SongPlaces?> { null }

/**
 * The menu. [parts]: what the first tab says and opens; empty, it is a tab like the others. [places] null in a drawing
 * test, where nothing moves.
 */
@Composable
internal fun SongMenu(labels: List<String>, parts: List<SongPart>, places: SongPlaces?, modifier: Modifier = Modifier) {
    val scope = rememberCoroutineScope()
    val row = rememberScrollState()
    val density = LocalDensity.current
    val now = (places?.section ?: 0).coerceIn(0, labels.lastIndex)
    // Where each tab stands in the row, for the line that slides under the one being read.
    val tabs = remember(labels) { mutableStateMapOf<Int, Pair<Int, Int>>() }
    val hairline = BS.ink.copy(alpha = 0.10f)
    Column(
        modifier
            .zIndex(1f)
            .onGloballyPositioned { places?.menuStands(it) }
            .offset { IntOffset(0, places?.pushed() ?: 0) }
            .fillMaxWidth()
            .background(BS.base)
            .drawWithContent {
                drawContent()
                if (places?.stuck == true) drawRect(hairline, Offset(0f, size.height - 1.dp.toPx()), Size(size.width, 1.dp.toPx()))
            },
    ) {
        Box(
            Modifier
                // The row goes on past the edge: its last tab fades instead of being cut.
                .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
                .drawWithContent {
                    drawContent()
                    if (row.canScrollForward) {
                        val from = size.width - 32.dp.toPx()
                        drawRect(Brush.horizontalGradient(listOf(Color.Black, Color.Transparent), from, size.width), Offset(from, 0f), blendMode = BlendMode.DstIn)
                    }
                }
                .horizontalScroll(row)
                .padding(horizontal = 6.dp),
        ) {
            Row {
                labels.forEachIndexed { index, label ->
                    val on = index == now
                    val place = Modifier.onGloballyPositioned { tabs[index] = it.positionInParent().x.toInt() to it.size.width }
                    if (index == 0 && parts.isNotEmpty()) {
                        PartsTab(label, on, parts, (places?.part ?: 0).coerceIn(0, parts.lastIndex), place, go = { scope.launch { places?.goToSection(0) } }) { part ->
                            scope.launch { places?.goToPart(0, part) }
                        }
                    } else {
                        MenuTab(on, { scope.launch { places?.goToSection(index) } }, place) { MenuLabel(label, on) }
                    }
                }
            }
            tabs[now]?.let { (x, width) ->
                val left by animateDpAsState(with(density) { x.toDp() } + TAB_PADDING, Motion.enter(Motion.SLOW), label = "tab")
                val wide by animateDpAsState(with(density) { width.toDp() } - TAB_PADDING * 2, Motion.enter(Motion.SLOW), label = "tab width")
                Box(Modifier.align(Alignment.BottomStart).offset { IntOffset(left.roundToPx(), 0) }.width(wide).height(2.dp).background(BS.accent))
            }
        }
    }
    // The tab being read is never left past the edge.
    LaunchedEffect(now, row.viewportSize) {
        val (x, width) = tabs[now] ?: return@LaunchedEffect
        row.animateScrollTo((x - (row.viewportSize - width) / 2).coerceIn(0, row.maxValue), Motion.enter(Motion.SLOW))
    }
}

private val TAB_PADDING = 14.dp

@Composable
private fun MenuTab(on: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, spoken: String? = null, content: @Composable () -> Unit) {
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clickable(role = Role.Tab, onClick = felt(Haptic.Pick, onClick))
            .semantics {
                selected = on
                if (spoken != null) contentDescription = spoken
            }
            .padding(horizontal = TAB_PADDING),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/** As wide as in semibold whether it is or not: the section changes while the page moves, and the tabs after it stay still. */
@Composable
private fun MenuLabel(text: String, on: Boolean) {
    Box {
        Text(text, style = bsBody(15, BodyWeight.Semibold), maxLines = 1, modifier = Modifier.alpha(0f).clearAndSetSemantics { })
        Text(text, style = bsBody(15, if (on) BodyWeight.Semibold else BodyWeight.Regular), color = settling(if (on) BS.accent else BS.inkMuted), maxLines = 1)
    }
}

/**
 * The words' own tab: «Letra | Coro (2)». From another section the first tap comes back to the words; there, it opens
 * the list. One control and not a second row, which would take a line of the words on a phone.
 */
@Composable
private fun PartsTab(label: String, on: Boolean, parts: List<SongPart>, now: Int, modifier: Modifier, go: () -> Unit, pick: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        MenuTab(on, { if (on) open = true else go() }, spoken = "$label, ${parts[now].name}") {
            // The tab says it all in one line for TalkBack; the names kept for their width are not words of the page.
            Row(Modifier.clearAndSetSemantics { }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
                MenuLabel(label, on)
                Box(Modifier.size(1.dp, 16.dp).background(BS.ink.copy(alpha = 0.20f)))
                // Every name in the same place: as wide as the longest.
                // A heading is free text: a long one must not push «Letra» or the arrow off a small phone.
                Box(Modifier.widthIn(max = 150.dp)) {
                    parts.map { it.name }.distinct().forEach { name ->
                        Text(
                            name,
                            style = bsBody(15, BodyWeight.Semibold),
                            color = settling(if (on) BS.ink else BS.inkMuted),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.alpha(if (name == parts[now].name) 1f else 0f),
                        )
                    }
                }
                LineIcon(LineIcons.chevronDown, 11.dp, if (on) BS.accent else BS.inkMuted)
            }
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
            parts.forEachIndexed { index, part ->
                val here = index == now
                DropdownMenuItem(
                    text = {
                        Column(Modifier.widthIn(max = 260.dp)) {
                            Text(part.name, style = bsBody(16, BodyWeight.Semibold), color = if (here) BS.accent else BS.ink)
                            if (part.first.isNotEmpty()) {
                                Text(part.first, style = bsBody(13), color = BS.inkMuted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    },
                    onClick = {
                        open = false
                        pick(index)
                    },
                    modifier = Modifier.semantics { selected = here },
                )
            }
        }
    }
}

/** The colour of a heading in the page's words: the accent for a moment when the menu went to it. [index] null: not a part. */
@Composable
internal fun headingInk(index: Int?): Color {
    val lit = index != null && LocalSongPlaces.current?.lit == index
    return animateColorAsState(if (lit) BS.accent else BS.inkMuted, Motion.enter(Motion.SLOW), label = "heading").value
}

/** The heading of the [index]th part of the page's words. */
@Composable
internal fun Modifier.songPart(index: Int?): Modifier {
    val places = LocalSongPlaces.current
    if (index == null || places == null) return this
    DisposableEffect(places, index) { onDispose { places.partGone(index) } }
    return onGloballyPositioned { places.partStands(index, it) }
}
