package com.owtbackstage.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import com.owtbackstage.app.ui.ActivityContent
import com.owtbackstage.app.ui.ActivityDetailContent
import com.owtbackstage.app.ui.AdminSheetBar
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BackstageTheme
import com.owtbackstage.app.ui.PeopleContent
import com.owtbackstage.app.ui.PeopleFiltersContent
import com.owtbackstage.app.ui.PersonFormContent
import com.owtbackstage.app.ui.PersonFormFoot
import com.owtbackstage.app.ui.PersonPasswordContent
import com.owtbackstage.app.ui.PersonSheetContent
import com.owtbackstage.app.ui.PersonSheetHandlers
import com.owtbackstage.app.ui.SongArtistContent
import com.owtbackstage.app.ui.SongChartContent
import com.owtbackstage.app.ui.SongEditorContent
import com.owtbackstage.app.ui.SongEditorHandlers
import com.owtbackstage.app.ui.SongLyricsBar
import com.owtbackstage.app.ui.SongLyricsContent
import com.owtbackstage.app.ui.YearSummaryContent
import com.owtbackstage.core.ActivityClock
import com.owtbackstage.core.ActivityController
import com.owtbackstage.core.ActivityLoad
import com.owtbackstage.core.BackstageJson
import com.owtbackstage.core.PeopleController
import com.owtbackstage.core.PeopleCopy
import com.owtbackstage.core.PeopleLoad
import com.owtbackstage.core.PeopleWrite
import com.owtbackstage.core.RevokeAnswer
import com.owtbackstage.core.SongArtistChoice
import com.owtbackstage.core.SongCatalogRead
import com.owtbackstage.core.SongEditCopy
import com.owtbackstage.core.SongEditorController
import com.owtbackstage.core.SongEditorLoad
import com.owtbackstage.core.SongEditorRead
import com.owtbackstage.core.SongTagOutcome
import com.owtbackstage.core.SongWriteOutcome
import com.owtbackstage.core.TeamPerson
import com.owtbackstage.core.YearSummaryController
import com.owtbackstage.core.YearSummaryLoad
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.time.ZoneId

