package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.encoding.Decoder
import java.text.Normalizer
import java.util.Locale

// The Biblioteca and a song's page (iOS API/Songs.swift, the web's app/utils/appSongs.ts,
// libraryIndex.ts, transpose.ts and ChordChart.tsx): the same rules, so the three apps file,
// search and transpose a song the same way.

/** `GET /api/app/v1/songs`: the whole catalogue, by title. */
@Serializable
data class SongsResponse(
    // Lossy (Fable review 2026-12-23): one song the phone cannot read drops that row, not the Biblioteca.
    @Serializable(with = LossySongs::class) val songs: List<LibrarySong>,
)

object LossySongs : LossyListSerializer<LibrarySong>(LibrarySong.serializer())

@Serializable
data class SongTag(val slug: String, val name: String)

/** A song as the Biblioteca lists it. */
@Serializable
data class LibrarySong(
    val id: String,
    val slug: String,
    /** The Spanish title; the original («Lion and The Lamb») travels apart. */
    val title: String,
    val original: String? = null,
    val artist: String? = null,
    val key: String? = null,
    val bpm: Int? = null,
    val timeSig: String? = null,
    val cover: String? = null,
    val coverLarge: String? = null,
    val tags: List<SongTag> = emptyList(),
    /** ISO instant the song joined the catalogue. */
    val addedAt: String? = null,
    /** Each artist apart, for the «Artista» filter. Absent on an older server: [artistNames] falls back. */
    val artists: List<String>? = null,
) {
    /** «Lion and The Lamb · Leeland»: what sits under the title. */
    val byline: String?
        get() = listOfNotNull(original, artist).takeIf { it.isNotEmpty() }?.joinToString(" · ")

    /** Each artist apart: the server's list, else the joined line as one. */
    val artistNames: List<String>
        get() = artists?.takeIf { it.isNotEmpty() } ?: listOfNotNull(artist)
}

@Serializable
data class SongChart(
    val key: String? = null,
    val content: String,
    /** Bracketed chords that can be transposed; false = plain text, shown as written. */
    val chordPro: Boolean = false,
)

@Serializable
data class SongLink(val kind: String, val label: String, val url: String)

/** A rehearsal mix as the server lists it, already grouped and sorted. `key` names it to the audio door. */
@Serializable
data class SongMix(
    val key: String,
    /** «Banda completa», or the track's name. */
    val label: String,
    /** `full`, an instrument family, or `other`. */
    val family: String,
    val familyLabel: String,
    /** The key it sounds in. */
    val tone: String? = null,
    /** The waveform: bar heights, 0–100. */
    val bars: List<Int> = emptyList(),
)

/** One time the song was played (`history`, newest first): the service's day, the key and who led it. */
@Serializable
data class SongPlay(
    /** `YYYY-MM-DD`, a calendar day. */
    val date: String,
    val key: String? = null,
    /** Empty when the server does not know: the row then says only the date. */
    val leaders: List<String> = emptyList(),
    /** The same people as faces. Empty on an older server: the names alone then draw the initials. */
    @Serializable(with = LossyPeople::class) val leads: List<AppPerson> = emptyList(),
    /**
     * The whole set that day, in its order («Set completo»). Empty on an older server, in a copy kept before it and
     * for a day whose setlist kept no songs: the play is then not something to tap.
     */
    @Serializable(with = LossySetlist::class) val songs: List<AppSong> = emptyList(),
) {
    /** «Domingo 20 de diciembre de 2026». */
    val dayLabel: String get() = "${ServiceDay.longLabel(date)} de ${date.take(4)}".capitalizedFirst()

    /** The day's colour, as the service cards wear it. */
    val kind: ServiceKind get() = if (ServiceDay.weekday(date) == "sábado") ServiceKind.Saturday else ServiceKind.Sunday

    /** «Domingo»: the card's title. The date itself when it cannot be read. */
    val dayName: String get() = ServiceDay.weekday(date).capitalizedFirst().ifEmpty { date }

    /** «20 de diciembre de 2026», under the title: the leaf beside it has no year. */
    val dateLine: String?
        get() = if (ServiceDay.parse(date) == null) null else "${ServiceDay.longLabel(date).substringAfter(' ')} de ${date.take(4)}"

    val faces: List<AppPerson> get() = leads.ifEmpty { leaders.map { AppPerson(it, "Lead") } }

    /** «1 canción», «4 canciones». */
    val countLine: String get() = if (songs.size == 1) "1 canción" else "${songs.size} canciones"

    /** «Dirigió Gaby», «Dirigieron Gaby y Hugo»; null with no names. */
    val ledBy: String?
        get() = when (leaders.size) {
            0 -> null
            1 -> "Dirigió ${leaders[0]}"
            else -> "Dirigieron ${joinNames(leaders)}"
        }
}

