@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.BasicAlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.owtbackstage.core.AppToast
import com.owtbackstage.core.Library
import com.owtbackstage.core.LibraryLede
import com.owtbackstage.core.LibrarySong
import com.owtbackstage.core.SongArtistChoice
import com.owtbackstage.core.SongCatalogRead
import com.owtbackstage.core.SongChartRow
import com.owtbackstage.core.SongEditCopy
import com.owtbackstage.core.SongEditFinish
import com.owtbackstage.core.SongEditLinkRow
import com.owtbackstage.core.SongEditorController
import com.owtbackstage.core.SongField
import com.owtbackstage.core.SongForm
import com.owtbackstage.core.SongKeys
import com.owtbackstage.core.SongTextEdit
import com.owtbackstage.core.SongTextEdits
import com.owtbackstage.core.Transpose

// «Nueva canción» and «Editar canción» (the iPhone's SongEditViews.swift, N-S1 D9): a full-height sheet over the
// Biblioteca or a song's page, in the web's order (Título, Artistas, Tono · BPM · Compás, Letra, Acordes, Tutoriales, Links
// de referencia, the two URLs, Etiquetas, «Eliminar canción»), with its own sheets for the lyric (the section and
// bold/italic bar), a chart and the artist picker. Every answer, check, rebase and write lives in core's SongEdit.kt
// (SongEditorController); this file only draws it.
//
// As Conversation.kt says, [SongEditorSheet] takes its controller and an [AdminRunner], collects the StateFlow itself and
// hands every suspend call to the runner; the content composables take plain values, so a test can draw them.
//
// The Biblioteca's own pieces for managers (the «+» beside its title, «Editar» beside a song page's close, the «Sin letra»
// switch of its «Filtros» and the manager's lede) are at the end, as standalone composables.

// MARK: The sheet

/** What the editor's content asks of its host. */
class SongEditorHandlers(
    val edit: ((SongForm) -> SongForm) -> Unit = {},
    val retry: () -> Unit = {},
    val addArtist: () -> Unit = {},
    val openLyrics: () -> Unit = {},
    /** A chart row to edit, or a new one (`chartKey` null). */
    val openChart: (SongChartRow) -> Unit = {},
    /** «+ Crear «x»» in the tag picker: the new tag, or null when it was refused (the editor's line says why). */
    val createTag: (String, (SongCatalogRead.Tag?) -> Unit) -> Unit = { _, done -> done(null) },
    val askDelete: () -> Unit = {},
)

/**
 * «Nueva canción» (`SongEditorController(SongEditorController.Calls.live(api, app, library), songId = null)`) or «Editar
 * canción» (`songId` = the song page's `detail.song.id`), one controller per opening. Shown as a full-height sheet over
 * the Biblioteca or the song's page; it reads the song and the catalog itself. «Cancelar» asks «¿Descartar los cambios?»
 * when something is typed; a swipe never throws away what was typed. When the editor ends (saved, created, deleted, or
 * the song is gone), [finished] hears how and [close] runs: the host opens the new song's page after a create, follows a
 * renamed slug after a save, and closes the page after a delete. Toasts («Canción guardada», «Canción creada»…) go out
 * through [toast]. The Biblioteca reads itself again through the controller's calls.
 */
