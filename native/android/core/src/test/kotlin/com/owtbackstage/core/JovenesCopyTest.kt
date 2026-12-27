package com.owtbackstage.core

import org.junit.Assert.assertEquals
import org.junit.Test

/** The words of a member's Jóvenes cards, as the iPhone writes them (JovenesViews.swift `AudienceChips`, `personWords`). */
class JovenesCopyTest {
    @Test fun anAudienceChipPutsTheMonogramBeforeTheName() {
        assertEquals("ON · Otro Nivel", JovenesCopy.audience(JovenesAudience("otro-nivel", "Otro Nivel", "ON")))
        assertEquals("Todo Jóvenes", JovenesCopy.audience(JovenesAudience("ministry", "Todo Jóvenes", null)))
    }

    @Test fun theReadersOwnSeatSaysTu() {
        assertEquals("Tú · Iván", JovenesCopy.person("Iván", mine = true))
        assertEquals("Tú · ", JovenesCopy.person(null, mine = true))
        assertEquals("Beto", JovenesCopy.person("Beto", mine = false))
        assertEquals("Sin asignar", JovenesCopy.person(null, mine = false))
        assertEquals("Sin asignar", JovenesCopy.person("", mine = false))
    }

    @Test fun addPhotoKeepsItsTwoWordsTogether() {
        assertEquals("+\u00a0FOTO", JovenesCopy.ADD_PHOTO)
        assertEquals("Agregar tu foto", JovenesCopy.ADD_PHOTO_SPOKEN)
    }
}
