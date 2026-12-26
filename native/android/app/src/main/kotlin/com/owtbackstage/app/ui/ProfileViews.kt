package com.owtbackstage.app.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.CalendarFeed
import com.owtbackstage.core.ConnectedDevice
import com.owtbackstage.core.EmailPrefRows
import com.owtbackstage.core.Me
import com.owtbackstage.core.MemberActivityCopy
import com.owtbackstage.core.PrefRow
import com.owtbackstage.core.ProfileCopy
import com.owtbackstage.core.ProfileState
import com.owtbackstage.core.ProfileWrite
import com.owtbackstage.core.ReauthOutcome
import com.owtbackstage.core.AccountDeletionCopy
import com.owtbackstage.core.PushPrefRows
import com.owtbackstage.core.ThemePref
import com.owtbackstage.core.sharesActivity
import kotlinx.coroutines.delay

// «Tu perfil»'s blocks (the iPhone's ProfileViews.swift): one card per group, switches that move at once, and the
// failure lines under their own block. The sheet itself (ProfileSheet in Screens.kt) lays them out.

/** What the blocks ask of the app: each runs on the app's worker; [saveAlias] answers so the dialog can close. */
class ProfileHandlers(
    val retry: () -> Unit = {},
    val saveAlias: (String, (ProfileWrite<*>) -> Unit) -> Unit = { _, _ -> },
    val setPushPref: (String, Boolean) -> Unit = { _, _ -> },
    val setEmailPref: (String, Boolean) -> Unit = { _, _ -> },
    val chooseTheme: (ThemePref) -> Unit = {},
    val rotateFeed: () -> Unit = {},
    val closeDevice: (String, (Boolean) -> Unit) -> Unit = { _, _ -> },
    val saveEmail: (String, (ProfileWrite<*>) -> Unit) -> Unit = { _, _ -> },
    val changePassword: (String?, String, (ProfileWrite<*>) -> Unit) -> Unit = { _, _, _ -> },
    /** Whether the last read said the sign-in is recent: the email and password forms offer «Volver a entrar» first. */
    val signedInRecently: () -> Boolean = { false },
    val reenter: ((ReauthOutcome) -> Unit) -> Unit = { it(ReauthOutcome.NotCompleted) },
    val pickPhoto: () -> Unit = {},
    val askToDelete: () -> Unit = {},
    val cancelDelete: () -> Unit = {},
    val confirmDelete: () -> Unit = {},
    val deleteReauthRenewed: () -> Unit = {},
    val deletionClosed: () -> Unit = {},
)

@Composable
fun ProfileSection(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title.uppercase(), style = bsBody(12, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.padding(start = 4.dp))
        content()
    }
}

@Composable
private fun ProfileCard(content: @Composable ColumnScope.() -> Unit) {
    val shape = RoundedCornerShape(PanelRadius)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(BS.card).border(1.dp, BS.ink.copy(alpha = 0.08f), shape),
        content = content,
    )
}

@Composable
private fun ProfileDivider() {
    Box(Modifier.fillMaxWidth().padding(start = 14.dp).height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
}

@Composable
private fun ProfileRow(
    title: String,
    value: String? = null,
    detail: String? = null,
    icon: ImageVector? = null,
    valueColor: Color = BS.inkMuted,
    titleColor: Color = BS.ink,
    onClick: (() -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .semantics(mergeDescendants = true) {}
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        icon?.let { LineIcon(it, 18.dp, BS.accent) }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = titleColor)
            value?.let { Text(it, style = bsBody(14), color = valueColor) }
            detail?.let { Text(it, style = bsBody(12), color = BS.inkDim) }
        }
        when {
            trailing != null -> trailing()
            onClick != null -> LineIcon(LineIcons.chevronRight, 14.dp, BS.inkDim)
        }
    }
}

@Composable
private fun ProfileLine(text: String, color: Color = BS.inkDim) {
    Text(text, style = bsBody(13), color = color, modifier = Modifier.padding(horizontal = 4.dp))
}

@Composable
private fun SkeletonRows(count: Int) {
    ProfileCard {
        repeat(count) { index ->
            if (index > 0) ProfileDivider()
            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                SkeletonBlock(width = 90.dp, height = 14.dp)
                SkeletonBlock(width = 160.dp, height = 12.dp)
            }
        }
    }
}

