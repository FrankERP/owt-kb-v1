package com.owtbackstage.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.os.Bundle
import android.util.Log
import android.util.SizeF
import android.util.TypedValue
import android.widget.RemoteViews
import com.owtbackstage.app.ui.DarkColors
import com.owtbackstage.app.ui.LightColors
import com.owtbackstage.core.AppController
import com.owtbackstage.core.NextUp
import com.owtbackstage.core.PictureBudget
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** The three of them. [cells]: the size to draw while the launcher has not said one. */
internal enum class WidgetKind(val provider: Class<out HomeWidget>, val cells: SizeF) {
    Next(NextServiceWidget::class.java, SizeF(165f, 165f)),
    Setlist(SetlistWidget::class.java, SizeF(345f, 165f)),
    Dates(DatesWidget::class.java, SizeF(345f, 165f)),
}

/**
 * A widget of the home screen. What it says is [NextUp], read from the copy the phone keeps for a launch with no signal, so
 * it asks nothing of the network and a sign-out empties it; how it looks is [WidgetPicture] (ADR-0116).
 *
 * Redrawn when the app reads the services or the session changes ([BackstageApplication]), when its size changes, and by
 * Android every half hour (`res/xml`, the least it allows), so the days go on with the app closed. Its colours are the
 * phone's light or dark, not the app's own «Apariencia»: it lives on the phone's screen.
 */
abstract class HomeWidget : AppWidgetProvider() {
    internal abstract val kind: WidgetKind

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = later(context) { HomeWidgets.refresh(it, kind, ids) }

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle?) =
        later(context) { HomeWidgets.refresh(it, kind, intArrayOf(id)) }

    /** On the app's worker: it reads a file. */
    protected fun later(context: Context, work: suspend (BackstageApplication) -> Unit) {
        val app = context.applicationContext as BackstageApplication
        // Null when a test calls the receiver by itself.
        val done: BroadcastReceiver.PendingResult? = goAsync()
        app.scope.launch {
            try {
                work(app)
            } finally {
                done?.finish()
            }
        }
    }
}

/** «Tu próximo servicio». Its name and its xml's are the first version's, so one already placed stays where it is. */
class NextServiceWidget : HomeWidget() {
    override val kind: WidgetKind get() = WidgetKind.Next
}

/** «Setlist»: the next service's songs; on a weekend with two services, SÁB and DOM change the day in place. */
class SetlistWidget : HomeWidget() {
    override val kind: WidgetKind get() = WidgetKind.Setlist

    override fun onReceive(context: Context, intent: Intent) {
        val date = intent.getStringExtra(DATE)
        if (intent.action != CHOOSE || date == null) return super.onReceive(context, intent)
        later(context) { app ->
            app.weekendPick.choose(date, AppController.cdmxDay(System.currentTimeMillis()))
            HomeWidgets.refresh(app, kind)
        }
    }

    companion object {
        const val CHOOSE = "com.owtbackstage.app.widget.CHOOSE_DAY"
        const val DATE = "date"
    }
}

/** «Tus fechas»: the next ones as faders, higher the nearer. */
class DatesWidget : HomeWidget() {
    override val kind: WidgetKind get() = WidgetKind.Dates
}

internal object HomeWidgets {
    /** One at a time and in order, so what was read first is never the last one drawn. */
    val turn = Mutex()

    /** Draws every one of them again. Reads a file: on the app's worker. */
    suspend fun refresh(app: BackstageApplication) = WidgetKind.entries.forEach { refresh(app, it) }

    suspend fun refresh(app: BackstageApplication, kind: WidgetKind, only: IntArray? = null) {
        turn.withLock {
            // A phone with no widgets at all has no manager either.
            val manager = AppWidgetManager.getInstance(app) ?: return
            val ids = only ?: manager.getAppWidgetIds(ComponentName(app, kind.provider))
            if (ids.isEmpty()) return
            val now = System.currentTimeMillis()
            val what = NextUp.from(app.launchCache.load(), now)
            val chosen = app.weekendPick.current(what, AppController.cdmxDay(now))
            // Drawing is the slow part, and the one worker is also what opens the app: it does not wait for it.
            withContext(Dispatchers.Default) {
                for (id in ids) {
                    // Whatever the launcher answers, the app goes on.
                    runCatching { manager.updateAppWidget(id, views(app, kind, what, chosen, sizes(app, kind, manager.getAppWidgetOptions(id)))) }
                        .onFailure { Log.w("HomeWidgets", "$kind was not drawn", it) }
                }
            }
        }
    }

