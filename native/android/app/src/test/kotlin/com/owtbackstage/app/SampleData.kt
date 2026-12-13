package com.owtbackstage.app

import com.owtbackstage.core.AppPerson
import com.owtbackstage.core.AppSection
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppSong
import com.owtbackstage.core.Me
import com.owtbackstage.core.ServiceKind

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
        AppSong(title = "Gracia sin fin", author = "Equipo Oasis", key = "G", songKey = "A", bpm = 72),
        AppSong(title = "Ven a reinar", author = "Coro Abierto", key = "D", songKey = "D", bpm = 128, medley = "A"),
        AppSong(title = "Fuego nuevo", author = "Coro Abierto", key = "D", songKey = "E", bpm = 128, medley = "A"),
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
}
