package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

// The iPhone's SongsTests.swift and the filter half of SongEditTests.swift, case for case, so the two apps
// file, search, transpose and choose mixes the same way.

class SongsDecodingTest {
    @Test fun decodesTheCatalogue() {
        val json = """
        { "songs": [ { "id": "s1", "slug": "cordero", "title": "Cordero y León", "original": "Lion and The Lamb",
          "artist": "Leeland", "key": "G", "bpm": 90, "timeSig": null, "cover": null, "coverLarge": null,
          "tags": [ { "slug": "up-beat", "name": "Up beat" } ], "addedAt": "2026-01-02T03:04:05Z" } ] }
        """
        val songs = BackstageJson.decodeFromString(SongsResponse.serializer(), json).songs
        assertEquals("Lion and The Lamb · Leeland", songs.first().byline)
        assertEquals(90, songs.first().bpm)
    }

    // Fable review 2026-12-23: one song the phone cannot read drops that row, never the whole Biblioteca.
    @Test fun anUnreadableSongDropsOnlyThatRow() {
        val json = """
        { "songs": [ { "id": "s1", "slug": "cordero", "title": "Cordero y León" },
                     { "id": "s2", "title": "Sin slug" },
                     { "id": "s3", "slug": "santo", "title": "Santo", "bpm": "noventa" },
                     "not a song",
                     { "id": "s4", "slug": "gracia", "title": "Gracia" } ] }
        """
        val songs = BackstageJson.decodeFromString(SongsResponse.serializer(), json).songs
        assertEquals(listOf("cordero", "gracia"), songs.map { it.slug })
    }

    @Test fun aCatalogueThatIsNotAListStillFails() {
        val failed = runCatching { BackstageJson.decodeFromString(SongsResponse.serializer(), """{ "songs": {} }""") }
        assertTrue(failed.isFailure)
    }

    @Test fun decodesAFlatSong() {
        val json = """
        { "song": { "id": "s1", "slug": "santo", "title": "Santo", "original": null, "artist": null, "key": "G",
          "bpm": null, "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null,
          "lyrics": "# Coro\nSanto", "charts": [ { "key": "G", "content": "[G]Santo", "chordPro": true } ],
          "links": [ { "kind": "tutorial", "label": "Tutorial", "url": "https://youtu.be/t" } ] } }
        """
        val detail = BackstageJson.decodeFromString(SongResponseWire.serializer(), json).song.detail()
        assertEquals("santo", detail.song.slug)
        assertNull(detail.song.byline)
        assertEquals("# Coro\nSanto", detail.lyrics)
        assertTrue(detail.charts.first().chordPro)
        assertEquals("tutorial", detail.links.first().kind)
        // A server from before the mixes: a song with none, never a page that fails to decode.
        assertEquals(emptyList<SongMix>(), detail.mixes)
        assertNull(detail.preferredFamily)
    }

    @Test fun decodesTheMixes() {
        val json = """
        { "song": { "id": "s1", "slug": "santo", "title": "Santo", "original": null, "artist": null, "key": "G",
          "bpm": null, "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null,
          "lyrics": null, "charts": [], "links": [], "preferredFamily": "bass",
          "mixes": [ { "key": "k1", "label": "Banda completa", "family": "full", "familyLabel": "Banda completa", "tone": "G", "bars": [0, 50, 100] },
                     { "key": "k2", "label": "Bass", "family": "bass", "familyLabel": "Bajo", "tone": null, "bars": [] } ] } }
        """
        val detail = BackstageJson.decodeFromString(SongResponseWire.serializer(), json).song.detail()
        assertEquals(listOf("k1", "k2"), detail.mixes.map { it.key })
        assertEquals(listOf(0, 50, 100), detail.mixes[0].bars)
        assertNull(detail.mixes[1].tone)
        assertEquals("bass", detail.preferredFamily)
        val audio = BackstageJson.decodeFromString(MixAudioResponse.serializer(), """{"url":"https://cdn.sanity.io/files/p/d/a.mp3"}""")
        assertEquals("https://cdn.sanity.io/files/p/d/a.mp3", audio.url)
    }

