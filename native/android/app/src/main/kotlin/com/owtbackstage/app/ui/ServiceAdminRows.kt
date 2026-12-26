package com.owtbackstage.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.owtbackstage.core.AdminProposal
import com.owtbackstage.core.AdminProposalsStore
import com.owtbackstage.core.AppService
import com.owtbackstage.core.ApprovedHistory
import com.owtbackstage.core.BandCopyController
import com.owtbackstage.core.LibraryStore
import com.owtbackstage.core.PublicationController
import com.owtbackstage.core.ServiceMessagesController
import com.owtbackstage.core.ServiceSeenCopy
import com.owtbackstage.core.ServiceSeenLoad
import com.owtbackstage.core.ServiceSeenPerson
import com.owtbackstage.core.ServiceSeenRead
import com.owtbackstage.core.ServiceSeenStore
import com.owtbackstage.core.SetlistEditController
import com.owtbackstage.core.TeamEditController
import com.owtbackstage.core.TeamEditState

// What an admin can do with one service (the iPhone's ServiceViews.swift `ServiceAdminActions`, `NextServiceAdminFold`,
// `NextServicePendingProposal` and ServiceSeenViews.swift): on a service's page, the rows and «Quién ya lo vio»; under
// Inicio's «Próximo servicio», «Propuesta de setlist por revisar» and the rows folded behind «Opciones del servicio».
// Draw these only for an admin (`me.reviewsProposals`); the server decides again on every call. «Editar equipo»,
// «Editar setlist» and «Copiar la banda» show only on services dated today or later (CDMX, `TeamEditState.offered`),
// before «Mensajes del servicio», and only when [ServiceAdminTools] has their makers.
//
// How these rows run work: as Conversation.kt says, the hosts take the core objects they drive (made through
// [ServiceAdminTools], once per service) and an [AdminRunner], collect their StateFlows themselves and hand every
// suspend call to the runner; the presentational pieces take plain values only.

/**
 * What the service rows need from the app: the runner, and a maker for each per-service controller. The app builds
 * one with the live calls, e.g. `ServiceAdminTools(actions.adminRunner(), messages = { ServiceMessagesController(it,
 * ServiceMessagesController.Calls.live(api, app)) }, unpublish = { PublicationController(it,
 * PublicationController.Calls.live(api, app, drafts), PublicationController.Mode.UnpublishRow) }, seen = {
 * ServiceSeenStore(it) { id -> api.serviceViews(id) } }, teamEdit = { id, date, service -> TeamEditController(id, date,
 * TeamEditController.Calls.live(api, app, drafts), service) }, setlistEdit = { SetlistEditController(it,
 * SetlistEditController.Calls.live(api, app, drafts)) }, bandCopy = { BandCopyController(it,
 * BandCopyController.Calls.live(api, app, drafts), bandCopyRefused) }, library = library)`.
 *
 * [teamEdit] is called once per service (its controller outlives the sheet); [setlistEdit] and [bandCopy] once per
 * opening of their sheet; [bandCopy]'s set of refused pairs is the app's, kept for the session. A maker left null
 * draws no row. [today] is Mexico City's day (`YYYY-MM-DD`), which decides whether the three edit rows show.
 */
class ServiceAdminTools(
    val runner: AdminRunner,
    val messages: (roleId: String) -> ServiceMessagesController,
    val unpublish: (roleId: String) -> PublicationController,
    val seen: (roleId: String) -> ServiceSeenStore,
    val teamEdit: ((roleId: String, date: String, service: AppService?) -> TeamEditController)? = null,
    val setlistEdit: ((roleId: String) -> SetlistEditController)? = null,
    val bandCopy: ((roleId: String) -> BandCopyController)? = null,
    /** The Biblioteca, for «Editar setlist»'s picker and covers. */
    val library: LibraryStore? = null,
    val today: () -> String = { ApprovedHistory.currentDay() },
)

// MARK: The service's page

/**
 * Everything an admin gets under a published service's card on its page: «Mensajes del servicio», «Despublicar» and
 * «Quién ya lo vio». [leave] runs when the unpublish lands (the page goes back: the service is no longer published).
 */
@Composable
fun ServicePageAdmin(service: AppService, tools: ServiceAdminTools, leave: () -> Unit = {}) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        ServiceAdminActions(service, tools, leave)
        key(service.id) {
            val seen = remember(service.id) { tools.seen(service.id) }
            ServiceSeenSection(seen, tools.runner)
        }
    }
}

/**
 * The admin rows of one published service: «Editar equipo», «Editar setlist» and «Copiar la banda» (today or later, when
 * [ServiceAdminTools] has their makers), then «Mensajes del servicio» and «Despublicar». Keyed on the service: a new one
 * (Inicio's next service can change under this spot) starts the rows over and closes any sheet, so nothing of the old
 * service is ever checked or saved under the new one's card.
 */
@Composable
fun ServiceAdminActions(service: AppService, tools: ServiceAdminTools, leave: () -> Unit = {}) {
    key(service.id) {
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ServiceEditRows(service.id, service.date, service, tools)
            ServiceMessagesEntry(service.id, tools.messages, tools.runner)
            // The tap reads the door first, then confirms from that read.
            val unpublish = remember(service.id) { tools.unpublish(service.id) }
            UnpublishRow(unpublish, tools.runner, leave)
        }
    }
}

