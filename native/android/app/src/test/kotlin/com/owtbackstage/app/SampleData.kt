package com.owtbackstage.app

import com.owtbackstage.core.AppPerson
import com.owtbackstage.core.AppSection
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppSong
import com.owtbackstage.core.CalendarWindow
import com.owtbackstage.core.JovenesMeeting
import com.owtbackstage.core.JovenesSeat
import com.owtbackstage.core.KidsMemberSeat
import com.owtbackstage.core.KidsMemberSunday
import com.owtbackstage.core.Me
import com.owtbackstage.core.MyAvailabilityDay
import com.owtbackstage.core.MyAvailabilityRead
import com.owtbackstage.core.MyAvailabilityServiceDay
import com.owtbackstage.core.ServiceKind
import com.owtbackstage.core.LibrarySong
import com.owtbackstage.core.SongChart
import com.owtbackstage.core.SongDetail
import com.owtbackstage.core.SongMix
import com.owtbackstage.core.SongPlay
import com.owtbackstage.core.MixPlayer
import com.owtbackstage.core.SongLink
import com.owtbackstage.core.SongTag
import com.owtbackstage.core.AppMinistry
import com.owtbackstage.core.MemberNotice
import com.owtbackstage.core.NoticeUnread
import com.owtbackstage.core.NoticesState

/** Made-up people and songs for the screenshots: nothing here is read from Backstage. */
object SampleData {
    const val TODAY = "2026-12-12"
    // 2026-12-12 18:00 UTC (a Saturday at noon in Mexico City, so Sunday is «mañana»).
    const val NOW = 1_797_098_400_000L

    val me = Me(id = "m1", name = "Anel Torres", role = "member", ministries = listOf("worship"))
    val jovenes = Me(id = "m2", name = "Leo Ruiz", role = "member", ministries = listOf("jovenes"))

    private fun voces(mine: Boolean) = AppSection(
        "voces",
        "Voces",
        listOf(
            AppPerson("Daniela", "Lead"),
            AppPerson("Marcos", "Lead"),
            if (mine) AppPerson("Anel Torres", "BGV", mine = true) else AppPerson("Lorena", "BGV"),
            AppPerson("Susana", "BGV"),
            AppPerson("Iván", "BGV"),
        ),
    )

    private val banda = AppSection(
        "banda",
        "Banda",
        listOf(AppPerson("Pablo", "Keys"), AppPerson("Luis", "Drums"), AppPerson("Carla", "Bass"), AppPerson("Jorge", "EG")),
    )

    private val cabina = AppSection("cabina", "Cabina", listOf(AppPerson("Rafa", "FOH: Console"), AppPerson("Elena", "FOH: Video")))

    private val songs = listOf(
        AppSong(slug = "gracia-sin-fin", title = "Gracia sin fin", author = "Equipo Oasis", key = "G", songKey = "A", bpm = 72),
        AppSong(slug = "ven-a-reinar", title = "Ven a reinar", author = "Coro Abierto", key = "D", songKey = "D", bpm = 128, medley = "A"),
        AppSong(slug = "fuego-nuevo", title = "Fuego nuevo", author = "Coro Abierto", key = "D", songKey = "E", bpm = 128, medley = "A"),
        AppSong(title = "Mi refugio", author = "Casa de Luz", key = "Bb", songKey = "Bb", bpm = 68),
    )

    val next = AppService(
        id = "sun-1",
        kind = ServiceKind.Sunday,
        date = "2026-12-13",
        time = "11:00",
        title = "Domingo",
        seated = true,
        mySeats = listOf("BGV"),
        sections = listOf(voces(mine = true), banda, cabina),
        songs = songs,
        pastorMessage = "Esta semana cerramos la serie de Adviento. Gracias por servir con alegría.",
        teamNotes = "Ensayo el sábado a las 17:00. Lleguen 15 minutos antes para la prueba de sonido.",
    )

    val later = listOf(
        AppService(
            id = "sat-1", kind = ServiceKind.Saturday, date = "2026-12-19", time = "19:00", title = "Sábado",
            sections = listOf(voces(mine = false), banda), songs = songs.take(3),
        ),
        AppService(
            id = "sp-1", kind = ServiceKind.Special, date = "2026-12-24", time = "20:00", title = "Nochebuena",
            worshipNight = true, seated = true, mySeats = listOf("BGV"), sections = listOf(voces(mine = true)),
        ),
        AppService(
            id = "sun-2", kind = ServiceKind.Sunday, date = "2027-01-03", time = "11:00", title = "Domingo",
            sections = listOf(voces(mine = false), banda, cabina),
        ),
    )

    val services = listOf(next) + later

    /** Anel also serves in Kids and Jóvenes, so the Calendario shows all three. */
    val everywhere = me.copy(ministries = listOf("worship", "kids", "jovenes"))