    private fun withHistory(history: String?): SongDetail {
        val tail = history?.let { """, "history": $it""" } ?: ""
        return BackstageJson.decodeFromString(SongResponseWire.serializer(), """{ "song": { "id": "s1", "slug": "santo", "title": "Santo"$tail } }""").song.detail()
    }

    @Test fun decodesTheLastTimesPlayed() {
        val history = withHistory(
            """[ { "date": "2026-12-20", "day": "sunday", "key": "Bb", "leaders": ["Gaby", "Hugo"] },
                 { "date": "2026-12-05", "day": "saturday", "key": null, "leaders": ["Gaby"] },
                 { "date": "2026-11-29", "day": "sunday", "key": "A", "leaders": [] } ]""",
        ).history
        assertEquals(
            listOf("Domingo 20 de diciembre de 2026", "Sábado 5 de diciembre de 2026", "Domingo 29 de noviembre de 2026"),
            history.map { it.dayLabel },
        )
        assertEquals(listOf("Dirigieron Gaby y Hugo", "Dirigió Gaby", null), history.map { it.ledBy })
        assertEquals(listOf("Bb", null, "A"), history.map { it.key })
    }

    /** The set the play opens (Frank 2026-12-24), in the services door's own song shape. */
    @Test fun aPlayCarriesItsWholeSet() {
        val play = withHistory(
            """[ { "date": "2026-12-19", "day": "saturday", "key": "G", "leaders": ["Gaby"],
                   "leads": [ { "name": "Gaby", "seat": "Lead", "photo": null, "mine": false } ],
                   "songs": [ { "id": "s2", "slug": "digno", "title": "Digno", "key": "D", "songKey": "C", "bpm": 72 }, { "id": "roto" },
                              { "id": "s1", "slug": "gracia", "title": "Gracia", "key": "G", "songKey": "A" } ] } ]""",
        ).history.single()
        assertEquals(listOf("Digno", "Gracia"), play.songs.map { it.title })
        assertEquals(listOf("Gaby"), play.faces.map { it.name })
        assertEquals(ServiceKind.Saturday, play.kind)
        assertEquals("Sábado", play.dayName)
        assertEquals("19 de diciembre de 2026", play.dateLine)
        assertEquals("2 canciones", play.countLine)
        // A song opened from the set opens in that day's key.
        assertEquals("D", SongSeed.of(play.songs[0])?.serviceKey)
    }

    @Test fun aPlayWithNoSetStillHasItsFaces() {
        val play = withHistory("""[ { "date": "2026-12-20", "leaders": ["Gaby", "Hugo"], "leads": "x", "songs": null } ]""").history.single()
        assertEquals(emptyList<AppSong>(), play.songs)
        assertEquals(listOf("GA", "HU"), play.faces.map { it.initials })
        assertEquals(ServiceKind.Sunday, play.kind)
    }

    @Test fun aHistoryThatCannotBeReadNeverFailsTheSong() {
        // An older server, or a copy kept before it.
        assertEquals(emptyList<SongPlay>(), withHistory(null).history)
        assertEquals(emptyList<SongPlay>(), withHistory("null").history)
        assertEquals(emptyList<SongPlay>(), withHistory("""{ "rows": [] }""").history)
        val mixed = withHistory("""[ { "key": "A" }, "x", { "date": "ayer" }, { "date": "2026-12-20", "leaders": null, "new": 1 } ]""")
        assertEquals(listOf(SongPlay("2026-12-20")), mixed.history)
    }

    @Test fun artistsDecodeWithAFallback() {
        val old = """
        { "id": "s1", "slug": "s", "title": "S", "original": null, "artist": "Leeland", "key": null, "bpm": null,
          "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null }
        """
        assertEquals(listOf("Leeland"), BackstageJson.decodeFromString(LibrarySong.serializer(), old).artistNames)
        val new = """
        { "id": "s1", "slug": "s", "title": "S", "original": null, "artist": "A, B", "key": null, "bpm": null,
          "timeSig": null, "cover": null, "coverLarge": null, "tags": [], "addedAt": null, "artists": ["A", "B"] }
        """
        assertEquals(listOf("A", "B"), BackstageJson.decodeFromString(LibrarySong.serializer(), new).artistNames)
    }
}

