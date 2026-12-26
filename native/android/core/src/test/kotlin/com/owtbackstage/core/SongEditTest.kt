package com.owtbackstage.core

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// N-S1 («Canciones»), as the iPhone's SongEditTests: the editor's reads and answers against the golden the server suite
// builds (native/contract/song-edit-bodies.json), the ops the form sends (one whole value per changed field), the
// three-way rebase, the client checks and the Biblioteca's filters; plus the editor's controller and the doors.

private val songEditBodies: JsonObject by lazy { contract("song-edit-bodies.json") }

private fun songAnswer(key: String): ByteArray = songEditBodies["answers"]!!.jsonObject[key].toString().encodeToByteArray()

private fun goldenEditor(): SongEditorRead = BackstageJson.decodeFromString(SongEditorRead.serializer(), songEditBodies["editorAnswer"].toString())

private fun goldenCatalog(): SongCatalogRead = BackstageJson.decodeFromString(SongCatalogRead.serializer(), songEditBodies["catalogAnswer"].toString())

private fun objects(ops: List<SongEditOp>): List<JsonObject> = ops.map { it.json() }

class SongEditContractTest {
    @Test fun decodesTheReads() {
        val read = goldenEditor()
        assertEquals("Db", read.song.key)
        assertEquals("68.5", read.song.bpm)
        assertEquals("ch-db", read.song.charts.first().chartKey)
        assertEquals(4, read.usedBy)
        assertTrue(read.canDelete)
        assertTrue(read.song.lyricsEditable)
        val cat = goldenCatalog()
        assertEquals(listOf("Adoración", "Gozo"), cat.tags.map { it.name })
        assertEquals(listOf("post-9"), cat.withoutLyrics)
    }

    @Test fun theFormSendsTheGoldenPatch() {
        val read = goldenEditor()
        val start = SongEditorState.from(read)
        val state = start.copy(
            form = start.form.copy(
                bpm = "70",
                lyrics = start.form.lyrics + "\nOtra línea",
                charts = start.form.charts + SongChartRow(null, "E", "[E]Nuevo"),
                artists = start.form.artists + SongArtistChoice.New("Elevation Worship"),
                tagIds = listOf("tag-gozo"),
                links = emptyList(),
                tutorials = listOf(start.form.tutorials[0].copy(label = "Teclado")),
            ),
        )
        val patch = songEditBodies["patchBody"]!!.jsonObject
        val expected = patch["edits"]!!.jsonArray.map { it.jsonObject }
        val sent = objects(state.ops)
        assertEquals(expected.size, sent.size)
        for (edit in expected) assertTrue("missing $edit", edit in sent)
        // One op per field, and only the changed ones.
        assertEquals(
            setOf(SongField.Bpm, SongField.Lyrics, SongField.Charts, SongField.Artists, SongField.Tags, SongField.Links, SongField.Tutorials),
            state.touched.toSet(),
        )
        val body = BackstageJson.parseToJsonElement(SongPatchBody(state.rev, state.ops).encoded().decodeToString()).jsonObject
        assertEquals(patch["rev"], body["rev"])
        assertEquals(expected.toSet(), body["edits"]!!.jsonArray.map { it.jsonObject }.toSet())
    }

    @Test fun anUntouchedFormSendsNothing() {
        val state = SongEditorState.from(goldenEditor())
        assertEquals(emptyList<SongEditOp>(), state.ops)
        assertFalse(state.isDirty)
        assertFalse(state.canSave)
    }

    @Test fun anUntouchedHalfBpmStaysOutOfTheDiff() {
        var state = SongEditorState.from(goldenEditor())
        state = state.copy(form = state.form.copy(bpm = "68,50"))
        assertEquals("«68,50» is the stored 68.5", emptyList<SongField>(), state.touched)
        state = state.copy(form = state.form.copy(bpm = "69"))
        assertEquals(objects(listOf(SongEditOp.Set("bpm", "69"))), objects(state.ops))
    }

