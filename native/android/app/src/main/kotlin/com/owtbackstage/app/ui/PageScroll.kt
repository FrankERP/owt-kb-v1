package com.owtbackstage.app.ui

import android.animation.ValueAnimator
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import com.owtbackstage.core.Moves

// The moment a page goes under the top bar: its big title shrinks away with the finger and the bar's line comes out. The
// bar keeps its height and its words, since its middle may be the ministry menu and nobody's finger should miss it.

/** A tab's page and where it is scrolled to, for what is inside it ([Refreshable]). */
@Stable
internal class PageScroll(private val gone: () -> Int) {
    constructor(state: ScrollState) : this({ state.value })

    /** A page of lazy rows whose first one holds its title: past that one the title is gone, however far the page went. */
    constructor(list: LazyListState) : this({ if (list.firstVisibleItemIndex > 0) FAR else list.firstVisibleItemScrollOffset })

    /** How many pixels of it have gone under the bar. */
    val past: Int get() = gone()

    /** The whole page, not the part of it in view. */
    var content: LayoutCoordinates? = null

    private companion object {
        const val FAR = 1 shl 20
    }
}

/** The page something is drawn in; null outside one (a drawing test, a page with no big title). */
internal val LocalPageScroll = compositionLocalOf<PageScroll?> { null }

/** Every page drawn now, by its key: two stand at once while one leaves or the finger pulls it. */
@Stable
internal class PageScrolls {
    private val pages = mutableStateMapOf<String, PageScroll>()

    fun stands(page: String, scroll: PageScroll) {
        pages[page] = scroll
    }

    fun gone(page: String, scroll: PageScroll) {
        if (pages[page] === scroll) pages.remove(page)
    }

    /** Whether [page] went more than [edge] pixels under the bar; one that has just opened has not. */
    fun under(page: String, edge: Int): Boolean = (pages[page]?.past ?: 0) > edge
}

internal val LocalPageScrolls = staticCompositionLocalOf<PageScrolls?> { null }

/**
 * A page's big title: as it goes under the bar it shrinks to 0.9 and fades, with the finger and back with it. It is whole
 * while all of it is in view, wherever on its page it stands. Only drawn again on a scroll, never measured. Goes on the
 * title alone, not on a button beside it. With the phone's animations off it only scrolls.
 */
@Composable
internal fun Modifier.leavesUnderBar(): Modifier {
    val page = LocalPageScroll.current
    // Its top edge on the page. Until it is known the title is whole.
    var top by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    if (page == null || !ValueAnimator.areAnimatorsEnabled()) return this
    return this
        .onGloballyPositioned { title ->
            val content = page.content
            if (content != null && content.isAttached && title.isAttached) top = content.localPositionOf(title, Offset.Zero).y
        }
        .graphicsLayer {
            val under = Moves.under(page.past - top, size.height)
            scaleX = 1f - 0.1f * under
            scaleY = scaleX
            transformOrigin = TransformOrigin(0f, 0.5f)
            // Not all the way to nothing: TalkBack leaves out what is fully clear, and the title is still the page's heading.
            alpha = 1f - 0.9f * under
            // Words over nothing need no layer of their own, and one would cut the tall letters.
            compositingStrategy = CompositingStrategy.ModulateAlpha
        }
}