@Composable
fun SongEditorSheet(
    controller: SongEditorController,
    runner: AdminRunner,
    toast: (AppToast) -> Unit,
    close: () -> Unit,
    finished: (SongEditFinish) -> Unit = {},
) {
    val state by controller.state.collectAsState()
    var askLeave by remember(controller) { mutableStateOf(false) }
    var lyricsOpen by remember(controller) { mutableStateOf(false) }
    var chartOpen by remember(controller) { mutableStateOf<SongChartRow?>(null) }
    var artistOpen by remember(controller) { mutableStateOf(false) }

    LaunchedEffect(controller) { runner.act { controller.load() } }
    LaunchedEffect(state.toast) {
        // A toast that comes with the end goes out below, before the sheet closes.
        if (state.finish != null) return@LaunchedEffect
        val line = state.toast ?: return@LaunchedEffect
        toast(line)
        controller.consumeToast()
    }
    LaunchedEffect(state.finish) {
        val finish = state.finish ?: return@LaunchedEffect
        controller.state.value.toast?.let { line ->
            toast(line)
            controller.consumeToast()
        }
        finished(finish)
        close()
    }
    HapticOn(state.saves, Haptic.Done)

    val busy = state.editor.saving || state.deleting
    val tryClose = {
        if (!busy) {
            if (state.asksBeforeLeaving) askLeave = true else close()
        }
    }
    AdminSheet(
        onDismiss = tryClose,
        canHide = !state.locked,
        bar = {
            AdminSheetBar(
                title = state.title,
                leading = SongEditCopy.CANCEL,
                onLeading = tryClose,
                leadingEnabled = !busy,
                trailing = state.editor.saveLabel,
                onTrailing = { runner.act { controller.save() } },
                trailingEnabled = state.canSave,
            )
        },
    ) {
        SongEditorContent(
            state = state,
            handlers = SongEditorHandlers(
                edit = controller::edit,
                retry = { runner.act { controller.load() } },
                addArtist = { artistOpen = true },
                openLyrics = { lyricsOpen = true },
                openChart = { chartOpen = it },
                createTag = { name, done -> runner.perform({ controller.createTag(name) }, done) },
                askDelete = controller::askDelete,
            ),
        )
    }

    if (askLeave) {
        EditConfirmDialog(
            title = SongEditCopy.LEAVE_QUESTION,
            message = null,
            confirm = SongEditCopy.DISCARD,
            cancel = SongEditCopy.KEEP_EDITING,
            destructive = true,
            onConfirm = close,
            onDismiss = { askLeave = false },
        )
    }
    if (state.confirmDelete) {
        EditConfirmDialog(
            title = state.editor.deleteQuestion,
            message = state.editor.deleteMessage,
            confirm = SongEditCopy.DELETE,
            cancel = SongEditCopy.CANCEL,
            destructive = true,
            onConfirm = { runner.act { controller.delete() } },
            onDismiss = controller::dismissDelete,
        )
    }
    if (lyricsOpen) {
        SongLyricsSheet(state.editor.form.lyrics, { text -> controller.edit { it.copy(lyrics = text) } }) { lyricsOpen = false }
    }
    chartOpen?.let { row ->
        SongChartSheet(
            row = row,
            stored = state.editor.storedChartKey(row),
            done = { edited ->
                controller.edit { form ->
                    val index = form.charts.indexOfFirst { it.id == edited.id }
                    form.copy(charts = if (index >= 0) form.charts.toMutableList().also { it[index] = edited } else form.charts + edited)
                }
            },
            remove = { controller.edit { form -> form.copy(charts = form.charts.filter { it.id != row.id }) } },
            close = { chartOpen = null },
        )
    }
    if (artistOpen) {
        SongArtistSheet(
            authors = state.catalog?.authors.orEmpty(),
            chosen = state.editor.form.artists,
            pick = { choice -> controller.edit { it.copy(artists = it.artists + choice) } },
            close = { artistOpen = false },
        )
    }
}

/** The editor's body by phase: the read on its way, «Solo quienes administran…», a failed read, or the form. */
@Composable
fun SongEditorContent(state: SongEditorController.State, handlers: SongEditorHandlers) {
    when (val phase = state.phase) {
        SongEditorController.Phase.Loading -> AdminSpinner()
        SongEditorController.Phase.Forbidden -> QuietState(SongEditCopy.FORBIDDEN, QuietIcon.Closed)
        is SongEditorController.Phase.Failed -> QuietState(phase.message, QuietIcon.Failed, run = handlers.retry)
        SongEditorController.Phase.Ready -> SongEditorForm(state, handlers)
    }
}