/** Extras of a play's card: a part this build cannot read never loses the play. */
object LossyPeople : ForgivingListSerializer<AppPerson>(AppPerson.serializer())
object LossySetlist : ForgivingListSerializer<AppSong>(AppSong.serializer())

/** [LossyListSerializer] for a list that is only an extra: anything but a list is an empty one. */
open class ForgivingListSerializer<T : Any>(element: KSerializer<T>) : LossyListSerializer<T>(element) {
    override fun deserialize(decoder: Decoder): List<T> =
        try {
            super.deserialize(decoder)
        } catch (e: SerializationException) {
            emptyList()
        }
}

/** The history never fails a song: a row that cannot be read is dropped, and anything but a list is no history. */
object LossyPlays : ForgivingListSerializer<SongPlay>(SongPlay.serializer())

/** `GET /api/app/v1/songs/[slug]/mixes/[key]`: where one mix's audio lives, asked for at play time. */
@Serializable
data class MixAudioResponse(val url: String)

/** The song door's JSON, which is flat: the catalogue row's fields beside the page's. */
@Serializable
internal data class SongDetailWire(
    val id: String,
    val slug: String,
    val title: String,
    val original: String? = null,
    val artist: String? = null,
    val key: String? = null,
    val bpm: Int? = null,
    val timeSig: String? = null,
    val cover: String? = null,
    val coverLarge: String? = null,
    val tags: List<SongTag> = emptyList(),
    val addedAt: String? = null,
    val artists: List<String>? = null,
    val lyrics: String? = null,
    val charts: List<SongChart> = emptyList(),
    val links: List<SongLink> = emptyList(),
    /** Absent on a server from before the mixes: a song with none, never a failed page. */
    val mixes: List<SongMix> = emptyList(),
    val preferredFamily: String? = null,
    /** Absent on an older server, or in a copy kept before it: no history. */
    @Serializable(with = LossyPlays::class) val history: List<SongPlay> = emptyList(),
) {
    fun detail() = SongDetail(
        song = LibrarySong(id, slug, title, original, artist, key, bpm, timeSig, cover, coverLarge, tags, addedAt, artists),
        lyrics = lyrics,
        charts = charts,
        links = links,
        mixes = mixes,
        preferredFamily = preferredFamily,
        history = history.filter { ServiceDay.parse(it.date) != null },
    )
}

/** `GET /api/app/v1/songs/[slug]`. */
@Serializable
internal data class SongResponseWire(val song: SongDetailWire)

/** One song: its catalogue row plus the lyric, the charts, the links and the mixes. */
data class SongDetail(
    val song: LibrarySong,
    /** The editor's plain format: `# Coro` a heading, a blank line a stanza. */
    val lyrics: String?,
    val charts: List<SongChart>,
    val links: List<SongLink>,
    val mixes: List<SongMix> = emptyList(),
    /** The family of the person's first instrument: the mix offered first. */
    val preferredFamily: String? = null,
    /** «Últimas veces tocada», newest first. */
    val history: List<SongPlay> = emptyList(),
)

/**
 * What a song's page can draw before its own read lands: whatever the row that was tapped already showed.
 */
@Serializable
data class SongSeed(
    val slug: String,
    val title: String,
    val byline: String? = null,
    val cover: String? = null,
    val coverLarge: String? = null,
    val key: String? = null,
    val bpm: Int? = null,
    val timeSig: String? = null,
    /** The key the service plays it in, when it was opened from a setlist: the page opens in it ([ServiceTone]). */
    val serviceKey: String? = null,
    /** The service's set it was opened from, in its order: «Sigue» and Atril ([following], [stage]). Empty from the Biblioteca. */
    val set: List<AppSong> = emptyList(),
    /** Which of [set]'s rows was opened: a set may play one song twice, in the same key. */
    val setIndex: Int? = null,
) {
    companion object {
        fun of(song: LibrarySong) = SongSeed(song.slug, song.title, song.byline, song.cover, song.coverLarge, song.key, song.bpm, song.timeSig)

        /** A setlist's song, when it still points at a song of the catalogue: its own key, and the service's apart. */
        fun of(song: AppSong, set: List<AppSong> = emptyList(), setIndex: Int? = null): SongSeed? {
            val slug = song.slug?.takeIf { it.isNotEmpty() } ?: return null
            return SongSeed(slug, song.title, song.author, song.cover, song.coverLarge, song.songKey ?: song.key, song.bpm, song.timeSig, song.key?.takeIf { it.isNotBlank() }, set, setIndex)
        }
    }
}

/** A title as the catalogue keeps it, «Cordero y León (Lion and The Lamb)», cut for a line with little room (app/utils/songTitle.ts). */
object SongTitle {
    private val ORIGINAL = Regex("""^(.*\S)\s*\(([^()]+)\)$""")

