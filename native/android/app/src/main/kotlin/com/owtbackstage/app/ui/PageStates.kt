package com.owtbackstage.app.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder

/**
 * What each page of the signed-in area held (its scroll, «Agenda» or «Mes», a song's transposition) while another page
 * is on top or another tab shows. The page animation drops a page once it is out of sight, and all of that with it.
 * A page that was closed is forgotten: opened again, it starts fresh.
 */
internal class PageStates(private val holder: SaveableStateHolder, private val held: ArrayList<String>) {
    /** Draws a page with the state kept under its [key]. */
    @Composable
    fun Keep(key: String, page: @Composable () -> Unit) = holder.SaveableStateProvider(key, page)

    /** The page [key] shows now, on the tab whose pages' keys start with [tab]: only [open] pages of that tab stay. */
    fun landed(key: String, tab: String, open: Set<String>) {
        val closed = held.filter { it.startsWith(tab) && it != key && it !in open }
        closed.forEach(holder::removeState)
        held.removeAll(closed.toSet())
        if (key !in held) held.add(key)
    }
}

@Composable
internal fun rememberPageStates(): PageStates {
    val holder = rememberSaveableStateHolder()
    // Kept with the holder's own saved state, so a page closed after a process death is still forgotten.
    val held = rememberSaveable { arrayListOf<String>() }
    return remember(holder, held) { PageStates(holder, held) }
}