@Composable
private fun SongEditorForm(state: SongEditorController.State, handlers: SongEditorHandlers) {
    val editor = state.editor
    val form = editor.form
    val problems = editor.problems
    // What is typed during a save would be lost when the sheet closes on success.
    val on = !editor.saving && !state.deleting
    val edit = handlers.edit
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 48.dp), verticalArrangement = Arrangement.spacedBy(30.dp)) {
        SongNotices(editor.lines, editor.error)
        SongSection(SongField.Title.label, listOf(SongField.Title), editor.conflicts, problems) {
            AdminField(form.title, { v -> edit { it.copy(title = v) } }, SongEditCopy.TITLE_PLACEHOLDER, enabled = on)
        }
        SongSection(SongField.Artists.label, listOf(SongField.Artists), editor.conflicts, problems) {
            if (form.artists.isNotEmpty()) {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    form.artists.forEachIndexed { index, artist ->
                        AdminChip(artist.name, selected = true, removable = true, enabled = on, onClick = {
                            edit { f -> f.copy(artists = f.artists.filterIndexed { i, _ -> i != index }) }
                        })
                    }
                }
            } else if (editor.legacyArtist.isNotEmpty()) {
                Text(SongEditCopy.legacyArtist(editor.legacyArtist), style = bsBody(14), color = BS.inkDim)
            }
            SongAddAction(SongEditCopy.ADD_ARTIST, on, handlers.addArtist)
        }
        SongSection(SongEditCopy.KEY_BPM_TIMESIG, listOf(SongField.Key, SongField.Bpm, SongField.TimeSig), editor.conflicts, problems) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                SongKeyField(form.key, editor.base.key, enabled = on) { v -> edit { it.copy(key = v) } }
                AdminField(form.bpm, { v -> edit { it.copy(bpm = v) } }, "BPM", Modifier.width(110.dp), keyboard = KeyboardType.Decimal, enabled = on)
                SongTimeSigField(form.timeSig, editor.base.timeSig, Modifier.weight(1f), enabled = on) { v -> edit { it.copy(timeSig = v) } }
            }
        }
        SongSection(SongField.Lyrics.label, listOf(SongField.Lyrics), editor.conflicts, problems) {
            SongLyricsCard(form.lyrics, editor.lyricsEditable, enabled = on, onClick = handlers.openLyrics)
            AdminHint(if (editor.lyricsEditable) SongEditCopy.LYRICS_HINT else SongEditCopy.LYRICS_LOCKED)
        }
        SongSection(SongField.Charts.label, listOf(SongField.Charts), editor.conflicts, problems) {
            form.charts.forEach { row -> SongChartLine(row, enabled = on) { handlers.openChart(row) } }
            SongAddAction(SongEditCopy.ADD_CHART, on) { handlers.openChart(SongChartRow(chartKey = null, key = form.key, content = "")) }
            if (form.charts.isNotEmpty() && form.lyrics.isNotBlank()) AdminHint(SongEditCopy.CHARTS_HIDE_LYRICS)
        }
        if (!editor.creating) {
            SongSection(SongField.Tutorials.label, listOf(SongField.Tutorials), editor.conflicts, problems) {
                SongLinkRows(form.tutorials, "Título", SongEditCopy.ADD_TUTORIAL, enabled = on) { rows -> edit { it.copy(tutorials = rows) } }
            }
        }
        SongSection(SongField.Links.label, listOf(SongField.Links), editor.conflicts, problems) {
            SongLinkRows(form.links, SongEditCopy.LINK_LABEL_PLACEHOLDER, SongEditCopy.ADD_LINK, enabled = on) { rows -> edit { it.copy(links = rows) } }
        }
        SongSection(SongEditCopy.MUSICAL_REFERENCE, listOf(SongField.MusicalReferenceUrl), editor.conflicts, problems) {
            AdminField(form.musicalReferenceUrl, { v -> edit { it.copy(musicalReferenceUrl = v) } }, "https://", keyboard = KeyboardType.Uri, enabled = on)
            HttpsHint(form.musicalReferenceUrl)
        }
        SongSection(SongEditCopy.LYRICS_VIDEO, listOf(SongField.LyricsVideoUrl), editor.conflicts, problems) {
            AdminField(form.lyricsVideoUrl, { v -> edit { it.copy(lyricsVideoUrl = v) } }, "https://", keyboard = KeyboardType.Uri, enabled = on)
            HttpsHint(form.lyricsVideoUrl)
        }
        SongSection(SongField.Tags.label, listOf(SongField.Tags), editor.conflicts, problems) {
            SongTagPicker(state.catalog?.tags.orEmpty(), form.tagIds, enabled = on, onChosen = { ids -> edit { it.copy(tagIds = ids) } }, create = handlers.createTag)
        }
        if (editor.showsDelete) {
            Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SongDeleteButton(deleting = state.deleting, referenced = editor.usedBy > 0, enabled = state.canDelete, onClick = handlers.askDelete)
                editor.deleteHint?.let { AdminHint(it) }
            }
        }
    }
}

/** The lines over the form (the Studio draft, the last notice, the last error) on one amber card. */
@Composable
private fun SongNotices(lines: List<String>, error: String?) {
    if (lines.isEmpty()) return
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(BS.warning.copy(alpha = 0.10f)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        lines.forEach { line ->
            val isError = line == error
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LineIcon(if (isError) PeopleIcons.alert else PeopleIcons.info, 16.dp, if (isError) BS.negative else BS.warning, Modifier.padding(top = 2.dp))
                Text(line, style = bsBody(14), color = BS.ink)
            }
        }
    }
}

/** A field's section: its title (with the amber mark when it also changed elsewhere), the field, its problems in red. */
@Composable
private fun SongSection(
    title: String,
    fields: List<SongField>,
    conflicts: List<SongField>,
    problems: Map<SongField, String>,
    content: @Composable ColumnScope.() -> Unit,
) {
    val marked = fields.any { it in conflicts }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.weight(1f)) { SheetTitle(title, hairline = true) }
            if (marked) LineIcon(LineIcons.warning, 13.dp, BS.warning, Modifier.semantics { contentDescription = "También cambió en otro lado" })
        }
        content()
        fields.mapNotNull { problems[it] }.forEach { Text(it, style = bsBody(13), color = BS.negative) }
    }
}