    /** «Cordero y León»: only a parenthesis that closes the title goes, and only when something is left before it. */
    fun main(title: String): String {
        val whole = title.trim()
        val parts = ORIGINAL.matchEntire(whole)?.groupValues ?: return whole
        return if (parts[2].isBlank()) whole else parts[1].trim()
    }
}

// MARK: The Biblioteca's order and search (app/utils/libraryIndex.ts)

object Library {
    private val SPANISH: Locale = Locale.forLanguageTag("es-MX")
    private val MARKS = Regex("\\p{Mn}+")

    /** The web's `normalizeText`: case and accents folded, so «Él» files under E. */
    fun fold(text: String): String = MARKS.replace(Normalizer.normalize(text, Normalizer.Form.NFD), "").lowercase(SPANISH)

    val byTitle: Comparator<LibrarySong> = Comparator { a, b ->
        val x = fold(a.title)
        val y = fold(b.title)
        if (x == y) a.id.compareTo(b.id) else x.compareTo(y)
    }

    data class LetterGroup(val letter: String, val songs: List<LibrarySong>)

    /** Filed by the folded first letter, «#» last for a title that starts with anything else. */
    fun byLetter(songs: List<LibrarySong>): List<LetterGroup> {
        val groups = LinkedHashMap<String, MutableList<LibrarySong>>()
        for (song in songs) {
            val first = fold(song.title).trim().firstOrNull()?.toString()?.uppercase() ?: ""
            val letter = if (first.length == 1 && first[0] in 'A'..'Z') first else "#"
            groups.getOrPut(letter) { mutableListOf() }.add(song)
        }
        val letters = groups.keys.filter { it != "#" }.sorted().toMutableList()
        if ("#" in groups) letters.add("#")
        return letters.map { LetterGroup(it, groups.getValue(it).sortedWith(byTitle)) }
    }

    /** «Recién agregadas»: the last songs to join, newest first; one with no date is never new. */
    fun recent(songs: List<LibrarySong>, count: Int = 8): List<LibrarySong> = songs
        .filter { !it.addedAt.isNullOrEmpty() }
        .sortedWith { a, b ->
            val x = a.addedAt ?: ""
            val y = b.addedAt ?: ""
            if (x == y) byTitle.compare(a, b) else y.compareTo(x)
        }
        .take(count)

    /**
     * A title or its original containing the query, an artist's word starting with it, or the key itself;
     * titles that START with it first, then A–Z. When nothing matches, the near misses: every word typed is a
     * letter or two away from a word of the title, its original or its artist («grasia» finds «Gracia»).
     */
    fun search(songs: List<LibrarySong>, query: String): List<LibrarySong> {
        val q = fold(query.trim())
        if (q.isEmpty()) return songs.sortedWith(byTitle)
        // A near miss needs enough letters to mean something: «gran» is one letter from «grac».
        val typed = words(q).filter { it.length >= 5 }.map(::sound)
        fun rank(song: LibrarySong): Int? {
            val title = fold(song.title)
            if (title.startsWith(q)) return 0
            if (q in title) return 1
            if (song.original != null && q in fold(song.original)) return 2
            if (song.artist != null && fold(song.artist).split(Regex("[^\\p{L}\\p{N}]+")).any { it.isNotEmpty() && it.startsWith(q) }) return 3
            if (song.key != null && fold(song.key) == q) return 4
            return null
        }
        val exact = songs
            .mapNotNull { song -> rank(song)?.let { song to it } }
            .sortedWith { a, b -> if (a.second == b.second) byTitle.compare(a.first, b.first) else a.second.compareTo(b.second) }
            .map { it.first }
        // Only when nothing matched as typed: a word spelled right should not drag its neighbours in.
        if (exact.isNotEmpty() || typed.isEmpty()) return exact
        return songs
            .filter { song ->
                val all = words(listOf(song.title, song.original ?: "", song.artist ?: "").joinToString(" ")).map(::sound)
                typed.all { token -> all.any { near(token, it) } }
            }
            .sortedWith(byTitle)
    }

    /** Folded text cut into its words. */
    fun words(text: String): List<String> = fold(text).split(Regex("[^\\p{L}\\p{N}]+")).filter { it.isNotEmpty() }