    @Test fun decodesEveryAnswer() {
        assertEquals(SongWriteOutcome.Saved("post-1", "way-maker"), SongWriteOutcome.from(200, songAnswer("saved")))
        assertEquals(SongWriteOutcome.Unchanged("post-1", "way-maker"), SongWriteOutcome.from(200, songAnswer("unchanged")))
        assertTrue(SongWriteOutcome.from(201, songAnswer("created")) is SongWriteOutcome.Created)
        assertEquals(SongWriteOutcome.Already("p", "s"), SongWriteOutcome.from(200, """{"songId":"p","slug":"s","created":false}""".encodeToByteArray()))
        assertEquals(SongWriteOutcome.Deleted, SongWriteOutcome.from(200, songAnswer("deleted")))
        assertEquals(SongWriteOutcome.Unknown, SongWriteOutcome.from(200, "nope".encodeToByteArray()))
        val tag = SongTagOutcome.from(201, songAnswer("tag")) as SongTagOutcome.Created
        assertEquals("tag-gozo", tag.tag.id)
        assertEquals(SongTagOutcome.Refused("Ya existe."), SongTagOutcome.from(409, """{"message":"Ya existe."}""".encodeToByteArray()))
        assertEquals(SongTagOutcome.Unknown, SongTagOutcome.from(503, ByteArray(0)))

        val refusals = songEditBodies["answers"]!!.jsonObject["refusals"]!!.jsonArray.map { it.jsonObject }
        val outcomes = refusals.map { SongWriteOutcome.from(it["status"]!!.jsonPrimitive.int, it["body"].toString().encodeToByteArray()) }
        assertEquals(SongWriteOutcome.Stale, outcomes[0])
        assertTrue(outcomes[1] is SongWriteOutcome.Refused)
        assertTrue(outcomes[2] is SongWriteOutcome.InUse)
        assertTrue(outcomes[3] is SongWriteOutcome.CatalogChanged)
        assertEquals(SongWriteOutcome.Unknown, outcomes[4])
        assertEquals(SongWriteOutcome.Missing, outcomes[5])
        assertEquals(SongWriteOutcome.Forbidden, SongWriteOutcome.from(403, "{}".encodeToByteArray()))
        assertEquals(SongWriteOutcome.Refused(SongEditCopy.FAILED), SongWriteOutcome.from(400, "{}".encodeToByteArray()))
    }

    @Test fun theCreateBodyEncodes() {
        var state = SongEditorState.creating("3f2504e0-4f89-11d3-9a0c-0305e82c3301")
        // A create never sends tutorials (D5), and an empty lyric is no lyric.
        state = state.copy(
            form = state.form.copy(
                title = "Canción Nueva",
                key = "Gbm",
                artists = listOf(SongArtistChoice.New("Elevation Worship")),
                tutorials = listOf(SongEditLinkRow("Teclado", "https://t.test/k")),
                lyrics = "  \n ",
            ),
        )
        val key = (state.mode as SongEditorState.Mode.Create).createKey
        val body = BackstageJson.parseToJsonElement(SongCreateBody(key, state.ops).encoded().decodeToString()).jsonObject
        val expected = songEditBodies["createBody"]!!.jsonObject
        assertEquals(expected["createKey"], body["createKey"])
        assertEquals(expected["edits"]!!.jsonArray.map { it.jsonObject }.toSet(), body["edits"]!!.jsonArray.map { it.jsonObject }.toSet())
    }
}

class SongRebaseTest {
    private val base get() = SongForm.from(goldenEditor().song)

    @Test fun rebaseTakesAForeignChangeToAnUntouchedField() {
        val mine = base.copy(title = "Way Maker (en vivo)")
        val fresh = base.copy(key = "D")
        val result = SongDiff.rebase(mine, base, fresh, goldenCatalog())
        assertEquals("D", result.form.key)
        assertEquals("Way Maker (en vivo)", result.form.title)
        assertEquals(emptyList<SongField>(), result.conflicts)
        assertFalse(result.settled)
        // Only the person's field is sent again: no op for the key someone else changed.
        assertEquals(listOf(SongField.Title), SongDiff.touched(result.form, result.base))
    }

