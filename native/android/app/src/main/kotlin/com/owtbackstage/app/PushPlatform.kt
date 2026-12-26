package com.owtbackstage.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.owtbackstage.core.KeyValueStore
import com.owtbackstage.core.PushAuthorization
import com.owtbackstage.core.PushChannel
import com.owtbackstage.core.PushUnavailable
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * The phone's half of push: Firebase, the channels, the permission and drawing a notification. The rules
 * (when to ask for a token, when to tell the server) live in core's `PushRegistrar`, where the tests reach them.
 *
 * Firebase is started here by hand from the values the build read out of `google-services.json`, instead of
 * by Google's services plugin, so a build without the file still works: [start] then answers false and no push
 * row ever shows.
 */
object PushPlatform {
    /** The notification's link inside the app (the web path the server sends as `data.path`). */
    const val PATH_EXTRA = "path"
    /**
     * What the push is about: its category (`data.kind`) and its title (`data.title`), so its page opens on that part. The
     * system hands over the push's `data` and nothing else, so both travel there, app open or closed.
     */
    const val KIND_EXTRA = "kind"
    const val TITLE_EXTRA = "title"

    private const val PREFS = "push"
    private const val ASKED_KEY = "push.asked"
    private const val SPLIT_KEY = "push.channels.split"

    /** This build was made with `google-services.json`. */
    val configured: Boolean get() = BuildConfig.FIREBASE_APP_ID.isNotEmpty()

    /**
     * Starts Firebase once, if this build has it. Auto-init stays off (manifest), so starting it makes no token:
     * the token is asked for only by [token], when someone is signed in and notifications are allowed.
     */
    fun start(context: Context): Boolean {
        if (!configured) return false
        if (FirebaseApp.getApps(context).isNotEmpty()) return true
        val options = FirebaseOptions.Builder()
            .setApplicationId(BuildConfig.FIREBASE_APP_ID)
            .setApiKey(BuildConfig.FIREBASE_API_KEY)
            .setProjectId(BuildConfig.FIREBASE_PROJECT_ID)
            .setGcmSenderId(BuildConfig.FIREBASE_SENDER_ID)
            .build()
        return runCatching { FirebaseApp.initializeApp(context, options) }.isSuccess
    }

