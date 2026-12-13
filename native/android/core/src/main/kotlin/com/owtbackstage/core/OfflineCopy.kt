package com.owtbackstage.core

/** The «Sin conexión» strip's words (the iPhone's OfflineCopy). */
object OfflineCopy {
    const val TITLE = "Sin conexión"
    const val RETRY = "Reintentar"
    const val NOTHING_SHOWN = "Revisa tu internet. Lo intentamos de nuevo solos cuando vuelva."

    fun detail(shownSince: Long?, now: Long): String =
        if (shownSince == null) NOTHING_SHOWN else "Mostrando lo guardado ${ago(shownSince, now)}"

    fun ago(then: Long, now: Long): String {
        val minutes = maxOf(0L, now - then) / 60_000
        val hours = minutes / 60
        val days = hours / 24
        return when {
            minutes < 1 -> "hace un momento"
            hours < 1 -> "hace $minutes min"
            days < 1 -> "hace $hours h"
            days == 1L -> "hace 1 día"
            else -> "hace $days días"
        }
    }
}