/** «+ Agregar artista», «+ Agregar acorde»… */
@Composable
private fun SongAddAction(text: String, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .enabledLook(enabled)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .defaultMinSize(minHeight = 44.dp)
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        LineIcon(LineIcons.plus, 15.dp, BS.accent)
        Text(text, style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
    }
}

@Composable
private fun HttpsHint(value: String) {
    if (value.trim().lowercase().startsWith("http://")) AdminHint(SongEditCopy.HTTPS_ONLY)
}

/** The lyric's first four lines on a card, «Editar letra» under them; a Studio-only lyric shows but does not open. */
@Composable
private fun SongLyricsCard(lyrics: String, editable: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    val preview = lyrics.split("\n").filter { it.isNotEmpty() }.take(4).joinToString("\n")
    Column(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = editable && enabled, role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            preview.ifEmpty { SongEditCopy.NO_LYRICS },
            style = bsBody(15),
            color = if (preview.isEmpty()) BS.inkDim else BS.ink,
            maxLines = 4,
            overflow = TextOverflow.Ellipsis,
        )
        if (editable) Text(SongEditCopy.EDIT_LYRICS, style = bsBody(14, BodyWeight.Semibold), color = BS.accent)
    }
}

/** A chart in the list: its key, its first line in monospace, a chevron. */
@Composable
private fun SongChartLine(row: SongChartRow, enabled: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(shape)
            .background(BS.card)
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        KeyPill(row.key.ifEmpty { "—" })
        Text(
            row.content.split("\n").firstOrNull()?.takeIf { it.isNotEmpty() } ?: SongEditCopy.NO_CONTENT,
            style = bsBody(14).copy(fontFamily = FontFamily.Monospace),
            color = BS.inkMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        LineIcon(LineIcons.chevronRight, 12.dp, BS.inkDim)
    }
}

/** «Eliminar canción»: red, or grey while the song is in a service or proposal; «Eliminando…» while it runs. */
@Composable
private fun SongDeleteButton(deleting: Boolean, referenced: Boolean, enabled: Boolean, onClick: () -> Unit) {
    val tone = if (referenced) BS.inkDim else BS.negative
    Row(
        Modifier
            .fillMaxWidth()
            .defaultMinSize(minHeight = 48.dp)
            .enabledLook(enabled || deleting)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .border(1.dp, tone.copy(alpha = 0.5f), CircleShape),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        if (deleting) CircularProgressIndicator(Modifier.size(16.dp), color = BS.negative, strokeWidth = 2.dp)
        Text(if (deleting) SongEditCopy.DELETING else SongEditCopy.DELETE, style = bsBody(16, BodyWeight.Semibold), color = tone)
    }
}

// MARK: Tono and Compás

/** The key as a rose pill-box that opens the picker (every spelling in Mayor and Menor, the stored odd key, «Sin tono», «Otro…»). */
@Composable
fun SongKeyField(key: String, stored: String, allowNone: Boolean = true, enabled: Boolean = true, onKey: (String) -> Unit) {
    var picking by remember { mutableStateOf(false) }
    var typing by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .defaultMinSize(minWidth = 84.dp, minHeight = 48.dp)
            .clickable(enabled = enabled, role = Role.DropdownList) { picking = true }
            .clip(shape)
            .background(BS.card)
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .semantics { contentDescription = if (key.isEmpty()) "Tono: sin tono" else "Tono: ${Transpose.spoken(key)}" }
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        // In its own spelling: here it is the spelling that is being picked.
        Text(Transpose.asWritten(key).ifEmpty { "Tono" }, style = bsLabel(16), color = if (key.isEmpty()) BS.inkDim else BS.key)
        LineIcon(PeopleIcons.updown, 12.dp, BS.inkDim)
    }
    if (picking) {
        BasicAlertDialog(onDismissRequest = { picking = false }) {
            SongKeyPickerContent(
                key = key,
                stored = stored,
                allowNone = allowNone,
                pick = {
                    picking = false
                    onKey(it)
                },
                other = {
                    picking = false
                    typing = true
                },
            )
        }
    }
    if (typing) {
        SongTypeDialog(SongEditCopy.OTHER_KEY, SongEditCopy.OTHER_KEY_PLACEHOLDER, SongEditCopy.KEY_SOLFEGE, key, { onKey(it) }) { typing = false }
    }
}

