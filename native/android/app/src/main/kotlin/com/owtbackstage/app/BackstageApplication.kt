package com.owtbackstage.app

import android.app.Application
import com.owtbackstage.core.ApiClient
import com.owtbackstage.core.AppConfig
import com.owtbackstage.core.AppController
import com.owtbackstage.core.FileLaunchStorage
import com.owtbackstage.core.LaunchCache
import com.owtbackstage.core.OkHttpTransport
import com.owtbackstage.core.SessionAuthority
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import java.io.File

/**
 * Holds the one controller for the life of the process, so a rotation or a trip through the
 * browser never starts a second session or a second refresh.
 */
class BackstageApplication : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** The launch ran once for this process (the activity is recreated on rotation). */
    var started = false

    /** The activity has been in front once: later returns check whether the list is stale. */
    var foregrounded = false

    val controller: AppController by lazy {
        val config = AppConfig(BuildConfig.BACKSTAGE_ORIGIN)
        val transport = OkHttpTransport()
        val authority = SessionAuthority(config, KeystoreTokenStore(noBackupFilesDir), transport)
        val cache = LaunchCache(FileLaunchStorage(File(noBackupFilesDir, "launch/snapshot.json")))
        AppController(config, authority, ApiClient(config, authority, transport), cache)
    }
}
