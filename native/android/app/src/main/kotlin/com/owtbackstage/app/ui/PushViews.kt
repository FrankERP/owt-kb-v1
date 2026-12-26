package com.owtbackstage.app.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.PushAuthorization
import com.owtbackstage.core.PushCopy
import com.owtbackstage.core.PushState
import com.owtbackstage.core.PushTestOutcome

/**
 * Inicio's «Activa las notificaciones» (the iPhone's `PushInviteRow`): only while the phone has never asked and
 * «Ahora no» is not snoozing it. «Activar» runs the phone's prompt.
 */
@Composable
fun PushInviteRow(state: PushState, now: Long, enable: () -> Unit, notNow: () -> Unit, modifier: Modifier = Modifier) {
    AnimatedVisibility(state.showsInvite(now), modifier, enter = Motion.Appear, exit = Motion.Vanish) {
        val shape = RoundedCornerShape(PanelRadius)
        Column(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(BS.accent.copy(alpha = 0.05f))
                .border(1.dp, BS.accent.copy(alpha = 0.25f), shape)
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                PushIcon(LineIcons.bellRing)
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(PushCopy.INVITE_TITLE, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
                    Text(PushCopy.INVITE_BODY, style = bsBody(13), color = BS.inkMuted)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                BrandButton(PushCopy.ENABLE, enable, Modifier.weight(1f))
                Box(
                    Modifier
                        .defaultMinSize(minHeight = 50.dp)
                        .clip(RoundedCornerShape(25.dp))
                        .clickable(role = Role.Button, onClick = notNow)
                        .padding(horizontal = 16.dp),
                    contentAlignment = Alignment.Center,
                ) { Text(PushCopy.NOT_NOW, style = bsBody(16, BodyWeight.Semibold), color = BS.inkMuted) }
            }
        }
    }
}

/**
 * The profile's notification rows (the iPhone's `PushProfileRows`): «Activar notificaciones» before the phone has
 * asked, «Notificaciones apagadas» with «Abrir ajustes» when they are off, and «Probar notificación» with its answer
 * when allowed. Nothing until the phone's answer has been read, and nothing in a build without Firebase.
 */
@Composable
fun PushProfileRows(state: PushState, enable: () -> Unit, openSettings: () -> Unit, test: () -> Unit) {
    if (!state.available) return
    when (state.authorization) {
        null -> Unit
        PushAuthorization.NotDetermined -> PushRow(LineIcons.bell, PushCopy.ENABLE_NOTIFICATIONS, onClick = enable)
        PushAuthorization.Denied ->
            PushRow(LineIcons.bellOff, PushCopy.OFF_TITLE, PushCopy.OFF_BODY, action = PushCopy.OPEN_SETTINGS, onClick = openSettings)
        PushAuthorization.Authorized -> Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PushRow(LineIcons.bellRing, PushCopy.TEST, busy = state.testing, onClick = test)
            state.testOutcome?.let { outcome ->
                Column(
                    Modifier.fillMaxWidth().padding(horizontal = 4.dp).semantics(mergeDescendants = true) {},
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(outcome.line, style = bsBody(14, BodyWeight.Semibold), color = if (outcome.delivered) BS.positive else BS.warning)
                    outcome.detail?.takeIf { it.isNotEmpty() }?.let { Text(it, style = bsBody(12), color = BS.inkDim) }
                }
                if (outcome is PushTestOutcome.Silenced) TextAction(PushCopy.OPEN_SETTINGS, openSettings)
            }
        }
    }
}

@Composable
private fun PushRow(
    icon: ImageVector,
    title: String,
    subtitle: String? = null,
    action: String? = null,
    busy: Boolean = false,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(PanelRadius)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = !busy, role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(BS.accent.copy(alpha = 0.05f))
            .border(1.dp, BS.accent.copy(alpha = 0.25f), shape)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PushIcon(icon)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            subtitle?.let { Text(it, style = bsBody(13), color = BS.inkDim) }
        }
        when {
            busy -> CircularProgressIndicator(Modifier.size(18.dp), color = BS.accent, strokeWidth = 2.dp)
            action != null -> Text(action, style = bsBody(14, BodyWeight.Semibold), color = BS.accent)
            else -> LineIcon(LineIcons.chevronRight, 14.dp, BS.inkDim)
        }
    }
}

@Composable
private fun PushIcon(icon: ImageVector) {
    Box(
        Modifier.size(32.dp).clip(RoundedCornerShape(8.dp)).background(BS.accent.copy(alpha = 0.14f)),
        contentAlignment = Alignment.Center,
    ) { LineIcon(icon, 16.dp, BS.accent) }
}

/** What the rows read in a drawing test, or a build without push. */
internal val NoPush = kotlinx.coroutines.flow.MutableStateFlow(PushState())

/** What a tapped push's path reads when there is no app around (a drawing test). */
internal val NoPushOpen = kotlinx.coroutines.flow.MutableStateFlow<com.owtbackstage.core.PushOpen?>(null)