/** The key picker's card: «Mayor» and «Menor» as rows of keys, the stored odd key, «Sin tono», «Otro…». */
@Composable
fun SongKeyPickerContent(key: String, stored: String, allowNone: Boolean, pick: (String) -> Unit, other: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(BS.raised).verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Tono", style = bsBody(17, BodyWeight.Semibold), color = BS.ink)
        listOf(SongEditCopy.MAJOR to SongKeys.roots, SongEditCopy.MINOR to SongKeys.roots.map { it + "m" }).forEach { (title, keys) ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                AdminFieldLabel(title)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    keys.forEach { k -> SongKeyChip(k, k == key) { pick(k) } }
                }
            }
        }
        if (stored.isNotEmpty() && stored !in SongKeys.menu) SongKeyChip(stored, stored == key) { pick(stored) }
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            if (allowNone) TextAction(SongEditCopy.NO_KEY, { pick("") }, color = BS.inkMuted)
            TextAction(SongEditCopy.OTHER, other)
        }
    }
}

@Composable
private fun SongKeyChip(key: String, on: Boolean, onClick: () -> Unit) {
    Text(
        key,
        style = bsLabel(15),
        color = if (on) BS.base else BS.key,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .defaultMinSize(minWidth = 48.dp, minHeight = 36.dp)
            .clickable(role = Role.Button, onClick = felt(Haptic.Pick, onClick))
            .clip(CircleShape)
            .background(if (on) BS.key else BS.key.copy(alpha = 0.10f))
            .border(1.dp, BS.key.copy(alpha = 0.35f), CircleShape)
            .padding(horizontal = 10.dp, vertical = 8.dp),
    )
}

/** The compás menu: the usual ones, the stored odd one, «Sin compás», «Otro…» (5/4 and 7/8 stay reachable). */
@Composable
fun SongTimeSigField(value: String, stored: String, modifier: Modifier = Modifier, enabled: Boolean = true, onValue: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    var typing by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(12.dp)
    Box(modifier) {
        Row(
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 48.dp)
                .clickable(enabled = enabled, role = Role.DropdownList) { open = true }
                .clip(shape)
                .background(BS.card)
                .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
                .semantics { contentDescription = if (value.isEmpty()) "Compás: sin compás" else "Compás: $value" }
                .padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        ) {
            Text(value.ifEmpty { "Compás" }, style = bsLabel(16), color = if (value.isEmpty()) BS.inkDim else BS.ink)
            LineIcon(PeopleIcons.updown, 12.dp, BS.inkDim)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = BS.raised) {
            val items = SongKeys.timeSigs + listOfNotNull(stored.takeIf { it.isNotEmpty() && it !in SongKeys.timeSigs })
            items.forEach { sig ->
                DropdownMenuItem(text = { Text(sig, style = bsLabel(16), color = BS.ink) }, onClick = {
                    open = false
                    onValue(sig)
                })
            }
            DropdownMenuItem(text = { Text(SongEditCopy.NO_TIMESIG, style = bsBody(16), color = BS.ink) }, onClick = {
                open = false
                onValue("")
            })
            DropdownMenuItem(text = { Text(SongEditCopy.OTHER, style = bsBody(16), color = BS.accent) }, onClick = {
                open = false
                typing = true
            })
        }
    }
    if (typing) {
        SongTypeDialog(SongEditCopy.OTHER_TIMESIG, SongEditCopy.OTHER_TIMESIG_PLACEHOLDER, null, value, { onValue(it) }) { typing = false }
    }
}

/** «Otro tono» / «Otro compás»: one field, «Usar» and «Cancelar» (the iPhone's alert). */
@Composable
private fun SongTypeDialog(title: String, placeholder: String, message: String?, initial: String, use: (String) -> Unit, dismiss: () -> Unit) {
    var typed by remember { mutableStateOf(initial) }
    BasicAlertDialog(onDismissRequest = dismiss) {
        Column(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(BS.raised).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(title, style = bsBody(17, BodyWeight.Semibold), color = BS.ink)
            if (message != null) Text(message, style = bsBody(14), color = BS.inkMuted)
            AdminField(typed, { typed = it }, placeholder, keyboard = KeyboardType.Ascii)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp, Alignment.End)) {
                TextAction(SongEditCopy.CANCEL, dismiss, color = BS.inkMuted)
                TextAction(SongEditCopy.USE, {
                    use(typed.trim())
                    dismiss()
                })
            }
        }
    }
}

// MARK: Links, tutorials and tags

