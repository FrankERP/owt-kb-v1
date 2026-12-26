package com.owtbackstage.app.ui

import androidx.compose.animation.core.SeekableTransitionState
import androidx.compose.animation.core.Transition
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.rememberTransition
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import kotlinx.coroutines.launch

/** The finger going back: how far it has pulled the page on screen (0 to 1), and from which edge it came. */
internal class PagePull(val progress: Float, val fromLeft: Boolean)

/**
 * The pages' transition, which goes by itself from one [page] to the next and by the finger's hand when it goes back: while
 * [pull] is on, [under] shows behind the page and the finger moves them (Android's «volver con vista previa»). Letting go
 * finishes the way from where the finger was; letting it go without leaving takes it back. [under] null: Back has nothing
 * to show first, and nothing moves until it is let go.
 */
@Composable
internal fun <S> rememberPageTransition(page: S, under: S?, pull: PagePull?): Transition<S> {
    val pages = remember { SeekableTransitionState(page) }
    val transition = rememberTransition(pages, label = "page")
    if (pull != null && under != null) {
        LaunchedEffect(pull.progress) { pages.seekTo(pull.progress.coerceIn(0f, 1f) * Motion.PULL, under) }
    } else {
        LaunchedEffect(page) {
            if (pages.currentState != page) {
                pages.animateTo(page)
            } else if (pages.targetState != page) {
                // The finger changed its mind: the same way back to where it was.
                animate(pages.fraction, 0f, animationSpec = Motion.enter()) { value, _ ->
                    launch { if (value > 0f) pages.seekTo(value) else pages.snapTo(page) }
                }
            }
        }
    }
    return transition
}