@Composable
private fun LoadFailed(line: String, retry: () -> Unit) {
    ProfileCard {
        ProfileRow(line, ProfileCopy.RETRY, valueColor = BS.accent, icon = LineIcons.refresh, onClick = retry)
    }
}

// Perfil

@Composable
fun ProfileInfoBlock(me: Me, state: ProfileState, handlers: ProfileHandlers) {
    // Saveable (Fable review 2026-12-23): a rotation, a theme change or a trip to Chrome for «Volver a entrar» that
    // recreates the activity keeps the dialog open with what was typed.
    var editingAlias by rememberSaveable { mutableStateOf(false) }
    var editingEmail by rememberSaveable { mutableStateOf(false) }
    val settings = state.settings
    when {
        settings == null && state.phase is ProfileState.Phase.Failed -> LoadFailed((state.phase as ProfileState.Phase.Failed).line, handlers.retry)
        settings == null -> SkeletonRows(2)
        else -> ProfileCard {
            ProfileRow("Alias", settings.alias?.takeIf { it.isNotBlank() } ?: "Sin alias", onClick = { editingAlias = true })
            ProfileDivider()
            ProfileRow("Correo", settings.email ?: "Sin correo", onClick = { editingEmail = true })
            if (me.ministryLabels.isNotEmpty()) {
                ProfileDivider()
                ProfileRow("Ministerios", me.ministryLabels.joinToString(" · "))
            }
        }
    }
    if (me.sharesActivity) ProfileLine(MemberActivityCopy.PROFILE_LINE)
    if (editingAlias) AliasDialog(settings?.alias.orEmpty(), handlers.saveAlias) { editingAlias = false }
    if (editingEmail) EmailDialog(settings?.email.orEmpty(), handlers) { editingEmail = false }
}

@Composable
private fun AliasDialog(current: String, save: (String, (ProfileWrite<*>) -> Unit) -> Unit, close: () -> Unit) {
    var alias by rememberSaveable { mutableStateOf(current) }
    var saving by remember { mutableStateOf(false) }
    var line by remember { mutableStateOf<String?>(null) }
    fun submit() {
        if (saving) return
        saving = true
        line = null
        save(alias.trim()) { outcome ->
            saving = false
            when (outcome) {
                is ProfileWrite.Saved<*> -> close()
                is ProfileWrite.Refused -> line = outcome.line
                else -> line = ProfileCopy.NOT_SAVED
            }
        }
    }
    AlertDialog(
        onDismissRequest = { if (!saving) close() },
        containerColor = BS.raised,
        title = { Text("Alias", style = bsBody(18, BodyWeight.Semibold), color = BS.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Cómo te ve el equipo. Vacío usa tu nombre.", style = bsBody(14), color = BS.inkMuted)
                OutlinedTextField(
                    value = alias,
                    onValueChange = { alias = it },
                    singleLine = true,
                    placeholder = { Text("Tu alias", color = BS.inkDim) },
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { submit() }),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = BS.ink,
                        unfocusedTextColor = BS.ink,
                        focusedBorderColor = BS.accent,
                        cursorColor = BS.accent,
                    ),
                )
                line?.let { Text(it, style = bsBody(13), color = BS.warning, modifier = Modifier.announced()) }
            }
        },
        confirmButton = {
            TextButton(onClick = ::submit, enabled = !saving) {
                if (saving) CircularProgressIndicator(Modifier.size(16.dp), color = BS.accent, strokeWidth = 2.dp)
                else Text("Guardar", style = bsBody(16, BodyWeight.Semibold), color = BS.accent)
            }
        },
        dismissButton = {
            TextButton(onClick = close, enabled = !saving) { Text("Cancelar", style = bsBody(16), color = BS.inkMuted) }
        },
    )
}

@Composable
private fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedTextColor = BS.ink,
    unfocusedTextColor = BS.ink,
    focusedBorderColor = BS.accent,
    cursorColor = BS.accent,
    focusedLabelColor = BS.accent,
    unfocusedLabelColor = BS.inkMuted,
)

