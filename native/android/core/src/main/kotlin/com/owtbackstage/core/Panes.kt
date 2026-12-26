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

    /**
     * The Biblioteca has both sides on a phone lying down too, where the song keeps a phone's width: the same rule however
     * the window stands, so a song is never read in less than what is refused to an unfolded phone.
     */
    fun library(width: Float): Boolean = rail(width) && width - RAIL - list(width) >= SIDE

    /** The list's width when something stands beside it: a phone's, where there is room for that. */
    fun list(width: Float): Float = (width * 0.4f).coerceIn(if (width >= TWO) LIST else 320f, 460f)

    /** Enough for the longest month of the Calendario's title. */
    private const val LIST = 360f
    /** The tabs on the left and the line beside them. */
    private const val RAIL = 81f
    /** A small phone: the least for what was chosen in the list. */
    private const val SIDE = 340f
    private const val TWO = RAIL + LIST + SIDE
    private const val SHORT = 480f
}