class MixesTest {
    private fun mix(key: String, family: String = "full", tone: String? = "G") =
        SongMix(key = key, label = key, family = family, familyLabel = family.uppercase(), tone = tone, bars = emptyList())

    @Test fun listsOneSpellingPerPitchInPitchOrder() {
        val mixes = listOf(mix("a", tone = "G"), mix("b", tone = "Db"), mix("c", tone = "C#"), mix("d", tone = null), mix("e", tone = "?"))
        assertEquals(listOf("Db", "G"), Mixes.tones(mixes))
    }

    @Test fun showsTheSongsKeyByPitch() {
        val selection = Mixes.forKey(listOf(mix("a", tone = "Db"), mix("b", tone = "G")), "C#")
        assertEquals("Db", selection.tone)
        assertTrue(selection.exact)
        assertEquals(listOf("a"), selection.mixes.map { it.key })
    }

    @Test fun fallsBackToTheNearestKeyLowerOnATie() {
        val selection = Mixes.forKey(listOf(mix("up", tone = "A"), mix("down", tone = "G")), "Ab")
        assertEquals("G", selection.tone)
        assertFalse(selection.exact)
        assertEquals(listOf("down"), selection.mixes.map { it.key })
        // Around the circle: B is one below C, nearer than D.
        assertEquals("B", Mixes.forKey(listOf(mix("b", tone = "B"), mix("d", tone = "D")), "C").tone)
    }

    @Test fun showsEverythingWhenThereIsNothingToChoose() {
        val mixes = listOf(mix("a", tone = null), mix("b", tone = "G"))
        assertEquals(Mixes.Selection(null, true, mixes), Mixes.forKey(mixes, null))
        val toneless = listOf(mix("a", tone = null))
        assertEquals(Mixes.Selection(null, true, toneless), Mixes.forKey(toneless, "G"))
    }

    @Test fun cutsTheServersOrderIntoFamilies() {
        val groups = Mixes.groups(listOf(mix("f"), mix("k1", family = "keys"), mix("k2", family = "keys"), mix("d", family = "drums")))
        assertEquals(listOf("full", "keys", "drums"), groups.map { it.family })
        assertEquals(listOf("k1", "k2"), groups[1].mixes.map { it.key })
        assertEquals("KEYS", groups[1].label)
    }

    @Test fun offersThePersonsInstrumentThenTheBandThenTheFirst() {
        val mixes = listOf(mix("f"), mix("k", family = "keys"), mix("b", family = "bass"))
        assertEquals("b", Mixes.preselected(mixes, "bass")?.key)
        assertEquals("f", Mixes.preselected(mixes, "drums")?.key)
        assertEquals("f", Mixes.preselected(mixes, null)?.key)
        assertEquals("k", Mixes.preselected(listOf(mix("k", family = "keys")), null)?.key)
        assertNull(Mixes.preselected(emptyList(), "bass"))
    }

    @Test fun playAtTheTopIsTheirMixInTheKeyThePageOpensIn() {
        val song = SongDetail(
            song = LibrarySong(id = "s", slug = "rio-claro", title = "Río claro", key = "A"),
            lyrics = null,
            charts = emptyList(),
            links = emptyList(),
            mixes = listOf(mix("full-a", tone = "A"), mix("bass-a", family = "bass", tone = "A"), mix("full-g", tone = "G"), mix("bass-g", family = "bass", tone = "G")),
            preferredFamily = "bass",
        )
        assertEquals("bass-a", Mixes.first(song, null)?.key)
        assertEquals("bass-g", Mixes.first(song, "G")?.key)
        // No mix in that key: the song's own, as the rows below show.
        assertEquals("bass-a", Mixes.first(song, "C")?.key)
        assertNull(Mixes.first(song.copy(mixes = emptyList()), null))
    }