/** «Volver a entrar»: the second sign-in, in Chrome, for a change that hands over the account. [line] shows how it ended. */
@Composable
fun ReauthCard(reason: String, reenter: ((ReauthOutcome) -> Unit) -> Unit, renewed: () -> Unit, line: (String, Boolean) -> Unit) {
    var busy by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(PanelRadius)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(BS.warning.copy(alpha = 0.06f)).border(1.dp, BS.warning.copy(alpha = 0.3f), shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LineIcon(LineIcons.shield, 18.dp, BS.warning)
            Text(reason, style = bsBody(14), color = BS.ink, modifier = Modifier.weight(1f))
        }
        BrandButton(ProfileCopy.REAUTH_ACTION, onClick = {
            busy = true
            reenter { outcome ->
                busy = false
                line(outcome.line, outcome.good)
                if (outcome == ReauthOutcome.Renewed) renewed()
            }
        }, modifier = Modifier.fillMaxWidth(), busy = busy, enabled = !busy)
    }
}

/** A form in a dialog: its title, its fields, «Guardar» and «Cancelar». */
@Composable
private fun FormDialog(title: String, saving: Boolean, canSave: Boolean, save: () -> Unit, close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    AlertDialog(
        onDismissRequest = { if (!saving) close() },
        containerColor = BS.raised,
        title = { Text(title, style = bsBody(18, BodyWeight.Semibold), color = BS.ink) },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp), content = content) },
        confirmButton = {
            TextButton(onClick = save, enabled = canSave && !saving) {
                if (saving) CircularProgressIndicator(Modifier.size(16.dp), color = BS.accent, strokeWidth = 2.dp)
                else Text("Guardar", style = bsBody(16, BodyWeight.Semibold), color = if (canSave) BS.accent else BS.inkDim)
            }
        },
        dismissButton = { TextButton(onClick = close, enabled = !saving) { Text("Cancelar", style = bsBody(16), color = BS.inkMuted) } },
    )
}

@Composable
private fun EmailDialog(current: String, handlers: ProfileHandlers, close: () -> Unit) {
    var email by rememberSaveable { mutableStateOf(current) }
    var saving by remember { mutableStateOf(false) }
    var needsReauth by remember { mutableStateOf(!handlers.signedInRecently()) }
    var line by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val trimmed = email.trim()
    val canSave = trimmed.isNotEmpty() && !trimmed.equals(current, ignoreCase = true)
    fun submit() {
        if (saving || !canSave) return
        saving = true
        line = null
        handlers.saveEmail(trimmed) { outcome ->
            saving = false
            when (outcome) {
                is ProfileWrite.Saved<*> -> close()
                ProfileWrite.ReauthRequired -> {
                    needsReauth = true
                    line = ProfileCopy.REAUTH_NEEDED to false
                }
                is ProfileWrite.Refused -> line = outcome.line to false
                ProfileWrite.Failed -> line = ProfileCopy.NOT_SAVED to false
            }
        }
    }
    FormDialog("Correo", saving, canSave, ::submit, close) {
        if (needsReauth) ReauthCard(ProfileCopy.REAUTH_EMAIL, handlers.reenter, renewed = { needsReauth = false }) { text, good -> line = text to good }
        Text("Con este correo entras y te llegan los avisos.", style = bsBody(14), color = BS.inkMuted)
        OutlinedTextField(
            value = email,
            onValueChange = { email = it },
            singleLine = true,
            placeholder = { Text("tu@correo.com", color = BS.inkDim) },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, autoCorrectEnabled = false, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
            colors = fieldColors(),
        )
        line?.let { (text, good) -> Text(text, style = bsBody(13), color = if (good) BS.positive else BS.warning) }
    }
}

