package com.owtbackstage.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import com.owtbackstage.core.NextUp
import com.owtbackstage.core.ServiceDay
import kotlinx.coroutines.launch

/**
 * «Tu próximo servicio» on the home screen: how long until it, when, the seat; a tap opens it. What it says is [NextUp],
 * read from the copy the phone keeps for a launch with no signal, so it asks nothing of the network and a sign-out empties it.
 *
 * Redrawn when the app reads the services or the session changes ([BackstageApplication]), and by Android every half hour
 * (`next_service_widget.xml`, the least it allows), so the days go on with the app closed. Its colours are the phone's light
 * or dark, not the app's own «Apariencia»: it lives on the phone's screen.
 */
class NextServiceWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val app = context.applicationContext as BackstageApplication
        val done = goAsync()
        app.scope.launch {
            try {
                refresh(app)
            } finally {
                done.finish()
            }
        }
    }

    companion object {
        /** Draws every one of them again. Reads a file: on the app's worker. */
        fun refresh(app: BackstageApplication) {
            // A phone with no widgets at all has no manager either.
            val manager = AppWidgetManager.getInstance(app) ?: return
            val ids = manager.getAppWidgetIds(ComponentName(app, NextServiceWidget::class.java))
            if (ids.isEmpty()) return
            val views = views(app, NextUp.from(app.launchCache.load(), System.currentTimeMillis()))
            // Whatever the launcher answers, the app goes on.
            runCatching { manager.updateAppWidget(ids, views) }
        }

        fun views(context: Context, next: NextUp): RemoteViews = RemoteViews(context.packageName, R.layout.next_service_widget).apply {
            val service = next as? NextUp.Service
            setViewVisibility(R.id.next_service, if (service == null) View.GONE else View.VISIBLE)
            setViewVisibility(R.id.next_words, if (service == null) View.VISIBLE else View.GONE)
            when (next) {
                is NextUp.Words -> setTextViewText(R.id.next_words, next.text)
                is NextUp.Service -> {
                    val (weekday, day, month) = ServiceDay.leaf(next.date)
                    setTextViewText(R.id.next_weekday, weekday)
                    setTextViewText(R.id.next_day, day)
                    setTextViewText(R.id.next_month, month)
                    setTextViewText(R.id.next_countdown, next.countdown)
                    setTextViewText(R.id.next_time, next.time)
                    setTextViewText(R.id.next_seat, next.seat)
                    setTextViewText(R.id.next_note, next.note.orEmpty())
                    setViewVisibility(R.id.next_note, if (next.note == null) View.GONE else View.VISIBLE)
                }
            }
            setContentDescription(android.R.id.background, if (service != null) service.spoken else (next as NextUp.Words).text)
            setOnClickPendingIntent(android.R.id.background, tap(context, service?.path))
        }

        /**
         * The way of a tapped push: the app comes forward and opens [path], once its services are read. Its 1 is its own:
         * Android tells two of these apart by the number and not by the path, and the mix's notification has 0.
         */
        private fun tap(context: Context, path: String?): PendingIntent {
            val open = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                path?.let { putExtra(PushPlatform.PATH_EXTRA, it) }
            }
            return PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        }
    }
}