    @Test fun writesAClock() {
        assertEquals("0:00", Mixes.clock(0.0))
        assertEquals("1:05", Mixes.clock(65.9))
        assertEquals("10:00", Mixes.clock(600.0))
        assertEquals("0:00", Mixes.clock(Double.NaN))
    }
}

class LibraryTest {
    private fun song(title: String, artist: String? = null, key: String? = null, added: String? = null, original: String? = null) =
        LibrarySong(id = title, slug = title, title = title, original = original, artist = artist, key = key, addedAt = added)

    @Test fun filesByFoldedLetterWithTheRestLast() {
        val groups = Library.byLetter(listOf(song("Él vive"), song("eres"), song("10,000 razones"), song("Ábrenos"), song("Cristo")))
        assertEquals(listOf("A", "C", "E", "#"), groups.map { it.letter })
        assertEquals(listOf("Él vive", "eres"), groups[2].songs.map { it.title })
    }

    @Test fun recentIsNewestFirstAndSkipsUndated() {
        val recent = Library.recent(listOf(song("a", added = "2026-01-01T00:00:00Z"), song("b"), song("c", added = "2026-03-01T00:00:00Z")), 8)
        assertEquals(listOf("c", "a"), recent.map { it.title })
    }

    @Test fun searchRanksTitleStartThenContainsThenOriginalArtistAndKey() {
        val all = listOf(
            song("Gracia sublime"), song("Sublime gracia"), song("Cordero", original = "Graceful"),
            song("Nadie", artist = "Grupo Grace"), song("Rey", key = "G"), song("Otro"),
        )
        assertEquals(listOf("Gracia sublime", "Sublime gracia", "Cordero", "Nadie"), Library.search(all, "gra").map { it.title })
        assertEquals(listOf("Gracia sublime", "Sublime gracia", "Cordero", "Nadie", "Rey"), Library.search(all, "g").map { it.title })
        assertEquals(6, Library.search(all, "  ").size)
        assertEquals(1, Library.search(listOf(song("Él vive")), "el").size)
    }

    @Test fun searchForgivesANearMissAfterTheExactMatches() {
        val all = listOf(song("Gracia sublime"), song("Cordero", artist = "Elevation Worship"), song("Grande es"), song("Otro"))
        assertEquals(listOf("Gracia sublime"), Library.search(all, "grasia").map { it.title })
        assertEquals(listOf("Gracia sublime"), Library.search(all, "gracia sublme").map { it.title })
        assertEquals(listOf("Cordero"), Library.search(all, "elevattion").map { it.title })
        assertEquals(listOf("Grande es"), Library.search(all, "gran").map { it.title })
        assertEquals(emptyList<LibrarySong>(), Library.search(all, "otra"))
        assertEquals(emptyList<LibrarySong>(), Library.search(all, "tracia"))
        assertEquals(1, Library.distance("gracia", "grasia", 1))
        assertTrue(Library.distance("gracia", "gloria", 1) > 1)
        val sung = listOf(song("Hosanna"), song("Bendito"), song("Cielo abierto"), song("Santidad"))
        assertEquals(listOf("Hosanna"), Library.search(sung, "ossana").map { it.title })
        assertEquals(listOf("Bendito"), Library.search(sung, "vendito").map { it.title })
        assertEquals(listOf("Cielo abierto"), Library.search(sung, "sielo").map { it.title })
        assertEquals(listOf("Santidad"), Library.search(sung, "sanntid").map { it.title })
        assertEquals(listOf("Santo"), Library.search(listOf(song("Santo"), song("Santidad")), "santo").map { it.title })
    }

    private fun tagged(id: String, key: String?, tags: List<String>, artists: List<String>?) = LibrarySong(
        id = id, slug = id, title = id, artist = artists?.joinToString(", "), key = key,
        tags = tags.map { SongTag(it, it) }, artists = artists,
    )