    /**
     * The sizes this one may have, in dp, four at most: the phone upright and lying down, or a foldable's. The one that shows
     * now goes first, which is the one drawn whole when they weigh too much together ([PictureBudget]); on a foldable that is
     * the folded screen's, and the open one may be drawn less sharp.
     */
    fun sizes(context: Context, kind: WidgetKind, options: Bundle?): List<SizeF> {
        @Suppress("DEPRECATION") // The one that names its class is Android 13's.
        val reported = options?.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES).orEmpty()
        fun side(name: String) = options?.getInt(name)?.toFloat() ?: 0f
        val sizes = reported.ifEmpty {
            listOf(
                SizeF(side(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), side(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT)),
                SizeF(side(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH), side(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT)),
            )
        }.filter { it.width > 0 && it.height > 0 }.distinct()
        val lying = context.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        return sizes.sortedBy { if (lying) -it.width else it.width }.take(4).ifEmpty { listOf(kind.cells) }
    }

    fun views(context: Context, kind: WidgetKind, what: NextUp, chosen: String?, sizes: List<SizeF>): RemoteViews {
        val screen = context.resources.displayMetrics
        val pixels = sizes.map { (it.width * screen.density).toLong() * (it.height * screen.density).toLong() }
        val sharpness = PictureBudget.sharpness(pixels, screen.widthPixels.toLong() * screen.heightPixels)
        val each = sizes.zip(sharpness) { size, share -> size to views(context, kind, what, chosen, size, screen.density * share) }
        // The launcher takes the one for the size it has, also when the phone turns with the app closed.
        return each.singleOrNull()?.second ?: RemoteViews(each.toMap())
    }

    private fun views(context: Context, kind: WidgetKind, what: NextUp, chosen: String?, size: SizeF, density: Float): RemoteViews {
        val light = WidgetPicture.draw(context, kind, what, chosen, size, LightColors, density)
        val dark = WidgetPicture.draw(context, kind, what, chosen, size, DarkColors, density)
        return RemoteViews(context.packageName, R.layout.home_widget).apply {
            // Android shows the one for the phone's light or dark by itself, also with the app closed.
            setIcon(R.id.widget_picture, "setImageIcon", Icon.createWithBitmap(light.bitmap), Icon.createWithBitmap(dark.bitmap))
            removeAllViews(R.id.widget_taps)
            for (tap in light.taps) addView(R.id.widget_taps, place(context, tap))
        }
    }

    private fun place(context: Context, tap: WidgetTap) = RemoteViews(context.packageName, R.layout.home_widget_tap).apply {
        val dp = TypedValue.COMPLEX_UNIT_DIP
        setViewLayoutWidth(R.id.widget_tap, tap.box.width(), dp)
        setViewLayoutHeight(R.id.widget_tap, tap.box.height(), dp)
        setViewLayoutMargin(R.id.widget_tap, RemoteViews.MARGIN_LEFT, tap.box.left, dp)
        setViewLayoutMargin(R.id.widget_tap, RemoteViews.MARGIN_TOP, tap.box.top, dp)
        setContentDescription(R.id.widget_tap, tap.says)
        setOnClickPendingIntent(R.id.widget_tap, if (tap.day != null) choose(context, tap.day) else open(context, tap.path))
    }

    /**
     * The way of a tapped push: the app comes forward and opens [path], once its services are read. Its 1 is its own (the
     * mix's notification has 0), and since Android does not look at the path to tell two of these apart, each one carries
     * it as its identifier too: without it every song would open the last one drawn.
     */
    fun open(context: Context, path: String?): PendingIntent {
        val open = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            identifier = path ?: "/"
            path?.let { putExtra(PushPlatform.PATH_EXTRA, it) }
        }
        return PendingIntent.getActivity(context, 1, open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    /** SÁB or DOM: back to the widget itself, which nobody outside the app can call. */
    fun choose(context: Context, date: String): PendingIntent {
        val choose = Intent(context, SetlistWidget::class.java).setAction(SetlistWidget.CHOOSE).setIdentifier(date).putExtra(SetlistWidget.DATE, date)
        return PendingIntent.getBroadcast(context, 2, choose, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }
}
