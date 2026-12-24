package com.owtbackstage.core

import kotlinx.serialization.EncodeDefault
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.Serializable
import java.io.File
import java.security.MessageDigest

/**
 * The songs the phone keeps so their pages open with no signal: the ones of the next setlists, plus the last ones
 * opened. [LaunchCache]'s rules: the bytes exactly as the server sent them, one person at a time, all of it cleared by
 * every way the app signs out, never in a backup. Lyrics, chords and facts only: a mix's audio is never kept.
 */
class KeptSongs(private val files: SongFiles, private val now: () -> Long = System::currentTimeMillis) {
    private val lock = Any()

    /** The copy of a song kept for this person; null when there is none, or it cannot be read. */
    fun load(slug: String, memberId: String): SongDetail? = synchronized(lock) {
        if (index(memberId)?.songs?.any { it.slug == slug } != true) return@synchronized null
        val bytes = files.read(nameOf(slug)) ?: return@synchronized null
        runCatching { BackstageJson.decodeFromString(SongResponseWire.serializer(), bytes.decodeToString()).song.detail() }.getOrNull()
    }

    /** Keeps what the server just sent. Another person's songs go first. */
    fun save(slug: String, memberId: String, bytes: ByteArray) = synchronized(lock) {
        val current = indexFor(memberId)
        files.write(nameOf(slug), bytes)
        // A full disk leaves no file: then the song is not kept, rather than listed and missing.
        if (nameOf(slug) !in files.names()) return@synchronized write(current.without(slug))
        val before = current.songs.firstOrNull { it.slug == slug }
        write(current.without(slug).let { it.copy(songs = it.songs + KeptSong(slug, savedAt = now(), openedAt = before?.openedAt)) })
    }

    /** The person opened this song: it is among the recent ones kept once its service has passed. */
    fun opened(slug: String, memberId: String) = synchronized(lock) {
        val current = index(memberId) ?: return@synchronized
        if (current.songs.none { it.slug == slug }) return@synchronized
        trim(current.copy(songs = current.songs.map { if (it.slug == slug) it.copy(openedAt = now()) else it }))
    }

    /** The songs of the next setlists, first wanted first. What is neither there nor among the last opened goes. */
    fun plan(slugs: List<String>, memberId: String) = synchronized(lock) { trim(indexFor(memberId).copy(planned = slugs)) }

    /** Kept less than [FRESH_MILLIS] ago, so a new read of the services does not download it again. */
    fun isFresh(slug: String, memberId: String): Boolean = synchronized(lock) {
        val kept = index(memberId)?.songs?.firstOrNull { it.slug == slug } ?: return@synchronized false
        now() - kept.savedAt in 0 until FRESH_MILLIS && nameOf(slug) in files.names()
    }

    /** The server said the song is gone (404). No other failure removes a copy. */
    fun remove(slug: String) = synchronized(lock) {
        files.delete(nameOf(slug))
        read()?.let { write(it.without(slug)) }
    }

    /** Whoever is signed in is `memberId`: nothing kept for anyone else stays. */
    fun keepOnlyFor(memberId: String) = synchronized(lock) { if (index(memberId) == null) clear() }

    fun clear() = synchronized(lock) { files.names().forEach(files::delete) }

    /** The planned songs first, then the last opened ones, up to [MAX_SONGS]; every other file goes. */
    private fun trim(index: KeptIndex) {
        val planned = index.planned.distinct().mapNotNull { slug -> index.songs.firstOrNull { it.slug == slug } }
        val recent = index.songs.filter { it !in planned && it.openedAt != null }.sortedByDescending { it.openedAt }
        val kept = (planned + recent).take(MAX_SONGS)
        val names = kept.map { nameOf(it.slug) }.toSet() + INDEX
        write(index.copy(songs = kept))
        files.names().filter { it !in names }.forEach(files::delete)
    }

    private fun index(memberId: String): KeptIndex? = read()?.takeIf { it.memberId == memberId }

    /** This person's index, starting clean over another's (or over one that cannot be read). */
    private fun indexFor(memberId: String): KeptIndex = index(memberId) ?: KeptIndex(memberId = memberId).also { clear() }

    private fun read(): KeptIndex? = files.read(INDEX)?.let { bytes ->
        runCatching { BackstageJson.decodeFromString(KeptIndex.serializer(), bytes.decodeToString()) }.getOrNull()
            ?.takeIf { it.version == KeptIndex.CURRENT_VERSION }
    }

    private fun write(index: KeptIndex) =
        files.write(INDEX, BackstageJson.encodeToString(KeptIndex.serializer(), index).encodeToByteArray())

    companion object {
        const val MAX_SONGS = 30
        const val FRESH_MILLIS = 12 * 60 * 60 * 1000L
        const val SERVICES = 3
        private const val INDEX = "index.json"

        /** A slug is the server's text: hashed, it can name no other file. */
        private fun nameOf(slug: String): String =
            MessageDigest.getInstance("SHA-256").digest(slug.encodeToByteArray()).joinToString("") { "%02x".format(it) } + ".json"

        /**
         * The songs to keep for the services on Inicio: those of [SERVICES] services from [today] on that have a setlist,
         * where the person serves first (chosen first and downloaded first), then by date.
         */
        fun wanted(services: List<AppService>, today: String): List<String> = services
            .filter { service -> service.date.take(10) >= today.take(10) && service.songs.any { !it.slug.isNullOrEmpty() } }
            .sortedWith(compareByDescending<AppService> { it.isMine }.thenBy { it.date })
            .take(SERVICES)
            .flatMap { it.songs }
            .mapNotNull { song -> song.slug?.takeIf(String::isNotEmpty) }
            .distinct()
    }
}

@Serializable
private data class KeptSong(val slug: String, val savedAt: Long, val openedAt: Long? = null)

/** What is kept and for whom; each song's bytes sit in a file of their own. */
@Serializable
private data class KeptIndex(
    // Written even though it is the default, as in the launch copy: a later build must see which version wrote it.
    @OptIn(ExperimentalSerializationApi::class)
    @EncodeDefault
    val version: Int = CURRENT_VERSION,
    val memberId: String,
    val planned: List<String> = emptyList(),
    val songs: List<KeptSong> = emptyList(),
) {
    fun without(slug: String): KeptIndex = copy(songs = songs.filter { it.slug != slug })

    companion object { const val CURRENT_VERSION = 1 }
}

/** Where the kept songs live: one folder on the phone, or memory in tests. */
interface SongFiles {
    fun names(): Set<String>
    fun read(name: String): ByteArray?
    fun write(name: String, bytes: ByteArray)
    fun delete(name: String)
}

class MemorySongFiles : SongFiles {
    private val files = java.util.concurrent.ConcurrentHashMap<String, ByteArray>()
    override fun names(): Set<String> = files.keys.toSet()
    override fun read(name: String): ByteArray? = files[name]
    override fun write(name: String, bytes: ByteArray) { files[name] = bytes }
    override fun delete(name: String) { files.remove(name) }
}

/** Each file written the way the launch copy is: whole or not at all. */
class FileSongFiles(private val folder: File) : SongFiles {
    override fun names(): Set<String> = folder.list()?.toSet().orEmpty()
    override fun read(name: String): ByteArray? = at(name).read()
    override fun write(name: String, bytes: ByteArray) = at(name).write(bytes)
    override fun delete(name: String) = at(name).delete()

    private fun at(name: String) = FileLaunchStorage(File(folder, name))
}