@Composable
private fun PasswordDialog(hasPassword: Boolean, handlers: ProfileHandlers, close: () -> Unit) {
    var current by remember { mutableStateOf("") }
    var next by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    var needsReauth by remember { mutableStateOf(!handlers.signedInRecently()) }
    var line by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val canSave = next.isNotEmpty() && confirm.isNotEmpty() && (!hasPassword || current.isNotEmpty())
    fun submit() {
        if (saving || !canSave) return
        if (next.length < ProfileCopy.PASSWORD_MIN) {
            line = ProfileCopy.PASSWORD_TOO_SHORT to false
            return
        }
        if (next != confirm) {
            line = ProfileCopy.PASSWORD_MISMATCH to false
            return
        }
        saving = true
        line = null
        handlers.changePassword(if (hasPassword) current else null, next) { outcome ->
            saving = false
            when (outcome) {
                is ProfileWrite.Saved<*> -> close()
                ProfileWrite.ReauthRequired -> {
                    needsReauth = true
                    line = ProfileCopy.REAUTH_NEEDED to false
                }
                is ProfileWrite.Refused -> line = outcome.line to false
                ProfileWrite.Failed -> line = ProfileCopy.NOT_SAVED to false
            }
        }
    }
    @Composable
    fun secret(value: String, label: String, onChange: (String) -> Unit, done: Boolean = false) = OutlinedTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        label = { Text(label) },
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false, imeAction = if (done) ImeAction.Done else ImeAction.Next),
        keyboardActions = KeyboardActions(onDone = { submit() }),
        colors = fieldColors(),
    )
    FormDialog(if (hasPassword) "Cambiar contraseña" else "Establecer contraseña", saving, canSave, ::submit, close) {
        if (needsReauth) ReauthCard(ProfileCopy.REAUTH_PASSWORD, handlers.reenter, renewed = { needsReauth = false }) { text, good -> line = text to good }
        Text(
            if (hasPassword) "Para entrar con tu correo. Tu sesión actual no se cierra."
            else "Establece una contraseña para iniciar sesión con tu correo además de Google.",
            style = bsBody(14),
            color = BS.inkMuted,
        )
        if (hasPassword) secret(current, "Contraseña actual", { current = it })
        secret(next, "Nueva contraseña (mín. 8 caracteres)", { next = it })
        secret(confirm, "Repetir contraseña", { confirm = it }, done = true)
        line?.let { (text, good) -> Text(text, style = bsBody(13), color = if (good) BS.positive else BS.warning) }
    }
}

/** «Cambiar foto» under the face: the phone's picker, then the upload; its own line when it fails. */
@Composable
fun PhotoChange(state: ProfileState, handlers: ProfileHandlers) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            ProfileCopy.PHOTO_CHANGE,
            style = bsBody(14, BodyWeight.Semibold),
            color = if (state.photoBusy) BS.inkDim else BS.accent,
            modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = !state.photoBusy, role = Role.Button, onClick = handlers.pickPhoto).padding(6.dp),
        )
        if (state.photoBusy) CircularProgressIndicator(Modifier.size(14.dp), color = BS.accent, strokeWidth = 2.dp)
    }
    state.photoLine?.let { Text(it, style = bsBody(13), color = BS.warning, modifier = Modifier.announced()) }
}

// Seguridad: la contraseña y «Eliminar mi cuenta»

@Composable
fun SecurityBlock(state: ProfileState, handlers: ProfileHandlers) {
    val settings = state.settings ?: return
    var editingPassword by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    ProfileCard {
        ProfileRow(
            "Contraseña",
            if (settings.hasPassword) "Cambiar contraseña" else "Establecer contraseña",
            detail = if (settings.hasPassword) null else "Para entrar con tu correo además de Google.",
            onClick = { editingPassword = true },
        )
        ProfileDivider()
        ProfileRow(AccountDeletionCopy.ROW, titleColor = BS.negative, onClick = { deleting = true })
    }
    if (editingPassword) PasswordDialog(settings.hasPassword, handlers) { editingPassword = false }
    if (deleting) {
        DeleteAccountScreen(state, handlers) {
            deleting = false
            handlers.deletionClosed()
        }
    }
}

/**
 * «Eliminar mi cuenta»: what goes and what stays, then the question. The screen sends nothing; only the question's
 * «Eliminar» sends the one POST.
 */
@Composable
private fun DeleteAccountScreen(state: ProfileState, handlers: ProfileHandlers, close: () -> Unit) {
    val d = state.deletion
    Dialog(onDismissRequest = { if (!d.sending) close() }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        DeleteAccountContent(state, handlers, close, Modifier.fillMaxSize())
    }
    if (d.confirming) {
        AlertDialog(
            onDismissRequest = handlers.cancelDelete,
            containerColor = BS.raised,
            title = { Text(AccountDeletionCopy.ALERT_TITLE, style = bsBody(18, BodyWeight.Semibold), color = BS.ink) },
            text = { Text(AccountDeletionCopy.ALERT_MESSAGE, style = bsBody(14), color = BS.inkMuted) },
            confirmButton = {
                TextButton(onClick = handlers.confirmDelete) { Text(AccountDeletionCopy.ALERT_CONFIRM, style = bsBody(16, BodyWeight.Semibold), color = BS.negative) }
            },
            dismissButton = { TextButton(onClick = handlers.cancelDelete) { Text(AccountDeletionCopy.ALERT_CANCEL, style = bsBody(16), color = BS.inkMuted) } },
        )
    }
}

// Notificaciones

