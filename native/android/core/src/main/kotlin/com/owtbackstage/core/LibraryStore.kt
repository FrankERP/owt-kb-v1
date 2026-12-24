package com.owtbackstage.core

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** One read of the Biblioteca's doors, as the screens need it. */
sealed interface LibraryRead<out T> {
    data class Loaded<T>(val body: T) : LibraryRead<T>
    /** 403: not in Alabanza. */
    data object NoAccess : LibraryRead<Nothing>
    /** 404: the song is gone. */
    data object Missing : LibraryRead<Nothing>
    /** The session ended: the app is already signing out, so the screen says nothing. */
    data object SessionGone : LibraryRead<Nothing>
    /** Offline, 503 or a server error, with the line to show. */
    data class Failed(val message: String) : LibraryRead<Nothing>
}

/** The Biblioteca's catalogue. */
sealed interface Catalogue {
    data object Idle : Catalogue
    data object Loading : Catalogue
    data object NotInWorship : Catalogue
    data class Failed(val message: String) : Catalogue
    data class Loaded(val songs: List<LibrarySong>) : Catalogue
}

/** A song's page. */
sealed interface SongLoad {
    data class Loaded(val detail: SongDetail) : SongLoad
    data object Missing : SongLoad
    /** An empty message: the session ended and the sign-in screen is coming, so the page shows nothing. */
    data class Failed(val message: String) : SongLoad
}

/**
 * The Biblioteca (iOS AppModel's catalogue and songs): the list read once and again after ten minutes, and the
 * songs already opened in this run, so a song reopens at once and offline. Runs on the app's one worker.
 */
class LibraryStore(private val calls: Calls, private val now: () -> Long = System::currentTimeMillis) {
    class Calls(
        val songs: suspend () -> LibraryRead<List<LibrarySong>>,
        val song: suspend (String) -> LibraryRead<SongDetail>,
        /** «Canciones» (N-S1): tags, authors and the songs with no lyric, for a manager. Null when the read failed. */
        val songCatalog: suspend () -> SongCatalogRead? = { null },
    ) {
        companion object {
            fun live(api: ApiClient, app: AppController): Calls = Calls(
                songs = { guarded(app) { api.songs().songs } },
                song = { slug -> guarded(app) { api.song(slug) } },
                songCatalog = { adminGuarded(app, null) { api.songCatalog() } },
            )

            private suspend fun <T> guarded(app: AppController, read: suspend () -> T): LibraryRead<T> = try {
                LibraryRead.Loaded(read())
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiException.Forbidden) {
                LibraryRead.NoAccess
            } catch (e: ApiException.NotFound) {
                LibraryRead.Missing
            } catch (e: Exception) {
                if (app.endIfSessionGone(e)) LibraryRead.SessionGone else LibraryRead.Failed(AppController.message(AppController.sessionError(e)))
            }
        }
    }

    private val _catalogue = MutableStateFlow<Catalogue>(Catalogue.Idle)
    val catalogue: StateFlow<Catalogue> = _catalogue.asStateFlow()

    /** A refresh that failed over a list already shown: the list stays, with this line (null = none). */
    private val _banner = MutableStateFlow<String?>(null)
    val banner: StateFlow<String?> = _banner.asStateFlow()

    /** Read on the main thread (a page draws it at once), written on the worker. */
    private val opened = java.util.concurrent.ConcurrentHashMap<String, SongDetail>()
    private var loadedAt: Long? = null

    /**
     * The song editor's catalog (N-S1), kept for display: the «Sin letra» filter, the lede, the pickers. Read only for a
     * manager ([loadSongCatalog]); null until then.
     */
    private val _songCatalog = MutableStateFlow<SongCatalogRead?>(null)
    val songCatalog: StateFlow<SongCatalogRead?> = _songCatalog.asStateFlow()

    /**
     * Tags, authors and the songs with no lyric, read again (they change with every save). Null when THIS read failed:
     * a caller that judges the form against the catalog (the rebase) must not use an older copy; [songCatalog] keeps the
     * last one for display. As the iPhone's `AppModel.loadSongCatalog`.
     */
    suspend fun loadSongCatalog(): SongCatalogRead? {
        val read = calls.songCatalog() ?: return null
        _songCatalog.value = read
        return read
    }

    /**
     * A song save, create or delete landed (the iPhone's `AppModel.songChanged`): the old page is forgotten and the
     * Biblioteca and (if one was read) the song catalog read again.
     */
    suspend fun songChanged(oldSlug: String?) {
        oldSlug?.let { opened.remove(it) }
        loadCatalogue(force = true)
        if (_songCatalog.value != null) loadSongCatalog()
    }

    /** A song read before in this run, to draw at once while it is read again. */
    fun openedSong(slug: String): SongDetail? = opened[slug]

    /** Loads the catalogue once; `force` (pull to refresh, «Intentar de nuevo») reads it again. */
    suspend fun loadCatalogue(force: Boolean = false) {
        val had = _catalogue.value
        if (had == Catalogue.Loading) return
        // A list read a while ago is read again behind what is on screen, so a song added today shows.
        val fresh = loadedAt?.let { now() - it < STALE_AFTER_MILLIS } ?: false
        if (had is Catalogue.Loaded && !force && fresh) return
        if (had !is Catalogue.Loaded) _catalogue.value = Catalogue.Loading
        when (val read = calls.songs()) {
            is LibraryRead.Loaded -> {
                _catalogue.value = Catalogue.Loaded(read.body)
                _banner.value = null
                loadedAt = now()
            }
            LibraryRead.NoAccess, LibraryRead.Missing -> _catalogue.value = Catalogue.NotInWorship
            LibraryRead.SessionGone -> _catalogue.value = Catalogue.Idle
            is LibraryRead.Failed -> if (had is Catalogue.Loaded) {
                _catalogue.value = had
                _banner.value = read.message
            } else {
                _catalogue.value = Catalogue.Failed(read.message)
            }
        }
    }

    suspend fun loadSong(slug: String): SongLoad = when (val read = calls.song(slug)) {
        is LibraryRead.Loaded -> {
            opened[slug] = read.body
            SongLoad.Loaded(read.body)
        }
        LibraryRead.Missing -> SongLoad.Missing
        // Not in Alabanza any more: the page says it as it says any failure, with nothing kept.
        LibraryRead.NoAccess -> {
            opened.remove(slug)
            SongLoad.Failed(NOT_IN_WORSHIP)
        }
        LibraryRead.SessionGone -> SongLoad.Failed("")
        is LibraryRead.Failed -> opened[slug]?.let { SongLoad.Loaded(it) } ?: SongLoad.Failed(read.message)
    }

    fun consumeBanner() {
        _banner.value = null
    }

    /** Signed out: nothing of the last person stays. */
    fun reset() {
        _catalogue.value = Catalogue.Idle
        _banner.value = null
        opened.clear()
        loadedAt = null
        _songCatalog.value = null
    }

    companion object {
        const val STALE_AFTER_MILLIS = 10 * 60 * 1000L
        const val NOT_IN_WORSHIP = "La Biblioteca aparece aquí cuando formas parte del equipo de Alabanza."
    }
}
