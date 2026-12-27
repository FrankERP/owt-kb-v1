package com.owtbackstage.app.ui

import android.content.Context
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.owtbackstage.app.BuildConfig
import com.owtbackstage.app.PrefsKeyValueStore
import com.owtbackstage.core.AppConfig
import com.owtbackstage.core.AppRelease
import com.owtbackstage.core.AppUpdate
import com.owtbackstage.core.AppUpdateChecker
import com.owtbackstage.core.AppUpdateCopy
import com.owtbackstage.core.AppUpgrade
import com.owtbackstage.core.OkHttpTransport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// The APK lives outside any store (ADR-0105): the web's /android page hands it out. Two ways in: a quiet strip when a
// newer build is out (the app looks at most once a day, `AppUpdateChecker`), and the button on «Actualiza Backstage»
// when the server says this build is too old. Both open the page in the browser; Android itself then installs the new
// APK over this one, keeping the session and everything kept on the phone.

/**
 * One checker for the process: its own transport and preferences file, so it needs nothing from the session and
 * runs even signed out. Built on first use from whichever screen asks.
 */
private object AppUpdateHolder {
    @Volatile private var checker: AppUpdateChecker? = null

    fun get(context: Context): AppUpdateChecker = checker ?: synchronized(this) {
        checker ?: AppUpdateChecker(
            AppConfig(BuildConfig.BACKSTAGE_ORIGIN),
            OkHttpTransport(),
            PrefsKeyValueStore(context.applicationContext, "app_update"),
            BuildConfig.VERSION_CODE,
        ).also { checker = it }
    }
}

/** The /android page on this build's origin: where «Descargar» goes. */
fun androidPageUrl(): String = AppConfig(BuildConfig.BACKSTAGE_ORIGIN).url(AppUpdate.PAGE_PATH)

/** «Versión 1.1.0 (12)»: this APK's versionName and versionCode (the release workflow's run number). */
fun appVersionLine(): String = AppUpdateCopy.version(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE)

/**
 * «Hay una versión nueva de Backstage»: under the top bar while a newer APK is out and nobody said «Ahora no» to it.
 * The look runs off the main thread and never holds up the page; when it fails nothing shows.
 */
@Composable
fun AppUpdateStrip(modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val checker = remember { AppUpdateHolder.get(context) }
    // Nothing until the look (on the IO thread) answers: even the kept answer is read from disk.
    var offer by remember { mutableStateOf<AppRelease?>(null) }
    LaunchedEffect(checker) {
        offer = withContext(Dispatchers.IO) { runCatching { checker.check() }.getOrNull() }
    }
    val uri = LocalUriHandler.current
    val shown = offer
    AnimatedVisibility(shown != null, modifier, enter = Motion.Appear, exit = Motion.Vanish) {
        // Kept while it fades out, so the words do not vanish before the strip does.
        val release = remember { shown } ?: return@AnimatedVisibility
        AppUpdateStripContent(
            release,
            download = { runCatching { uri.openUri(checker.pageUrl) } },
            later = {
                checker.putOff(release)
                offer = null
            },
        )
    }
}

/** The strip's look, apart from the look itself so a drawing test can show it. */
@Composable
fun AppUpdateStripContent(release: AppRelease, download: () -> Unit, later: () -> Unit, modifier: Modifier = Modifier) {
    val tone = BS.accent
    Column(
        modifier
            .fillMaxWidth()
            .background(tone.copy(alpha = 0.06f))
            .drawBehind { drawRect(tone, size = Size(2.dp.toPx(), size.height)) }
            .padding(start = 14.dp, end = 8.dp, top = 10.dp, bottom = 4.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LineIcon(LineIcons.smartphone, 16.dp, tone, Modifier.padding(top = 2.dp))
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("${AppUpdateCopy.TITLE} (${release.versionName})", style = bsBody(14, BodyWeight.Semibold), color = BS.ink)
                Text(AppUpdateCopy.DETAIL, style = bsBody(13), color = BS.inkMuted)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.End)) {
            StripAction(AppUpdateCopy.LATER, BS.inkDim, later)
            StripAction(AppUpdateCopy.DOWNLOAD, tone, download)
        }
    }
}

@Composable
private fun StripAction(text: String, color: Color, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(14, BodyWeight.Semibold),
        color = color,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick)
            .defaultMinSize(minHeight = 40.dp)
            .padding(horizontal = 10.dp, vertical = 10.dp),
    )
}

/** «Descargar la versión nueva» on «Actualiza Backstage»: opens the /android page, where the new APK is. */
@Composable
fun UpgradeDownloadButton(pageUrl: String = androidPageUrl(), modifier: Modifier = Modifier) {
    val uri = LocalUriHandler.current
    BrandButton(AppUpgrade.DOWNLOAD, onClick = { runCatching { uri.openUri(pageUrl) } }, modifier = modifier, icon = LineIcons.arrowUpRight)
}
