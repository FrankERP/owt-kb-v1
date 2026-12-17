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
import com.owtbackstage.core.SongLink
import com.owtbackstage.core.SongTag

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
            if (mine) AppPerson("Anel Torres", "BGV", mine = true) else AppPerson("Lilí", "BGV"),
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
                KidsMemberSeat("rg-medianos", "RG Medianos", "Anel Torres y Lilí", mine = true),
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

    val lyrics = SongDetail(
        song = library[4],
        lyrics = "# Verso\nAbre mis ojos, quiero **verte**\nquiero tocarte, quiero *oír* tu voz\n\n# Coro\nSanto, santo, santo",
        charts = emptyList(),
        links = listOf(SongLink("audio", "Escuchar en Spotify", "https://open.spotify.com/track/sample")),
    )
}