    @Test fun filtersCombine() {
        val songs = listOf(
            tagged("a", "G", listOf("up-beat", "gozo"), listOf("Hillsong", "Elevation")),
            tagged("b", "G", listOf("down-beat", "gozo"), listOf("Hillsong")),
            tagged("c", "D", listOf("up-beat", "fe"), listOf("Elevation")),
        )
        var filters = LibraryFilters(tipo = "up-beat")
        assertEquals(listOf("a", "c"), filters.apply(songs).map { it.id })
        filters = filters.copy(themes = setOf("gozo", "fe"))
        assertEquals("any theme within the axis", listOf("a", "c"), filters.apply(songs).map { it.id })
        filters = filters.copy(artist = "elevation", key = "D")
        assertEquals(listOf("c"), filters.apply(songs).map { it.id })
        assertEquals(5, filters.count) // each theme counts, as on the iPhone
        assertTrue(LibraryFilters().isEmpty)
        assertEquals("Elevation", LibraryFilters.artists(songs).first().name)
        assertEquals(listOf("fe", "gozo"), LibraryFilters.themes(songs).map { it.tag.slug })
        assertEquals(listOf("D", "G"), LibraryFilters.keys(songs))
        // `C#` and `Db` read the same on the screen: one choice, which finds both.
        val twice = listOf(tagged("x", "Db", emptyList(), null), tagged("y", "C#", emptyList(), null))
        assertEquals(listOf("Db"), LibraryFilters.keys(twice))
        assertEquals(listOf("x", "y"), LibraryFilters(key = "Db").apply(twice).map { it.id })
    }

    @Test fun aSetlistSongOpensItsPage() {
        val seed = SongSeed.of(AppSong(slug = "santo", title = "Santo", key = "G"))
        assertEquals("santo", seed?.slug)
        assertEquals("G", seed?.serviceKey)
        // The song's own key and the service's travel apart; the Biblioteca's rows carry no service.
        val moved = SongSeed.of(AppSong(slug = "santo", title = "Santo", key = "G", songKey = "A"))
        assertEquals("A" to "G", moved?.key to moved?.serviceKey)
        assertNull(SongSeed.of(AppSong(slug = "santo", title = "Santo", key = " ", songKey = "A"))?.serviceKey)
        assertNull(SongSeed.of(LibrarySong(id = "s1", slug = "santo", title = "Santo", key = "A")).serviceKey)
        assertNull(SongSeed.of(AppSong(slug = null, title = "Sin página")))
    }
}

class TransposeTest {
    @Test fun suggestsTheSmallestCapoForOpenShapes() {
        assertEquals(0 to "G", Transpose.capo(7))
        assertEquals(1 to "G", Transpose.capo(8))
        assertEquals(2 to "A", Transpose.capo(11))
        assertEquals(1 to "E", Transpose.capo(5))
        assertEquals("A", Transpose.capo(-1)?.second)
    }

    @Test fun theChordsStepTheShorterWayRound() {
        assertEquals(1, Transpose.direction(0, 1))
        assertEquals(-1, Transpose.direction(0, -1))
        // Back to the written key from ten up is two more up, and from three up is down.
        assertEquals(1, Transpose.direction(10, 0))
        assertEquals(-1, Transpose.direction(3, 0))
        assertEquals(0, Transpose.direction(-1, 11))
    }

    @Test fun aKeyAtRestKeepsItsSpelling() {
        assertEquals("Db", Transpose.key("Db", 0))
        assertEquals("Db", Transpose.key("Db", 12))
    }

    @Test fun movesKeysAndChordsWithTheirQuality() {
        assertEquals("A", Transpose.key("G", 2))
        assertEquals("Bm", Transpose.key("Bbm", 1))
        assertEquals("B", Transpose.key("C", -1))
        assertEquals("Ab", Transpose.key("G", 1))
        assertEquals("G#m", Transpose.key("Gm", 1))
        assertEquals("Db", Transpose.key("C", 1))
        assertEquals("C#m", Transpose.key("Cm", 1))
        assertEquals("A/C#", Transpose.chord("G/B", 2, "A"))
        assertEquals("Am7", Transpose.chord("F#m7", 3, "C"))
        assertEquals("Csus4", Transpose.chord("Dsus4", -2, "C"))
        assertEquals("N.C.", Transpose.chord("N.C.", 2, "A"))
        assertEquals("x", Transpose.chord("x", 2, "A"))
    }

