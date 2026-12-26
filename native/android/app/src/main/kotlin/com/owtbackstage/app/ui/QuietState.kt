package com.owtbackstage.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

/** The icons of [QuietState]; something with an icon of its own (a calendar, a bell) takes that one. */
object QuietIcon {
    val Empty get() = AdminIcons.inbox
    val Failed get() = AdminIcons.alertCircle
    val Offline get() = LineIcons.wifiOff
    val Closed get() = EditIcons.lock
    val NoMatch get() = LineIcons.search
}

/**
 * What a screen or a list says when it has nothing to show: a small icon, one sentence, one thing to do. The same layout
 * when there is nothing yet, when a read failed, with no connection and when the door is closed, so none of them shouts
 * louder than the others. A line inside a screen that does show something stays a line ([QuietLine]).
 */
@Composable
fun QuietState(
    text: String,
    icon: ImageVector = QuietIcon.Empty,
    modifier: Modifier = Modifier,
    action: String = "Intentar de nuevo",
    run: (() -> Unit)? = null,
) {
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 420.dp).padding(horizontal = 24.dp, vertical = 36.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            LineIcon(icon, 24.dp, BS.inkDim)
            Text(text, style = bsBody(16), color = BS.inkMuted, textAlign = TextAlign.Center)
            if (run != null) BrandButton(action, run, Modifier.padding(top = 4.dp), wide = false)
        }
    }
}
