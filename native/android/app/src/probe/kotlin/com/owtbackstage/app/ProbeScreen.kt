package com.owtbackstage.app

import android.Manifest
import android.content.Intent
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LifecycleStartEffect
import com.owtbackstage.app.ui.AdminPageHead
import com.owtbackstage.app.ui.BS
import com.owtbackstage.app.ui.BodyWeight
import com.owtbackstage.app.ui.BrandButton
import com.owtbackstage.app.ui.LineIcon
import com.owtbackstage.app.ui.LineIcons
import com.owtbackstage.app.ui.ReadingColumn
import com.owtbackstage.app.ui.SheetTitle
import com.owtbackstage.app.ui.bsBody
import com.owtbackstage.app.ui.bsDisplay
import com.owtbackstage.app.ui.cardSurface
import com.owtbackstage.app.ui.chosen
import com.owtbackstage.app.ui.chosenInk
import com.owtbackstage.app.ui.enabledLook
import com.owtbackstage.core.ProbeCopy
import com.owtbackstage.core.ProbeEarTest
import kotlinx.coroutines.delay
import kotlin.math.ceil
import kotlin.math.min

// «Prueba de voces»: the hidden screen that measures, on a real phone, what the plan for recording voices only knew from
// a simulation (docs/VOICE_PROBE.md). For the super-admin, and only in a build made with BACKSTAGE_VOICE_PROBE=true.

@Composable
internal fun ProbeScreen() {
    val context = LocalContext.current
    val view = LocalView.current
    val scope = rememberCoroutineScope()
    val probe = remember { ProbeController(context.applicationContext, scope) }
    var asked by remember { mutableStateOf<ProbeStep?>(null) }
    // The phone's own question, only when a step is started for the first time.
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { yes ->
        val step = asked
        asked = null
        if (!yes) probe.refused() else if (step != null) probe.start(step)
    }
    LifecycleStartEffect(probe) {
        // Another app in front ends whatever was going on; the phone's own question does not count as one.
        onStopOrDispose { if (asked == null) probe.stop() }
    }
    DisposableEffect(probe) {
        Metronome.stop()
        onDispose { probe.leave() }
    }
    LaunchedEffect(probe) {
        // What is connected can change with the screen open.
        while (true) {
            probe.look()
            delay(2_000)
        }
    }
    DisposableEffect(probe.busy) {
        view.keepScreenOn = probe.busy
        onDispose { view.keepScreenOn = false }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(horizontal = 16.dp)) {
        ReadingColumn(max = 560.dp) {
            ProbeContent(
                probe,
                start = { step ->
                    if (probe.mayRecord) probe.start(step) else {
                        asked = step
                        permission.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
                share = {
                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, probe.report)
                    runCatching { context.startActivity(Intent.createChooser(send, null)) }
                },
            )
        }
    }
}

@Composable
internal fun ProbeContent(probe: ProbeController, start: (ProbeStep) -> Unit, share: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.padding(bottom = 32.dp)) {
        AdminPageHead("Admin", ProbeCopy.ENTRY) {
            Text(
                "Mide tus audífonos y dos capas de voz. Lo que grabes no sale del teléfono y se borra al salir de esta pantalla.",
                style = bsBody(15),
                color = BS.inkMuted,
            )
        }
        Headphones(probe)
        (probe.phase as? ProbePhase.Failed)?.let { failed ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LineIcon(LineIcons.warning, 18.dp, BS.warning)
                Text(failed.words, style = bsBody(15, BodyWeight.Semibold), color = BS.warning)
            }
        }
        Beside(probe, start)
        Worn(probe, start)
        Sing(probe, start)
        Ear(probe, start)
        if (probe.hasResults && !probe.busy) Results(probe, share)
    }
}

@Composable
private fun Headphones(probe: ProbeController) {
    val on = probe.headphones
    Row(Modifier.cardSurface().padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        LineIcon(LineIcons.headphones, 22.dp, BS.accent)
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(on?.name ?: "Sin audífonos", style = bsBody(17, BodyWeight.Semibold), color = BS.ink)
            Text(if (on == null) "Conéctalos para empezar." else if (on.bluetooth) "Bluetooth" else "Cable", style = bsBody(14), color = BS.inkDim)
        }
    }
}

