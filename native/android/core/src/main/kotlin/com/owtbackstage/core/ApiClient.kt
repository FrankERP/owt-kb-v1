package com.owtbackstage.core

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.serializer
import java.io.IOException

sealed class ApiException(message: String, cause: Throwable? = null) : Exception(message, cause) {
    class Session(val error: SessionError) : ApiException(error.toString())
    /** `403`: the person lacks the level this endpoint needs. */
    class Forbidden : ApiException("forbidden")
    /** `404`: nothing at that address. */
    class NotFound : ApiException("not found")
    class Decoding(cause: Throwable? = null) : ApiException("decoding", cause)
    /**
     * A write was handed to the network and no answer came back: it may have landed. Only [ApiClient.send]
     * with `lostMayHaveLanded` throws it; a token call that failed first sent nothing (a [Session] error).
     */
    class AnswerLost : ApiException("answer lost")
}

/**
 * «Actualiza Backstage» (Fable review 2026-12-23): when this build is below the server's minimum, every
 * session-gated door answers `426 upgrade_required`. The phone keeps its session (nothing is signed out or
 * cleared) and shows one full screen until a newer APK is installed.
 */
object AppUpgrade {
    const val STATUS = 426
    const val TITLE = "Actualiza Backstage"
    const val MESSAGE = "Hay una versión nueva de Backstage. Actualízala para seguir usándola."

    /**
     * The APK is not in a store: the web's /android page hands it out (README «Distribution», ADR-0105). The screen says
     * so and its button ([DOWNLOAD]) opens that page; the new APK installs over this one and keeps the session.
     */
    const val HOW = "Se instala encima de esta y no pierdes nada."
    const val DOWNLOAD = "Descargar la versión nueva"

    /**
     * Only the server's own `code: upgrade_required` counts (as on iOS): a 426 from a proxy or a captive portal
     * must not tell anyone to update.
     */
    fun isUpgrade(body: ByteArray): Boolean =
        runCatching { (BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject)?.text("code") }
            .getOrNull() == "upgrade_required"

    /** The server's own words (`error`), else [MESSAGE]. */
    fun message(body: ByteArray): String =
        runCatching { (BackstageJson.parseToJsonElement(body.decodeToString()) as? JsonObject)?.text("error") }
            .getOrNull()?.takeIf { it.isNotBlank() } ?: MESSAGE
}