    @Test fun rebaseListsAFieldBothChanged() {
        val result = SongDiff.rebase(base.copy(tagIds = listOf("tag-gozo")), base, base.copy(tagIds = emptyList()), goldenCatalog())
        assertEquals(listOf(SongField.Tags), result.conflicts)
        assertEquals(listOf("tag-gozo"), result.form.tagIds)
    }

    @Test fun anUnknownOutcomeThatLandedIsSettled() {
        val result = SongDiff.rebase(base.copy(title = "  Nuevo título "), base, base.copy(title = "Nuevo título"), goldenCatalog())
        assertTrue(result.settled)
        assertEquals(emptyList<SongField>(), result.conflicts)
    }

    @Test fun rebaseRepairsWhatTheOtherEditRemoved() {
        val mine = base.copy(charts = listOf(base.charts[0].copy(content = "[Db]Cambiado")), tagIds = listOf("tag-gone"))
        val result = SongDiff.rebase(mine, base, base.copy(charts = emptyList()), goldenCatalog())
        assertNull("a chart deleted elsewhere is saved as a new one", result.form.charts.first().chartKey)
        assertEquals(emptyList<String>(), result.form.tagIds)
        assertEquals(2, result.repairs.size)
        assertEquals("Acordes: un acorde se borró en otro lado y se guardará como nuevo", result.repairs[0])
    }

    @Test fun aRemovedAuthorIsCreatedAgain() {
        val mine = base.copy(artists = base.artists + SongArtistChoice.Existing("author-gone", "Nadie"))
        val result = SongDiff.rebase(mine, base, base, goldenCatalog())
        assertEquals(SongArtistChoice.New("Nadie"), result.form.artists.last())
        assertEquals(listOf("Artistas: Nadie se creará de nuevo"), result.repairs)
    }

    @Test fun aStaleCatalogNeverTouchesAFieldTakenFromTheFreshSong() {
        val mine = base.copy(title = "Otro título")
        // Someone created «tag-nuevo» and attached it; this catalog is older and does not know it.
        val fresh = base.copy(tagIds = listOf("tag-ador", "tag-nuevo"))
        val result = SongDiff.rebase(mine, base, fresh, goldenCatalog())
        assertEquals(listOf("tag-ador", "tag-nuevo"), result.form.tagIds)
        assertEquals(emptyList<String>(), result.repairs)
        assertEquals("no tags op", listOf(SongField.Title), SongDiff.touched(result.form, result.base))
    }

    @Test fun theStateRebaseWritesTheNotice() {
        var state = SongEditorState.from(goldenEditor())
        state = state.copy(form = state.form.copy(tagIds = listOf("tag-gozo")))
        val read = goldenEditor().let { it.copy(song = it.song.copy(rev = "rev-2", tagIds = emptyList())) }
        val (next, settled) = state.rebase(read, goldenCatalog(), SongEditCopy.STALE)
        assertFalse(settled)
        assertEquals("rev-2", next.rev)
        assertEquals(SongEditCopy.STALE + "\n" + SongEditCopy.conflicts(listOf(SongField.Tags)), next.notice)
        assertEquals("También cambió en otro lado: Etiquetas. Revisa antes de guardar.", SongEditCopy.conflicts(listOf(SongField.Tags)))
    }
}

class SongChecksTest {
    @Test fun anUntouchedLegacyRowNeverBlocksAnotherField() {
        var state = SongEditorState.from(goldenEditor())
        state = state.copy(form = state.form.copy(title = "Otro título"))
        assertEquals("the stored tutorial with no title is not touched", emptyMap<SongField, String>(), state.problems)
        assertTrue(state.canSave)
        state = state.copy(form = state.form.copy(tutorials = state.form.tutorials + SongEditLinkRow("Bajo", "https://t.test/b")))
        assertNotNull("touching the list asks for the missing title", state.problems[SongField.Tutorials])
        assertEquals("Cada tutorial necesita un título.", state.problems[SongField.Tutorials])
    }