    /**
     * The one channel every push can land on, made at the process's start if the phone does not have it, so it is there
     * before the first push, even one that arrives while the app is closed. The person's own come with [setChannels].
     */
    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(PushChannel.MAIN) == null) manager.createNotificationChannel(made(PushChannel.Plain))
    }

    /**
     * The channels of whoever is signed in. Made again it only takes a new name and description: the sound, the silence and
     * the importance a person chose are theirs and stay. The first time, a new one starts no louder than the only one there
     * was ([PushChannel.startsAt]); after that [PushChannel.MAIN] is Alabanza's, and turning it off says nothing about
     * a ministry someone joins later. One of a ministry they do not have goes from the phone's settings; should they join it later, Android brings it back
     * as they left it.
     */
    fun setChannels(context: Context, channels: List<PushChannel>) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        val split = prefs(context).getBoolean(SPLIT_KEY, false)
        channels.forEach { channel ->
            // Only a new one: Android also turns down a channel that is there, if the person never touched it.
            val first = if (!split && manager.getNotificationChannel(channel.id) == null) manager.getNotificationChannel(PushChannel.MAIN) else null
            manager.createNotificationChannel(made(channel, PushChannel.startsAt(first?.importance, NotificationManager.IMPORTANCE_DEFAULT)))
        }
        if (!split) prefs(context).edit().putBoolean(SPLIT_KEY, true).apply()
        (PushChannel.IDS - channels.map { it.id }.toSet()).forEach { manager.deleteNotificationChannel(it) }
    }

    private fun made(channel: PushChannel, importance: Int = NotificationManager.IMPORTANCE_DEFAULT) =
        NotificationChannel(channel.id, channel.name, importance).apply { description = channel.description }

    /**
     * What the phone allows. Android 13+ has no «never asked» answer of its own, so the app remembers that it asked
     * ([markAsked]); before 13 notifications start allowed. Every channel turned off counts as off too, since nothing
     * would show; one of them is a choice, not a problem to fix.
     */
    fun authorization(context: Context): PushAuthorization {
        val manager = NotificationManagerCompat.from(context)
        if (manager.areNotificationsEnabled()) {
            val channels = PushChannel.IDS.mapNotNull { manager.getNotificationChannel(it) }
            return if (channels.isNotEmpty() && channels.all { it.importance == NotificationManager.IMPORTANCE_NONE }) {
                PushAuthorization.Denied
            } else {
                PushAuthorization.Authorized
            }
        }
        val needsPrompt = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        return if (needsPrompt && !prefs(context).getBoolean(ASKED_KEY, false)) PushAuthorization.NotDetermined else PushAuthorization.Denied
    }

    /** The name its settings show for [channel] when that one is turned off; null when it can show, or is not there. */
    fun silenced(context: Context, channel: String): String? =
        NotificationManagerCompat.from(context).getNotificationChannel(channel)
            ?.takeIf { it.importance == NotificationManager.IMPORTANCE_NONE }?.name?.toString()

    /** The prompt has run once: from now on «not allowed» means turned off, with the phone's settings as the way back. */
    fun markAsked(context: Context) {
        prefs(context).edit().putBoolean(ASKED_KEY, true).apply()
    }

    /** True when «Activar» should show the system prompt (13+); before 13 there is no prompt, only settings. */
    val promptExists: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU

    /** This install's FCM token. */
    suspend fun token(): String {
        if (FirebaseApp.getApps(appContext ?: throw PushUnavailable()).isEmpty()) throw PushUnavailable()
        return suspendCancellableCoroutine<String> { cont ->
            FirebaseMessaging.getInstance().token
                .addOnSuccessListener { cont.resume(it.orEmpty()) }
                .addOnFailureListener { cont.resumeWithException(it) }
        }
    }

    /** Forget this install's FCM token at Google: a push to it then fails, whatever the server still holds. */
    suspend fun deleteToken() {
        if (FirebaseApp.getApps(appContext ?: return).isEmpty()) return
        suspendCancellableCoroutine<Unit> { cont ->
            FirebaseMessaging.getInstance().deleteToken()
                .addOnSuccessListener { cont.resume(Unit) }
                .addOnFailureListener { cont.resumeWithException(it) }
        }
    }

    /**
     * A push that arrived while the app is open (closed, the system draws it from the manifest's defaults). Tapping
     * it brings the app forward with [PATH_EXTRA], as the system's own notification does with `data.path`. [channel]: the
     * one the server named; the main one when this phone does not have it, as the system does too.
     */
    fun show(context: Context, title: String?, body: String?, path: String?, kind: String? = null, channel: String? = null) {
        if (title.isNullOrEmpty() && body.isNullOrEmpty()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            path?.let { putExtra(PATH_EXTRA, it) }
            kind?.let { putExtra(KIND_EXTRA, it) }
            title?.let { putExtra(TITLE_EXTRA, it) }
        }
        val id = (System.currentTimeMillis() and 0x7fffffff).toInt()
        val tap = PendingIntent.getActivity(context, id, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val manager = NotificationManagerCompat.from(context)
        val on = channel?.takeIf { manager.getNotificationChannel(it) != null } ?: PushChannel.MAIN
        val notification = NotificationCompat.Builder(context, on)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(ContextCompat.getColor(context, R.color.notification_accent))
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
        runCatching { manager.notify(id, notification) }
    }

    /** The registrar's memory (snooze, last post, a pending token delete), kept across launches. */
    fun store(context: Context): KeyValueStore = PrefsStore(prefs(context))

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Set by the application at launch, so the suspend calls need no context of their own. */
    internal var appContext: Context? = null

    private class PrefsStore(private val prefs: SharedPreferences) : KeyValueStore {
        override fun get(key: String): String? = prefs.getString(key, null)
        override fun set(key: String, value: String?) {
            prefs.edit().apply { if (value == null) remove(key) else putString(key, value) }.apply()
        }
    }
}