    // The same table as the web's `transpose.test.ts`: one song, one spelling on the three apps (ADR-0101).
    @Test fun aMovedChordIsWrittenAsItsKeyWritesIt() {
        val inG = listOf("G", "Am", "Bm", "C", "D", "Em", "F#dim")
        val expected = listOf(
            "Ab" to "Ab Bbm Cm Db Eb Fm Gdim",
            "A" to "A Bm C#m D E F#m G#dim",
            "Bb" to "Bb Cm Dm Eb F Gm Adim",
            "B" to "B C#m D#m E F# G#m A#dim",
            "C" to "C Dm Em F G Am Bdim",
            "Db" to "Db Ebm Fm Gb Ab Bbm Cdim",
            "D" to "D Em F#m G A Bm C#dim",
            "Eb" to "Eb Fm Gm Ab Bb Cm Ddim",
            "E" to "E F#m G#m A B C#m D#dim",
            "F" to "F Gm Am Bb C Dm Edim",
            "F#" to "F# G#m A#m B C# D#m E#dim",
        )
        expected.forEachIndexed { index, (key, chords) ->
            assertEquals(key, Transpose.key("G", index + 1))
            assertEquals(chords, inG.joinToString(" ") { Transpose.chord(it, index + 1, key) })
        }
    }

    @Test fun borrowedLeadingAndBassNotesFollowTheChordTheyBelongTo() {
        assertEquals("Bb", Transpose.chord("C", -2, "C"))
        assertEquals("Ab", Transpose.chord("Bb", -2, "C"))
        assertEquals("C#dim7", Transpose.chord("D#dim7", -2, "C"))
        assertEquals("F#m7b5", Transpose.chord("G#m7b5", -2, "C"))
        assertEquals("E", Transpose.chord("Eb", 1, "Db"))
        assertEquals("A/C#", Transpose.chord("E/G#", 5, "F"))
        assertEquals("C#/E#", Transpose.chord("D/F#", 11, "F#"))
        assertEquals("Gb/Ab", Transpose.chord("F/G", 1, "Db"))
        assertEquals("D#/G", Transpose.chord("B/D#", 4, "B"))
        assertEquals("G#/B#", Transpose.chord("E/G#", 4, "C#m"))
        assertEquals("Cb", Transpose.chord("F", 6, "Ebm"))
        assertEquals("one name per pitch with no key", "Ab", Transpose.chord("G", 1, null))
    }

    @Test fun keysAndChordsAreShownWithRealSymbols() {
        assertEquals("B♭", Transpose.shown("Bb"))
        assertEquals("F♯m", Transpose.shown(" F#m "))
        assertEquals("F♯/B♭", Transpose.shown("Gb/Bb"))
        assertEquals("B♭", Transpose.shown("bb"))
        assertEquals("B♭", Transpose.shown("B♭"))
        assertEquals("Modal", Transpose.shown("Modal"))
        assertEquals("", Transpose.shown(""))
        assertEquals("C♯m7♭5", Transpose.shownChord("C#m7b5"))
        assertEquals("D/F♯", Transpose.shownChord("D/F#"))
        assertEquals("N.C.", Transpose.shownChord("N.C."))
        assertEquals("B bemol", Transpose.spoken("Bb"))
        assertEquals("F sostenido menor", Transpose.spoken("F#m"))
        assertEquals("A menor", Transpose.spoken("Am"))
        assertEquals("Modal", Transpose.spoken("Modal"))
    }

    @Test fun aKeyIsShownByTheOneNameItGoesBy() {
        assertEquals("D♭", Transpose.shown("C#"))
        assertEquals("G♯m", Transpose.shown("Abm"))
        assertEquals("F♯", Transpose.shown("Gb"))
        assertEquals("D bemol", Transpose.spoken("C#"))
        assertEquals("C♯m", Transpose.shown("C#m"))
        // Where the spelling is what is chosen it stays, and a chord keeps its author's.
        assertEquals("C♯", Transpose.asWritten("C#"))
        assertEquals("C♯", Transpose.shownChord("C#"))
    }