    /**
     * A folded word as it sounds in Spanish: a silent first «h», «v» for «b», «z» and a soft «c» for «s»,
     * «ll» for «y», and a doubled letter once.
     */
    fun sound(word: String): String {
        val letters = word.toMutableList()
        if (letters.firstOrNull() == 'h' && letters.size > 1) letters.removeAt(0)
        val out = StringBuilder()
        var i = 0
        while (i < letters.size) {
            val ch = letters[i]
            val next = letters.getOrNull(i + 1)
            when {
                ch == 'v' -> out.append('b')
                ch == 'z' -> out.append('s')
                ch == 'c' && (next == 'e' || next == 'i') -> out.append('s')
                ch == 'l' && next == 'l' -> {
                    out.append('y')
                    i += 1
                }
                else -> out.append(ch)
            }
            i += 1
        }
        val once = StringBuilder()
        for (ch in out) if (once.lastOrNull() != ch) once.append(ch)
        return once.toString()
    }

    /** The typed word against the start of a real one: one wrong letter forgiven, two from eight letters up. */
    fun near(typed: String, word: String): Boolean {
        if (typed.firstOrNull() != word.firstOrNull()) return false
        val allowed = if (typed.length >= 8) 2 else 1
        return setOf(typed.length - 1, typed.length, typed.length + 1).map { minOf(it, word.length) }.any { length ->
            distance(typed, word.take(length), allowed) <= allowed
        }
    }

    /** Edit distance, abandoned once every path is over `limit`. */
    fun distance(a: String, b: String, limit: Int): Int {
        if (kotlin.math.abs(a.length - b.length) > limit) return limit + 1
        if (a.isEmpty() || b.isEmpty()) return maxOf(a.length, b.length)
        var row = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            val next = IntArray(b.length + 1)
            next[0] = i
            for (j in 1..b.length) {
                next[j] = minOf(row[j] + 1, next[j - 1] + 1, row[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1)
            }
            if ((next.minOrNull() ?: 0) > limit) return limit + 1
            row = next
        }
        return row[b.length]
    }
}

// MARK: The Biblioteca's filters (D11)

@Serializable
data class LibraryFilters(
    val tipo: String? = null,
    val themes: Set<String> = emptySet(),
    val artist: String? = null,
    val key: String? = null,
    /** Managers only (N-S1 D11): the songs with no lyric and no chart, from the song catalog's `withoutLyrics`. */
    val withoutLyrics: Boolean = false,
) {
    data class Tipo(val slug: String, val label: String)

    val count: Int
        get() = (if (tipo == null) 0 else 1) + themes.size + (if (artist == null) 0 else 1) + (if (key == null) 0 else 1) +
            (if (withoutLyrics) 1 else 0)

    val isEmpty: Boolean get() = count == 0

    /** Every axis must hold; inside the themes, any one chosen is enough (the web's rule). */
    fun apply(songs: List<LibrarySong>, withoutLyricsIds: Set<String> = emptySet()): List<LibrarySong> = songs.filter { song ->
        val slugs = song.tags.map { it.slug }.toSet()
        if (tipo != null && tipo !in slugs) return@filter false
        if (themes.isNotEmpty() && slugs.intersect(themes).isEmpty()) return@filter false
        if (artist != null && song.artistNames.none { Library.fold(it) == Library.fold(artist) }) return@filter false
        if (key != null && !Transpose.same((song.key ?: "").trim(), key)) return@filter false
        if (withoutLyrics && song.id !in withoutLyricsIds) return@filter false
        true
    }

    data class ThemeCount(val tag: SongTag, val count: Int)
    data class ArtistCount(val name: String, val count: Int)

    companion object {
        /** The web's `TIPO_SLUGS`. */
        val tipos = listOf(Tipo("up-beat", "Up beat"), Tipo("down-beat", "Down beat"), Tipo("transition", "Transición"))

        fun isTipo(slug: String) = tipos.any { it.slug == slug }

        /** The themes on offer: every tag that is not a Tipo and has a song, with its count, by name. */
        fun themes(songs: List<LibrarySong>): List<ThemeCount> {
            val counts = LinkedHashMap<String, ThemeCount>()
            for (song in songs) for (tag in song.tags) {
                if (isTipo(tag.slug)) continue
                counts[tag.slug] = ThemeCount(tag, (counts[tag.slug]?.count ?: 0) + 1)
            }
            return counts.values.sortedBy { Library.fold(it.tag.name) }
        }

        /** The artists on offer with their counts, busiest first. */
        fun artists(songs: List<LibrarySong>): List<ArtistCount> {
            val counts = LinkedHashMap<String, ArtistCount>()
            for (song in songs) {
                for (name in song.artistNames.map { it.trim() }.toSet()) {
                    if (name.isEmpty()) continue
                    val k = Library.fold(name)
                    counts[k] = ArtistCount(counts[k]?.name ?: name, (counts[k]?.count ?: 0) + 1)
                }
            }
            return counts.values.sortedWith { a, b ->
                if (a.count == b.count) Library.fold(a.name).compareTo(Library.fold(b.name)) else b.count.compareTo(a.count)
            }
        }

        /** The keys present, in pitch order (an unreadable key last, as written). `C#` and `Db` are shown as one, so they are one. */
        fun keys(songs: List<LibrarySong>): List<String> = songs
            .mapNotNull { it.key?.trim()?.takeIf(String::isNotEmpty) }
            .fold(emptyList<String>()) { seen, key -> if (seen.any { Transpose.same(it, key) }) seen else seen + key }
            .sortedWith { a, b ->
                val x = Transpose.rootIndex(a) ?: 99
                val y = Transpose.rootIndex(b) ?: 99
                if (x == y) a.compareTo(b) else x.compareTo(y)
            }
    }
}

