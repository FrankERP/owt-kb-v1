package com.owtbackstage.core

import kotlinx.serialization.Serializable
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// «Quién ya lo vio» on a service's page, for admins (MA1; the iPhone's API/ServiceSeen.swift). The read is
// `GET /api/app/v1/admin/service-views/<roleId>`: the people in the service's five seats, each with the last time they
// opened it, keyed by a digest (no member id crosses). Any refusal or failure hides the section quietly: a failed read
// must never read as «nobody has seen it».

@Serializable
data class ServiceSeenPerson(
    val key: String,
    val name: String,
    /** «Lead · FOH: Console», built on the server. */
    val seat: String = "",
    /** The last time they opened the service, or null. */
    val seenAt: String? = null,
) {
    val id: String get() = key

    val seen: Boolean get() = AdminProposal.instant(seenAt) != null
}

@Serializable
data class ServiceSeenRead(val people: List<ServiceSeenPerson>) {
    val seenCount: Int get() = people.count { it.seen }
}

sealed interface ServiceSeenLoad {
    data class Loaded(val read: ServiceSeenRead) : ServiceSeenLoad
    /** 403, 404, 503, offline, or an answer the app cannot read: the section does not show. */
    data object Hidden : ServiceSeenLoad

    companion object {
        fun from(status: Int, body: ByteArray): ServiceSeenLoad {
            if (status !in 200..299) return Hidden
            val read = runCatching { BackstageJson.decodeFromString(ServiceSeenRead.serializer(), body.decodeToString()) }.getOrNull()
            return read?.let { Loaded(it) } ?: Hidden
        }
    }
}

/** The words, the same as the web's and the iPhone's. */
object ServiceSeenCopy {
    const val TITLE = "Quién ya lo vio"
    const val NOT_YET = "Aún no lo abre"

    private val CDMX: ZoneId = ZoneId.of("America/Mexico_City")
    private val FORMAT: DateTimeFormatter = DateTimeFormatter.ofPattern("d MMM 'a las' H:mm", Locale.forLanguageTag("es-MX"))

    /** «Lo vieron 2 de 5». */
    fun count(read: ServiceSeenRead): String = "Lo vieron ${read.seenCount} de ${read.people.size}"

    /** «Lo abrió el 12 dic a las 4:00», in Mexico City; «Aún no lo abre» with no (readable) instant. */
    fun mark(person: ServiceSeenPerson): String {
        val instant = AdminProposal.instant(person.seenAt) ?: return NOT_YET
        return "Lo abrió el ${FORMAT.format(instant.atZone(CDMX)).replace(".", "")}"
    }
}

/** «Quién ya lo vio» for one service page: read once, shown only when it loaded with someone in it. */
class ServiceSeenStore(private val roleId: String, private val read: suspend (String) -> ServiceSeenLoad) {
    private val _state = kotlinx.coroutines.flow.MutableStateFlow<ServiceSeenLoad?>(null)
    val state: kotlinx.coroutines.flow.StateFlow<ServiceSeenLoad?> = _state

    /** The section shows: a read landed and lists people. */
    val shown: ServiceSeenRead? get() = (_state.value as? ServiceSeenLoad.Loaded)?.read?.takeIf { it.people.isNotEmpty() }

    /** Call it only for an admin ([Me.reviewsProposals]); anything thrown hides the section. */
    suspend fun load() {
        _state.value = try {
            read(roleId)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            ServiceSeenLoad.Hidden
        }
    }
}
