package com.owtbackstage.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.owtbackstage.app.R
import com.owtbackstage.core.AppService
import com.owtbackstage.core.AppState
import com.owtbackstage.core.Connection
import com.owtbackstage.core.HomeGreeting
import com.owtbackstage.core.Me
import com.owtbackstage.core.Phase
import com.owtbackstage.core.ServiceMonth
import com.owtbackstage.core.ServicesState
import kotlinx.coroutines.launch

/** What the screens can ask for. The activity wires it to the controller; a test passes no-ops. */
interface AppActions {
    fun signIn()
    fun retryServices()
    fun reconnect()
    fun signOut()
    suspend fun refresh()
}

/** The whole app for one state: the sign-in screen, the offline screen, or Inicio and a service's page. */
@Composable
fun BackstageApp(state: AppState, now: Long, actions: AppActions) {
    Box(Modifier.fillMaxSize().background(BS.base)) {
        when (val phase = state.phase) {
            Phase.Starting -> Unit
            is Phase.SignedOut -> SignInScreen(phase.notice, busy = false, onSignIn = actions::signIn)
            Phase.SigningIn -> SignInScreen(null, busy = true, onSignIn = {})
            Phase.Offline -> OfflineScreen(state.banner, actions::reconnect)
            is Phase.SignedIn -> SignedIn(phase.me, state, now, actions)
        }
    }
}

@Composable
fun SignInScreen(notice: String?, busy: Boolean, onSignIn: () -> Unit) {
    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 480.dp).fillMaxSize().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Spacer(Modifier.weight(1f))
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Image(
                    painterResource(R.drawable.backstage_mark),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.size(88.dp).clip(RoundedCornerShape(22.dp)),
                )
                Text("BACKSTAGE", style = bsDisplay(44, tracking = 0.045.em), color = BS.ink)
                Text("OASIS", style = bsLabel(13, 0.22f), color = BS.sheetTitle)
            }
            Spacer(Modifier.weight(1f))
            if (notice != null) {
                Text(notice, style = bsBody(15), color = BS.warning, textAlign = TextAlign.Center)
            }
            BrandButton("Entrar", onSignIn, busy = busy)
            Text(
                "Se abrirá la página de Backstage para que entres con tu cuenta y confirmes.",
                style = bsBody(14),
                color = BS.inkDim,
                textAlign = TextAlign.Center,
            )
        }
    }
}