/** Calls `/api/app/v1/...` with the bearer token: one refresh on `401 invalid_token`, then sign-in. */
class ApiClient(
    private val config: AppConfig,
    private val authority: SessionAuthority,
    private val transport: HttpTransport,
    /**
     * This build's number (the APK's versionCode), sent as `X-App-Build` on every call so the server can tell an
     * old build to update (Fable review 2026-12-23). Null (tests) sends no header: the server never refuses that.
     */
    private val appBuild: String? = null,
) {
    private val upgrade = MutableStateFlow<String?>(null)

    /**
     * The server's «actualiza» line once any call answered `426`, else null. It stays for the life of the process:
     * only a newer install clears it. Watched by the screens, so every caller's own handling of the failed call
     * (most read it as «no se pudo») never matters.
     */
    val upgradeRequired: StateFlow<String?> = upgrade.asStateFlow()

    /** The headers every call carries. */
    private fun headers(bearer: String): MutableMap<String, String> = mutableMapOf(
        "Authorization" to "Bearer $bearer",
        "Accept" to "application/json",
    ).also { map -> appBuild?.let { map[APP_BUILD_HEADER] = it } }

    /** A `426` from any door raises «Actualiza Backstage». Never a sign-out: the session stays as it is. */
    private fun noteUpgrade(response: HttpResponse) {
        if (response.status == AppUpgrade.STATUS && AppUpgrade.isUpgrade(response.body)) {
            upgrade.value = AppUpgrade.message(response.body)
        }
    }

    suspend fun me(): Me = get("/api/app/v1/me")

    suspend fun services(): ServicesResponse = get("/api/app/v1/services")

    /** The launch's reads, with the exact bytes, so the phone can keep them for a launch with no signal. */
    suspend fun meForLaunch(): Pair<Me, ByteArray> = getKeepingBytes(serializer(), "/api/app/v1/me", LAUNCH_TIMEOUT_MILLIS)

    suspend fun servicesForLaunch(): Pair<ServicesResponse, ByteArray> =
        getKeepingBytes(serializer(), "/api/app/v1/services", LAUNCH_TIMEOUT_MILLIS)

    suspend inline fun <reified T> get(path: String): T = getKeepingBytes(serializer<T>(), path).first

    /** `get`, answering the decoded value and the exact bytes it came from. */
    suspend fun <T> getKeepingBytes(deserializer: KSerializer<T>, path: String, timeoutMillis: Long? = null): Pair<T, ByteArray> {
        var token = sessionCall { authority.accessToken() }
        repeat(2) { attempt ->
            val response = try {
                transport.send(
                    HttpRequest(
                        url = config.url(path),
                        headers = headers(token),
                        timeoutMillis = timeoutMillis,
                    ),
                )
            } catch (e: IOException) {
                throw ApiException.Session(SessionError.Network)
            }
            noteUpgrade(response)
            when (response.status) {
                in 200..299 -> return try {
                    BackstageJson.decodeFromString(deserializer, response.body.decodeToString()) to response.body
                } catch (e: SerializationException) {
                    throw ApiException.Decoding(e)
                } catch (e: IllegalArgumentException) {
                    throw ApiException.Decoding(e)
                }
                401 -> {
                    if (ApiUnauthorized.classify(response.body) == ApiUnauthorized.AccountDisabled) {
                        authority.end()
                        throw ApiException.Session(SessionError.AccountDisabled)
                    }
                    if (attempt != 0) {
                        authority.end()
                        throw ApiException.Session(SessionError.SignedOut)
                    }
                    val rejected = token
                    token = sessionCall { authority.accessTokenReplacing(rejected) }
                }
                403 -> throw ApiException.Forbidden()
                404 -> throw ApiException.NotFound()
                503 -> throw ApiException.Session(SessionError.Unavailable)
                else -> throw ApiException.Session(SessionError.Server(response.status))
            }
        }
        throw ApiException.Session(SessionError.SignedOut)
    }

    /** The Biblioteca: the whole catalogue (403 = not in Alabanza). */
    suspend fun songs(): SongsResponse = get("/api/app/v1/songs")

    /** One song's page; the slug is one path segment, escaped, never spliced (404 = gone). */
    suspend fun song(slug: String): SongDetail = songKeepingBytes(slug).first

    /** [song], with the exact bytes, so the phone can keep them for a page with no signal ([KeptSongs]). */
    suspend fun songKeepingBytes(slug: String): Pair<SongDetail, ByteArray> {
        val (wire, bytes) = getKeepingBytes(SongResponseWire.serializer(), "/api/app/v1/songs/${segment(slug)}")
        return wire.song.detail() to bytes
    }

    /** Where one rehearsal mix's audio lives, asked for every time it plays. */
    suspend fun mixAudio(slug: String, key: String): MixAudioResponse =
        get("/api/app/v1/songs/${segment(slug)}/mixes/${segment(key)}")

    /** «Ensayar el setlist»: a service's mixes in order and its YouTube lists (404 = no longer published on that day). */
    suspend fun rehearsal(serviceId: String, date: String): Rehearsal =
        get<RehearsalResponse>("/api/app/v1/services/${segment(serviceId)}/rehearsal?date=${segment(date)}").rehearsal

    // Calendario (N-C1) and «Mi disponibilidad» (M-D1): doors whose every status means something, so they
    // answer the raw response and the caller reads the status.

    /** One window of three months from [month] (`YYYY-MM`): the services door's `?month=`. */
    suspend fun servicesForMonth(month: String): ServicesResponse = get("/api/app/v1/services?month=${segment(month)}")

    /** The Kids Sundays a member sees, from [month]: 403/404 = not in Kids. */
    suspend fun kidsForMonth(month: String): CalendarRead<KidsMemberBody> {
        val response = send("/api/app/v1/kids?month=${segment(month)}", timeoutMillis = 60_000)
        return CalendarRead.from(response.status, response.body, KidsMemberBody.serializer())
    }

    /** The Jóvenes meetings from [month]: 403/404 = not in Jóvenes, or the door is not open (its rollout). */
    suspend fun jovenesForMonth(month: String): CalendarRead<JovenesBody> {
        val response = send("/api/app/v1/jovenes?month=${segment(month)}", timeoutMillis = 60_000)
        return CalendarRead.from(response.status, response.body, JovenesBody.serializer())
    }

    /** Jóvenes' page: every meeting the reader may see, from 21 days back to a year ahead (403/404 = not theirs). */
    suspend fun jovenes(): CalendarRead<JovenesBody> = try {
        val response = send("/api/app/v1/jovenes", timeoutMillis = 60_000)
        CalendarRead.from(response.status, response.body, JovenesBody.serializer())
    } catch (e: ApiException.Session) {
        if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
        CalendarRead.Failed
    }

    /** Oasis Kids' page: the next published Sundays (403/404 = not theirs). */
    suspend fun kids(): CalendarRead<KidsMemberBody> = try {
        val response = send("/api/app/v1/kids", timeoutMillis = 60_000)
        CalendarRead.from(response.status, response.body, KidsMemberBody.serializer())
    } catch (e: ApiException.Session) {
        if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
        CalendarRead.Failed
    }

    /**
     * «Mi parte». `send` repeats only after a `401`, which the guard answers before the writer runs. A lost answer may
     * have landed: [JovenesPartSave.Unknown], never repeated.
     */
    suspend fun saveJovenesPart(token: String, part: String, body: ByteArray): JovenesPartSave {
        val response = try {
            send("/api/app/v1/jovenes/meetings/${segment(token)}/parts/${segment(part)}", method = "PATCH", body = body, timeoutMillis = 60_000, lostMayHaveLanded = true)
        } catch (e: ApiException.AnswerLost) {
            return JovenesPartSave.Unknown
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return JovenesPartSave.Unknown
        }
        return JovenesPartSave.from(response.status, response.body)
    }

    /** «Avisos»: the last 60 days, newest first, with the unread counts. */
    suspend fun notices(): NoticesList =
        NoticesStore.decodeList(getKeepingBytes(kotlinx.serialization.json.JsonElement.serializer(), NOTICES).first)

    /** The bell's count. */
    suspend fun noticesCount(): NoticeUnread =
        NoticeUnread.from((getKeepingBytes(kotlinx.serialization.json.JsonElement.serializer(), "$NOTICES/count").first as? kotlinx.serialization.json.JsonObject)?.get("unread"))

    /**
     * The new counts, or null when the mark did not land (any refusal, 503, a lost answer): the phone puts the dot
     * back. A repeat is harmless (the door is idempotent). A session that ended throws, as on every call.
     */
    suspend fun markNoticesRead(body: NoticesReadBody): NoticeUnread? {
        val response = try {
            send("$NOTICES/read", method = "POST", body = body.encoded(), timeoutMillis = 30_000)
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return null
        }
        if (response.status !in 200..299) return null
        val answer = runCatching { BackstageJson.parseToJsonElement(response.body.decodeToString()) }.getOrNull()
        return (answer as? kotlinx.serialization.json.JsonObject)?.get("unread")?.let { NoticeUnread.from(it) }
    }

    // Push (N-P1): this phone's FCM token under the signed-in member, and «Probar notificación».

    /** Tells the server this install's token, as an Android phone. True when it answered 2xx. */
    suspend fun registerPushDevice(token: String): Boolean = pushDevice("POST", token, PushDeviceBody.register(token), 30_000)

    /** Asks the server to forget this install's token, with the session that still works (5 s, result ignored). */
    suspend fun unregisterPushDevice(token: String) {
        pushDevice("DELETE", token, PushDeviceBody.forget(token), 5_000)
    }

    private suspend fun pushDevice(method: String, token: String, body: ByteArray, timeoutMillis: Long): Boolean {
        if (token.isEmpty()) return false
        val response = try {
            send(PUSH_DEVICE, method = method, body = body, timeoutMillis = timeoutMillis)
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return false
        }
        return response.status in 200..299
    }

    /** «Probar notificación»: one push to the caller's own devices. */
    suspend fun pushTest(): PushTestOutcome {
        val response = try {
            send("/api/app/v1/me/push-test", method = "POST", timeoutMillis = 30_000)
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return PushTestOutcome.Failed
        }
        return PushTestOutcome.from(response.status, response.body)
    }

    // «Tu perfil» (N-PF1): one read, and POST writes that answer a [ProfileWrite].

    /** Everything «Tu perfil» shows, from one read (no-store on the server). */
    suspend fun profileSettings(): ProfileSettings =
        ProfileSettings.from(getKeepingBytes(kotlinx.serialization.json.JsonElement.serializer(), "$ME/settings").first)
            ?: throw ApiException.Decoding()

    /** Alias and/or email. An email that differs needs a recent sign-in. */
    suspend fun saveProfile(alias: String?, email: String?): ProfileWrite<ProfileAnswer> {
        val body = buildMap { alias?.let { put("alias", JsonPrimitive(it)) }; email?.let { put("email", JsonPrimitive(it)) } }
        return profileWrite("/profile", JsonObject(body).toString().encodeToByteArray()) { element ->
            (element as? JsonObject)?.let { ProfileAnswer(it.text("alias"), it.text("email")) }
        }
    }

    /** One or more email switches; the answer is all of them as stored. */
    suspend fun saveEmailPrefs(changes: Map<String, Boolean>): ProfileWrite<Map<String, Boolean>> =
        profileWrite("/email-prefs", switches(changes)) { (it as? JsonObject)?.let(ProfileSettings::booleans) }

    /** One push switch, only the changed key; the answer is every switch as the server reads it. */
    suspend fun savePushPrefs(changes: Map<String, Boolean>): ProfileWrite<Map<String, Boolean>> =
        profileWrite("/push-prefs", switches(changes)) { (it as? JsonObject)?.let(ProfileSettings::booleans) }

    suspend fun saveTheme(theme: ThemePref): ProfileWrite<ThemePref> =
        profileWrite("/theme", JsonObject(mapOf("theme" to JsonPrimitive(theme.wire))).toString().encodeToByteArray()) { element ->
            (element as? JsonObject)?.text("themePref")?.let(ThemePref::from)
        }

    /** «Generar un enlace nuevo»: every calendar subscribed with the old link stops updating. */
    suspend fun rotateCalendarFeed(): ProfileWrite<CalendarFeed> = profileWrite("/calendar-feed", "{}".encodeToByteArray()) { CalendarFeed.from(it) }

    /** «Descargar mis servicios (.ics)»: the subscription's own events. Null when the answer is no calendar. */
    suspend fun calendarIcs(): ByteArray? {
        val response = send("$ME/calendar.ics")
        return response.body.takeIf { response.status in 200..299 && it.decodeToString().startsWith("BEGIN:VCALENDAR") }
    }

    /** «Cerrar sesión ahí» on another device. This phone's own session answers 400 `use_sign_out`. */
    suspend fun revokeDevice(id: String): ProfileWrite<Unit> = profileWrite("/app-sessions/${segment(id)}/revoke", "{}".encodeToByteArray()) { }

    /** Sets the first password (`current` null) or changes it. Always needs a recent sign-in. */
    suspend fun changePassword(current: String?, next: String): ProfileWrite<Unit> {
        val body = buildMap { put("next", JsonPrimitive(next)); current?.let { put("current", JsonPrimitive(it)) } }
        return profileWrite("/password", JsonObject(body).toString().encodeToByteArray()) { }
    }

    /** A square JPEG made on the phone, as the web's multipart field `photo`. */
    suspend fun uploadPhoto(jpeg: ByteArray): ProfileWrite<String> {
        val boundary = "Backstage-${java.util.UUID.randomUUID()}"
        val body = java.io.ByteArrayOutputStream().apply {
            write("--$boundary\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"foto.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".encodeToByteArray())
            write(jpeg)
            write("\r\n--$boundary--\r\n".encodeToByteArray())
        }.toByteArray()
        return profileWrite("/photo", body, contentType = "multipart/form-data; boundary=$boundary", timeoutMillis = 60_000) { element ->
            (element as? JsonObject)?.text("photoUrl")
        }
    }

    /**
     * «Eliminar mi cuenta»'s one POST. `send` repeats it only after a `401`, which the door's guard answers before the
     * body is read, so the repeat never deletes twice. 75 s: the door may take a while.
     */
    suspend fun deleteAccount(): AccountDeletion {
        val response = try {
            send("$ME/delete-account", method = "POST", body = """{"confirm":"delete-account"}""".encodeToByteArray(), timeoutMillis = 75_000, lostMayHaveLanded = true)
        } catch (e: ApiException.AnswerLost) {
            return AccountDeletion.Failed
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return AccountDeletion.Failed
        }
        return AccountDeletion.from(response.status, response.body)
    }

    /**
     * `GET /me` with a token that is NOT the session's: a re-entry's candidate. No refresh, no sign-out: any failure
     * is the caller's «no se completó».
     */
    suspend fun meWithToken(bearer: String): Me {
        val response = transport.send(
            HttpRequest(
                url = config.url(ME),
                headers = headers(bearer),
                timeoutMillis = 30_000,
            ),
        )
        noteUpgrade(response)
        if (response.status != 200) throw ApiException.Session(SessionError.Server(response.status))
        return try {
            BackstageJson.decodeFromString(Me.serializer(), response.body.decodeToString())
        } catch (e: Exception) {
            throw ApiException.Decoding(e)
        }
    }

    /** The day ping (`opened` null, body `{}`) or «abrió el servicio». A session that ended throws, as on every call. */
    suspend fun recordActivity(opened: String?): MemberActivityOutcome {
        val response = try {
            send("$ME/activity", method = "POST", body = MemberActivityBody.encoded(opened), timeoutMillis = 20_000)
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return MemberActivityOutcome.Failed
        }
        return MemberActivityOutcome.from(response.status)
    }

    // Admin (ADR-0091 A-W1, A-W2, A-W3, MA1). Each write goes once: `send` repeats only after a `401`, which the door's
    // guard answers before any writer runs. A lost answer is the outcome's «maybe»; a session that ended throws.

    /** The proposals an admin reviews: the queue, plus every other one still ahead (403 = not an admin). */
    suspend fun adminProposals(): AdminProposalsResponse = get(ADMIN_PROPOSALS)

    /** The approved proposals of one past month (`YYYY-MM`), for «Aprobadas»'s history. */
    suspend fun approvedHistory(month: String): AdminProposalsResponse = get("$ADMIN_PROPOSALS?month=${segment(month)}")

    /** One decision. Never retried by itself: the admin's own retry is what the server judges (a no-write replay). */
    suspend fun decideProposal(proposalId: String, body: ProposalDecisionBody): ProposalDecisionOutcome {
        val response = adminWrite("$ADMIN_PROPOSALS/${segment(proposalId)}", "PATCH", body.encoded()) ?: return ProposalDecisionOutcome.Failed
        return ProposalDecisionOutcome.from(response.status, response.body)
    }

    /** One admin message into a proposal's thread. A lost answer is `Failed`: it may have landed. */
    suspend fun postAdminProposalMessage(proposalId: String, body: String): ProposalMessageOutcome {
        val response = adminWrite("/api/app/v1/admin/proposal-messages/${segment(proposalId)}", "POST", ProposalMessageBody.encoded(body))
            ?: return ProposalMessageOutcome.Failed
        return ProposalMessageOutcome.from(response.status, response.body)
    }

    /** The upcoming services that are still drafts, for «Servicios sin publicar». */
    suspend fun draftServices(): DraftServicesResponse = get("/api/app/v1/admin/draft-services")

    /** «Roles del mes»: one month's services with everyone who serves, unpublished ones included. */
    suspend fun monthRoles(month: String): MonthRolesResponse = get("/api/app/v1/admin/month-roles?month=${segment(month)}")

    /** One service's header, team, verdict and revision, from one server snapshot (404 = gone). */
    suspend fun publication(roleId: String): Publication = get(publicationPath(roleId))

    /** Publishes a draft against the revision its confirmation showed. A lost answer is `Unknown`: only a read decides. */
    suspend fun publish(roleId: String, body: PublishBody): PublicationWriteOutcome {
        val response = adminWrite(publicationPath(roleId) + "/publish", "POST", body.encoded()) ?: return PublicationWriteOutcome.Unknown
        return PublicationWriteOutcome.from(response.status, response.body)
    }

    /** Hides a published service. Notifies nobody; never retried by itself either. */
    suspend fun unpublish(roleId: String, body: UnpublishBody): PublicationWriteOutcome {
        val response = adminWrite(publicationPath(roleId) + "/unpublish", "POST", body.encoded()) ?: return PublicationWriteOutcome.Unknown
        return PublicationWriteOutcome.from(response.status, response.body)
    }

    /** One service's pastor's message, team note and conversation with its leads (404 = gone). */
    suspend fun serviceMessages(roleId: String): ServiceMessages = get(serviceThreadPath(roleId))

    /** One admin message into the service's thread. No idempotency on the server: a lost answer is `Failed`. */
    suspend fun postServiceMessage(roleId: String, body: String): ServiceWriteOutcome<ServiceThreadAnswer> =
        serviceWrite(serviceThreadPath(roleId) + "/messages", "POST", ProposalMessageBody.encoded(body), ServiceThreadAnswer.serializer())

    /** Edits one of the caller's own messages. A resend sets the same text again and notifies nobody. */
    suspend fun editServiceMessage(roleId: String, key: String, body: String): ServiceWriteOutcome<ServiceThreadAnswer> =
        serviceWrite(serviceThreadPath(roleId) + "/messages/${segment(key)}", "PATCH", ProposalMessageBody.encoded(body), ServiceThreadAnswer.serializer())

    /** Deletes one of the caller's own messages. A resend of one that landed answers `404`. */
    suspend fun deleteServiceMessage(roleId: String, key: String): ServiceWriteOutcome<ServiceThreadAnswer> =
        serviceWrite(serviceThreadPath(roleId) + "/messages/${segment(key)}", "DELETE", null, ServiceThreadAnswer.serializer())

    /** Sets (or, with `""`, clears) the pastor's message against the stamp the edit started from. */
    suspend fun setPastorMessage(roleId: String, body: PastorMessageBody): ServiceWriteOutcome<PastorAnswer> =
        serviceWrite(serviceThreadPath(roleId) + "/pastor-message", "PUT", body.encoded(), PastorAnswer.serializer())

    /** Saves the team note against the setlist revision it was started on. Notifies nobody. */
    suspend fun saveTeamNotes(roleId: String, body: TeamNotesBody): ServiceWriteOutcome<TeamNotesAnswer> =
        serviceWrite(serviceThreadPath(roleId) + "/team-notes", "PUT", body.encoded(), TeamNotesAnswer.serializer())

    /** «Quién ya lo vio». A lost answer or any refusal is `Hidden`; a session that ended throws, as on every call. */
    suspend fun serviceViews(roleId: String): ServiceSeenLoad {
        val response = try {
            send("/api/app/v1/admin/service-views/${segment(roleId)}", timeoutMillis = 30_000)
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return ServiceSeenLoad.Hidden
        }
        return ServiceSeenLoad.from(response.status, response.body)
    }

    // «Editar equipo» (A-W4): a check writes nothing (a lost answer is `Failed`); a save is never retried by itself (a
    // lost answer is `Unknown`, and only the SAME body again settles it). The writer may take up to 45 s: 75 s.

    /** One check of the edit list against the stored month. */
    suspend fun teamEditCheck(roleId: String, body: String): TeamCheckOutcome {
        val response = adminWrite(teamEditPath(roleId) + "/check", "POST", body.encodeToByteArray()) ?: return TeamCheckOutcome.Failed
        return TeamCheckOutcome.from(response.status, response.body)
    }

    /** Saves the one change the check signed. */
    suspend fun teamEditSave(roleId: String, body: String): TeamSaveOutcome {
        val response = adminWrite(teamEditPath(roleId) + "/save", "POST", body.encodeToByteArray(), timeoutMillis = 75_000)
            ?: return TeamSaveOutcome.Unknown
        return TeamSaveOutcome.from(response.status, response.body)
    }

    // «Editar setlist» (A-W5).

    /** One service's live setlist as `/admin`'s editor reads it, under the web editor's own gate (403, 404 thrown). */
    suspend fun setlistEditor(roleId: String): SetlistEditorRead = get(setlistPath(roleId))

    /** Saves the whole list against the observation it was read at. A lost answer is `Unknown`: only a read settles it. */
    suspend fun saveSetlist(roleId: String, body: SetlistSaveBody): SetlistSaveOutcome {
        val response = adminWrite(setlistPath(roleId), "PUT", body.encoded(), timeoutMillis = 75_000) ?: return SetlistSaveOutcome.Unknown
        return SetlistSaveOutcome.from(response.status, response.body)
    }

    // «Copiar la banda» and «Datos de servicios» (N-SV1). Each answers its outcome; a session that ended throws.

    suspend fun bandCopyRead(roleId: String): BandCopyReadOutcome {
        val response = adminRead("/api/app/v1/admin/band-copy/${segment(roleId)}", 60_000) ?: return BandCopyReadOutcome.Failed
        return BandCopyReadOutcome.from(response.status, response.body)
    }

    /** One copy. Never retried by itself: a lost answer is `Unknown`, and only a read settles it (D7). */
    suspend fun bandCopy(body: BandCopyBody): BandCopyOutcome {
        val response = adminWrite("/api/app/v1/admin/band-copy", "POST", body.encoded(), timeoutMillis = 75_000) ?: return BandCopyOutcome.Unknown
        return BandCopyOutcome.from(response.status, response.body)
    }

    suspend fun serviceIntegrity(): IntegrityLoad {
        val response = adminRead("/api/app/v1/admin/service-integrity", 60_000) ?: return IntegrityLoad.Failed
        return IntegrityLoad.from(response.status, response.body)
    }

    // «Proponer setlist» (W1, W1b): the lead's doors.

    /** The setlist-proposal editor for a service the caller leads (404 when they do not, thrown). */
    suspend fun proposalEditor(roleId: String): ProposalEditorResponse = get("/api/app/v1/proposals/${segment(roleId)}")

    /** «Tonos anteriores» for songs about to be added: `{ songId: [keys] }`, for up to 50 songs. */
    suspend fun previousKeys(songIds: List<String>): Map<String, List<String>> {
        if (songIds.isEmpty()) return emptyMap()
        return get("/api/app/v1/songs/previous-keys?ids=" + songIds.take(50).joinToString(",") { segment(it) })
    }

    /** «Ver tonos» for songs of the setlist the caller leads: `{ songId: history }`, for up to 50 songs. */
    suspend fun keyHistories(roleId: String, songIds: List<String>): Map<String, SongKeyHistory> {
        if (songIds.isEmpty()) return emptyMap()
        return get("/api/app/v1/songs/key-history?role=${segment(roleId)}&ids=" + songIds.take(50).joinToString(",") { segment(it) })
    }

    /** Saves the shared proposal. Never retried by itself: a lost answer is `Failed` (a 409 if the first one had landed). */
    suspend fun saveProposal(body: ProposalSaveBody): ProposalSaveOutcome {
        val response = adminWrite("/api/app/v1/proposals", "POST", body.encoded()) ?: return ProposalSaveOutcome.Failed
        return ProposalSaveOutcome.from(response.status, response.body)
    }

    /** One message into a saved proposal's thread. A lost answer is `Failed`: the message may have landed. */
    suspend fun postProposalMessage(proposalId: String, body: String): ProposalMessageOutcome {
        val response = adminWrite("/api/app/v1/proposal-messages/${segment(proposalId)}", "POST", ProposalMessageBody.encoded(body))
            ?: return ProposalMessageOutcome.Failed
        return ProposalMessageOutcome.from(response.status, response.body)
    }

    // «Planear Kids» (K2). A read that got no answer is `Failed`; a write whose answer was lost may have landed: `Unknown`.
    // `send` repeats only after a `401`, which the guard answers before the writer runs. A session that ended throws.

    /** «Planear Kids»'s month (`YYYY-MM`): 403/404 = this account no longer plans Kids. */
    suspend fun kidsPlanner(month: String): CalendarRead<KidsPlannerBody> {
        val response = plannerRead("$KIDS/planner?month=${segment(month)}") ?: return CalendarRead.Failed
        return CalendarRead.from(response.status, response.body, KidsPlannerBody.serializer())
    }

    /** «Generar mes» / «Otra opción»: read-only, so a lost answer is a failed read. */
    suspend fun kidsGenerate(body: KidsGenerateBody): CalendarRead<KidsProposal> {
        val response = plannerWriteResponse("$KIDS/generate", "POST", body.encoded()) ?: return CalendarRead.Failed
        return CalendarRead.from(response.status, response.body, KidsProposal.serializer())
    }

    suspend fun kidsSaveSunday(date: String, body: KidsSundayBody): KidsWrite<KidsSavedState> {
        val response = plannerWriteResponse("$KIDS/sundays/${segment(date)}", "PUT", body.encoded()) ?: return KidsWrite.Unknown
        return KidsAnswers.sunday(response.status, response.body)
    }

    suspend fun kidsCreatePair(body: KidsPairCreateBody): KidsWrite<String> {
        val response = plannerWriteResponse("$KIDS/pairs", "POST", body.encoded()) ?: return KidsWrite.Unknown
        return KidsAnswers.created(response.status, response.body)
    }

    suspend fun kidsEditPair(id: String, body: KidsPairPatchBody): KidsWrite<Boolean> {
        val response = plannerWriteResponse("$KIDS/pairs/${segment(id)}", "PATCH", body.encoded()) ?: return KidsWrite.Unknown
        return KidsAnswers.edited(response.status, response.body)
    }

    suspend fun kidsSaveAway(token: String, body: KidsAbsencesBody): KidsWrite<List<String>> {
        val response = plannerWriteResponse("$KIDS/people/${segment(token)}/availability", "POST", body.encoded()) ?: return KidsWrite.Unknown
        return KidsAnswers.away(response.status, response.body)
    }

    // «Planear Jóvenes» (J2a) and «Clases del grupo» (J2b). The same rules: a lost read is `Failed`, a lost write `Unknown`.

    /** A month, or (null) the server's current CDMX month. */
    suspend fun jovenesPlanner(month: String?): PlannerRead<PlannerBody> =
        plannerGet("$JOVENES/planner" + (month?.let { "?month=${segment(it)}" } ?: ""), PlannerBody.serializer())

    /** One meeting by token on its date (D3b), in J1's body shape, so a draft opens from the planner or the Calendario. */
    suspend fun jovenesMeeting(token: String, date: String): PlannerRead<JovenesBody> =
        plannerGet("${meetingPath(token)}?date=${segment(date)}", JovenesBody.serializer())

    suspend fun jovenesProgram(token: String, date: String): PlannerRead<PlannerProgram> =
        plannerGet("${meetingPath(token)}/program?date=${segment(date)}", PlannerProgram.serializer())

    /** One meeting write (create, edit, delete, program). Never repeated here: a lost answer is `Unknown`. */
    suspend fun jovenesPlannerWrite(request: PlannerWriteRequest): PlannerWrite {
        val (path, method, body) = when (request) {
            is PlannerWriteRequest.Create -> Triple("$JOVENES/meetings", "POST", request.body.encoded())
            is PlannerWriteRequest.Update -> Triple(meetingPath(request.token), "PATCH", request.body.encoded())
            is PlannerWriteRequest.Delete -> Triple(meetingPath(request.token), "DELETE", request.body.encoded())
            is PlannerWriteRequest.Program -> Triple("${meetingPath(request.token)}/program", "PATCH", request.body.encoded())
        }
        val response = plannerWriteResponse(path, method, body) ?: return PlannerWrite.Unknown
        return PlannerWrite.from(response.status, response.body)
    }

    /** A group's rosters, or (null) the first group this person plans. */
    suspend fun jovenesClasses(group: String?): PlannerRead<ClassesBody> =
        plannerGet(CLASSES + (group?.let { "?group=${segment(it)}" } ?: ""), ClassesBody.serializer())

    /** «Recorrer»'s preview. */
    suspend fun jovenesShiftPreview(token: String): PlannerRead<ShiftPreview> {
        val response = plannerRead("${classPath(token)}/shift") ?: return PlannerRead.Failed
        return ClassesAnswer.preview(response.status, response.body)
    }

    /** One class write. Never repeated here: a lost answer is `Unknown` (a repeat could undo a «Hecho» or trade back). */
    suspend fun jovenesClassWrite(request: ClassWriteRequest): PlannerWrite {
        val (path, method, body) = when (request) {
            is ClassWriteRequest.Create -> Triple(CLASSES, "POST", request.body.encoded())
            is ClassWriteRequest.Update -> Triple(classPath(request.token), "PATCH", request.body.encoded())
            is ClassWriteRequest.Done -> Triple("${classPath(request.token)}/done", "POST", request.body.encoded())
            is ClassWriteRequest.Shift -> Triple("${classPath(request.token)}/shift", "POST", request.body.encoded())
            is ClassWriteRequest.Swap -> Triple("${classPath(request.token)}/swap", "POST", request.body.encoded())
            is ClassWriteRequest.Delete -> return jovenesPlannerWrite(PlannerWriteRequest.Delete(request.token, request.body))
        }
        val response = plannerWriteResponse(path, method, body) ?: return PlannerWrite.Unknown
        return ClassesAnswer.write(response.status, response.body)
    }

    /** One «Nuevo libro» chunk. A lost answer is `Unknown`: the phone repeats THAT chunk with the same tokens. */
    suspend fun jovenesBookChunk(body: BookChunkBody): BookAnswer {
        val response = plannerWriteResponse("$CLASSES/book", "POST", body.encoded()) ?: return BookAnswer.Unknown
        return BookAnswer.from(response.status, response.body)
    }

    private suspend fun <T> plannerGet(path: String, deserializer: KSerializer<T>): PlannerRead<T> {
        val response = plannerRead(path) ?: return PlannerRead.Failed
        return PlannerRead.from(response.status, response.body, deserializer)
    }

    /** A planner read whose every status the caller reads; null when no answer came. A session that ended throws. */
    private suspend fun plannerRead(path: String): HttpResponse? = try {
        send(path, timeoutMillis = 60_000)
    } catch (e: ApiException.Session) {
        if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
        null
    }

    /** A planner write, or null when no answer came back (it may have landed). A session that ended throws. */
    private suspend fun plannerWriteResponse(path: String, method: String, body: ByteArray): HttpResponse? = try {
        send(path, method = method, body = body, timeoutMillis = 60_000, lostMayHaveLanded = true)
    } catch (e: ApiException.AnswerLost) {
        null
    } catch (e: ApiException.Session) {
        if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
        null
    }

    /** The meeting's token lower-case, as the doors' schema takes it. */
    private fun meetingPath(token: String): String = "$JOVENES/meetings/${segment(token.lowercase())}"

    private fun classPath(token: String): String = "$CLASSES/${segment(token.lowercase())}"

    /** A read whose every status the caller reads; null when no answer came. A session that ended throws. */
    private suspend fun adminRead(path: String, timeoutMillis: Long): HttpResponse? = try {
        send(path, timeoutMillis = timeoutMillis)
    } catch (e: ApiException.Session) {
        if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
        null
    }

    private fun teamEditPath(roleId: String): String = "/api/app/v1/admin/team-edits/${segment(roleId)}"

    private fun setlistPath(roleId: String): String = "/api/app/v1/admin/setlists/${segment(roleId)}"

    private suspend fun <A> serviceWrite(
        path: String,
        method: String,
        body: ByteArray?,
        answer: KSerializer<A>,
    ): ServiceWriteOutcome<A> {
        val response = adminWrite(path, method, body) ?: return ServiceWriteOutcome.Failed
        return ServiceWriteOutcome.from(response.status, response.body, answer)
    }

    /**
     * One admin write, or null when no answer came back (a lost answer, or a token call that could not be made): the
     * iPhone counts both as «maybe», and so does each outcome here. A session that ended throws.
     */
    private suspend fun adminWrite(path: String, method: String, body: ByteArray?, timeoutMillis: Long = 60_000): HttpResponse? = try {
        send(path, method = method, body = body, timeoutMillis = timeoutMillis, lostMayHaveLanded = true)
    } catch (e: ApiException.AnswerLost) {
        null
    } catch (e: ApiException.Session) {
        if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
        null
    }

    private fun publicationPath(roleId: String): String = "/api/app/v1/admin/publication/${segment(roleId)}"

    private fun serviceThreadPath(roleId: String): String = "/api/app/v1/admin/service-threads/${segment(roleId)}"

    /** `send` repeats only after a `401`, which the guard answers before any write, so nothing is written twice. */
    private suspend fun <A> profileWrite(
        path: String,
        body: ByteArray,
        contentType: String = "application/json",
        timeoutMillis: Long = 30_000,
        decode: (kotlinx.serialization.json.JsonElement) -> A?,
    ): ProfileWrite<A> {
        val response = try {
            send(ME + path, method = "POST", body = body, timeoutMillis = timeoutMillis, contentType = contentType)
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return ProfileWrite.Failed
        }
        return ProfileWrite.from(response.status, response.body, decode)
    }

    private fun switches(changes: Map<String, Boolean>): ByteArray =
        JsonObject(changes.mapValues { JsonPrimitive(it.value) }).toString().encodeToByteArray()

    suspend fun myAvailabilityRead(): MyAvailabilityReadOutcome {
        val response = send("/api/app/v1/me/availability", timeoutMillis = 30_000)
        return MyAvailabilityReadOutcome.from(response.status, response.body)
    }

    /**
     * A save of changes. 75 s covers the door's `maxDuration` of 60 s. Only a request that may have reached
     * the server is `Unknown`: a token call that failed sent nothing (`NotSent`). A session that ended throws,
     * so the app signs out as on every call.
     */
    suspend fun myAvailabilitySave(body: MyAvailabilityBody): MyAvailabilitySaveOutcome {
        val response = try {
            send(
                "/api/app/v1/me/availability",
                method = "POST",
                body = body.encoded(),
                timeoutMillis = 75_000,
                lostMayHaveLanded = true,
            )
        } catch (e: ApiException.AnswerLost) {
            return MyAvailabilitySaveOutcome.Unknown
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return MyAvailabilitySaveOutcome.NotSent
        }
        return MyAvailabilitySaveOutcome.from(response.status, response.body)
    }

    /**
     * One authorized request whose status the caller reads: every status but `401` comes back as is. A `401`
     * refreshes once (the guard answers it before any write, so the repeat is safe) and then signs out.
     * Without an answer: [ApiException.AnswerLost] when [lostMayHaveLanded], else a network error.
     */
    suspend fun send(
        path: String,
        method: String = "GET",
        body: ByteArray? = null,
        timeoutMillis: Long? = null,
        lostMayHaveLanded: Boolean = false,
        contentType: String = "application/json",
    ): HttpResponse {
        var token = sessionCall { authority.accessToken() }
        repeat(2) { attempt ->
            val sentHeaders = headers(token).also { if (body != null) it["Content-Type"] = contentType }
            val response = try {
                transport.send(HttpRequest(url = config.url(path), method = method, headers = sentHeaders, body = body, timeoutMillis = timeoutMillis))
            } catch (e: IOException) {
                if (lostMayHaveLanded) throw ApiException.AnswerLost()
                throw ApiException.Session(SessionError.Network)
            }
            noteUpgrade(response)
            if (response.status != 401) return response
            if (ApiUnauthorized.classify(response.body) == ApiUnauthorized.AccountDisabled) {
                authority.end()
                throw ApiException.Session(SessionError.AccountDisabled)
            }
            if (attempt != 0) {
                authority.end()
                throw ApiException.Session(SessionError.SignedOut)
            }
            val rejected = token
            token = sessionCall { authority.accessTokenReplacing(rejected) }
        }
        throw ApiException.Session(SessionError.SignedOut)
    }

    private suspend fun sessionCall(body: suspend () -> String): String = try {
        body()
    } catch (e: SessionException) {
        throw ApiException.Session(e.error)
    }

    companion object {
        /** A month (or any one path segment) as it goes in a query: escaped, never spliced. */
        fun segment(value: String): String = java.net.URLEncoder.encode(value, Charsets.UTF_8).replace("+", "%20")

        /** Thirty seconds, not the system's sixty: plain GETs, and with poor signal the saved copy is already on screen. */
        const val LAUNCH_TIMEOUT_MILLIS = 30_000L

        /** The build number header the server reads (`app/appAuth/minBuild.ts`). */
        const val APP_BUILD_HEADER = "X-App-Build"

        private const val ME = "/api/app/v1/me"
        private const val NOTICES = "/api/app/v1/me/notices"
        private const val PUSH_DEVICE = "/api/app/v1/me/push-device"
        private const val ADMIN_PROPOSALS = "/api/app/v1/admin/proposals"
        private const val KIDS = "/api/app/v1/kids"
        private const val JOVENES = "/api/app/v1/jovenes"
        private const val CLASSES = "/api/app/v1/jovenes/classes"
    }

    // MARK: Month plans and edits (A-M1, A-M2, A-M3)
    //
    // Every door here answers its outcome; a session that ended throws. A check or a solve writes nothing the admin can
    // reach (a lost answer is `Failed`); a write is never repeated by itself (a lost answer is `Unknown`, or the delete's
    // `RepeatSame`), and only the SAME body again settles it. The solver takes 10–50 s and a month's writes up to 45 s:
    // the phone waits 75 s, as the iPhone does.

    /** «Generar mes»'s solve (`solve_month`). */
    suspend fun solveMonth(body: String): MonthSolveOutcome {
        val response = adminWrite(monthPlans, "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthSolveOutcome.Failed
        return MonthSolveOutcome.from(response.status, response.body)
    }

    /** One create call (`apply_schedule`): `{ proposal, waivers? }`. */
    suspend fun applyMonth(body: String): MonthApplyOutcome {
        val response = adminWrite("$monthPlans/apply", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthApplyOutcome.Unknown
        return MonthApplyOutcome.from(response.status, response.body)
    }

    /** One check of a proposal's service (A-M2). */
    suspend fun proposalEditCheck(body: String): TeamCheckOutcome {
        val response = adminWrite("$monthPlans/edits/check", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return TeamCheckOutcome.Failed
        return TeamCheckOutcome.from(response.status, response.body)
    }

    /** Saves the one change the check answered as a new version of the proposal (the door derives its id from the body). */
    suspend fun proposalEditSave(body: String): MonthProposalSaveOutcome {
        val response = adminWrite("$monthPlans/edits/save", "POST", body.encodeToByteArray(), timeoutMillis = 75_000)
            ?: return MonthProposalSaveOutcome.Unknown
        return MonthProposalSaveOutcome.from(response.status, response.body)
    }

    /** «Editar mes»: one check of the month's steps (or one lookup). A full month's check reads the ledger too. */
    suspend fun monthEditCheck(body: String): MonthCheckOutcome {
        val response = adminWrite("$monthDoors/month-edits/check", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthCheckOutcome.Failed
        return MonthCheckOutcome.from(response.status, response.body)
    }

    /** Saves every change one check signed. */
    suspend fun monthEditSave(body: String): MonthSaveOutcome {
        val response = adminWrite("$monthDoors/month-edits/save", "POST", body.encodeToByteArray(), timeoutMillis = 75_000)
            ?: return MonthSaveOutcome.Unknown(emptyList())
        return MonthSaveOutcome.from(response.status, response.body)
    }

    /** «Nuevo servicio». The same body again answers «ya estaba». */
    suspend fun monthCreate(body: String): MonthCreateOutcome {
        val response = adminWrite("$monthDoors/month-services", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthCreateOutcome.Unknown
        return MonthCreateOutcome.from(response.status, response.body)
    }

    /** «Intercambiar». Never resent: the month re-read settles it. */
    suspend fun monthSwap(body: String): MonthSwapOutcome {
        val response = adminWrite("$monthDoors/month-swaps", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthSwapOutcome.Unknown
        return MonthSwapOutcome.from(response.status, response.body)
    }

    /** «Limpiar mes»'s check: what would be deleted. */
    suspend fun monthDeletesCheck(body: String): MonthDeletesCheckOutcome {
        val response = adminWrite("$monthDoors/month-deletes/check", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthDeletesCheckOutcome.Failed
        return MonthDeletesCheckOutcome.from(response.status, response.body)
    }

    /** «Limpiar mes»'s delete, the check's list untouched. */
    suspend fun monthDelete(body: String): MonthDeleteOutcome {
        val response = adminWrite("$monthDoors/month-deletes/delete", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthDeleteOutcome.RepeatSame
        return MonthDeleteOutcome.from(response.status, response.body)
    }

    /** «Equidad»: the month's ledger as the web panel shows it, members as tokens. */
    suspend fun monthFairness(month: String): MonthFairnessOutcome {
        val response = adminRead("$monthDoors/fairness?month=${segment(month)}", 60_000) ?: return MonthFairnessOutcome.Failed
        return MonthFairnessOutcome.from(response.status, response.body)
    }

    /** «Registrar elegibilidad». The sheet reads the record again after any answer. */
    suspend fun monthRegister(body: String): MonthRegisterOutcome {
        val response = adminWrite("$monthDoors/fairness/register", "POST", body.encodeToByteArray(), timeoutMillis = 75_000) ?: return MonthRegisterOutcome.Unknown
        return MonthRegisterOutcome.from(response.status, response.body)
    }

    private val monthPlans: String get() = "/api/app/v1/admin/month-plans"
    private val monthDoors: String get() = "/api/app/v1/admin"

    // MARK: Planner rules and team availability (A-M4, A-M5)
    //
    // Each door answers its outcome; a session that ended throws. A rules check writes nothing (a lost answer is
    // `Failed`); a rules save, an apply or a keep is never repeated by itself (a lost answer is `Unknown`: only a reread
    // settles it). `send` repeats only after a `401`, which the guard answers before any writer runs.

    /** «Reglas del planeador»: the rules as the server draws them. A lost answer or a `503` is `Failed`. */
    suspend fun rulesRead(): RulesReadOutcome {
        val response = adminRead("$monthDoors/rules", 60_000) ?: return RulesReadOutcome.Failed
        return RulesReadOutcome.from(response.status, response.body)
    }

    /** One check of the derived ops (`{ edits }`, keys sorted). */
    suspend fun rulesCheck(ops: List<RuleOp>): RulesCheckOutcome {
        val response = adminWrite("$monthDoors/rules/check", "POST", RulesBody.check(ops), timeoutMillis = 45_000) ?: return RulesCheckOutcome.Failed
        return RulesCheckOutcome.from(response.status, response.body)
    }

    /** The save of exactly the checked ops with the check's token (`{ edits, token }`). */
    suspend fun rulesSave(ops: List<RuleOp>, token: String): RulesSaveOutcome {
        val response = adminWrite("$monthDoors/rules/save", "POST", RulesBody.save(ops, token), timeoutMillis = 45_000) ?: return RulesSaveOutcome.Unknown
        return RulesSaveOutcome.from(response.status, response.body)
    }

    /** «Disponibilidad»'s one read. The judge can take ~30 s: 75 s covers the door's `maxDuration` of 60 s (spec D9). */
    suspend fun availabilityRead(): AvailabilityReadOutcome {
        val response = adminRead("$monthDoors/availability", 75_000) ?: return AvailabilityReadOutcome.Failed
        return AvailabilityReadOutcome.from(response.status, response.body)
    }

    /** «Aplicar» (any of its three forms): the read's option, echoed. */
    suspend fun availabilityApply(body: AvailabilityApplyBody): AvailabilityWriteOutcome {
        val response = adminWrite("$monthDoors/availability/apply", "POST", body.encoded(), timeoutMillis = 75_000) ?: return AvailabilityWriteOutcome.Unknown
        return AvailabilityWriteOutcome.from(response.status, response.body)
    }

    /** «Mantener así» or «Deshacer». */
    suspend fun availabilityKeep(body: AvailabilityKeepBody): AvailabilityWriteOutcome {
        val response = adminWrite("$monthDoors/availability/keep", "POST", body.encoded(), timeoutMillis = 75_000) ?: return AvailabilityWriteOutcome.Unknown
        return AvailabilityWriteOutcome.from(response.status, response.body)
    }

    /** «Revisar ahora». A lost answer reads as a failed review: the sweep re-judges and is safe to run again. */
    suspend fun availabilitySweep(): AvailabilitySweepOutcome {
        val response = adminWrite("$monthDoors/availability/sweep", "POST", "{}".encodeToByteArray(), timeoutMillis = 75_000)
            ?: return AvailabilitySweepOutcome.Failed(AvailabilityCopy.SWEEP_FAILED)
        return AvailabilitySweepOutcome.from(response.status, response.body)
    }

    // MARK: People, songs, activity and the year summary (N-PE1, N-S1, N-A1)
    //
    // Each door answers its outcome; a session that ended throws. `send` repeats a request only after a `401`, which
    // the door's guard answers before any writer runs, so a repeat never writes twice. A read with no answer is
    // `Failed`; a write whose answer was lost may have landed: `Unknown`, never repeated (the iPhone's People.swift,
    // SongEdit.swift, Activity.swift and YearSummary.swift).

    /** «Personas»: everyone, with the form's lists (403 = not the super-admin). In memory only: it carries emails. */
    suspend fun people(): PeopleLoad {
        val response = adminRead(peopleRoot, 60_000) ?: return PeopleLoad.Failed
        return PeopleLoad.from(response.status, response.body)
    }

    /** «Agregar»: the whole form. */
    suspend fun createPerson(body: PeopleBody): PeopleWrite<PersonAnswer> =
        peopleWrite(peopleRoot, "POST", PeopleBodies.encoded(body), PeopleWrite.decoding())

    /** «Editar»: only the fields the person changed (D5). */
    suspend fun editPerson(token: String, body: PeopleBody): PeopleWrite<PersonEditAnswer> =
        peopleWrite(personPath(token), "PATCH", PeopleBodies.encoded(body), PeopleWrite.decoding())

    suspend fun deletePerson(token: String): PeopleWrite<Unit> = peopleWrite(personPath(token), "DELETE", null, { })

    suspend fun setPersonAccess(token: String, disabled: Boolean): PeopleWrite<PersonAnswer> =
        peopleWrite(personPath(token, "/access"), "PATCH", JsonObject(mapOf("disabled" to JsonPrimitive(disabled))).toString().encodeToByteArray(), PeopleWrite.decoding())

    /** A password the super-admin typed for someone else. Never logged, echoed or kept (D8): it lives in this body only. */
    suspend fun setPersonPassword(token: String, password: String): PeopleWrite<Unit> =
        peopleWrite(personPath(token, "/password"), "POST", JsonObject(mapOf("password" to JsonPrimitive(password))).toString().encodeToByteArray(), { })

    /** The square JPEG the screen made, as the multipart field `photo` (as Profile's [uploadPhoto]). */
    suspend fun uploadPersonPhoto(token: String, jpeg: ByteArray): PeopleWrite<PersonPhotoAnswer> {
        val boundary = "Backstage-${java.util.UUID.randomUUID()}"
        val body = java.io.ByteArrayOutputStream().apply {
            write("--$boundary\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"foto.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".encodeToByteArray())
            write(jpeg)
            write("\r\n--$boundary--\r\n".encodeToByteArray())
        }.toByteArray()
        return peopleWrite(personPath(token, "/photo"), "POST", body, PeopleWrite.decoding(), contentType = "multipart/form-data; boundary=$boundary")
    }

    /** «Cerrar sesiones de la app»: no body. */
    suspend fun revokePersonSessions(token: String): PeopleWrite<RevokeAnswer> =
        peopleWrite(personPath(token, "/app-sessions/revoke"), "POST", null, PeopleWrite.decoding())

    private suspend fun <A> peopleWrite(
        path: String,
        method: String,
        body: ByteArray?,
        decode: (ByteArray) -> A?,
        contentType: String = "application/json",
    ): PeopleWrite<A> {
        val response = try {
            send(path, method = method, body = body, timeoutMillis = 60_000, lostMayHaveLanded = true, contentType = contentType)
        } catch (e: ApiException.AnswerLost) {
            return PeopleWrite.Unknown
        } catch (e: ApiException.Session) {
            if (e.error == SessionError.SignedOut || e.error == SessionError.AccountDisabled) throw e
            return PeopleWrite.Unknown
        }
        return PeopleWrite.from(response.status, response.body, decode)
    }

    private fun personPath(token: String, tail: String = ""): String = "$peopleRoot/${segment(token)}$tail"

    /** «Editar canción»'s read of one song (403, 404 thrown). */
    suspend fun songEditor(songId: String): SongEditorRead = get(songPath(songId))

    /** Tags, authors and the songs with no lyric. */
    suspend fun songCatalog(): SongCatalogRead = get("$adminSongs/catalog")

    /** One save under the revision the editor showed. A lost answer is `Unknown`: only a read settles it (D4). */
    suspend fun saveSong(songId: String, body: SongPatchBody): SongWriteOutcome = songWrite(songPath(songId), "PATCH", body.encoded())

    /** A create under the form's key: a retry with the same key answers the song it made (D5). */
    suspend fun createSong(body: SongCreateBody): SongWriteOutcome = songWrite(adminSongs, "POST", body.encoded())

    /** Deletes the song at the revision the editor showed (D6). */
    suspend fun deleteSong(songId: String, rev: String): SongWriteOutcome = songWrite(songPath(songId) + "?rev=${segment(rev)}", "DELETE", null)

    /** «+ Crear» in the tag picker (D8). */
    suspend fun createSongTag(name: String): SongTagOutcome {
        val body = JsonObject(mapOf("name" to JsonPrimitive(name))).toString().encodeToByteArray()
        val response = adminWrite("$adminSongs/tags", "POST", body) ?: return SongTagOutcome.Unknown
        return SongTagOutcome.from(response.status, response.body)
    }

    private suspend fun songWrite(path: String, method: String, body: ByteArray?): SongWriteOutcome {
        val response = adminWrite(path, method, body, timeoutMillis = 60_000) ?: return SongWriteOutcome.Unknown
        return SongWriteOutcome.from(response.status, response.body)
    }

    private fun songPath(songId: String): String = "$adminSongs/${segment(songId)}"

    /** «Actividad»: who has come in, and when (403 = not an admin). */
    suspend fun activity(): ActivityLoad {
        val response = adminRead("/api/app/v1/admin/activity", 60_000) ?: return ActivityLoad.Failed
        return ActivityLoad.from(response.status, response.body)
    }

    /** «Resumen del año»: 403 = not an admin of Alabanza; 404 = not open to this account yet. */
    suspend fun yearSummary(): YearSummaryLoad {
        val response = adminRead("/api/app/v1/admin/year-summary", 60_000) ?: return YearSummaryLoad.Failed
        return YearSummaryLoad.from(response.status, response.body)
    }

    private val peopleRoot: String get() = "/api/app/v1/admin/people"
    private val adminSongs: String get() = "/api/app/v1/admin/songs"
}

private fun JsonObject.text(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.contentOrNull