    @Test fun keys() {
        for (key in listOf("G", "Bb", "F#m", "Dbm", "Dm7", "E-A", "C#")) assertTrue(key, SongKeys.accepts(key))
        for (key in listOf("Do", "Sol", "Fa", "am", "H", "", "Re")) assertFalse(key, SongKeys.accepts(key))
        assertEquals(34, SongKeys.menu.size)
        assertTrue("Gb" in SongKeys.menu)
    }

    @Test fun bpm() {
        assertTrue(SongKeys.validBpm("72,5"))
        assertTrue(SongKeys.validBpm(""))
        assertFalse(SongKeys.validBpm("0"))
        assertFalse(SongKeys.validBpm("401"))
        assertFalse(SongKeys.validBpm("1234"))
        assertFalse(SongKeys.validBpm("rápido"))
    }

    @Test fun urls() {
        assertTrue(SongKeys.safeURL("https://youtu.be/ref"))
        assertTrue(SongKeys.safeURL(" http://a.mx "))
        assertFalse(SongKeys.safeURL("ftp://a.mx"))
        assertFalse(SongKeys.safeURL("youtu.be/ref"))
        assertFalse(SongKeys.safeURL("https://"))
    }

    @Test fun aChartWithAnUntouchedOddToneSaves() {
        var state = SongEditorState.from(goldenEditor())
        state = state.copy(
            base = state.base.copy(charts = listOf(state.base.charts[0].copy(key = "E-A"))),
            form = state.form.copy(charts = listOf(state.form.charts[0].copy(key = "E-A", content = "[E]Otra"))),
        )
        assertNull(state.problems[SongField.Charts])
        state = state.copy(form = state.form.copy(charts = state.form.charts + SongChartRow(null, "Sol", "[G]x")))
        assertEquals("«Sol» no es un tono.", state.problems[SongField.Charts])
        state = state.copy(form = state.form.copy(charts = state.form.charts.dropLast(1) + SongChartRow(null, "E-A", "[E]x")))
        assertEquals("Hay dos acordes en el mismo tono.", state.problems[SongField.Charts])
    }

    @Test fun titleKeyAndArtists() {
        var state = SongEditorState.creating("k")
        state = state.copy(form = state.form.copy(key = "Do", artists = listOf(SongArtistChoice.New("Hillsong"), SongArtistChoice.New(" hillsong "))))
        assertEquals("El título es obligatorio.", state.problems[SongField.Title])
        assertEquals("«Do» no es un tono. Usa letras: Do = C, Re = D, Mi = E…", state.problems[SongField.Key])
        assertEquals("El mismo artista está dos veces.", state.problems[SongField.Artists])
        assertFalse(state.canSave)
    }

    @Test fun filtersWithoutLyricsAndTheLede() {
        val songs = listOf(
            LibrarySong(id = "a", slug = "a", title = "a", key = "G", tags = listOf(SongTag("up-beat", "up-beat")), artists = listOf("Hillsong", "Elevation")),
            LibrarySong(id = "b", slug = "b", title = "b", key = "G", artists = listOf("Hillsong")),
        )
        val filters = LibraryFilters(withoutLyrics = true)
        assertEquals(1, filters.count)
        assertEquals(listOf("b"), filters.apply(songs, withoutLyricsIds = setOf("b")).map { it.id })
        assertEquals(listOf("a", "b"), LibraryFilters().apply(songs).map { it.id })
        assertEquals("2 canciones", LibraryLede.text(songs, null))
        assertEquals("2 canciones · 2 artistas · 1 sin letra", LibraryLede.text(songs, setOf("b")))
        assertTrue(Me(id = "m", role = "content-editor", ministries = emptyList()).managesSongs)
        assertFalse(Me(id = "m", role = "member", ministries = listOf("worship")).managesSongs)
    }