// MARK: Transposing (app/utils/transpose.ts)

object Transpose {
    /** One name per pitch, for a note with no key to be read in (the web's `DISPLAY_NOTES`). */
    val notes = listOf("C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")

    private val index = mapOf(
        "C" to 0, "B#" to 0, "C#" to 1, "Db" to 1, "D" to 2, "D#" to 3, "Eb" to 3, "E" to 4, "Fb" to 4, "F" to 5, "E#" to 5,
        "F#" to 6, "Gb" to 6, "G" to 7, "G#" to 8, "Ab" to 8, "A" to 9, "A#" to 10, "Bb" to 10, "B" to 11, "Cb" to 11,
    )

    /** `^([A-G][b#]?)(.*)`: the root and whatever follows it. A root typed with ♭ or ♯ is the same one. */
    private fun split(token: String): Pair<String, String>? {
        val first = token.firstOrNull() ?: return null
        if (first !in 'A'..'G') return null
        return when (token.getOrNull(1)) {
            'b', '♭' -> "${first}b" to token.substring(2)
            '#', '♯' -> "$first#" to token.substring(2)
            else -> first.toString() to token.substring(1)
        }
    }

    // What a bracket holds. A chart writes more than chords in them ([Coro], [Final], [x2]), and a section's name is not
    // moved because it starts with a note's letter. The same rule and the same test table on the three apps.

    /** What a chord can wear after its root: its words, its numbers and any mark that is no letter («G*», «D7(b9)»). */
    private const val QUALITY = """[mM]aj|min|dim|aug|sus|add|omit|no|alt|ma|mi|[mMºøΔ]|b(?=\d)|o(?=7)|[^\p{L}\s/]"""
    private const val ONE_SIDE = """[A-G][b♭♯#]?(?:$QUALITY)*"""
    /** «C6/9»: a number after the slash is no bass, and «G/» leaves it empty. */
    private val oneChord = Regex("""$ONE_SIDE(?:/(?:$ONE_SIDE|[^\p{L}\s/]*))*""")
    /**
     * What may stand beside a chord: marks («-», «//»), how many times («x2», «2x», «x 2») and the end of the chord before
     * it, typed apart («D (add9)», «D no3»).
     */
    private val beside = Regex("""[^\p{L}]+|\(?(?:[xX×]\d*|\d+[xX×])\)?|(?=.*\d)(?:$QUALITY)+""")
    /** A bracket is cut at a space, at a bar, and at a dash, a comma or a parenthesis right before a chord. */
    private val piece = Regex("""(?:(?![\s|]|[-–—,(]+[A-G]).)+""")

    /**
     * One of its pieces is a chord, and every other is one too or stands beside one: «G», «G D x2», «Am - G», «G | D», and
     * never «Coro», «G Coro», «N.C.» or «x2».
     */
    fun isChords(bracket: String): Boolean {
        val pieces = piece.findAll(bracket).map { it.value }.toList()
        return pieces.any(oneChord::matches) && pieces.all { oneChord.matches(it) || beside.matches(it) }
    }

    fun rootIndex(key: String): Int? = split(key)?.let { index[it.first] }

    /** One key under two spellings: `C#` and `Db` are, `A` and `Am` are not. What is no key compares as written. */
    fun same(a: String, b: String): Boolean {
        val x = split(a)
        val y = split(b)
        val i = x?.let { index[it.first] }
        val j = y?.let { index[it.first] }
        return if (i == null || j == null) a == b else i == j && x.second == y.second
    }

    fun note(at: Int): String = notes[((at % 12) + 12) % 12]

    // Spelling (ADR-0101). A pitch has two names and the key says which is right: the same black key is G♯ in E and
    // A♭ in E♭. A moved chord is named by what it does in the key that sounds: its root by its degree, its bass by
    // the chord above it (the third of A is C♯, in F too). A chart at rest keeps what its author typed.

    /** The name each key goes by, by pitch: the one with fewer accidentals. */
    private val majorKeys = listOf("C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B")
    private val minorKeys = listOf("C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B")