    private val kids = listOf(
        KidsMemberSunday(
            date = "2026-12-20",
            mine = listOf("RG Medianos"),
            seats = listOf(
                KidsMemberSeat("rg-medianos", "RG Medianos", "Anel Torres y Lorena", mine = true),
                KidsMemberSeat("rg-grandes", "RG Grandes", "Pablo y Elena"),
            ),
        ),
        KidsMemberSunday(date = "2027-01-03", seats = listOf(KidsMemberSeat("rg-medianos", "RG Medianos"))),
    )

    private val meetings = listOf(
        JovenesMeeting(
            token = "j-1", date = "2026-12-18", time = "19:30", arrival = "19:00", place = "Salón B",
            heading = "Festejo de fin de año", published = true,
            seats = listOf(JovenesSeat("encargado", "Encargado", "Anel Torres", mine = true), JovenesSeat("oracion", "Oración", "Leo Ruiz")),
            mine = listOf("Encargado"),
        ),
    )

    val window = CalendarWindow(month = "2026-12", today = TODAY, services = services, kids = kids, jovenes = meetings)

    val availability = MyAvailabilityRead(
        readAt = "2026-12-12T18:00:00Z",
        today = TODAY,
        until = "2027-12-12",
        days = listOf(
            MyAvailabilityDay("2026-12-26", "Viaje con mi familia"),
            MyAvailabilityDay("2026-12-27", "Viaje con mi familia"),
            MyAvailabilityDay("2026-12-28", "Viaje con mi familia"),
            MyAvailabilityDay("2027-01-10"),
        ),
        services = listOf(
            MyAvailabilityServiceDay("2026-12-13", listOf("sun")),
            MyAvailabilityServiceDay("2026-12-18", listOf("jovenes")),
            MyAvailabilityServiceDay("2026-12-19", listOf("sat")),
            MyAvailabilityServiceDay("2026-12-20", listOf("sun")),
            MyAvailabilityServiceDay("2026-12-24", listOf("special")),
            MyAvailabilityServiceDay("2026-12-27", listOf("sun")),
            MyAvailabilityServiceDay("2027-01-03", listOf("sun")),
        ),
        rehearsal = true,
        upcoming = 4,
    )

    // The Biblioteca: made-up songs, two of them added this month for the shelf.
    private fun song(title: String, artist: String, key: String?, bpm: Int?, tags: List<String> = emptyList(), added: String? = null, original: String? = null) =
        LibrarySong(
            id = title, slug = title.lowercase().replace(' ', '-'), title = title, original = original, artist = artist,
            key = key, bpm = bpm, tags = tags.map { SongTag(it, it.replaceFirstChar(Char::uppercase)) }, addedAt = added, artists = listOf(artist),
        )

    val library = listOf(
        song("Gracia sin fin", "Equipo Oasis", "A", 72, listOf("down-beat", "gracia"), "2026-12-08T10:00:00Z"),
        song("Ven a reinar", "Coro Abierto", "D", 128, listOf("up-beat", "gozo"), "2026-12-01T10:00:00Z"),
        song("Fuego nuevo", "Coro Abierto", "E", 128, listOf("up-beat", "espíritu")),
        song("Aleluya al Rey", "Voces de Sion", "G", 96, listOf("up-beat", "gozo"), "2026-11-20T10:00:00Z"),
        song("Abre mis ojos", "Equipo Oasis", "C", 68, listOf("down-beat", "fe")),
        song("Bendito eres", "Río Claro", "Bb", 80, listOf("down-beat", "gracia"), original = "Blessed Be"),
        song("Cielo abierto", "Río Claro", "F", 74, listOf("transition", "fe")),
        song("Cordero santo", "Voces de Sion", "Eb", 70, listOf("down-beat", "gracia")),
        song("Eres fiel", "Equipo Oasis", "G", 132, listOf("up-beat", "fe")),
        song("Hosanna en lo alto", "Coro Abierto", "A", 140, listOf("up-beat", "gozo")),
        song("Santo es el Señor", "Voces de Sion", "D", 64, listOf("down-beat", "gracia")),
        song("10,000 razones", "Río Claro", "G", 73, listOf("down-beat", "gratitud"), original = "10,000 Reasons"),
    )

    val chart = SongDetail(
        song = library[0],
        lyrics = null,
        charts = listOf(
            SongChart(
                key = "A",
                content = "# Verso 1\n[A]Tu gracia me en[E/G#]contró\ncuando [F#m]nadie más me [D]vio\n\n# Coro\n[A]Gracia sin [E]fin, [F#m]gracia sin [D]fin\nque me le[A]vanta y me hace [E]vivir",
                chordPro = true,
            ),
            SongChart(key = "G", content = "[G]Tu gracia", chordPro = true),
        ),
        links = listOf(
            SongLink("video", "Video original", "https://www.youtube.com/watch?v=sample"),
            SongLink("tutorial", "Tutorial de guitarra", "https://youtu.be/sample"),
        ),
    )