    // The same table on the three apps: what a bracket holds, moved two up from G to A.
    @Test fun onlyChordsAreMoved() {
        val moved = mapOf(
            "G" to "A", "G D" to "A E", "C#m7/G#" to "D#m7/A#", "Bb" to "C", "B♭" to "C", "Am - G" to "Bm - A",
            "Gsus4" to "Asus4", "Cmaj7" to "Dmaj7", "Cadd9" to "Dadd9", "Dm7♭5" to "Em7♭5", "C6/9" to "D6/9", "D | G" to "E | A",
            "GMaj7" to "AMaj7", "G." to "A.", "G*" to "A*", "Em7/" to "F#m7/", "G///" to "A///", "Em7 / D" to "F#m7 / E",
            "G | D" to "A | E", "G|D" to "A|E", "Am-G" to "Bm-A", "G-7" to "A-7", "G x 2" to "A x 2",
            "G (D)" to "A (E)", "D (add9)" to "E (add9)", "D no3" to "E no3",
            "G D x2" to "A E x2", "G D 2x" to "A E 2x", "G D //" to "A E //", "G (x3)" to "A (x3)",
        )
        for ((typed, expected) in moved) {
            assertTrue(typed, Transpose.isChords(typed))
            assertEquals(typed, expected, Transpose.chord(typed, 2, "A"))
        }
        for (words in listOf("N.C.", "Coro", "Estribillo", "Final", "Bridge", "x2", "2x", "//", "Fade out", "Do", "G Coro", "A tempo", "D.C.", "-", "")) {
            assertFalse(words, Transpose.isChords(words))
            assertEquals(words, Transpose.chord(words, 2, "A"))
            assertEquals(words, Transpose.shownChord(words))
        }
        assertEquals("«Abre» is no A flat", "Abre", Transpose.shownChord("Abre"))
        assertEquals("B♭ E♭", Transpose.shownChord("Bb Eb"))
    }

    @Test fun rootIndex() {
        assertEquals(8, Transpose.rootIndex("Ab"))
        assertEquals(8, Transpose.rootIndex("G#m"))
        assertNull(Transpose.rootIndex("?"))
        assertTrue(Transpose.same("C#", "Db"))
        assertFalse(Transpose.same("A", "Am"))
        assertFalse(Transpose.same("A", "Do"))
        assertTrue(Transpose.same("Modal", "Modal"))
    }
}

class ChordProTest {
    @Test fun withoutChordsALineIsItsWordsAndAnIntroIsNothing() {
        assertEquals(ChartLine.Text("Santo santo"), ChordPro.wordsOnly(ChartLine.Chords(ChordPro.segments("[G]Santo [D]santo"))))
        assertNull(ChordPro.wordsOnly(ChartLine.Chords(ChordPro.segments("[G] [D] [Em]"))))
        assertEquals(listOf(ChartLine.Text("Santo")), ChordPro.lines("[G] [D]\n[G]Santo", chords = false))
        assertEquals(ChartLine.Heading("Coro"), ChordPro.wordsOnly(ChartLine.Heading("Coro")))
        assertTrue(ChordPro.hasChords("# Coro\n[G]Santo"))
        assertFalse(ChordPro.hasChords("[Coro]\nSanto"))
    }

    @Test fun splitsALineIntoChordsOverTheirWords() {
        assertEquals(
            listOf(ChordSegment(null, "Oh "), ChordSegment("G", "Santo "), ChordSegment("D/F#", "santo")),
            ChordPro.segments("Oh [G]Santo [D/F#]santo"),
        )
        assertEquals(listOf(ChordSegment("G", ""), ChordSegment("D", "")), ChordPro.segments("[G][D]"))
        assertEquals(listOf(ChordSegment(null, "sin acordes")), ChordPro.segments("sin acordes"))
    }