@Composable
private fun SwitchesBlock(
    title: String,
    subtitle: String,
    sections: List<Pair<String?, List<PrefRow>>>,
    state: ProfileState,
    value: (String) -> Boolean,
    set: (String, Boolean) -> Unit,
    footnote: String?,
    line: String?,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = bsBody(16, BodyWeight.Semibold), color = BS.ink)
            Text(subtitle, style = bsBody(13), color = BS.inkMuted)
        }
        when {
            state.settings != null -> {
                sections.forEach { (sectionTitle, rows) ->
                    sectionTitle?.let {
                        Text(it.uppercase(), style = bsBody(11, BodyWeight.Semibold), color = BS.inkDim, modifier = Modifier.padding(start = 4.dp, top = 4.dp))
                    }
                    ProfileCard {
                        rows.forEachIndexed { index, row ->
                            if (index > 0) ProfileDivider()
                            val saving = row.field in state.savingPrefs
                            val on = value(row.field)
                            ProfileRow(
                                row.label,
                                detail = row.hint,
                                onClick = if (saving) null else ({ set(row.field, !on) }),
                                trailing = {
                                    Switch(
                                        checked = on,
                                        onCheckedChange = { set(row.field, it) },
                                        enabled = !saving,
                                        colors = SwitchDefaults.colors(
                                            checkedThumbColor = BS.base,
                                            checkedTrackColor = BS.accent,
                                            uncheckedThumbColor = BS.inkMuted,
                                            uncheckedTrackColor = BS.ink.copy(alpha = 0.08f),
                                            uncheckedBorderColor = BS.ink.copy(alpha = 0.2f),
                                        ),
                                    )
                                },
                            )
                        }
                    }
                }
                footnote?.let { ProfileLine(it) }
                line?.let { ProfileLine(it, BS.warning) }
            }
            state.phase is ProfileState.Phase.Failed -> Unit
            else -> SkeletonRows(2)
        }
    }
}

@Composable
fun PushPrefsBlock(me: Me, state: ProfileState, handlers: ProfileHandlers) {
    SwitchesBlock(
        ProfileCopy.PUSH_TITLE,
        ProfileCopy.PUSH_SUBTITLE,
        PushPrefRows.sections(me.role, me.ministries).map { it.title to it.rows },
        state,
        value = { state.settings?.pushPref(it) ?: true },
        set = handlers.setPushPref,
        footnote = ProfileCopy.PUSH_FOOTNOTE,
        line = state.pushLine,
    )
}

@Composable
fun EmailPrefsBlock(me: Me, state: ProfileState, handlers: ProfileHandlers) {
    SwitchesBlock(
        ProfileCopy.EMAIL_TITLE,
        ProfileCopy.EMAIL_SUBTITLE,
        listOf(null to EmailPrefRows.visible(me.role)),
        state,
        value = { state.settings?.emailPref(it) ?: true },
        set = handlers.setEmailPref,
        footnote = null,
        line = state.emailLine,
    )
}

// Calendario

/** Whether the profile shows «Calendario»: ready, or unavailable for someone in Alabanza (it is news only to them). */
fun showsCalendar(me: Me, state: ProfileState): Boolean = when (state.settings?.calendar) {
    is CalendarFeed.Ready -> true
    is CalendarFeed.Unavailable -> "worship" in me.ministries
    null -> false
}