/** Tutorials or reference links: a title (or label) and a URL per row, «Quitar» beside it, «Agregar…» under them. */
@Composable
fun SongLinkRows(rows: List<SongEditLinkRow>, labelPrompt: String, add: String, enabled: Boolean = true, onRows: (List<SongEditLinkRow>) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        rows.forEach { row ->
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    AdminField(row.label, { v -> onRows(rows.map { if (it.id == row.id) it.copy(label = v) else it }) }, labelPrompt, enabled = enabled)
                    AdminField(row.url, { v -> onRows(rows.map { if (it.id == row.id) it.copy(url = v) else it }) }, "https://", keyboard = KeyboardType.Uri, enabled = enabled)
                }
                Box(
                    Modifier
                        .size(width = 44.dp, height = 48.dp)
                        .clip(CircleShape)
                        .clickable(enabled = enabled, role = Role.Button) { onRows(rows.filter { it.id != row.id }) }
                        .semantics { contentDescription = "Quitar" },
                    contentAlignment = Alignment.Center,
                ) { LineIcon(PeopleIcons.minusCircle, 20.dp, BS.negative) }
            }
            HttpsHint(row.url)
        }
        SongAddAction(add, enabled) { onRows(rows + SongEditLinkRow(label = "", url = "")) }
    }
}

/** «Etiquetas»: a search, the chosen tags (tap to remove), the others that match, and «+ Crear «x»» when none is exact. */
@Composable
fun SongTagPicker(
    tags: List<SongCatalogRead.Tag>,
    chosen: List<String>,
    enabled: Boolean = true,
    onChosen: (List<String>) -> Unit,
    create: (String, (SongCatalogRead.Tag?) -> Unit) -> Unit,
) {
    var query by remember { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    val typed = query.trim()
    val q = Library.fold(typed)
    val byId = tags.associateBy { it.id }
    val selected = chosen.mapNotNull { byId[it] }
    val others = tags.filter { it.id !in chosen && (q.isEmpty() || Library.fold(it.name).contains(q)) }
    val exact = tags.any { Library.fold(it.name) == q }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SearchLine(query, { query = it }, prompt = SongEditCopy.SEARCH_TAG)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            selected.forEach { tag -> AdminChip(tag.name, selected = true, removable = true, enabled = enabled, onClick = { onChosen(chosen.filter { it != tag.id }) }) }
            others.forEach { tag -> AdminChip(tag.name, selected = false, enabled = enabled, onClick = { onChosen(chosen + tag.id) }) }
        }
        if (q.isNotEmpty() && !exact) {
            Row(
                Modifier
                    .clip(RoundedCornerShape(10.dp))
                    .clickable(enabled = enabled && !creating, role = Role.Button) {
                        creating = true
                        create(typed) { tag ->
                            creating = false
                            if (tag != null) {
                                if (tag.id !in chosen) onChosen(chosen + tag.id)
                                query = ""
                            }
                        }
                    }
                    .defaultMinSize(minHeight = 44.dp)
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (creating) CircularProgressIndicator(Modifier.size(14.dp), color = BS.accent, strokeWidth = 2.dp)
                Text(SongEditCopy.createNamed(typed), style = bsBody(15, BodyWeight.Semibold), color = BS.accent)
            }
        }
    }
}

// MARK: Artists

/** «Agregar artista»: a search over the catalogue's authors (those already chosen left out) and «+ Crear «x»». */
@Composable
fun SongArtistSheet(authors: List<SongCatalogRead.Author>, chosen: List<SongArtistChoice>, pick: (SongArtistChoice) -> Unit, close: () -> Unit) {
    var query by remember { mutableStateOf("") }
    AdminSheet(onDismiss = close, bar = { AdminSheetBar(SongEditCopy.ADD_ARTIST, leading = "Cerrar", onLeading = close) }) {
        SongArtistContent(authors, chosen, query, { query = it }) { choice ->
            pick(choice)
            close()
        }
    }
}

/** The artist picker's body, apart from its sheet so a test can draw it. */
@Composable
fun SongArtistContent(authors: List<SongCatalogRead.Author>, chosen: List<SongArtistChoice>, query: String, onQuery: (String) -> Unit, pick: (SongArtistChoice) -> Unit) {
    val typed = query.trim()
    val q = Library.fold(typed)
    val taken = chosen.map { Library.fold(it.name) }.toSet()
    val shown = authors.filter { Library.fold(it.name) !in taken && (q.isEmpty() || Library.fold(it.name).contains(q)) }
    val exact = authors.any { Library.fold(it.name) == q } || q in taken
    Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 24.dp)) {
        SearchLine(query, onQuery, Modifier.padding(bottom = 12.dp), prompt = SongEditCopy.SEARCH_ARTIST)
        if (q.isNotEmpty() && !exact) SongPickLine(SongEditCopy.createNamed(typed), accent = true) { pick(SongArtistChoice.New(typed)) }
        shown.forEach { author -> SongPickLine(author.name, accent = false) { pick(SongArtistChoice.Existing(author.id, author.name)) } }
    }
}