    @Test fun theLyricsBar() {
        assertEquals(SongTextEdit("Hola\n# Coro\n", 12), SongTextEdits.insertSection(SongTextEdit("Hola", 4), "Coro"))
        assertEquals(SongTextEdit("# Verso\nHola", 8), SongTextEdits.insertSection(SongTextEdit("Hola", 0), "Verso"))
        assertEquals(SongTextEdit("a ****", 4), SongTextEdits.wrap(SongTextEdit("a ", 2), "**"))
        assertEquals(SongTextEdit("a *b* c", 5), SongTextEdits.wrap(SongTextEdit("a b c", 2, 3), "*"))
    }

    @Test fun theDeleteWords() {
        val state = SongEditorState.from(goldenEditor())
        assertEquals("¿Eliminar «Way Maker»?", state.deleteQuestion)
        assertEquals("Esta acción no se puede deshacer. También se borran sus pistas de ensayo.", state.deleteMessage)
        assertTrue(state.showsDelete)
        assertFalse(state.deleteEnabled)
        assertEquals("Está en 4 servicios o propuestas; no se puede eliminar.", state.deleteHint)
        assertEquals("Guardar", state.saveLabel)
        assertEquals("Crear", SongEditorState.creating().saveLabel)
    }
}

class SongEditorControllerTest {
    private class Rig(songId: String? = "post-1") {
        var editorReads = mutableListOf<SongEditorLoad>(SongEditorLoad.Loaded(goldenEditor()))
        var catalog: SongCatalogRead? = goldenCatalog()
        var save: SongWriteOutcome = SongWriteOutcome.Unknown
        var create: SongWriteOutcome = SongWriteOutcome.Unknown
        var delete: SongWriteOutcome = SongWriteOutcome.Unknown
        val changed = mutableListOf<String?>()
        val saved = mutableListOf<SongPatchBody>()
        val created = mutableListOf<SongCreateBody>()
        val controller = SongEditorController(
            SongEditorController.Calls(
                editor = { if (editorReads.size > 1) editorReads.removeAt(0) else editorReads.first() },
                catalog = { catalog },
                save = { _, body -> saved += body; save },
                create = { body -> created += body; create },
                delete = { _, _ -> delete },
                createTag = { name -> SongTagOutcome.Created(SongCatalogRead.Tag("tag-$name", name, name)) },
                changed = { changed += it },
            ),
            songId = songId,
            createKey = "key-1",
        )
    }

    @Test fun aSaveThatLandedRefreshesTheBibliotecaAndCloses() = runBlocking {
        val rig = Rig()
        rig.controller.load()
        assertEquals(SongEditorController.Phase.Ready, rig.controller.state.value.phase)
        rig.controller.edit { it.copy(title = "Way Maker (en vivo)") }
        rig.save = SongWriteOutcome.Saved("post-1", "way-maker-en-vivo")
        rig.controller.save()
        val s = rig.controller.state.value
        assertEquals("rev-1", rig.saved.single().rev)
        assertEquals(listOf<String?>("way-maker"), rig.changed)
        assertEquals(SongEditFinish.Saved("way-maker-en-vivo"), s.finish)
        assertEquals(AppToast.good(SongEditCopy.SAVED), s.toast)
        assertEquals(1, s.saves)
        assertFalse(s.editor.saving)
    }

    @Test fun aLostSaveRereadsAndClosesWhenItHadLanded() = runBlocking {
        val rig = Rig()
        rig.controller.load()
        rig.controller.edit { it.copy(title = "Nuevo título") }
        val landed = goldenEditor().let { it.copy(song = it.song.copy(rev = "rev-2", title = "Nuevo título")) }
        rig.editorReads = mutableListOf(SongEditorLoad.Loaded(landed))
        rig.controller.save()
        assertEquals(1, rig.saved.size)
        val s = rig.controller.state.value
        assertEquals(AppToast.good(SongEditCopy.ALREADY_SAVED), s.toast)
        assertEquals(SongEditFinish.Saved("way-maker"), s.finish)
    }