    private const val LETTERS = "CDEFGAB"
    private val letterPitch = listOf(0, 2, 4, 5, 7, 9, 11)
    /** Semitones above the tonic, as letters above it: for a chord's root. */
    private val degree = listOf(0, 0, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6)
    /** The same for a diminished chord: a leading note, so the raised degree and never the lowered one. */
    private val diminishedDegree = listOf(0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6)
    private val diatonic = setOf(0, 2, 4, 5, 7, 9, 11)
    private val diminished = Regex("""^(?:dim|°|º|ø|o(?:7|$)|m7?\(?(?:[b♭]5|-5))""")
    private val plainOutsideTheScale = setOf("Cb", "Fb", "E#", "B#")

    private data class Scale(val letter: Int, val pitch: Int)

    private fun isMinor(quality: String): Boolean = quality.startsWith("m") && !quality.startsWith("maj")

    /** The pitch written with this letter; null when it would take a double accidental. */
    private fun named(letter: Int, pitch: Int): String? {
        val l = letter.mod(7)
        return when ((pitch - letterPitch[l]).mod(12)) {
            0 -> LETTERS[l].toString()
            1 -> LETTERS[l] + "#"
            11 -> LETTERS[l] + "b"
            else -> null
        }
    }

    /** Where the key's major scale starts: its own tonic, or the relative major's for a minor key. */
    private fun scale(key: String): Scale? {
        val parts = split(key) ?: return null
        val pitch = index[parts.first] ?: return null
        val letter = LETTERS.indexOf(key.first())
        return if (isMinor(parts.second)) Scale(letter + 2, (pitch + 3).mod(12)) else Scale(letter, pitch)
    }

    private fun inKey(pitch: Int, scale: Scale, leading: Boolean = false): String {
        val interval = (pitch - scale.pitch).mod(12)
        val name = named(scale.letter + (if (leading) diminishedDegree else degree)[interval], pitch)
        // Outside the scale a white key keeps its plain name: «E» in a chart in D♭, never «F♭».
        if (name == null || (interval !in diatonic && name in plainOutsideTheScale)) return note(pitch)
        return name
    }

    /** The bass of a slash chord: a note of the chord is spelled from its root, any other from the key. */
    private fun bass(pitch: Int, root: String, quality: String, scale: Scale): String {
        val third = if (isMinor(quality) || diminished.containsMatchIn(quality)) 3 else 4
        val letters = when ((pitch - (index[root] ?: 0)).mod(12)) {
            third -> 2
            7 -> 4
            10, 11 -> 6
            else -> return inKey(pitch, scale)
        }
        return named(LETTERS.indexOf(root.first()) + letters, pitch) ?: note(pitch)
    }

    /** At rest a key keeps the spelling it was written in (`Db` stays `Db`); moved, it takes the name that key goes by. */
    fun key(key: String, by: Int): String {
        if (by.mod(12) == 0) return key
        val parts = split(key) ?: return key
        val i = index[parts.first] ?: return key
        return (if (isMinor(parts.second)) minorKeys else majorKeys)[(i + by).mod(12)] + parts.second
    }

    /** Which way the chords step from one transposition to another: 1 up, -1 down (the shorter way round), 0 the same key. */
    fun direction(from: Int, to: Int): Int = when ((to - from).mod(12)) {
        0 -> 0
        in 1..6 -> 1
        else -> -1
    }

    /** The smallest capo that lets a guitar play the sounding key with open shapes (C, A, G, E, D). */
    fun capo(sounding: Int): Pair<Int, String>? {
        val open = listOf(0, 9, 7, 4, 2)
        for (fret in 0..11) {
            val shape = ((sounding - fret) % 12 + 12) % 12
            if (shape in open) return fret to notes[shape]
        }
        return null
    }

    /**
     * A bracket moved by [by] and written as [sounding], the key that then sounds ([key]'s answer), writes it: every
     * chord in it, and nothing when it holds no chords ([isChords]). Each side of a slash chord moves on its own: `G/B`
     * up two is `A/C#`. With no key to go by, one name per pitch.
     */
    fun chord(chord: String, by: Int, sounding: String?): String {
        if (by.mod(12) == 0 || !isChords(chord)) return chord
        val scale = sounding?.let(::scale)
        return piece.replace(chord) { if (oneChord.matches(it.value)) moved(it.value, by, scale) else it.value }
    }

    private fun moved(chord: String, by: Int, scale: Scale?): String {
        var above: Pair<String, String>? = null
        return chord.split("/").mapIndexed { place, part ->
            val parts = split(part) ?: return@mapIndexed part
            val i = index[parts.first] ?: return@mapIndexed part
            val pitch = (i + by).mod(12)
            val over = above
            val name = when {
                scale == null -> note(pitch)
                over != null -> bass(pitch, over.first, over.second, scale)
                else -> inKey(pitch, scale, leading = diminished.containsMatchIn(parts.second))
            }
            if (place == 0) above = name to parts.second
            name + parts.second
        }.joinToString("/")
    }