@Composable
fun OfflineScreen(banner: String?, reconnect: () -> Unit) {
    Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing), contentAlignment = Alignment.Center) {
        Column(
            Modifier.widthIn(max = 480.dp).padding(32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            LineIcon(LineIcons.wifiOff, 32.dp, BS.inkDim)
            Text("SIN CONEXIÓN", style = bsLabel(13, 0.22f), color = BS.sheetTitle)
            Text(banner ?: "No pudimos conectar con Backstage.", style = bsBody(17), color = BS.inkMuted, textAlign = TextAlign.Center)
            BrandButton("Intentar de nuevo", reconnect, Modifier.padding(top = 8.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SignedIn(me: Me, state: AppState, now: Long, actions: AppActions) {
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    var showingProfile by rememberSaveable { mutableStateOf(false) }
    var onlyMine by rememberSaveable { mutableStateOf(false) }
    val loaded = state.services as? ServicesState.Loaded
    val open = openId?.let { id -> loaded?.services?.firstOrNull { it.id == id } }
    BackHandler(enabled = open != null) { openId = null }

    Column(Modifier.fillMaxSize()) {
        TopBar(me, back = if (open != null) ({ openId = null }) else null, profile = { showingProfile = true })
        (state.connection as? Connection.Offline)?.let { OfflineStrip(it.shownSince, now, actions::reconnect) }
        AnimatedContent(
            targetState = open,
            transitionSpec = {
                if (targetState != null) {
                    (slideInHorizontally { it / 3 } + fadeIn()) togetherWith fadeOut()
                } else {
                    fadeIn() togetherWith (slideOutHorizontally { it / 3 } + fadeOut())
                }
            },
            contentKey = { it?.id },
            label = "page",
        ) { service ->
            if (service != null && loaded != null) {
                ServicePage(service, loaded.today)
            } else {
                Refreshable(actions) {
                    HomeScreen(me, state.banner, state.services, onlyMine, { onlyMine = it }, open = { openId = it.id }, retry = actions::retryServices)
                }
            }
        }
    }

    if (showingProfile) {
        ModalBottomSheet(onDismissRequest = { showingProfile = false }, containerColor = BS.base) {
            ProfileSheet(me) {
                showingProfile = false
                actions.signOut()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Refreshable(actions: AppActions, content: @Composable () -> Unit) {
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            refreshing = true
            scope.launch {
                try { actions.refresh() } finally { refreshing = false }
            }
        },
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).navigationBarsPadding()) { content() }
    }
}

/** The mark, «BACKSTAGE» (or a back arrow on a service's page) and the avatar that opens the profile. */
@Composable
fun TopBar(me: Me, back: (() -> Unit)?, profile: () -> Unit) {
    Column(Modifier.background(BS.base).statusBarsPadding()) {
        Box(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp)) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (back != null) {
                    Box(
                        Modifier
                            .size(36.dp)
                            .clip(CircleShape)
                            .border(1.dp, BS.ink.copy(alpha = 0.12f), CircleShape)
                            .clickable(role = Role.Button, onClick = back)
                            .semantics { contentDescription = "Volver" },
                        contentAlignment = Alignment.Center,
                    ) { LineIcon(LineIcons.arrowLeft, 16.dp, BS.ink) }
                } else {
                    Image(
                        painterResource(R.drawable.backstage_mark),
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.size(36.dp).clip(RoundedCornerShape(10.dp)),
                    )
                }
                Spacer(Modifier.weight(1f))
                Box(Modifier.clip(CircleShape).clickable(role = Role.Button, onClick = profile).semantics { contentDescription = "Tu perfil" }) {
                    Face(me.displayName, me.photoUrl, 36.dp)
                }
            }
            Text("BACKSTAGE", style = bsLabel(15, 0.2f), color = BS.ink, modifier = Modifier.align(Alignment.Center).semantics { heading() })
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
    }
}

/** Inicio: the greeting, the next service whole, then the rest by month. */
@Composable
fun HomeScreen(
    me: Me,
    banner: String?,
    services: ServicesState,
    onlyMine: Boolean,
    setOnlyMine: (Boolean) -> Unit,
    open: (AppService) -> Unit,
    retry: () -> Unit,
) {
    val hello = me.displayName.split(Regex("\\s+")).firstOrNull()?.takeIf { it.isNotEmpty() }?.let { "Hola, $it" }
    Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 48.dp)) {
        banner?.let { Banner(it, Modifier.padding(top = 16.dp)) }
        when (services) {
            ServicesState.Loading -> {
                Greeting(HomeGreeting(hello, "Hola", "", null, null), hideLead = true)
                ServicesSkeleton()
            }
            ServicesState.NotInWorship -> {
                Greeting(HomeGreeting(hello, "Bienvenido", "", null, null), hideLead = false)
                Quiet("Los servicios de Alabanza aparecen aquí cuando formas parte del equipo.")
            }
            is ServicesState.Failed -> {
                Greeting(HomeGreeting(hello, "Hola", "", null, null), hideLead = true)
                Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Quiet(services.message)
                    BrandButton("Intentar de nuevo", retry)
                }
            }
            is ServicesState.Loaded -> Loaded(me, services.today, services.services, onlyMine, setOnlyMine, open)
        }
    }
}

@Composable
private fun Loaded(me: Me, today: String, list: List<AppService>, onlyMine: Boolean, setOnlyMine: (Boolean) -> Unit, open: (AppService) -> Unit) {
    val greeting = HomeGreeting.make(me.displayName, today, list)
    Greeting(greeting, hideLead = false, showSub = greeting.serviceId != list.firstOrNull()?.id)
    val next = list.firstOrNull()
    if (next == null) {
        Quiet("Todavía no hay servicios publicados para los próximos tres meses.")
        return
    }
    SheetTitle("Próximo servicio", Modifier.padding(top = 28.dp, bottom = 12.dp), hairline = true)
    ServiceFullCard(next, today)
    val rest = list.drop(1).filter { !onlyMine || it.isMine }
    Row(Modifier.padding(top = 40.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        SheetTitle("Después")
        Box(Modifier.weight(1f).height(1.dp).background(BS.ink.copy(alpha = 0.10f)))
        MineFilter(onlyMine, setOnlyMine)
    }
    if (rest.isEmpty()) {
        Quiet(
            if (onlyMine) "No tienes más servicios asignados en los próximos tres meses."
            else "No hay más servicios publicados en los próximos tres meses.",
        )
    }
    ServiceMonth.group(rest).forEach { month ->
        SheetTitle(month.title, Modifier.padding(top = 20.dp, bottom = 10.dp), count = month.services.size)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            month.services.forEach { service -> ServiceFoldedCard(service, today) { open(service) } }
        }
    }
}

