package com.owtbackstage.app

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.owtbackstage.core.Phase
import kotlinx.coroutines.launch

/**
 * Firebase's door into the app. A push that arrives while the app is closed never reaches here: the system draws
 * it itself. This sees the ones that arrive while the app is open (drawn here, like the iPhone's banner in front)
 * and a token that Firebase changed.
 */
class PushService : FirebaseMessagingService() {
    private val app get() = application as BackstageApplication

    override fun onNewToken(token: String) {
        app.scope.launch { app.push.tokenRefreshed(token) }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val shown = message.notification
        PushPlatform.show(
            this, shown?.title, shown?.body, message.data[PushPlatform.PATH_EXTRA], message.data[PushPlatform.KIND_EXTRA],
            channel = shown?.channelId,
        )
        // The bell counts it now, and again shortly (the iPhone's `pushArrived`).
        app.scope.launch {
            if (app.controller.state.value.phase is Phase.SignedIn) app.notices.pushArrived()
        }
    }
}