    // How a key and a chord are SHOWN (app/utils/formatKey.ts): «B♭» and «F♯m», real symbols (Frank, 2026-10-22:
    // «Prefiero B♭»), and a key by the one name it goes by: stored `C#`, it reads «D♭» like the key the dial lands on.
    // The stored spelling stays the identity everywhere a key is compared or sent.

    private fun symbol(accidental: Char): String = if (accidental == 'b') "♭" else "♯"

    /** A key for the screen: `Bb` is «B♭», `C#` is «D♭», `Abm` is «G♯m». What is no key («Modal») stays as written. */
    fun shown(key: String): String = sides(key) { root, rest ->
        val pitch = index.getValue(root)
        (if (isMinor(rest)) minorKeys else majorKeys)[pitch] to rest
    }

    /** A key with its real symbols and its own spelling, where the spelling is what is being chosen (the song editor). */
    fun asWritten(key: String): String = sides(key) { root, rest -> root to rest }

    private fun sides(key: String, name: (root: String, rest: String) -> Pair<String, String>): String =
        key.trim().split("/").joinToString("/") { part ->
            val parts = split(part.replaceFirstChar(Char::uppercaseChar)) ?: return@joinToString part
            val (root, rest) = name(parts.first, parts.second)
            root.take(1) + (root.getOrNull(1)?.let(::symbol) ?: "") + rest
        }

    /** A key for TalkBack: «B bemol», «F sostenido menor». */
    fun spoken(key: String): String = shown(key).split("/").joinToString(" sobre ") { part ->
        part.replace("♭", " bemol").replace("♯", " sostenido").replace(Regex("(?<=^[A-G]| bemol| sostenido)m$"), " menor")
    }

    /** A bracket for the screen: each chord's root, its bass and its altered notes (`C#m7b5` is «C♯m7♭5»); other words as typed. */
    fun shownChord(chord: String): String {
        if (!isChords(chord)) return chord
        return piece.replace(chord) { found ->
            if (!oneChord.matches(found.value)) return@replace found.value
            found.value.split("/").joinToString("/") { part ->
                val parts = split(part) ?: return@joinToString part
                val root = parts.first.take(1) + (parts.first.getOrNull(1)?.let(::symbol) ?: "")
                root + parts.second.replace(Regex("[b#](?=\\d)")) { symbol(it.value.first()) }
            }
        }
    }
}

// MARK: A chart's lines (ChordChart.tsx's `parseLine`)

data class ChordSegment(val chord: String?, val lyric: String)

sealed interface ChartLine {
    /** `# Coro`. */
    data class Heading(val text: String) : ChartLine
    data object Blank : ChartLine
    /** Words with no chord over them. */
    data class Text(val text: String) : ChartLine
    /** `[G]Santo [D]santo`: each chord over the words that follow it. */
    data class Chords(val segments: List<ChordSegment>) : ChartLine
}

object ChordPro {
    fun lines(content: String): List<ChartLine> = content.replace("\r\n", "\n").split("\n").map { line ->
        when {
            line.startsWith("# ") -> ChartLine.Heading(line.drop(2).trim())
            line.isBlank() -> ChartLine.Blank
            else -> {
                val parsed = segments(line)
                if (parsed.any { it.chord != null }) ChartLine.Chords(parsed) else ChartLine.Text(line)
            }
        }
    }

    /** A chord line as its words alone; a line that was only chords leaves no gap behind. */
    fun wordsOnly(line: ChartLine): ChartLine? {
        if (line !is ChartLine.Chords) return line
        val words = line.segments.joinToString("") { it.lyric }
        return if (words.isBlank()) null else ChartLine.Text(words)
    }

    /** The chart's lines as they are drawn: whole, or without their chords. */
    fun lines(content: String, chords: Boolean): List<ChartLine> =
        if (chords) lines(content) else lines(content).mapNotNull(::wordsOnly)

    /** There are chords to hide: a chart whose brackets only name its sections has none. */
    fun hasChords(content: String): Boolean = lines(content).any { line ->
        line is ChartLine.Chords && line.segments.any { it.chord != null && Transpose.isChords(it.chord) }
    }

