package com.owtbackstage.core

/**
 * What a window has room for, by its size in dp (package «Cada app en su lugar»): a tablet, an unfolded phone or half a
 * screen are all just a size, and it changes when they turn. A phone held upright never gets any of it.
 */
object Panes {
    /** The tabs stand on the left instead of under the page: from here on a bar along the bottom is a long way to reach. */
    fun rail(width: Float): Boolean = width >= 600

    /**
     * Two things side by side: a list and what was chosen in it, or Inicio's next service and the ones after. It needs the
     * rail, a list and a phone's width for the other side, and some height, which a phone lying on its side does not have.
     */
    fun two(width: Float, height: Float): Boolean = width >= TWO && height >= SHORT

    /** The Biblioteca has both sides on a phone lying down too, as it always did: there a row is a cover and a name. */
    fun library(width: Float, height: Float): Boolean = two(width, height) || (height < SHORT && rail(width))

    /** The list's width when something stands beside it: a phone's, where there is room for that. */
    fun list(width: Float): Float = (width * 0.4f).coerceIn(if (width >= TWO) LIST else 320f, 460f)

    /** Enough for the longest month of the Calendario's title. */
    private const val LIST = 360f
    /** The rail, a list and a small phone. */
    private const val TWO = 81f + LIST + 340f
    private const val SHORT = 480f
}