@Composable
private fun Beside(probe: ProbeController, start: (ProbeStep) -> Unit) = StepCard(
    probe,
    ProbeStep.Beside,
    title = "Pega el micrófono al audífono",
    words = "Con los audífonos puestos, pega la parte de abajo del teléfono a uno, como en una llamada. Si son de diadema, quítatelos y pon el teléfono en medio. No hables. Dura minuto y medio.",
    done = probe.run.first != null,
    start = start,
) {
    probe.run.first?.let { first ->
        Found("Retraso", ProbeCopy.lag(first.count))
        Found("Entre dos capas", ProbeCopy.ms(probe.run.between))
        Found("Se oyó durante la canción", "${first.heard.size} de ${first.after.size}")
    }
}

@Composable
private fun Worn(probe: ProbeController, start: (ProbeStep) -> Unit) = StepCard(
    probe,
    ProbeStep.Worn,
    title = "Solo el conteo",
    words = "Ponte bien los dos audífonos y sostén el teléfono enfrente, como para cantar. No hables. Son 7 segundos.",
    done = probe.run.worn != null,
    start = start,
) {
    probe.run.worn?.let { Found("El teléfono lo oyó", if (it.heard) "Sí, ${ProbeCopy.ms(it.ms)}" else "No") }
}

@Composable
private fun Sing(probe: ProbeController, start: (ProbeStep) -> Unit) = StepCard(
    probe,
    ProbeStep.Sing,
    title = "Canta dos capas",
    words = if (probe.layerCount == 1) "Ahora canta encima de la primera. Vas a oírla con la banda."
    else "Oyes 8 sonidos, luego 4 tiempos de banda, y entras tú. Canta o tararea lo que quieras.",
    done = probe.layerCount == 2,
    start = start,
    button = when (probe.layerCount) {
        0 -> "Grabar la primera"
        1 -> "Grabar encima"
        else -> "Grabarlas otra vez"
    },
) {
    if (probe.layerCount == 2) {
        OutlineButton(if (probe.listening) "Parar" else "Escuchar las dos") { probe.listen() }
        Text("¿Suenan a tiempo con la banda?", style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Choice("Sí", probe.run.inTime == true) { probe.say(true) }
            Choice("No, corridas", probe.run.inTime == false) { probe.say(false) }
        }
    }
}

@Composable
private fun Ear(probe: ProbeController, start: (ProbeStep) -> Unit) {
    val test = (probe.phase as? ProbePhase.Asking)?.test
    StepCard(
        probe,
        ProbeStep.Ear,
        title = "Elige de oído",
        words = if (probe.layerCount == 0) "Primero graba una capa en el paso 3." else "Son 5 preguntas. Oye la 1 y la 2, y di en cuál vas más a tiempo con la banda.",
        done = probe.run.ear != null,
        start = start,
        blocked = probe.layerCount == 0,
        startShown = test == null,
    ) {
        if (test == null) {
            probe.run.ear?.let { Found("Tu oído dijo", ProbeCopy.ms(it)) }
            return@StepCard
        }
        Text("Pregunta ${test.asked + 1} de ${ProbeEarTest.QUESTIONS}", style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            for (which in 1..2) {
                val on = probe.sounding == which
                Row(
                    Modifier
                        .weight(1f)
                        .defaultMinSize(minHeight = 64.dp)
                        .clickable(role = Role.Button) { probe.hear(which) }
                        .chosen(on, RoundedCornerShape(14.dp))
                        .semantics { contentDescription = if (on) "Parar la $which" else "Oír la $which" },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                ) { Text(if (on) "$which · parar" else "$which · oír", style = bsBody(18, BodyWeight.Semibold), color = chosenInk(on), modifier = Modifier.clearAndSetSemantics {}) }
            }
        }
        if (probe.heardBoth) {
            OutlineButton("En la 1 voy más a tiempo") { probe.answer(ProbeEarTest.Answer.One) }
            OutlineButton("En la 2 voy más a tiempo") { probe.answer(ProbeEarTest.Answer.Two) }
            OutlineButton("Las oigo igual") { probe.answer(ProbeEarTest.Answer.Same) }
        } else {
            Text("Oye las dos para contestar.", style = bsBody(14), color = BS.inkDim)
        }
    }
}