/**
 * «Editar equipo», «Editar setlist» and «Copiar la banda» for one service, published or draft: only for a service dated
 * today or later in Mexico City (A-W4 / A-W5 / N-SV1 D9), and only those whose maker [tools] has. A save reads the
 * lists again (the controllers' `saved`). [service] is the page's read when there is one (the editor's header and
 * faces); a draft's page passes null and its header comes from the date. Draws nothing on other days.
 */
@Composable
fun ServiceEditRows(roleId: String, date: String, service: AppService?, tools: ServiceAdminTools) {
    if (tools.teamEdit == null && tools.setlistEdit == null && tools.bandCopy == null) return
    if (!TeamEditState.offered(date, tools.today())) return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        tools.teamEdit?.let { TeamEditEntry(roleId, date, service, it, tools.runner) }
        tools.setlistEdit?.let { SetlistEditEntry(roleId, it, tools.library, tools.runner) }
        tools.bandCopy?.let { BandCopyEntry(roleId, it, tools.runner) }
    }
}

// MARK: Inicio's «Próximo servicio»

/**
 * Inicio's next service, for an admin: the rows fold behind one «Opciones del servicio» button, closed until it is
 * tapped; a new next service starts closed again.
 */
@Composable
fun NextServiceAdminFold(service: AppService, tools: ServiceAdminTools) {
    var open by rememberSaveable(service.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        ServiceOptionsToggle(open) { open = !open }
        if (open) ServiceAdminActions(service, tools)
    }
}

/** The «⋯ Opciones del servicio» button. Presentational. */
@Composable
fun ServiceOptionsToggle(open: Boolean, toggle: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = toggle)
            .clip(shape)
            .background(BS.ink.copy(alpha = 0.04f))
            .border(1.dp, BS.ink.copy(alpha = 0.10f), shape)
            .semantics(mergeDescendants = true) { stateDescription = if (open) "Abiertas" else "Cerradas" }
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LineIcon(AdminIcons.moreCircle, 18.dp, BS.inkMuted)
        Text("Opciones del servicio", style = bsBody(15, BodyWeight.Semibold), color = BS.inkMuted, modifier = Modifier.weight(1f))
        LineIcon(LineIcons.chevronDown, 12.dp, BS.inkMuted, Modifier.rotate(if (open) 180f else 0f))
    }
}

/**
 * Inicio's next service, for an admin: a lead's setlist proposal for it that waits on a review, one tap from it. It
 * reads the list the Admin tab already loads, so it costs no request, and draws nothing when no proposal waits.
 * [open] pushes the proposal's detail (by id).
 */
@Composable
fun NextServicePendingProposal(store: AdminProposalsStore, serviceId: String, open: (String) -> Unit) {
    val state by store.state.collectAsState()
    state.pendingProposal(serviceId)?.let { proposal ->
        Box(Modifier.padding(top = 14.dp)) { PendingProposalRow(proposal) { open(proposal.id) } }
    }
}

/** «Propuesta de setlist por revisar»: who sent it and how many songs. Presentational. */
@Composable
fun PendingProposalRow(proposal: AdminProposal, open: () -> Unit) {
    AdminTintRow(
        icon = LineIcons.list,
        tint = BS.accent,
        title = "Propuesta de setlist por revisar",
        subtitle = proposal.pendingReviewDetail,
        subtitleColor = BS.inkMuted,
        onClick = open,
        wash = 0.08f,
        edge = 0.30f,
        chevronTint = BS.accent,
    )
}

// MARK: «Quién ya lo vio»

/**
 * «Quién ya lo vio» on a service's page, for an admin: read once; any refusal or failure draws nothing (a failed read
 * must never read as «nobody has seen it»).
 */
@Composable
fun ServiceSeenSection(store: ServiceSeenStore, runner: AdminRunner) {
    val load by store.state.collectAsState()
    LaunchedEffect(store) { runner.act { store.load() } }
    val read = (load as? ServiceSeenLoad.Loaded)?.read
    if (read != null && read.people.isNotEmpty()) ServiceSeenBlock(read)
}

/** The block itself: «Lo vieron 2 de 5», then each person with their seat and when they last opened it. */
@Composable
fun ServiceSeenBlock(read: ServiceSeenRead) {
    Column(Modifier.fillMaxWidth().padding(top = 6.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SheetTitle(ServiceSeenCopy.TITLE, hairline = true)
        Text(ServiceSeenCopy.count(read), style = bsBody(15, BodyWeight.Semibold), color = BS.ink)
        Column(Modifier.cardSurface()) {
            read.people.forEachIndexed { index, person ->
                if (index > 0) Box(Modifier.fillMaxWidth().padding(start = 14.dp).height(1.dp).background(BS.ink.copy(alpha = 0.08f)))
                SeenRow(person)
            }
        }
    }
}

@Composable
private fun SeenRow(person: ServiceSeenPerson) {
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}.padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.width(20.dp), contentAlignment = Alignment.Center) {
            LineIcon(if (person.seen) AdminIcons.eye else AdminIcons.eyeOff, 15.dp, if (person.seen) BS.accent else BS.inkDim)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(person.name, style = bsBody(16, BodyWeight.Semibold), color = BS.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (person.seat.isNotEmpty()) {
                Text(person.seat, style = bsBody(13), color = BS.inkDim, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(ServiceSeenCopy.mark(person), style = bsBody(14), color = if (person.seen) BS.inkMuted else BS.inkDim)
        }
    }
}