@Composable
private fun SongPickLine(title: String, accent: Boolean, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick)) {
        Text(
            title,
            style = bsBody(17, if (accent) BodyWeight.Semibold else BodyWeight.Regular),
            color = if (accent) BS.accent else BS.ink,
            modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).padding(vertical = 12.dp),
        )
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.06f)))
    }
}

// MARK: The lyric and a chart

/** The text, as typed: no autocorrection or capitals, so «--», quotes and chord names reach the server as written (A4). */
private val VerbatimKeyboard = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Text)

/** «Letra»: «Editar» / «Vista previa», the text and, while editing, the bar of sections and bold/italic. */
@Composable
fun SongLyricsSheet(text: String, onText: (String) -> Unit, close: () -> Unit) {
    var value by remember { mutableStateOf(TextFieldValue(text, TextRange(text.length))) }
    var preview by remember { mutableStateOf(false) }
    val set = { next: TextFieldValue ->
        value = next
        onText(next.text)
    }
    AdminSheet(
        onDismiss = close,
        scroll = false,
        bar = { AdminSheetBar("Letra", trailing = SongEditCopy.DONE, onTrailing = close) },
        foot = { if (!preview) SongLyricsBar(value, set) },
    ) {
        SongLyricsContent(value, set, preview) { preview = it }
    }
}

/** The lyric sheet's body: the two segments, then the text field (or the page's own drawing of it). */
@Composable
fun ColumnScope.SongLyricsContent(value: TextFieldValue, onValue: (TextFieldValue) -> Unit, preview: Boolean, onPreview: (Boolean) -> Unit) {
    Segments(listOf(Segment(false, "Editar"), Segment(true, SongEditCopy.PREVIEW)), preview, onPreview, Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
    if (preview) {
        Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(rememberScrollState()).padding(20.dp)) { LyricsView(value.text) }
    } else {
        BasicTextField(
            value = value,
            onValueChange = onValue,
            textStyle = bsBody(17).copy(color = BS.ink),
            cursorBrush = SolidColor(BS.accent),
            keyboardOptions = VerbatimKeyboard,
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(horizontal = 12.dp, vertical = 14.dp)
                .semantics { contentDescription = SongField.Lyrics.label },
        )
    }
}

/** The bar over the keyboard: «Intro», «Verso»… on their own line at the cursor, **B** and *I* around the selection. */
@Composable
fun SongLyricsBar(value: TextFieldValue, onValue: (TextFieldValue) -> Unit) {
    fun apply(edit: SongTextEdit) = onValue(TextFieldValue(edit.text, TextRange(edit.selectionStart, edit.selectionEnd)))
    val current = SongTextEdit(value.text, value.selection.start, value.selection.end)
    Column(Modifier.fillMaxWidth().background(BS.card).padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SongTextEdits.sections.forEach { name -> SongBarButton(name, name) { apply(SongTextEdits.insertSection(current, name)) } }
            SongBarButton("B", SongEditCopy.BOLD, weight = FontWeight.Bold) { apply(SongTextEdits.wrap(current, "**")) }
            SongBarButton("I", SongEditCopy.ITALIC, italic = true) { apply(SongTextEdits.wrap(current, "*")) }
        }
        Text(SongEditCopy.LYRICS_HINT, style = bsBody(12), color = BS.inkDim, modifier = Modifier.padding(horizontal = 16.dp))
    }
}

