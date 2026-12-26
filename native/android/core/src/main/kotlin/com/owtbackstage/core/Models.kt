package com.owtbackstage.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder

/** The app's JSON: unknown fields are ignored so a newer server never breaks an older build. */
val BackstageJson: Json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    coerceInputValues = true
}

/**
 * The signed-in person (`GET /api/app/v1/me`). `role` and `ministries` only decide which tabs the
 * app shows; the server still judges every call on the person's LIVE access.
 */
@Serializable
data class Me(
    val id: String,
    val name: String? = null,
    val alias: String? = null,
    val photoUrl: String? = null,
    val role: String,
    val ministries: List<String>,
    /** The ministries this account manages. Defaults to none, so an older server's answer still decodes. */
    val managesMinistries: List<String> = emptyList(),
) {
    val displayName: String
        get() = listOf(alias, name).mapNotNull { it?.trim() }.firstOrNull { it.isNotEmpty() } ?: "Bienvenido"

    val roleLabel: String
        get() = when (role) {
            "super-admin" -> "Super admin"
            "admin" -> "Administrador"
            "content-editor" -> "Editor"
            else -> "Miembro"
        }

    /** An admin or super-admin: the web's rule for «Propuestas». Only hides the tab. */
    val reviewsProposals: Boolean get() = role == "admin" || role == "super-admin"

    /**
     * Super-admin, admin or content-editor: the web's rule for editing songs (N-S1 D1; the iPhone's SongEdit.swift
     * `managesSongs`). Only shows the buttons; the server decides every call on live access.
     */
    val managesSongs: Boolean get() = role == "super-admin" || role == "admin" || role == "content-editor"

    /** Admin or super-admin: «Resumen del año»'s Admin row (the iPhone's AdminViews.swift). Only hides the row. */
    val seesYearSummary: Boolean get() = role == "admin" || role == "super-admin"

    /** The super-admin alone: «Personas»'s Admin row (N-PE1). Only hides the row. */
    val managesPeople: Boolean get() = role == "super-admin"

    val ministryLabels: List<String>
        get() = ministries.map {
            when (it) {
                "worship" -> "Alabanza"
                "kids" -> "Oasis Kids"
                "jovenes" -> "Jóvenes"
                else -> it
            }
        }
}

/**
 * `GET /api/app/v1/services`: the worship services from today (CDMX) through the next 95 days.
 * `today` is the SERVER's CDMX date, so «Hoy» and «Mañana» agree with the web whatever time zone
 * the phone is in.
 */
@Serializable
data class ServicesResponse(
    val today: String,
    // Lossy (Fable review 2026-12-23): one service the phone cannot read drops that row, not the whole list.
    @Serializable(with = LossyServices::class) val services: List<AppService>,
)

/**
 * A list that drops the rows it cannot decode instead of failing as a whole (Fable review 2026-12-23): a newer
 * server can add a shape this build does not know, and one bad row must not empty Inicio or the Biblioteca.
 * The answer must still be a list: anything else is a decoding error, as before.
 */
open class LossyListSerializer<T : Any>(private val element: KSerializer<T>) : KSerializer<List<T>> {
    private val strict = ListSerializer(element)
    override val descriptor: SerialDescriptor = strict.descriptor

    override fun serialize(encoder: Encoder, value: List<T>) = strict.serialize(encoder, value)

    override fun deserialize(decoder: Decoder): List<T> {
        val json = decoder as? JsonDecoder ?: return strict.deserialize(decoder)
        val array = json.decodeJsonElement() as? JsonArray ?: throw SerializationException("expected a list")
        return array.mapNotNull { row ->
            // SerializationException (a missing field, a wrong type) and NumberFormatException are both
            // IllegalArgumentExceptions; IllegalStateException covers a decoder that gives up mid-row.
            try {
                json.json.decodeFromJsonElement(element, row)
            } catch (e: IllegalArgumentException) {
                null
            } catch (e: IllegalStateException) {
                null
            }
        }
    }
}

object LossyServices : LossyListSerializer<AppService>(AppService.serializer())

@Serializable
enum class ServiceKind {
    @SerialName("sunday") Sunday,
    @SerialName("saturday") Saturday,
    @SerialName("special") Special,