    @Test fun aBracketThatNeverClosesIsNotAChord() {
        assertEquals(listOf(ChordSegment(null, "a ")), ChordPro.segments("a [b"))
        assertEquals(listOf(ChordSegment("G", "x")), ChordPro.segments("[] [G]x"))
    }

    @Test fun readsHeadingsBlanksTextAndChordLines() {
        assertEquals(
            listOf(ChartLine.Heading("Coro"), ChartLine.Chords(listOf(ChordSegment("G", "Santo"))), ChartLine.Blank, ChartLine.Text("solo letra")),
            ChordPro.lines("# Coro\n[G]Santo\n\nsolo letra"),
        )
    }

    @Test fun unitsKeepTheChordOnTheFirstWord() {
        assertEquals(
            listOf(ChordPro.Unit("G", "Santo "), ChordPro.Unit(null, "es "), ChordPro.Unit("D", "Él")),
            ChordPro.units(ChordPro.segments("[G]Santo es [D]Él")),
        )
    }
}

class LibraryStoreTest {
    private val song = LibrarySong(id = "s1", slug = "santo", title = "Santo")
    private val detail = SongDetail(song, lyrics = "Santo", charts = emptyList(), links = emptyList())

    @Test fun readsOnceThenAgainAfterTenMinutes() = runBlocking {
        var clock = 0L
        var reads = 0
        val store = LibraryStore(LibraryStore.Calls(songs = { reads++; LibraryRead.Loaded(listOf(song)) }, song = { LibraryRead.Missing }), now = { clock })
        store.loadCatalogue()
        store.loadCatalogue()
        assertEquals(1, reads)
        assertEquals(Catalogue.Loaded(listOf(song)), store.catalogue.value)
        clock = LibraryStore.STALE_AFTER_MILLIS
        store.loadCatalogue()
        assertEquals(2, reads)
        store.loadCatalogue(force = true)
        assertEquals(3, reads)
    }

    @Test fun aFailedRefreshKeepsTheListWithABanner() = runBlocking {
        var answer: LibraryRead<List<LibrarySong>> = LibraryRead.Loaded(listOf(song))
        val store = LibraryStore(LibraryStore.Calls(songs = { answer }, song = { LibraryRead.Missing }))
        store.loadCatalogue()
        answer = LibraryRead.Failed("No hay conexión.")
        store.loadCatalogue(force = true)
        assertEquals(Catalogue.Loaded(listOf(song)), store.catalogue.value)
        assertEquals("No hay conexión.", store.banner.value)
        store.reset()
        store.loadCatalogue()
        assertEquals(Catalogue.Failed("No hay conexión."), store.catalogue.value)
    }

    @Test fun outsideAlabanzaIsItsOwnState() = runBlocking {
        val store = LibraryStore(LibraryStore.Calls(songs = { LibraryRead.NoAccess }, song = { LibraryRead.NoAccess }))
        store.loadCatalogue()
        assertSame(Catalogue.NotInWorship, store.catalogue.value)
        assertEquals(SongLoad.Failed(LibraryStore.NOT_IN_WORSHIP), store.loadSong("santo"))
    }

    @Test fun anOpenedSongStaysForWhenTheSignalGoes() = runBlocking {
        var answer: LibraryRead<SongDetail> = LibraryRead.Loaded(detail)
        val store = LibraryStore(LibraryStore.Calls(songs = { LibraryRead.Loaded(emptyList()) }, song = { answer }))
        assertNull(store.openedSong("santo"))
        assertEquals(SongLoad.Loaded(detail), store.loadSong("santo"))
        answer = LibraryRead.Failed("No hay conexión.")
        assertEquals(SongLoad.Loaded(detail), store.loadSong("santo"))
        assertEquals(SongLoad.Failed("No hay conexión."), store.loadSong("otra"))
        answer = LibraryRead.Missing
        assertSame(SongLoad.Missing, store.loadSong("santo"))
        answer = LibraryRead.SessionGone
        assertEquals(SongLoad.Failed(""), store.loadSong("otra"))
    }
}