@Composable
fun CalendarBlock(state: ProfileState, handlers: ProfileHandlers) {
    val feed = state.settings?.calendar ?: return
    if (feed is CalendarFeed.Unavailable) {
        ProfileLine(feed.message)
        return
    }
    feed as CalendarFeed.Ready
    var mine by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var howOpen by remember { mutableStateOf(false) }
    var confirmRotate by remember { mutableStateOf(false) }
    val uri = LocalUriHandler.current
    val context = LocalContext.current
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
    ProfileLine(
        "Suscríbete y tus servicios aparecen en el calendario de tu teléfono, con canciones, tonos y equipo. Se actualiza solo; los servicios donde te toca servir llevan una ⭐.",
        BS.inkMuted,
    )
    Segments(
        listOf(Segment(false, "Todos"), Segment(true, "Solo los míos")),
        selected = mine,
        onSelect = { mine = it },
        modifier = Modifier.fillMaxWidth(),
    )
    ProfileCard {
        ProfileRow("Google Calendar", "Abre la suscripción en Google", icon = LineIcons.globe, onClick = {
            runCatching { uri.openUri(if (mine) feed.urls.googleMine else feed.urls.googleAll) }
        })
        ProfileDivider()
        ProfileRow(
            if (copied) ProfileCopy.FEED_COPIED else "Copiar enlace",
            "Para cualquier otro calendario",
            icon = if (copied) LineIcons.check else LineIcons.copy,
            onClick = felt(Haptic.Toggle) {
                copyText(context, if (mine) feed.urls.mine else feed.urls.all)
                copied = true
            },
        )
    }
    if (feed.preview) {
        ProfileLine(
            "Estás en dev: Google no puede suscribirse a este enlace (dev está protegido). Solo sirve «Copiar enlace» para probarlo. Ojo: dev y producción comparten datos, así que «Generar un enlace nuevo» aquí también cambia tu enlace de producción.",
            BS.warning,
        )
    }
    Row(
        Modifier.clip(RoundedCornerShape(8.dp)).clickable(role = Role.Button) { howOpen = !howOpen }.padding(4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text("¿Cómo funciona?", style = bsBody(14, BodyWeight.Semibold), color = BS.accent)
        LineIcon(if (howOpen) LineIcons.chevronUp else LineIcons.chevronDown, 14.dp, BS.accent)
    }
    if (howOpen) {
        ProfileLine(
            "Google Calendar se agrega desde una computadora (calendar.google.com) o con el botón de arriba; después aparece también en tu celular. Google revisa los cambios cada varias horas. «Solo los míos» trae únicamente los servicios donde te toca servir. El enlace es personal: no lo compartas.",
            BS.inkMuted,
        )
    }
    Row(
        Modifier.clip(RoundedCornerShape(8.dp)).clickable(enabled = !state.feedBusy, role = Role.Button) { confirmRotate = true }.padding(4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(if (state.feedBusy) "Generando…" else "Generar un enlace nuevo", style = bsBody(14, BodyWeight.Semibold), color = BS.warning)
        if (state.feedBusy) CircularProgressIndicator(Modifier.size(14.dp), color = BS.warning, strokeWidth = 2.dp)
    }
    state.feedLine?.let { ProfileLine(it, if (it == ProfileCopy.FEED_ROTATED) BS.positive else BS.warning) }
    if (confirmRotate) {
        ConfirmDialog(
            title = "¿Generar un enlace nuevo?",
            body = "El enlace actual dejará de funcionar y tu calendario dejará de actualizarse hasta que te suscribas con el nuevo. Úsalo si compartiste el enlace por error.",
            confirm = "Generar enlace nuevo",
            onConfirm = {
                confirmRotate = false
                handlers.rotateFeed()
            },
            onDismiss = { confirmRotate = false },
        )
    }
}

private fun copyText(context: Context, text: String) {
    context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Calendario de Backstage", text))
}

// Apariencia

@Composable
fun AppearanceBlock(state: ProfileState, handlers: ProfileHandlers) {
    Text("Tema", style = bsBody(14, BodyWeight.Semibold), color = BS.inkMuted, modifier = Modifier.padding(start = 4.dp))
    Segments(
        ThemePref.entries.map { Segment(it, it.label) },
        selected = state.theme,
        onSelect = handlers.chooseTheme,
        modifier = Modifier.fillMaxWidth(),
    )
    ProfileLine(state.themeLine ?: ProfileCopy.THEME_FOOTNOTE, if (state.themeLine == null) BS.inkDim else BS.warning)
}

// Seguridad: «Dispositivos conectados»

@Composable
fun DevicesBlock(state: ProfileState, handlers: ProfileHandlers) {
    var confirming by remember { mutableStateOf<ConnectedDevice?>(null) }
    var closedLine by remember { mutableStateOf<String?>(null) }
    val settings = state.settings
    if (settings == null) {
        if (state.phase !is ProfileState.Phase.Failed) SkeletonRows(1)
        return
    }
    Text("Dispositivos conectados", style = bsBody(14, BodyWeight.Semibold), color = BS.inkMuted, modifier = Modifier.padding(start = 4.dp))
    val devices = settings.devices
    if (devices == null) {
        ProfileLine(ProfileCopy.DEVICES_UNAVAILABLE)
    } else {
        ProfileCard {
            devices.forEachIndexed { index, device ->
                if (index > 0) ProfileDivider()
                ProfileRow(
                    if (device.current) "Este teléfono" else "App Backstage en ${device.platformLabel}",
                    device.dates,
                    icon = LineIcons.smartphone,
                    trailing = {
                        when {
                            device.current -> Text("En uso", style = bsBody(13, BodyWeight.Semibold), color = BS.positive)
                            state.closingDevice == device.id ->
                                CircularProgressIndicator(Modifier.size(16.dp), color = BS.accent, strokeWidth = 2.dp)
                            else -> Text(
                                "Cerrar sesión ahí",
                                style = bsBody(14, BodyWeight.Semibold),
                                color = if (state.closingDevice == null) BS.accent else BS.inkDim,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .clickable(enabled = state.closingDevice == null, role = Role.Button) { confirming = device }
                                    .padding(horizontal = 4.dp, vertical = 10.dp),
                            )
                        }
                    },
                )
            }
        }
    }
    (state.deviceLine ?: closedLine)?.let { ProfileLine(it, if (state.deviceLine != null) BS.warning else BS.positive) }
    confirming?.let { device ->
        ConfirmDialog(
            title = "¿Cerrar la sesión en ese dispositivo?",
            body = "Esa app tendrá que volver a entrar.",
            confirm = "Cerrar sesión ahí",
            onConfirm = {
                confirming = null
                closedLine = null
                handlers.closeDevice(device.id) { closed -> if (closed) closedLine = ProfileCopy.DEVICE_CLOSED }
            },
            onDismiss = { confirming = null },
        )
    }
}

// Privacidad y ayuda (the App Store's Guideline 5.1.1(i), kept the same on Android)

@Composable
fun LegalBlock(privacyUrl: String, supportUrl: String) {
    val uri = LocalUriHandler.current
    ProfileCard {
        ProfileRow(ProfileCopy.PRIVACY, ProfileCopy.PRIVACY_DETAIL, icon = LineIcons.shield, onClick = { runCatching { uri.openUri(privacyUrl) } })
        ProfileDivider()
        ProfileRow(ProfileCopy.SUPPORT, ProfileCopy.SUPPORT_DETAIL, icon = LineIcons.help, onClick = { runCatching { uri.openUri(supportUrl) } })
    }
}

@Composable
private fun ConfirmDialog(title: String, body: String, confirm: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = BS.raised,
        title = { Text(title, style = bsBody(18, BodyWeight.Semibold), color = BS.ink) },
        text = { Text(body, style = bsBody(14), color = BS.inkMuted) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(confirm, style = bsBody(16, BodyWeight.Semibold), color = BS.warning) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancelar", style = bsBody(16), color = BS.inkMuted) } },
    )
}

/** The screen's page, apart from its window so a drawing test can show it. */
@Composable
fun DeleteAccountContent(state: ProfileState, handlers: ProfileHandlers, close: () -> Unit, modifier: Modifier = Modifier) {
    val d = state.deletion
    var reauthLine by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    Column(
        modifier.background(BS.base).verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(AccountDeletionCopy.TITLE, style = bsDisplay(28), color = BS.ink, modifier = Modifier.weight(1f))
            TextButton(onClick = close, enabled = !d.sending) { Text(AccountDeletionCopy.ALERT_CANCEL, style = bsBody(16), color = BS.inkMuted) }
        }
        Text(AccountDeletionCopy.EXPLANATION, style = bsBody(15), color = BS.inkMuted)
        if (d.needsReauth) {
            ReauthCard(AccountDeletionCopy.REAUTH, handlers.reenter, renewed = handlers.deleteReauthRenewed) { text, good -> reauthLine = text to good }
        }
        reauthLine?.let { (text, good) -> Text(text, style = bsBody(13), color = if (good) BS.positive else BS.warning) }
        d.line?.let { Text(it, style = bsBody(14), color = BS.warning, modifier = Modifier.announced()) }
        DangerButton(
            if (d.offersRetry) AccountDeletionCopy.RETRY else AccountDeletionCopy.BUTTON,
            onClick = handlers.askToDelete,
            modifier = Modifier.fillMaxWidth(),
            enabled = !d.sending && !d.needsReauth,
        )
        if (d.sending) CircularProgressIndicator(Modifier.size(20.dp).align(Alignment.CenterHorizontally), color = BS.warning, strokeWidth = 2.dp)
    }
}

/** What the sheet reads in a drawing test with no store. */
internal val NoProfile = kotlinx.coroutines.flow.MutableStateFlow(ProfileState())