/**
 * «Personas», the song editor, «Actividad» and «Resumen del año» drawn to PNG (Roborazzi on Robolectric), as
 * RulesAvailabilityScreenshotTest does for the rules: the people list and its «Filtros», a person's sheet, the form with
 * «Volver a entrar», the password sheet; «Nueva canción» with its checks, «Editar canción», the lyric with its bar, a
 * chart and the artist picker; «Actividad» and a person's detail; the year and an opened seat. Fed from native/contract's
 * people-bodies.json, song-edit-bodies.json, activity-bodies.json and year-summary-bodies.json through the real
 * controllers (their calls answer with those bodies; the people list gets four more rows made from its own); nothing is
 * read from Backstage. The sheets' contents are drawn under their bar, without the bottom sheet's window.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class PeopleSongsScreenshotTest {
    @get:Rule val compose = createComposeRule()

    private fun shot(name: String, dark: Boolean = true, content: @Composable () -> Unit) {
        compose.setContent { BackstageTheme(dark = dark) { content() } }
        compose.onRoot().captureRoboImage("build/outputs/roborazzi/$name.png")
    }

    private fun contract(name: String): JsonObject = BackstageJson.parseToJsonElement(java.io.File("../../contract/$name").readText()).jsonObject

    private fun bytes(element: JsonElement?): ByteArray = element!!.toString().encodeToByteArray()

    /** The screen's colour under whatever is drawn. */
    @Composable
    private fun Page(content: @Composable ColumnScope.() -> Unit) {
        Column(Modifier.fillMaxWidth().background(BS.base), content = content)
    }

    // «Personas»

    private val people: JsonObject by lazy { contract("people-bodies.json") }

    /** The contract's two people and four more made like them: a bassist, an admin, someone without access, a FOH. */
    private fun peopleController(
        edit: suspend (String, Map<String, com.owtbackstage.core.PeopleValue>) -> PeopleWrite<com.owtbackstage.core.PersonEditAnswer> = { _, _ -> PeopleWrite.Failed },
    ): PeopleController {
        val read = (PeopleLoad.from(200, bytes(people["list"]!!.jsonObject["body"])) as PeopleLoad.Loaded).read
        val more = listOf(
            TeamPerson(token = "t-beto", name = "Beto Soto", email = "beto@example.com", memberType = listOf("instrumento"), instruments = listOf("Bass", "EG"), ministries = listOf("worship")),
            TeamPerson(token = "t-carla", name = "Carla Méndez", email = "carla@example.com", role = "admin", memberType = listOf("voz", "sunday_lead"), hasPassword = true, ministries = listOf("worship", "kids"), managesMinistries = listOf("kids")),
            TeamPerson(token = "t-diego", name = "Diego Bat", email = "diego@example.com", memberType = listOf("instrumento"), instruments = listOf("Drums"), disabled = true, ministries = listOf("worship")),
            TeamPerson(token = "t-eli", name = "Elisa Núñez", email = "eli@example.com", memberType = listOf("foh"), ministries = listOf("worship", "jovenes")),
        )
        val all = read.copy(people = read.people + more)
        val controller = PeopleController(
            PeopleController.Calls(
                read = { PeopleLoad.Loaded(all) },
                create = { PeopleWrite.Failed },
                edit = edit,
                delete = { PeopleWrite.Failed },
                setAccess = { _, _ -> PeopleWrite.Failed },
                setPassword = { _, _ -> PeopleWrite.Failed },
                uploadPhoto = { _, _ -> PeopleWrite.Failed },
                revoke = { PeopleWrite.Saved(RevokeAnswer(2)) },
            ),
        )
        runBlocking { controller.reload() }
        return controller
    }

    private val anel = "moewS60x0go_VO58pGcfrA"

    @Test
    @Config(qualifiers = "+h1300dp")
    fun people() = shot("125-personas") {
        val state = peopleController().state.value
        Page { PeopleContent(state, onScope = {}, onQuery = {}, openFilters = {}, open = {}, add = {}, retry = {}) }
    }

    @Test
    fun peopleFilters() = shot("126-personas-filtros") {
        val controller = peopleController()
        controller.setFilters(controller.state.value.filters.copy(type = "voz"))
        val state = controller.state.value
        Page { PeopleFiltersContent(state.filters, state.read!!.options, state.shown.size, set = {}, close = {}) }
    }

    @Test
    @Config(qualifiers = "+h1150dp")
    fun person() = shot("127-persona") {
        // Anel's sheet after «Cerrar sesiones de la app»: the green line, her Jóvenes level in «Ministerios».
        val controller = peopleController()
        controller.open(anel)
        runBlocking { controller.revoke() }
        val state = controller.state.value
        Page {
            AdminSheetBar(state.panelPerson!!.shownName, leading = PeopleCopy.CLOSE)
            PersonSheetContent(state.panelPerson, state.read!!.options, state.panel!!, PersonSheetHandlers())
        }
    }

    @Test
    @Config(qualifiers = "+h2000dp")
    fun personEdit() = shot("128-persona-editar") {
        // A change to her ministries needs a recent sign-in: «Volver a entrar» under the form, what was typed kept.
        val controller = peopleController(edit = { _, _ -> PeopleWrite.ReauthRequired })
        controller.open(anel)
        controller.openEdit()
        controller.editDraft { it.copy(alias = "Anel").toggleType("instrumento").toggleInstrument("AG").toggleGroup("jovenes", "guerreras") }
        runBlocking { controller.saveForm() }
        val state = controller.state.value
        Page {
            AdminSheetBar(PeopleCopy.EDIT_TITLE, leading = PeopleCopy.CANCEL, trailing = PeopleCopy.SAVE, trailingEnabled = state.canSaveForm)
            PersonFormContent(state.form!!, state.read!!.options) {}
            PersonFormFoot(state.form!!, null, reenter = { it(com.owtbackstage.core.ReauthOutcome.NotCompleted) }, renewed = {}) { _, _ -> }
        }
    }

    @Test
    fun personPassword() = shot("135-persona-contrasena") {
        val controller = peopleController()
        controller.open(anel)
        controller.openPassword()
        val sheet = controller.state.value.password!!
        Page {
            AdminSheetBar(PeopleCopy.PASSWORD_TITLE, leading = PeopleCopy.CANCEL, trailing = PeopleCopy.SAVE, trailingEnabled = false)
            PersonPasswordContent(sheet, password = "secreto1", onPassword = {}, confirm = "", onConfirm = {})
        }
    }

    @Test
    @Config(qualifiers = "+h1300dp")
    fun peopleLight() = shot("139-personas-claro", dark = false) {
        val state = peopleController().state.value
        Page { PeopleContent(state, onScope = {}, onQuery = {}, openFilters = {}, open = {}, add = {}, retry = {}) }
    }

    // The song editor

    private val songs: JsonObject by lazy { contract("song-edit-bodies.json") }
    private val songRead: SongEditorRead by lazy { BackstageJson.decodeFromString(SongEditorRead.serializer(), songs["editorAnswer"].toString()) }
    private val catalog: SongCatalogRead by lazy { BackstageJson.decodeFromString(SongCatalogRead.serializer(), songs["catalogAnswer"].toString()) }

    private fun songController(songId: String?): SongEditorController {
        val controller = SongEditorController(
            SongEditorController.Calls(
                editor = { SongEditorLoad.Loaded(songRead) },
                catalog = { catalog },
                save = { _, _ -> SongWriteOutcome.Unknown },
                create = { SongWriteOutcome.Unknown },
                delete = { _, _ -> SongWriteOutcome.Unknown },
                createTag = { SongTagOutcome.Unknown },
                changed = {},
            ),
            songId,
        )
        runBlocking { controller.load() }
        return controller
    }

    @Test
    @Config(qualifiers = "+h1900dp")
    fun songNew() = shot("129-cancion-nueva") {
        // Typed so far: a title, an artist to create, a key, a tempo the server would refuse (its line in red).
        val controller = songController(null)
        controller.edit { it.copy(title = "Santo por siempre", artists = listOf(SongArtistChoice.New("Elevation Worship")), key = "G", bpm = "500", tagIds = listOf("tag-ador")) }
        val state = controller.state.value
        Page {
            AdminSheetBar(state.title, leading = SongEditCopy.CANCEL, trailing = state.editor.saveLabel, trailingEnabled = state.canSave)
            SongEditorContent(state, SongEditorHandlers())
        }
    }

    @Test
    @Config(qualifiers = "+h2300dp")
    fun songEdit() = shot("130-cancion-editar") {
        // Way Maker as read: in 4 services or proposals, so «Eliminar canción» waits with its reason.
        val state = songController("post-1").state.value
        Page {
            AdminSheetBar(state.title, leading = SongEditCopy.CANCEL, trailing = state.editor.saveLabel, trailingEnabled = state.canSave)
            SongEditorContent(state, SongEditorHandlers())
        }
    }

    @Test
    fun songLyrics() = shot("136-cancion-letra") {
        val lyrics = songRead.song.lyrics
        val value = TextFieldValue(lyrics, TextRange(lyrics.length))
        Page {
            AdminSheetBar("Letra", trailing = SongEditCopy.DONE)
            Column(Modifier.fillMaxWidth().height(640.dp)) { SongLyricsContent(value, {}, preview = false) {} }
            SongLyricsBar(value) {}
        }
    }

    @Test
    fun songChart() = shot("137-cancion-acorde") {
        val chart = songRead.song.charts.first()
        Page {
            AdminSheetBar("Acorde", leading = SongEditCopy.CANCEL, trailing = SongEditCopy.DONE)
            Column(Modifier.fillMaxWidth().height(780.dp)) {
                SongChartContent(chart.key, chart.key, {}, TextFieldValue(chart.content + "\n[Gb]Obrando [Ab]en este lugar"), {}) {}
            }
        }
    }

    @Test
    fun songArtist() = shot("138-cancion-artista") {
        Page {
            AdminSheetBar(SongEditCopy.ADD_ARTIST, leading = "Cerrar")
            SongArtistContent(catalog.authors, listOf(SongArtistChoice.Existing("author-sinach", "Sinach")), query = "Hill", onQuery = {}, pick = {})
        }
    }

    // «Actividad»

    private val activity: JsonObject by lazy { contract("activity-bodies.json") }

    private fun activityController(): ActivityController {
        val load = ActivityLoad.from(200, bytes(activity["answer"]))
        val clock = ActivityClock(Instant.parse("2026-12-13T18:00:00Z"), ZoneId.of("America/Mexico_City"))
        val controller = ActivityController(ActivityController.Calls(read = { load }), clock = { clock })
        runBlocking { controller.reload() }
        return controller
    }

    @Test
    fun activity() = shot("131-actividad") {
        val state = activityController().state.value
        Page { ActivityContent(state, onScope = {}, open = {}, retry = {}) }
    }

    @Test
    @Config(qualifiers = "+h2200dp")
    fun activityPerson() = shot("132-actividad-persona") {
        // Anita: the days and the availability, «Avisos», every «Movimientos» line, her last times and accesses.
        val controller = activityController()
        controller.open(controller.state.value.read!!.people.first { it.name == "Anita" })
        controller.showAllMoves()
        val state = controller.state.value
        Page {
            AdminSheetBar("Actividad", leading = "Cerrar")
            ActivityDetailContent(state.opened!!, state, showAllAccesses = {}, showAllMoves = {}, showAllNotices = {})
        }
    }

    // «Resumen del año»

    private val year: JsonObject by lazy { contract("year-summary-bodies.json") }

    private fun yearController(): YearSummaryController {
        val controller = YearSummaryController(YearSummaryController.Calls(read = { YearSummaryLoad.from(200, bytes(year["answer"])) }))
        runBlocking { controller.reload() }
        return controller
    }

    @Test
    @Config(qualifiers = "+h1500dp")
    fun yearSummary() = shot("133-resumen-del-ano") {
        val state = yearController().state.value
        Page { YearSummaryContent(state, toggleSongs = {}, toggleSeat = {}, retry = {}) }
    }

    @Test
    @Config(qualifiers = "+h1600dp")
    fun yearSeat() = shot("134-resumen-asiento") {
        val controller = yearController()
        controller.toggleSeat("lead")
        val state = controller.state.value
        Page { YearSummaryContent(state, toggleSongs = {}, toggleSeat = {}, retry = {}) }
    }
}