@Composable
private fun SongBarButton(text: String, description: String, weight: FontWeight? = null, italic: Boolean = false, onClick: () -> Unit) {
    Text(
        text,
        style = bsBody(14, BodyWeight.Semibold).copy(fontWeight = weight, fontStyle = if (italic) FontStyle.Italic else null),
        color = BS.ink,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .defaultMinSize(minWidth = 36.dp, minHeight = 34.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .clip(CircleShape)
            .background(BS.ink.copy(alpha = 0.08f))
            .semantics { contentDescription = description }
            .padding(horizontal = 12.dp, vertical = 8.dp),
    )
}

/**
 * «Acorde»: its key (no «Sin tono»), the hint, the chart in monospace, «Quitar acorde»; «Listo» hands it back. With a
 * change, a swipe, the scrim and back leave it open and «Cancelar» asks «¿Descartar los cambios?»; «Quitar acorde»
 * always asks «¿Quitar este acorde?» first.
 */
@Composable
fun SongChartSheet(row: SongChartRow, stored: String, done: (SongChartRow) -> Unit, remove: () -> Unit, close: () -> Unit) {
    var key by remember(row.id) { mutableStateOf(row.key) }
    var content by remember(row.id) { mutableStateOf(TextFieldValue(row.content)) }
    var confirmLeave by remember(row.id) { mutableStateOf(false) }
    var confirmRemove by remember(row.id) { mutableStateOf(false) }
    val dirty = key != row.key || content.text != row.content
    AdminSheet(
        onDismiss = close,
        canHide = !dirty,
        scroll = false,
        bar = {
            AdminSheetBar(
                "Acorde",
                leading = SongEditCopy.CANCEL,
                onLeading = { if (dirty) confirmLeave = true else close() },
                trailing = SongEditCopy.DONE,
                onTrailing = {
                    done(row.copy(key = key, content = content.text))
                    close()
                },
            )
        },
    ) {
        SongChartContent(key, stored, { key = it }, content, { content = it }) { confirmRemove = true }
    }
    if (confirmLeave) PlannerDiscardDialog(onDiscard = close, onDismiss = { confirmLeave = false })
    if (confirmRemove) {
        EditConfirmDialog(
            title = SongEditCopy.REMOVE_CHART_QUESTION,
            message = null,
            confirm = SongEditCopy.REMOVE_CHART,
            cancel = SongEditCopy.CANCEL,
            destructive = true,
            onConfirm = {
                confirmRemove = false
                remove()
                close()
            },
            onDismiss = { confirmRemove = false },
        )
    }
}

/** The chart sheet's body, apart from its sheet so a test can draw it. */
@Composable
fun ColumnScope.SongChartContent(key: String, stored: String, onKey: (String) -> Unit, content: TextFieldValue, onContent: (TextFieldValue) -> Unit, remove: () -> Unit) {
    Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Tono", style = bsBody(15), color = BS.inkMuted)
        SongKeyField(key, stored, allowNone = false, onKey = onKey)
    }
    AdminHint(SongEditCopy.CHART_HINT, Modifier.padding(horizontal = 16.dp))
    Box(
        Modifier
            .fillMaxWidth()
            .weight(1f)
            .padding(horizontal = 12.dp, vertical = 10.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(BS.card),
    ) {
        BasicTextField(
            value = content,
            onValueChange = onContent,
            textStyle = bsBody(16).copy(color = BS.ink, fontFamily = FontFamily.Monospace, lineHeight = 22.sp),
            cursorBrush = SolidColor(BS.accent),
            keyboardOptions = VerbatimKeyboard,
            modifier = Modifier.fillMaxSize().padding(horizontal = 12.dp, vertical = 14.dp).semantics { contentDescription = SongField.Charts.label },
        )
    }
    Text(
        SongEditCopy.REMOVE_CHART,
        style = bsBody(16, BodyWeight.Semibold),
        color = BS.negative,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = remove)
            .defaultMinSize(minHeight = 44.dp)
            .padding(vertical = 12.dp),
    )
}

// MARK: The Biblioteca's pieces for managers (`Me.managesSongs`)

/** «Nueva canción»: the accent «+» at the end of the Biblioteca's title row. Opens [SongEditorSheet] with `songId` null. */
@Composable
fun LibraryAddButton(onClick: () -> Unit) = AccentPlusButton(SongEditCopy.NEW_TITLE, onClick)

/** «Editar» beside a song page's close, once the page has read its song. Opens [SongEditorSheet] with that song's id. */
@Composable
fun SongEditButton(onClick: () -> Unit) {
    AdminTextButton("Editar", onClick)
}

/**
 * «Sin letra» in the Biblioteca's «Filtros», after «Tonalidad»: the songs with no lyric and no chart, from the song
 * catalog's `withoutLyrics` (`LibraryStore.songCatalog`, read with `loadSongCatalog()` when the Biblioteca opens for a
 * manager). It sets `LibraryFilters.withoutLyrics`; the list then filters with
 * `filters.apply(songs, withoutLyricsIds = catalog.withoutLyrics.toSet())`.
 */
@Composable
fun LibraryWithoutLyricsToggle(on: Boolean, onChange: (Boolean) -> Unit) {
    AdminSwitchRow("Sin letra", on, onChange, detail = "Canciones sin letra ni acordes, para completarlas.")
}

/**
 * The Biblioteca's lede under its title: «148 canciones», and for a manager ([withoutLyrics] the catalog's ids, null for
 * everyone else) «148 canciones · 96 artistas · 12 sin letra».
 */
@Composable
fun LibraryLedeLine(songs: List<LibrarySong>, withoutLyrics: Set<String>?, modifier: Modifier = Modifier) {
    Text(LibraryLede.text(songs, withoutLyrics), style = bsBody(17), color = BS.inkMuted, modifier = modifier.padding(top = 4.dp))
}