    @Test fun aStaleSaveRebasesAndWaitsForTheNextGuardar() = runBlocking {
        val rig = Rig()
        rig.controller.load()
        rig.controller.edit { it.copy(title = "Mío") }
        val other = goldenEditor().let { it.copy(song = it.song.copy(rev = "rev-2", key = "D")) }
        rig.editorReads = mutableListOf(SongEditorLoad.Loaded(other))
        rig.save = SongWriteOutcome.Stale
        rig.controller.save()
        val s = rig.controller.state.value
        assertNull(s.finish)
        assertEquals("rev-2", s.editor.rev)
        assertEquals("D", s.editor.form.key)
        assertEquals("Mío", s.editor.form.title)
        assertEquals(SongEditCopy.STALE, s.editor.notice)
        assertEquals("never resent by itself", 1, rig.saved.size)
    }

    @Test fun aLostCreateSaysCrearAgainWithTheSameKey() = runBlocking {
        val rig = Rig(songId = null)
        rig.controller.load()
        rig.controller.edit { it.copy(title = "Canción Nueva") }
        rig.controller.save()
        assertEquals(SongEditCopy.UNKNOWN + SongEditCopy.CREATE_AGAIN, rig.controller.state.value.editor.error)
        rig.create = SongWriteOutcome.Already("p", "cancion-nueva")
        rig.controller.save()
        assertEquals(listOf("key-1", "key-1"), rig.created.map { it.createKey })
        assertEquals(SongEditFinish.Created("cancion-nueva", "Canción Nueva"), rig.controller.state.value.finish)
        assertEquals(AppToast.info(SongEditCopy.ALREADY), rig.controller.state.value.toast)
        assertEquals(listOf<String?>(null), rig.changed)
    }

    @Test fun aMissingSongFinishesAtLoadAndAForbiddenOneSaysSo() = runBlocking {
        val missing = Rig().apply { editorReads = mutableListOf(SongEditorLoad.Missing) }
        missing.controller.load()
        assertEquals(SongEditFinish.Missing, missing.controller.state.value.finish)
        val forbidden = Rig().apply { editorReads = mutableListOf(SongEditorLoad.Forbidden) }
        forbidden.controller.load()
        assertEquals(SongEditorController.Phase.Forbidden, forbidden.controller.state.value.phase)
        val failed = Rig().apply { editorReads = mutableListOf(SongEditorLoad.Failed("")); catalog = null }
        failed.controller.load()
        assertEquals(SongEditorController.Phase.Failed(SongEditCopy.OPEN_FAILED), failed.controller.state.value.phase)
    }

    @Test fun anUnknownDeleteIsSettledByARead() = runBlocking {
        val rig = Rig()
        val free = goldenEditor().copy(usedBy = 0)
        rig.editorReads = mutableListOf(SongEditorLoad.Loaded(free), SongEditorLoad.Missing)
        rig.controller.load()
        assertTrue(rig.controller.state.value.canDelete)
        rig.controller.delete()
        assertEquals(SongEditFinish.Deleted, rig.controller.state.value.finish)
        assertEquals(AppToast.good(SongEditCopy.DELETED), rig.controller.state.value.toast)
    }

    @Test fun aStaleDeleteAsksAgain() = runBlocking {
        val rig = Rig()
        val free = goldenEditor().copy(usedBy = 0)
        rig.editorReads = mutableListOf(SongEditorLoad.Loaded(free), SongEditorLoad.Loaded(free.copy(song = free.song.copy(rev = "rev-3"))))
        rig.controller.load()
        rig.delete = SongWriteOutcome.Stale
        rig.controller.delete()
        val s = rig.controller.state.value
        assertTrue(s.confirmDelete)
        assertEquals("rev-3", s.editor.rev)
        assertEquals(SongEditCopy.CHANGED_MEANWHILE, s.editor.notice)
        assertFalse(s.deleting)
    }