    /** «Gracia sin fin» as [next] plays it: written in A only, and with its last plays. */
    val played = chart.copy(
        charts = chart.charts.take(1),
        history = listOf(
            SongPlay("2026-11-29", key = "G", leaders = listOf("Daniela", "Marcos"), songs = next.songs),
            SongPlay("2026-11-07", key = "A", leaders = listOf("Susana"), songs = next.songs.take(2)),
            SongPlay("2026-10-18", key = "Bb", songs = next.songs),
            // Nothing stored but the day and who led: the card says it and does not open.
            SongPlay("2026-09-06", leaders = listOf("Marcos")),
        ),
    )

    val lyrics = SongDetail(
        song = library[4],
        // Invented words: a chorus that comes back, so the menu tells one from the other.
        lyrics = "# Verso\nGuardas la **luz** en mi ventana\ncuando la noche no se va\n\n# Coro\nTú eres mi faro *encendido*\nsobre las olas del mar\n\n" +
            "# Verso 2\nCuentas mis pasos en la arena\nlos que olvidé, los que vendrán\n\n# Coro\nTú eres mi faro *encendido*\nsobre las olas del mar",
        charts = emptyList(),
        links = listOf(SongLink("audio", "Escuchar en Spotify", "https://open.spotify.com/track/sample")),
    )

    /** A made-up waveform: a song that builds to its chorus and settles. */
    private fun bars(seed: Int): List<Int> = (0 until 64).map { i ->
        val swell = 30 + (40 * kotlin.math.sin(i / 64.0 * Math.PI)).toInt()
        (swell + ((i * 37 + seed * 11) % 23) - 8).coerceIn(6, 100)
    }

    private fun mix(key: String, label: String, family: String, familyLabel: String, tone: String, seed: Int) =
        SongMix(key = key, label = label, family = family, familyLabel = familyLabel, tone = tone, bars = bars(seed))

    /** «Gracia sin fin» with rehearsal mixes in A and G; the person plays bass. */
    val mixed = chart.copy(
        mixes = listOf(
            mix("full-a", "Banda completa", "full", "Banda completa", "A", 1),
            mix("bass-a", "Bajo", "bass", "Bajo", "A", 2),
            mix("keys-a", "Teclado", "keys", "Teclados", "A", 3),
            mix("pad-a", "Pad", "keys", "Teclados", "A", 4),
            mix("eg-a", "Guitarra eléctrica", "guitar", "Guitarras", "A", 5),
            mix("ag-a", "Guitarra acústica", "guitar", "Guitarras", "A", 6),
            mix("drums-a", "Batería", "drums", "Batería", "A", 7),
            mix("click-a", "Click y guía", "other", "Otros", "A", 8),
            mix("full-g", "Banda completa", "full", "Banda completa", "G", 9),
            mix("bass-g", "Bajo", "bass", "Bajo", "G", 10),
        ),
        preferredFamily = "bass",
    )

    /** The bass mix of [mixed], 42 seconds into its 4:10. */
    fun mixState(status: MixPlayer.Status = MixPlayer.Status.Playing) = MixPlayer.State(
        track = MixPlayer.Track(
            slug = mixed.song.slug,
            mixKey = "bass-a",
            title = mixed.song.title,
            label = "Bajo",
            artist = mixed.song.artist,
            cover = null,
            bars = mixed.mixes[1].bars,
        ),
        status = status,
        elapsed = 42.0,
        duration = 250.0,
    )

    // Part 3: «Avisos». Times are counted back from NOW (12:00 in Mexico City).
    val notices = listOf(
        MemberNotice("n1", AppMinistry.Worship, "setlist", "Setlist de la semana", "Ya están las canciones de este servicio.", "/?service=s1", "2026-12-12T17:48:00.000Z", unread = true),
        MemberNotice("n2", AppMinistry.Worship, "assignments", "Nueva asignación", "Te asignaron a Coro el domingo 13 de diciembre.", "/?service=s1", "2026-12-12T15:30:00.000Z", unread = true),
        MemberNotice("n3", AppMinistry.Jovenes, "reminders", "Reunión de Jóvenes", "El viernes a las 19:00 en el salón principal. Trae a un amigo y algo para compartir en la cena de fin de año.", null, "2026-12-11T01:00:00.000Z", unread = true),
        MemberNotice("n4", AppMinistry.Worship, "reminders", "Mañana sirves", "Coro, domingo 7 de diciembre.", "/?service=s0", "2026-12-06T01:00:00.000Z", unread = false),
        MemberNotice("n5", AppMinistry.Kids, "assignments", "Domingo de Kids", "Te toca con los de 6 a 8 años.", null, "2026-11-20T16:00:00.000Z", unread = false),
    )

    fun noticesState(loaded: Boolean = true, items: List<MemberNotice> = notices, line: String? = null) = NoticesState(
        items = items,
        loaded = loaded,
        line = line,
        unread = NoticeUnread(mapOf(AppMinistry.Worship to 2, AppMinistry.Jovenes to 1)),
    )
}
