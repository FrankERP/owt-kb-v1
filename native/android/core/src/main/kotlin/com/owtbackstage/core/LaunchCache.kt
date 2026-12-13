package com.owtbackstage.core

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import java.io.File

/**
 * What the phone keeps so the app opens with no signal (the iPhone's LaunchCache): the last `me` and the
 * services exactly as the server sent them. Raw text, not re-encoded values, so a launch with no signal
 * decodes what the server said with the same decoder a live answer goes through.
 *
 * One person at a time: saving another person's `me` drops the services kept for the last one, and every
 * way the app signs out clears it all. The server still judges every call on live access.
 */
data class LaunchSnapshot(
    val me: Me,
    /** The services as last read; null when none were read yet, or this person is not in Alabanza. */
    val services: ServicesResponse?,
    /** The services read was a 403 (a Jóvenes or Kids member). */
    val notInWorship: Boolean,
    /** When `services` was read, epoch millis. */
    val servicesSavedAt: Long?,
) {
    /**
     * The services to show on the phone's CDMX `today`: a list kept on an earlier day starts from today
     * and drops the services that have passed since.
     */
    fun shownServices(phoneToday: String): Pair<String, List<AppService>>? {
        val kept = services ?: return null
        val today = maxOf(kept.today, phoneToday)
        return today to kept.services.filter { it.date.take(10) >= today.take(10) }
    }
}

/** Where the snapshot's bytes live: a file on the phone, or memory in tests. */
interface LaunchStorage {
    fun read(): ByteArray?
    fun write(bytes: ByteArray)
    fun delete()
}

class MemoryLaunchStorage : LaunchStorage {
    @Volatile private var bytes: ByteArray? = null
    override fun read(): ByteArray? = bytes
    override fun write(bytes: ByteArray) { this.bytes = bytes }
    override fun delete() { bytes = null }
}

/** One small file, written through a temporary file and a rename so a crash never leaves half of it. */
class FileLaunchStorage(private val file: File) : LaunchStorage {
    override fun read(): ByteArray? = runCatching { if (file.exists()) file.readBytes() else null }.getOrNull()

    override fun write(bytes: ByteArray) {
        runCatching {
            file.parentFile?.mkdirs()
            val temp = File(file.parentFile, file.name + ".tmp")
            temp.writeBytes(bytes)
            if (!temp.renameTo(file)) {
                file.delete()
                check(temp.renameTo(file))
            }
        }.onFailure { file.delete() }
    }

    override fun delete() { file.delete() }
}

/** The envelope on disk: versioned, so a later build that changes it reads an older one as nothing kept. */
@Serializable
private data class LaunchEnvelope(
    // Written even though it is the default (BackstageJson leaves defaults out): a later build must
    // see which version wrote the file, not assume its own.
    @OptIn(ExperimentalSerializationApi::class)
    @EncodeDefault
    val version: Int = CURRENT_VERSION,
    val memberId: String,
    val me: String,
    val services: String? = null,
    val notInWorship: Boolean = false,
    val servicesSavedAt: Long? = null,
) {
    fun snapshot(): LaunchSnapshot? {
        if (version != CURRENT_VERSION) return null
        val me = runCatching { BackstageJson.decodeFromString(Me.serializer(), me) }.getOrNull() ?: return null
        if (me.id != memberId) return null
        val services = services?.let { runCatching { BackstageJson.decodeFromString(ServicesResponse.serializer(), it) }.getOrNull() }
        return LaunchSnapshot(
            me = me,
            services = services,
            notInWorship = services == null && notInWorship,
            servicesSavedAt = if (services != null || notInWorship) servicesSavedAt else null,
        )
    }

    companion object { const val CURRENT_VERSION = 1 }
}

class LaunchCache(private val storage: LaunchStorage) {
    private val lock = Any()

    fun load(): LaunchSnapshot? = synchronized(lock) { read()?.snapshot() }

    fun saveMe(bytes: ByteArray, memberId: String) = synchronized(lock) {
        val text = bytes.decodeToString()
        val current = read()
        val next = if (current == null || current.memberId != memberId) {
            LaunchEnvelope(memberId = memberId, me = text)
        } else {
            current.copy(me = text)
        }
        write(next)
    }

    fun saveServices(bytes: ByteArray, memberId: String, at: Long) = synchronized(lock) {
        // Services with no `me` kept for the same person are never written: the launch could not show them.
        val current = read()?.takeIf { it.memberId == memberId } ?: return@synchronized
        write(current.copy(services = bytes.decodeToString(), notInWorship = false, servicesSavedAt = at))
    }

    fun saveNotInWorship(memberId: String, at: Long) = synchronized(lock) {
        val current = read()?.takeIf { it.memberId == memberId } ?: return@synchronized
        write(current.copy(services = null, notInWorship = true, servicesSavedAt = at))
    }

    fun clear() = synchronized(lock) { storage.delete() }

    private fun read(): LaunchEnvelope? = storage.read()?.let {
        runCatching { BackstageJson.decodeFromString(LaunchEnvelope.serializer(), it.decodeToString()) }.getOrNull()
    }

    private fun write(envelope: LaunchEnvelope) {
        storage.write(BackstageJson.encodeToString(LaunchEnvelope.serializer(), envelope).encodeToByteArray())
    }
}