/** One step: what to do, its button, how it goes, and what it [found]. */
@Composable
private fun StepCard(
    probe: ProbeController,
    step: ProbeStep,
    title: String,
    words: String,
    done: Boolean,
    start: (ProbeStep) -> Unit,
    button: String? = null,
    blocked: Boolean = false,
    startShown: Boolean = true,
    found: @Composable ColumnScope.() -> Unit,
) {
    val phase = probe.phase
    Column(Modifier.cardSurface().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("${step.ordinal + 1}", style = bsDisplay(26), color = BS.accent)
            Text(title, style = bsBody(18, BodyWeight.Semibold), color = BS.ink, modifier = Modifier.weight(1f))
            if (done) LineIcon(LineIcons.check, 18.dp, BS.positive, Modifier.semantics { contentDescription = "Hecho" })
        }
        Text(words, style = bsBody(15), color = BS.inkMuted)
        when {
            phase is ProbePhase.Live && phase.step == step -> {
                Progress(phase)
                OutlineButton("Parar") { probe.stop() }
            }
            phase is ProbePhase.Preparing && phase.step == step ->
                CircularProgressIndicator(Modifier.align(Alignment.CenterHorizontally), color = BS.accent, strokeWidth = 2.dp)
            else -> {
                found()
                if (startShown) {
                    val name = button ?: if (done) "Repetir" else "Empezar"
                    // Filled while the step is still to do, an outline once it is only to repeat.
                    if (done) OutlineButton(name, enabled = !probe.busy) { start(step) }
                    else BrandButton(name, onClick = { start(step) }, enabled = !probe.busy && !blocked)
                }
            }
        }
    }
}

/** What to do this second, and how much is left. */
@Composable
private fun Progress(live: ProbePhase.Live) {
    var gone by remember(live) { mutableDoubleStateOf(0.0) }
    LaunchedEffect(live) {
        while (gone < live.seconds) {
            gone = min(live.seconds, (SystemClock.elapsedRealtime() - live.since) / 1000.0)
            delay(100)
        }
    }
    val left = live.entersAt?.let { it - gone }
    val say = when {
        left == null -> "No lo muevas"
        left <= 0 -> "Canta"
        left < 3.5 -> "Entras en ${ceil(left).toInt()}"
        else -> "Todavía no cantes"
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(say, style = bsDisplay(26), color = BS.ink)
        LinearProgressIndicator(progress = { (gone / live.seconds).toFloat() }, modifier = Modifier.fillMaxWidth(), color = BS.brand, trackColor = BS.ink.copy(alpha = 0.10f))
        Text("Faltan ${ceil(live.seconds - gone).toInt()} s", style = bsBody(14), color = BS.inkDim)
    }
}

@Composable
private fun Results(probe: ProbeController, share: () -> Unit) {
    Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetTitle("Resultados", hairline = true)
        SelectionContainer { Text(probe.report, style = bsBody(13).copy(fontFamily = FontFamily.Monospace, lineHeight = 19.sp), color = BS.inkMuted) }
        BrandButton("Compartir resultados", onClick = share)
        Text("Para probar otros audífonos, conéctalos y empieza otra vez en el paso 1. Todo queda en la misma lista.", style = bsBody(14), color = BS.inkDim)
        Text(
            "Borrar los resultados",
            style = bsBody(15, BodyWeight.Semibold),
            color = BS.negative,
            modifier = Modifier.clickable(role = Role.Button) { probe.clear() }.padding(vertical = 12.dp),
        )
    }
}

@Composable
private fun Found(what: String, value: String) {
    Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(what, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.weight(1f))
        Text(value, style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
    }
}

@Composable
private fun OutlineButton(words: String, enabled: Boolean = true, tap: () -> Unit) {
    Text(
        words,
        style = bsBody(16, BodyWeight.Semibold),
        color = BS.accent,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .fillMaxWidth()
            .enabledLook(enabled)
            .clickable(enabled = enabled, role = Role.Button, onClick = tap)
            .border(1.dp, BS.accent.copy(alpha = 0.5f), CircleShape)
            .padding(vertical = 14.dp),
    )
}

@Composable
private fun RowScope.Choice(words: String, on: Boolean, tap: () -> Unit) {
    Text(
        words,
        style = bsBody(15, BodyWeight.Semibold),
        color = chosenInk(on),
        textAlign = TextAlign.Center,
        modifier = Modifier
            .weight(1f)
            .selectable(selected = on, role = Role.RadioButton, onClick = tap)
            .chosen(on)
            .padding(vertical = 13.dp),
    )
}