    fun segments(line: String): List<ChordSegment> {
        val firstBracket = line.indexOf('[')
        if (firstBracket < 0) return listOf(ChordSegment(null, line))
        val out = mutableListOf<ChordSegment>()
        if (firstBracket > 0) out.add(ChordSegment(null, line.substring(0, firstBracket)))
        var i = firstBracket
        while (i < line.length) {
            val open = i + 1
            val close = if (open < line.length) line.indexOf(']', open) else -1
            // A bracket that never closes, or closes on nothing, is not a chord: skip to the next.
            if (open >= line.length || close < 0 || close <= open) {
                val next = if (open < line.length) line.indexOf('[', open) else -1
                if (next < 0) break
                i = next
                continue
            }
            val lyricStart = close + 1
            val lyricEnd = line.indexOf('[', lyricStart).let { if (it < 0) line.length else it }
            out.add(ChordSegment(line.substring(open, close), line.substring(lyricStart, lyricEnd)))
            i = lyricEnd
        }
        return out
    }

    /** One word of a chord line and the chord over it, so a line can wrap between words. */
    data class Unit(val chord: String?, val words: String)

    /** A segment's words one by one, each keeping the spaces after it; the chord stays with the first. */
    fun units(segments: List<ChordSegment>): List<Unit> {
        val out = mutableListOf<Unit>()
        for (segment in segments) {
            val pieces = mutableListOf<String>()
            val current = StringBuilder()
            var inSpaces = false
            for (ch in segment.lyric) {
                if (ch == ' ') {
                    inSpaces = true
                    current.append(ch)
                } else {
                    if (inSpaces && current.isNotBlank()) {
                        pieces.add(current.toString())
                        current.clear()
                    }
                    inSpaces = false
                    current.append(ch)
                }
            }
            if (current.isNotEmpty() || pieces.isEmpty()) pieces.add(current.toString())
            pieces.forEachIndexed { i, piece -> out.add(Unit(if (i == 0) segment.chord else null, piece)) }
        }
        return out
    }
}

// MARK: Which mixes a page shows (app/utils/rehearsalMixes.ts)

object Mixes {
    data class Group(val family: String, val label: String, val mixes: List<SongMix>)

    /** `tone`: the key whose mixes are shown (null = nothing to choose); `exact` false = the nearest key stands in. */
    data class Selection(val tone: String?, val exact: Boolean, val mixes: List<SongMix>)

    /** The keys a song has mixes in: one spelling per pitch (the first seen), in pitch order. */
    fun tones(mixes: List<SongMix>): List<String> {
        val byRoot = LinkedHashMap<Int, String>()
        for (mix in mixes) {
            val tone = mix.tone ?: continue
            val root = Transpose.rootIndex(tone) ?: continue
            if (root !in byRoot) byRoot[root] = tone
        }
        return byRoot.keys.sorted().map { byRoot.getValue(it) }
    }

    /** The web's `mixesForKey`: the mixes in `key` by pitch, else the nearest key's (a tie goes to the lower). */
    fun forKey(mixes: List<SongMix>, key: String?): Selection {
        val all = tones(mixes)
        val want = key?.let(Transpose::rootIndex)
        if (want == null || all.isEmpty()) return Selection(null, true, mixes)
        var best: Triple<String, Int, Int>? = null
        for (tone in all) {
            val root = Transpose.rootIndex(tone) ?: continue
            val signed = (((root - want) % 12) + 18) % 12 - 6
            val distance = kotlin.math.abs(signed)
            val b = best
            if (b == null || distance < b.third || (distance == b.third && signed < 0)) best = Triple(tone, root, distance)
        }
        val chosen = best ?: return Selection(null, true, mixes)
        val shown = mixes.filter { m -> m.tone?.let(Transpose::rootIndex) == chosen.second }
        return Selection(chosen.first, chosen.third == 0, shown)
    }

    /** The server's order, cut into its families: nothing is sorted again here. */
    fun groups(mixes: List<SongMix>): List<Group> {
        val out = mutableListOf<Group>()
        for (mix in mixes) {
            val last = out.lastOrNull()
            if (last != null && last.family == mix.family) {
                out[out.size - 1] = last.copy(mixes = last.mixes + mix)
            } else {
                out.add(Group(mix.family, mix.familyLabel, listOf(mix)))
            }
        }
        return out
    }

    /** The web's `preselectMix`: the first track of the person's family, else the whole band, else the first. */
    fun preselected(mixes: List<SongMix>, family: String?): SongMix? {
        if (family != null) mixes.firstOrNull { it.family == family }?.let { return it }
        return mixes.firstOrNull { it.family == "full" } ?: mixes.firstOrNull()
    }

    /** What «play» means at the top of a song's page: the mix this person would pick, in the key the page opens in. */
    fun first(song: SongDetail, serviceKey: String?): SongMix? =
        preselected(forKey(song.mixes, ServiceTone.mixKey(song.mixes, serviceKey, song.song.key)).mixes, song.preferredFamily)

    /** «1:05». */
    fun clock(seconds: Double): String {
        if (!seconds.isFinite() || seconds <= 0) return "0:00"
        val whole = seconds.toInt()
        return "${whole / 60}:" + "%02d".format(whole % 60)
    }
}