    @Test fun aNewTagJoinsTheCatalog() = runBlocking {
        val rig = Rig()
        rig.controller.load()
        val tag = rig.controller.createTag("Fe")
        assertEquals("tag-Fe", tag?.id)
        assertTrue(rig.controller.state.value.catalog!!.tags.any { it.id == "tag-Fe" })
    }
}

class SongEditDoorTest {
    private val noon = 1_797_530_400_000L

    private fun api(transport: ScriptedTransport): ApiClient {
        val config = AppConfig(AppConfig.PRODUCTION_ORIGIN)
        val authority = SessionAuthority(config, MemoryTokenStore(TokenSet("a0", "r0", noon + 3_600_000)), transport, now = { noon })
        return ApiClient(config, authority, transport)
    }

    @Test fun theDoorsGoWhereTheIphoneSendsThem() = runBlocking {
        val transport = ScriptedTransport()
        val root = "/api/app/v1/admin/songs"
        transport.enqueue("$root/post-1", ScriptedTransport.Reply(200, songEditBodies["editorAnswer"].toString()))
        transport.enqueue("$root/catalog", ScriptedTransport.Reply(200, songEditBodies["catalogAnswer"].toString()))
        transport.enqueue("$root/post-1", ScriptedTransport.Reply(200, songEditBodies["answers"]!!.jsonObject["saved"].toString()))
        transport.enqueue(root, ScriptedTransport.Reply(201, songEditBodies["answers"]!!.jsonObject["created"].toString()))
        transport.enqueue("$root/post-1", ScriptedTransport.Reply(200, """{"ok":true}"""))
        transport.enqueue("$root/tags", ScriptedTransport.Reply(201, songEditBodies["answers"]!!.jsonObject["tag"].toString()))
        val client = api(transport)
        assertEquals("rev-1", client.songEditor("post-1").song.rev)
        assertEquals(2, client.songCatalog().tags.size)
        assertEquals(SongWriteOutcome.Saved("post-1", "way-maker"), client.saveSong("post-1", SongPatchBody("rev-1", listOf(SongEditOp.Set("bpm", "70")))))
        assertEquals("""{"rev":"rev-1","edits":[{"op":"set","field":"bpm","value":"70"}]}""", transport.requests("$root/post-1")[1].bodyText)
        assertTrue(client.createSong(SongCreateBody("k", emptyList())) is SongWriteOutcome.Created)
        assertEquals(SongWriteOutcome.Deleted, client.deleteSong("post-1", "rev 1"))
        val delete = transport.requests("$root/post-1").last()
        assertEquals("DELETE", delete.method)
        assertTrue(delete.url.endsWith("/post-1?rev=rev%201"))
        assertTrue(client.createSongTag("Gozo") is SongTagOutcome.Created)
        assertEquals("""{"name":"Gozo"}""", transport.requests("$root/tags").single().bodyText)
    }

    @Test fun aLostWriteIsUnknown() = runBlocking {
        val client = api(ScriptedTransport())
        assertEquals(SongWriteOutcome.Unknown, client.saveSong("post-1", SongPatchBody("rev-1", emptyList())))
        assertEquals(SongTagOutcome.Unknown, client.createSongTag("x"))
    }

    @Test fun theBibliotecaReadsAgainAfterAChange() = runBlocking {
        var reads = 0
        var catalogs = 0
        val store = LibraryStore(
            LibraryStore.Calls(
                songs = { reads++; LibraryRead.Loaded(emptyList()) },
                song = { LibraryRead.Missing },
                songCatalog = { catalogs++; goldenCatalog() },
            ),
        )
        store.loadCatalogue()
        store.songChanged("way-maker")
        assertEquals(2, reads)
        assertEquals(0, catalogs) // no catalog read yet: a member's Biblioteca never asks for it
        assertNotNull(store.loadSongCatalog())
        store.songChanged(null)
        assertEquals(3, reads)
        assertEquals(2, catalogs)
        store.reset()
        assertNull(store.songCatalog.value)
    }
}