@Composable
private fun Greeting(greeting: HomeGreeting, hideLead: Boolean, showSub: Boolean = true) {
    Column(Modifier.fillMaxWidth().padding(top = 28.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        greeting.hello?.let { Text(it, style = bsBody(17), color = BS.inkMuted) }
        if (!hideLead) {
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = BS.ink)) { append(greeting.lead) }
                    withStyle(SpanStyle(color = BS.positive)) { append(greeting.day) }
                },
                style = bsDisplay(52).copy(lineHeight = 50.sp),
            )
        }
        val sub = greeting.sub
        if (showSub && !sub.isNullOrEmpty()) {
            Text(sub, style = bsBody(17), color = BS.ink, modifier = Modifier.padding(top = 4.dp))
        }
    }
}

@Composable
private fun Quiet(text: String) {
    Text(text, style = bsBody(15), color = BS.inkMuted, modifier = Modifier.fillMaxWidth().padding(vertical = 20.dp))
}

/** «Todos / Los míos» as two small-caps pills. */
@Composable
private fun MineFilter(onlyMine: Boolean, set: (Boolean) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Pill("Todos", !onlyMine) { set(false) }
        Pill("Los míos", onlyMine) { set(true) }
    }
}

@Composable
private fun Pill(title: String, selected: Boolean, onClick: () -> Unit) {
    Text(
        title.uppercase(),
        style = bsLabel(10, 0.1f),
        color = if (selected) BS.accent else BS.inkDim,
        modifier = Modifier
            .clip(CircleShape)
            .background(if (selected) BS.accent.copy(alpha = 0.12f) else BS.base.copy(alpha = 0f))
            .border(1.dp, if (selected) BS.accent.copy(alpha = 0.35f) else BS.ink.copy(alpha = 0.12f), CircleShape)
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 5.dp),
    )
}

@Composable
private fun ServicesSkeleton() {
    Column(Modifier.padding(top = 28.dp)) {
        SkeletonBlock(140.dp, 12.dp)
        Spacer(Modifier.height(14.dp))
        SkeletonCard(5)
        Spacer(Modifier.height(40.dp))
        SkeletonBlock(120.dp, 12.dp)
        Spacer(Modifier.height(14.dp))
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            SkeletonCard(2)
            SkeletonCard(2)
        }
    }
}

@Composable
private fun SkeletonCard(lines: Int) {
    Row(Modifier.cardSurface().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        SkeletonBlock(58.dp, 76.dp, 12.dp)
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SkeletonBlock(140.dp, 20.dp)
            SkeletonBlock(70.dp, 12.dp)
            repeat(lines) { SkeletonBlock(if (it % 2 == 0) 200.dp else 150.dp, 12.dp) }
        }
    }
}

/** A service's own page: the full card. */
@Composable
fun ServicePage(service: AppService, today: String) {
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        ServiceFullCard(service, today)
    }
}

/** «Tu perfil», phase 1: who is signed in and «Cerrar sesión». */
@Composable
fun ProfileSheet(me: Me, signOut: () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, bottom = 32.dp).navigationBarsPadding(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Face(me.displayName, me.photoUrl, 72.dp)
        Text(me.displayName, style = bsDisplay(28), color = BS.ink, textAlign = TextAlign.Center)
        Text(
            (listOf(me.roleLabel) + me.ministryLabels).joinToString(" · "),
            style = bsBody(15),
            color = BS.inkMuted,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(12.dp))
        Text(
            "Cerrar sesión",
            style = bsBody(17, BodyWeight.Semibold),
            color = BS.warning,
            textAlign = TextAlign.Center,
            modifier = Modifier
                .fillMaxWidth()
                .clip(CircleShape)
                .border(1.dp, BS.warning.copy(alpha = 0.4f), CircleShape)
                .clickable(role = Role.Button, onClick = signOut)
                .padding(vertical = 14.dp),
        )
    }
}