    /**
     * A kind this build does not know yet (Fable review 2026-12-23): drawn like [Special]. [AppService.kind]
     * defaults to it, and BackstageJson's `coerceInputValues` turns an unknown wire value into that default, so
     * one new kind never fails the `/services` read.
     */
    @SerialName("unknown") Unknown,
}

@Serializable
data class AppService(
    val id: String,
    val kind: ServiceKind = ServiceKind.Unknown,
    /** `YYYY-MM-DD`, a calendar day: never turned into an instant. */
    val date: String,
    /** `HH:mm`, display and order only. */
    val time: String? = null,
    val title: String,
    val worshipNight: Boolean = false,
    /** The caller holds a seat here (decided on the server by member id), even one with no name. */
    val seated: Boolean = false,
    /** The caller's named seats («Keys», «BGV», «FOH: Console»…). */
    val mySeats: List<String> = emptyList(),
    val sections: List<AppSection> = emptyList(),
    val songs: List<AppSong> = emptyList(),
    val teamNotes: String? = null,
    val pastorMessage: String? = null,
    val canPropose: Boolean? = null,
    val proposalStatus: String? = null,
) {
    val isMine: Boolean get() = seated

    /** The caller leads this service and may propose its setlist (W1): the server's `canPropose`, absent = no. */
    val mayPropose: Boolean get() = canPropose == true

    /** The shared proposal's status where [mayPropose]; null = none yet, or a status this build does not know. */
    val proposal: ProposalStatus? get() = ProposalStatus.from(proposalStatus)

    /** Who leads, for the folded card's «Lead Jaime y Luli». */
    val leads: List<AppPerson> get() = sections.firstOrNull { it.id == "voces" }?.people?.filter { it.seat == "Lead" }.orEmpty()

    /**
     * The team sections that start open (the web's `defaultOpenSections`): the ones where the caller serves, and any that
     * seats one person twice, so the double booking is never folded away. An admin ([all]) starts with every one.
     */
    fun openSections(all: Boolean): Set<String> = sections.filter { section ->
        all || section.people.any { it.mine } || uniqueFaces(section.people).size < section.people.size
    }.map { it.id }.toSet()

    /** Everyone on the service, in section order, for the face stack. */
    val people: List<AppPerson> get() = sections.flatMap { it.people }

    /** «Domingo · 11:00». */
    val headline: String get() = listOfNotNull(title, time).joinToString(" · ")
}

@Serializable
data class AppSection(val id: String, val label: String, val people: List<AppPerson> = emptyList())

@Serializable
data class AppPerson(
    val name: String,
    val seat: String,
    val photo: String? = null,
    val mine: Boolean = false,
) {
    /** The web's `initialsOf`: the first two letters of the name. */
    val initials: String get() = name.trim().take(2).uppercase().ifEmpty { "?" }
}

@Serializable
data class AppSong(
    val id: String? = null,
    val slug: String? = null,
    val title: String,
    val author: String? = null,
    /** The key the team plays it in this service. */
    val key: String? = null,
    /** The song's original key. */
    val songKey: String? = null,
    val bpm: Int? = null,
    val timeSig: String? = null,
    val cover: String? = null,
    val coverLarge: String? = null,
    val medley: String? = null,
    /** On a Noche de alabanza, who leads this song. */
    val leads: List<String> = emptyList(),
)

/** A run of the setlist: one song, or the songs of one medley played back to back. */
data class SongRun(val id: Int, val medley: String?, val songs: List<Pair<Int, AppSong>>) {
    companion object {
        fun runs(songs: List<AppSong>): List<SongRun> {
            val runs = mutableListOf<SongRun>()
            songs.forEachIndexed { index, song ->
                val entry = (index + 1) to song
                val last = runs.lastOrNull()
                if (song.medley != null && last != null && last.medley == song.medley) {
                    runs[runs.size - 1] = last.copy(songs = last.songs + entry)
                } else {
                    runs.add(SongRun(index, song.medley, listOf(entry)))
                }
            }
            return runs
        }
    }
}

/** Faces for a stack: one per person, by lowercase name, in order. */
fun uniqueFaces(people: List<AppPerson>): List<AppPerson> {
    val seen = HashSet<String>()
    return people.filter { seen.add(it.name.trim().lowercase()) }
}
