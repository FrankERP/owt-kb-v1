package com.owtbackstage.app

import android.app.PendingIntent
import android.content.Intent
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService

/**
 * Keeps a rehearsal mix sounding with the screen off and puts its controls on the lock screen, the
 * notification shade, headphones and the car: the MediaSession around the app's one player ([MixAudio]).
 * Media3 shows the notification and keeps the service in the foreground while the mix plays.
 *
 * The player belongs to the app, not to this service: closing the notification or the system stopping the
 * service never loses the mix the app is showing.
 */
@OptIn(UnstableApi::class)
class MixService : MediaSessionService() {
    private var session: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val app = application as BackstageApplication
        val player = app.mixAudio.player ?: run {
            stopSelf()
            return
        }
        // Tapping the notification brings the app back where it was.
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        session = MediaSession.Builder(this, player).setSessionActivity(open).build().also { addSession(it) }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? = session

    /** The app swiped away from the recent apps: a paused mix goes with it; one that plays keeps going. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val player = session?.player
        if (player == null || !player.playWhenReady || player.mediaItemCount == 0) {
            (application as BackstageApplication).mixPlayer.stop()
            stopSelf()
        }
    }

    override fun onDestroy() {
        session?.let {
            removeSession(it)
            it.release()
        }
        session = null
        super.onDestroy()
    }
}
