import SwiftUI
import UIKit
import XCTest
@testable import Backstage

/// Draws Inicio and a service's page with made-up data, in dark and light, to PNG files the iOS
/// workflow uploads as an artifact — the only way to SEE the app from a session that cannot run
/// a Simulator. Skipped unless `SNAPSHOT_DIR` is set (`TEST_RUNNER_SNAPSHOT_DIR` on xcodebuild).
/// Photos and covers are remote, so they draw as their initials and notes here.
@MainActor
final class SnapshotTests: XCTestCase {
    func testDrawsTheScreens() throws {
        guard let dir = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"], !dir.isEmpty else {
            throw XCTSkip("SNAPSHOT_DIR is not set")
        }
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let me = Me(id: "me", name: "Sergio", alias: "Sergio", photoUrl: nil, role: "super-admin", ministries: ["worship", "jovenes"])
        let services = Fixture.services
        for (scheme, suffix) in [(ColorScheme.dark, "dark"), (ColorScheme.light, "light")] {
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    HomeScreen(me: me, banner: nil, services: .loaded(today: "2026-11-25", services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                },
                scheme: scheme, to: "\(dir)/1-inicio-\(suffix).png"
            )
            try render(
                HomeScreen(me: me, banner: nil, services: .loading, onlyMine: .constant(false), open: { _ in }, retry: {}),
                scheme: scheme, to: "\(dir)/3-cargando-\(suffix).png"
            )
            try render(
                ServiceFullCard(service: services[1], today: "2026-11-25").padding(16),
                scheme: scheme, to: "\(dir)/2-servicio-\(suffix).png"
            )
            // Inicio's «Próximo servicio» for an admin: the card, then its options folded behind one
            // button (Frank, 2026-12-11), closed and open (the button alone: the rows read the model).
            for (open, name) in [(false, "2b-proximo-opciones-plegadas"), (true, "2c-proximo-opciones-boton-abierto")] {
                try render(
                    VStack(spacing: 14) {
                        ServiceFullCard(service: services[0], today: "2026-11-25")
                        ServiceOptionsToggle(open: .constant(open))
                    }
                    .padding(16),
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            // An admin's next service with a lead's proposal waiting on a review, inside the card's Setlist section
            // (Frank, 2026-12-30): «Setlist propuesto» in the place of «Setlist pendiente», and under a setlist it
            // would replace; then with the text at its biggest, where the two buttons go one over the other.
            let waiting = try JSONDecoder().decode(AdminProposalsResponse.self, from: Data(Fixture.adminProposalsJSON.utf8)).proposals[0]
            let proposed = HomeProposalBlock(proposal: waiting, place: .insteadOfEmpty)
            let replacing = HomeProposalBlock(proposal: waiting, place: .underSetlist)
            let proposedBlocks = VStack(alignment: .leading, spacing: 24) {
                ProposedSetlistBlock(block: proposed, approve: {}, see: {})
                ProposedSetlistBlock(block: replacing, note: HomeProposalBlock.moved, approve: {}, see: {})
                ProposedSetlistBlock(
                    block: HomeProposalBlock(proposal: reviewEmpty(waiting), place: .insteadOfEmpty), approve: {}, see: {}
                )
            }
            .padding(20)
            try render(proposedBlocks, scheme: scheme, to: "\(dir)/2d-setlist-propuesto-\(suffix).png")
            try render(
                proposedBlocks.dynamicTypeSize(TextSize.cap),
                scheme: scheme, to: "\(dir)/2e-setlist-propuesto-texto-enorme-\(suffix).png"
            )
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    // As its scroll view gives it: all the height it asks for. A lazy list only guesses how tall it is.
                    LibraryScreen(catalogue: .loaded(Fixture.catalogue), query: .constant(""), open: { _ in }, retry: {})
                        .fixedSize(horizontal: false, vertical: true)
                },
                scheme: scheme, to: "\(dir)/4-biblioteca-\(suffix).png"
            )
            try render(
                LibraryScreen(catalogue: .loaded(Fixture.catalogue), query: .constant("gra"), open: { _ in }, retry: {}),
                scheme: scheme, to: "\(dir)/5-buscar-\(suffix).png"
            )
            try render(
                SongPage(seed: SongSeed(Fixture.detail.song), load: .loaded(Fixture.detail), retry: {}),
                scheme: scheme, to: "\(dir)/6-cancion-\(suffix).png"
            )
            try render(
                SongPage(seed: SongSeed(Fixture.lyricOnly.song), load: .loaded(Fixture.lyricOnly), retry: {}),
                scheme: scheme, to: "\(dir)/7-letra-\(suffix).png"
            )
            // A mix playing: its row with the waveform, and the bar that follows it around.
            let playing = MixPlayer.fixture(track: Fixture.playingTrack, status: .playing, elapsed: 42, duration: 251)
            try render(
                VStack(spacing: 0) {
                    MixSection(detail: Fixture.detail).padding(20)
                    MiniPlayerBar(player: playing, track: Fixture.playingTrack, expand: {})
                        .padding(.horizontal, 12)
                        .padding(.bottom, 8)
                }
                .environment(playing),
                scheme: scheme, to: "\(dir)/8-ensayo-\(suffix).png"
            )
            // The full player the bar opens: the waveform to drag, and fifteen seconds either way.
            try render(
                MixPlayerSheet(player: playing).frame(height: 360).background(BS.card),
                scheme: scheme, to: "\(dir)/9-reproductor-\(suffix).png"
            )
            // A Lead's proposal: covers with their places, keys in rose, a medley, the notes and
            // the conversation.
            let editor = try JSONDecoder().decode(ProposalEditorResponse.self, from: Data(Fixture.proposalJSON.utf8))
            let proposal = ProposalDraftState(loaded: editor)
            try render(
                ProposalEditorContent(
                    service: services[1],
                    editor: editor,
                    draft: .constant(proposal),
                    covers: [:],
                    messages: editor.proposal?.messages ?? [],
                    showsPastorField: true,
                    threadOpen: true
                )
                .padding(16),
                scheme: scheme, to: "\(dir)/10-propuesta-\(suffix).png"
            )
            // «Ver tonos»: the rows with their button, a song nobody has played, and the sheet the button opens.
            let histories = try SongKeyHistoryTests.answer()
            let toned = ProposalDraftState(
                roleId: "sun-6", observed: editor.observed, status: .draft,
                songs: [("rio", "Río de gracia", "D"), ("canto", "Tu nombre es mi canto", "G"), ("nueva", "Nueva misericordia", "E")].map {
                    DraftSong(songId: $0.0, title: $0.1, author: "Casa Alba", key: $0.2, playKey: $0.2, medleyTag: nil, previousKeys: [])
                },
                teamNotes: "", leadNotes: "", pastorMessage: ""
            )
            try render(
                ProposalEditorContent(
                    service: services[1], editor: editor, draft: .constant(toned), covers: [:], messages: [],
                    showsPastorField: false, keyHistories: histories
                )
                .padding(16),
                scheme: scheme, to: "\(dir)/10d-propuesta-ver-tonos-\(suffix).png"
            )
            for song in toned.songs.prefix(2) {
                let history = try XCTUnwrap(histories[song.songId])
                try render(
                    VStack(alignment: .leading, spacing: 20) {
                        SongKeysHead(song: song, cover: nil, done: {})
                        SongKeysContent(song: song, history: history, pick: { _ in })
                    }
                    .padding(20),
                    scheme: scheme, to: "\(dir)/10e-tonos-\(song.songId)-\(suffix).png"
                )
            }
            // The same one with changes asked: the reviewer's words right under the head, and the end of a publish.
            let asked = try JSONDecoder().decode(
                ProposalEditorResponse.self,
                from: Data(Fixture.proposalJSON.replacingOccurrences(of: #""status": "draft""#, with: #""status": "changes_requested""#).utf8)
            )
            try render(
                ProposalEditorContent(
                    service: services[1],
                    editor: asked,
                    draft: .constant(ProposalDraftState(loaded: asked)),
                    covers: [:],
                    messages: asked.proposal?.messages ?? [],
                    showsPastorField: false,
                    threadOpen: true
                )
                .padding(16),
                scheme: scheme, to: "\(dir)/10b-propuesta-cambios-\(suffix).png"
            )
            try render(
                PublishedEndContent(end: PublishedEnd(title: "Servicio publicado", what: "Domingo 13 de diciembre · 11:00", told: 12)),
                scheme: scheme, to: "\(dir)/10c-publicado-\(suffix).png"
            )
            // An admin's «Propuestas» (A-W1): the queue, then one proposal with its songs, notes,
            // conversation and the decisions; and the same one after a lead changed it.
            let reviewList = try JSONDecoder().decode(AdminProposalsResponse.self, from: Data(Fixture.adminProposalsJSON.utf8)).proposals
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    AdminProposalList(proposals: .loaded(reviewList), filter: .constant(.pending), open: { _ in }, retry: {})
                },
                scheme: scheme, to: "\(dir)/11-admin-propuestas-\(suffix).png"
            )
            var review = ProposalReviewState(proposal: reviewList[0])
            try render(
                AdminProposalContent(
                    state: .constant(review), covers: [:], note: nil, reloading: false,
                    decide: { _ in }, reload: {}, postMessage: { _ in .notSent }, verifyThread: { nil }
                )
                .padding(16),
                scheme: scheme, to: "\(dir)/12-admin-revisar-\(suffix).png"
            )
            var changed = reviewList[0]
            changed = AdminProposal(
                id: changed.id, rev: "r2", status: changed.status, service: changed.service,
                leadName: changed.leadName, coLeads: changed.coLeads, songs: Array(changed.songs.reversed()),
                pastorMessage: changed.pastorMessage, teamNotes: changed.teamNotes,
                messages: changed.messages, earlierMessages: changed.earlierMessages, threadOpen: changed.threadOpen
            )
            review.apply([changed])
            try render(
                AdminProposalContent(
                    state: .constant(review), covers: [:], note: nil, reloading: false,
                    decide: { _ in }, reload: {}, postMessage: { _ in .notSent }, verifyThread: { nil }
                )
                .padding(16),
                scheme: scheme, to: "\(dir)/13-admin-cambio-\(suffix).png"
            )
            try render(
                DecisionSheetView(action: .approve, proposal: reviewList[0], confirm: { _ in .close }),
                scheme: scheme, to: "\(dir)/14-admin-aprobar-\(suffix).png"
            )
            // An admin's «Mensajes del servicio» (A-W2): filled; empty; a service with no setlist
            // yet; and a past service whose conversation closed.
            let screens: [(String, String)] = [
                ("15-mensajes-servicio", ServiceMessagesTests.readJSON),
                ("16-mensajes-vacio", Fixture.serviceMessagesEmptyJSON),
                ("17-mensajes-sin-setlist", Fixture.serviceMessagesNoSetlistJSON),
                ("18-mensajes-cerrado", Fixture.serviceMessagesClosedJSON),
            ]
            for (name, json) in screens {
                let data = try JSONDecoder().decode(ServiceMessages.self, from: Data(json.utf8))
                try render(
                    ServiceMessagesContent(
                        state: ServiceMessagesState(data: data), generation: 0, threadNotice: nil,
                        savePastor: { _, _ in .saved }, saveTeamNotes: { _, _ in .saved }, move: { _, _ in .saved },
                        reload: {}, post: { _ in .notSent }, verify: { nil }, actions: { _ in [] }, outboxChanged: { _ in }
                    )
                    .padding(16),
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            // «Servicios sin publicar» (amendment A11): the entry on the Admin tab, then the list.
            let drafts = try JSONDecoder().decode(DraftServicesResponse.self, from: Data(ServiceMessagesTests.draftsJSON.utf8)).services
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    AdminProposalList(proposals: .loaded(reviewList), filter: .constant(.pending), open: { _ in }, retry: {}) {
                        DraftServicesEntry(drafts: .loaded(drafts)) {}
                    }
                },
                scheme: scheme, to: "\(dir)/19-admin-sin-publicar-entrada-\(suffix).png"
            )
            // The Admin tab as it opens: the next step, the folded options, the queue (Frank,
            // 2026-12-10); then the fold opened, with its rows.
            for (open, name) in [(false, "19b-admin-opciones-plegadas"), (true, "19c-admin-opciones-abiertas")] {
                try render(
                    VStack(spacing: 0) {
                        TopBar(me: me) {}
                        AdminProposalList(proposals: .loaded(reviewList), filter: .constant(.pending), open: { _ in }, retry: {}) {
                            AdminNextStepCard(step: open ? .done : .publish(count: 3, months: ["enero"])) {}
                            // The sentence stands for this row while it is about it.
                            if open { DraftServicesEntry(drafts: .loaded([])) {} }
                            MonthRolesEntry {}
                            AdminOptionsFold(open: .constant(open), attention: nil) {
                                GenerateMonthEntry(pending: false) {}
                                EditMonthEntry {}
                                RulesEntry {}
                                AvailabilityEntry {}
                                ServiceIntegrityEntry(load: nil) {}
                                ActivityEntry {}
                                PeopleEntry {}
                            }
                        }
                    },
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            try render(
                DraftServicesList(drafts: .loaded(drafts), open: { _ in }, retry: {}),
                scheme: scheme, to: "\(dir)/20-admin-sin-publicar-\(suffix).png"
            )
            // «Roles del mes»: a month of cards on a phone (2026-12-27), then two across on an iPad.
            let roles = MonthRolesLoad.loaded(try MonthRolesTests.january())
            try render(
                MonthRolesContent(month: "2027-01", load: roles, move: { _ in }, open: { _ in }, retry: {}),
                scheme: scheme, to: "\(dir)/20b-roles-del-mes-\(suffix).png"
            )
            try render(
                MonthRolesContent(month: "2027-01", load: roles, move: { _ in }, open: { _ in }, retry: {}).readableColumn(),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/20d-ipad-roles-del-mes-\(suffix).png"
            )
            try render(
                // The top of it: the whole month in the largest letters is so tall that it was drawn black (2026-12-27).
                MonthRolesContent(month: "2027-01", load: roles, move: { _ in }, open: { _ in }, retry: {})
                    .dynamicTypeSize(TextSize.cap).frame(height: 1_600, alignment: .top).clipped(),
                scheme: scheme, to: "\(dir)/20e-roles-del-mes-letra-grande-\(suffix).png"
            )
            // «Publicar / despublicar» (A-W3): the draft's page in its three verdicts, then the
            // publish, override and unpublish confirmations, each drawn from its own read.
            let decode = { (json: String) in try JSONDecoder().decode(Publication.self, from: Data(json.utf8)) }
            let pages: [(String, String)] = [
                ("21-borrador-listo", PublicationTests.draftReadyJSON),
                ("22-borrador-pendientes", PublicationTests.draftOverrideJSON),
                ("23-borrador-bloqueado", PublicationTests.draftHardJSON),
            ]
            for (name, json) in pages {
                try render(
                    DraftServiceContent(read: try decode(json), phase: .idle, notice: nil, open: { _ in }, recheck: {}).padding(16),
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            let confirmations: [(String, String, PublicationWrite)] = [
                ("24-confirmar-publicar", PublicationTests.draftReadyJSON, .publish),
                ("25-confirmar-de-todos-modos", PublicationTests.draftOverrideJSON, .override),
                ("26-confirmar-despublicar", PublicationTests.publishedJSON, .unpublish),
            ]
            for (name, json, write) in confirmations {
                try render(
                    PublicationConfirmContent(
                        confirmation: PublicationState.Confirmation(read: try decode(json), write: write),
                        phase: .idle, notice: nil, confirm: {}, cancel: {}, recheck: {}
                    ),
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            // «Editar equipo» (A-W4, redesigned 2026-12): the landed board in Voces, Banda and
            // Cabina with what would be saved by «Guardar»; one row's candidates in their three
            // groups; a tapped person; a pick that breaks a rule.
            var team = TeamEditState(roleId: "sun-8", month: "2099-01")
            if let ticket = team.begin([.place(row: "bgv", member: "tokA", force: true)]) {
                _ = team.land(ticket, TeamEditTests.answer(extra: TeamEditTests.snapshotExtra, board: TeamEditTests.snapshotBoard))
            }
            try render(
                VStack(spacing: 0) {
                    TeamEditBoardView(state: team, enabled: true, add: { _ in }, open: { _, _ in }).padding(16)
                    TeamEditBar(state: team, undo: {}, save: {})
                },
                scheme: scheme, to: "\(dir)/27-editar-equipo-\(suffix).png"
            )
            let candidates = try JSONDecoder().decode([TeamCheckAnswer.Candidate].self, from: Data(TeamEditTests.snapshotCandidates.utf8))
            try render(
                TeamCandidateSheet(
                    seat: TeamEditSheet.SeatSheet(row: "bgv", label: "BGV", number: 1, seated: ["tokA"], candidates: candidates),
                    dayLine: "Domingo 11 ene, 11:00",
                    pick: { _ in }
                )
                .frame(height: 760),
                scheme: scheme, to: "\(dir)/28-editar-equipo-candidatos-\(suffix).png"
            )
            if let board = team.board, let coro = board.seats.first(where: { $0.row == "coro" }), let marisela = coro.members.first {
                let partners = board.seats.filter { $0.row != "coro" }.flatMap { other in
                    other.members.map {
                        TeamPartner(ref: TeamSeatRef(row: other.row, member: $0.token), name: $0.name, label: other.label, section: TeamSection.of(row: other.row), photo: nil)
                    }
                }
                try render(
                    TeamPersonSheet(seat: coro, member: marisela, partners: partners, photo: nil, dayLine: "Domingo 11 ene, 11:00", entering: false, act: { _ in })
                        .frame(height: 620),
                    scheme: scheme, to: "\(dir)/28b-editar-equipo-persona-\(suffix).png"
                )
            }
            if let dani = candidates.first(where: { $0.rule != nil }) {
                try render(
                    TeamRuleSheet(prompt: .pick(TeamEditSheet.RulePick(row: "bgv", label: "BGV", candidate: dani, replacing: nil)), answer: { _ in })
                        .frame(height: 600),
                    scheme: scheme, to: "\(dir)/28c-editar-equipo-regla-\(suffix).png"
                )
            }
            // «Editar setlist» (A-W5): a weekend with a medley and a recent song, a worship night with a
            // leader who left Lead (Guardar blocked), and a target the web must fix (read-only).
            var weekend = SetlistEditState(loaded: try SetlistEditTests.read(SetlistEditTests.weekendJSON))
            weekend.setPlayKey("Bb", at: 0)
            try render(
                SetlistEditContent(state: .constant(weekend), covers: [:]).padding(16),
                scheme: scheme, to: "\(dir)/29-editar-setlist-\(suffix).png"
            )
            try render(
                SetlistEditContent(state: .constant(SetlistEditState(loaded: try SetlistEditTests.read(SetlistEditTests.nightJSON))), covers: [:]).padding(16),
                scheme: scheme, to: "\(dir)/30-editar-setlist-noche-\(suffix).png"
            )
            let locked = try SetlistEditTests.read("""
            {"role":{"id":"sat-3","kind":"saturday","date":"2099-01-03","title":"Sábado","published":true,"worshipNight":false},
             "editable":false,"issue":"duplicate","songs":[],"leadRoster":[],"recentSongs":{},"previousKeys":{}}
            """)
            try render(
                SetlistEditContent(state: .constant(SetlistEditState(loaded: locked)), covers: [:]).padding(16),
                scheme: scheme, to: "\(dir)/31-editar-setlist-bloqueado-\(suffix).png"
            )
            // A-M1 «Generar mes»: the form, the plan, the create on its way and its end.
            var form = MonthPlanState(current: "2026-12")
            form.form.toggle("2027-01-23")
            form.form.add(MonthPlanSpecial(date: "2027-01-06", name: "Noche de Reyes", countsForFairness: true))
            let stored: Set<String> = ["2027-01-03"]
            try render(
                GenerateMonthContent(state: form, storedDates: stored, photos: [:], act: { _ in }, scrolls: false),
                scheme: scheme, to: "\(dir)/32-generar-mes-\(suffix).png"
            )
            var planned = MonthPlanState(current: "2026-12")
            let started = try XCTUnwrap(planned.beginSolve())
            planned.solveLanded(MonthSolveOutcome.from(status: 200, data: Data(Fixture.monthPlanJSON.utf8)), ticket: started.ticket)
            try render(
                GenerateMonthContent(state: planned, storedDates: stored, photos: [:], act: { _ in }, scrolls: false),
                scheme: scheme, to: "\(dir)/33-propuesta-mes-\(suffix).png"
            )
            var creating = planned
            _ = creating.beginCreate()
            _ = creating.createLanded(MonthApplyOutcome.from(status: 200, data: Data(Fixture.monthApplyJSON.utf8)))
            try render(
                GenerateMonthContent(state: creating, storedDates: stored, photos: [:], act: { _ in }, scrolls: false),
                scheme: scheme, to: "\(dir)/34-creando-mes-\(suffix).png"
            )
            var done = planned
            _ = done.beginCreate()
            _ = done.createLanded(MonthApplyOutcome.from(status: 200, data: Data(Fixture.monthDoneJSON.utf8)))
            try render(
                GenerateMonthContent(state: done, storedDates: stored, photos: [:], act: { _ in }, scrolls: false),
                scheme: scheme, to: "\(dir)/35-mes-creado-\(suffix).png"
            )
            // A-M2 «Editar la propuesta»: the planned cards above carry «Editar»; here, a version the
            // admin edited (Bass filled on the 10th, a forced Lead) near its limit, whose last save
            // never answered: «Confirmar cambio» in place of «Crear».
            var edited = planned
            if let handle = edited.currentHandle {
                let sunday = PlannedService(
                    service: "Domingo 10 de enero", date: "2027-01-10", type: "sunday_role", planned: true,
                    lead: ["Anel", "Jaime"], bgv: ["Sara"], coro: [],
                    instruments: [SeatPerson(seat: "Keys", person: "Mau"), SeatPerson(seat: "Drums", person: "Toño"), SeatPerson(seat: "Bass", person: "Beto")],
                    foh: [SeatPerson(seat: "Console", person: "Dani")], draftId: "d10ene04"
                )
                let services = edited.services.map { $0.draftId == "d10ene04" ? sunday : $0 }
                edited.proposalEdited(ProposalEdited(
                    proposal: "1123456789abcdefghjkmnpqrs", revision: 28, expiresAt: nil, checked: false, services: services,
                    waivers: [MonthWaiver(service: "domingo 10 ene · Lead", members: ["Jaime"], rule: "Regla: Jaime solo sábados")]
                ), sentFor: handle)
                edited.keepUnsettled(handle: "1123456789abcdefghjkmnpqrs", service: "d10ene04", body: Data("{}".utf8))
            }
            try render(
                GenerateMonthContent(state: edited, storedDates: stored, photos: [:], act: { _ in }, scrolls: false),
                scheme: scheme, to: "\(dir)/37-propuesta-editada-\(suffix).png"
            )
            var proposalSheet = TeamEditState(target: .proposal(handle: "0123456789abcdefghjkmnpqrs", service: "sun-8"))
            if let ticket = proposalSheet.begin([.place(row: "bgv", member: "tokA", force: true)]) {
                _ = proposalSheet.land(ticket, TeamEditTests.answer(extra: TeamEditTests.snapshotExtra, board: TeamEditTests.snapshotBoard))
            }
            try render(
                VStack(spacing: 0) {
                    TeamEditBoardView(state: proposalSheet, enabled: true, add: { _ in }, open: { _, _ in }).padding(16)
                    TeamEditBar(state: proposalSheet, undo: {}, save: {})
                },
                scheme: scheme, to: "\(dir)/38-editar-propuesta-\(suffix).png"
            )
            var failed = MonthPlanState(current: "2026-12")
            let tried = try XCTUnwrap(failed.beginSolve())
            failed.solveLanded(.refused(MonthRefusal(code: "solve_failed", detail: nil, retry: true, reasons: ["No encontró un plan dentro de su límite."], next: nil)), ticket: tried.ticket)
            try render(
                GenerateMonthContent(state: failed, storedDates: stored, photos: [:], act: { _ in }, scrolls: false),
                scheme: scheme, to: "\(dir)/36-mes-sin-plan-\(suffix).png"
            )
            // Jóvenes (J1): the tab over the golden the server suite builds from the real door.
            let jovenes = try JovenesTests.goldenBody()
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    JovenesHomeScreen(
                        phase: .loaded(jovenes), open: { _, _, _ in }, calendar: {}, availability: {}, plan: {}, addPhoto: {}, retry: {}
                    )
                },
                scheme: scheme, to: "\(dir)/39-jovenes-\(suffix).png"
            )
            try render(
                JovenesHomeScreen(phase: .unavailable, open: { _, _, _ in }, calendar: {}, availability: {}, plan: {}, addPhoto: {}, retry: {}),
                scheme: scheme, to: "\(dir)/40-jovenes-sin-acceso-\(suffix).png"
            )
            // «Planear Jóvenes» (J2a): an admin's Sábados and a leader's Grupos, over the server suite's golden.
            let adminPlanner = try JovenesPlannerTests.goldenPlanner("adminPlanner")
            try render(
                JovenesPlannerContent(phase: .loaded(adminPlanner), section: .constant(.saturday), act: { _ in }),
                scheme: scheme, to: "\(dir)/41-planear-sabados-\(suffix).png"
            )
            let leaderPlanner = try JovenesPlannerTests.goldenPlanner("leaderPlanner")
            try render(
                JovenesPlannerContent(phase: .loaded(leaderPlanner), section: .constant(.groups), act: { _ in }),
                scheme: scheme, to: "\(dir)/42-planear-grupos-\(suffix).png"
            )
            // «Clases del grupo» (J2b): an admin's roster, and «Nuevo libro» with its rows, over the server's golden.
            let classesBody = try JovenesClassesTests.goldenClasses()
            try render(
                JovenesClassesContent(phase: .loaded(classesBody), showPast: true, act: { _ in }).padding(.horizontal, 20).padding(.bottom, 48),
                scheme: scheme, to: "\(dir)/43-clases-\(suffix).png"
            )
            var book = classesBody.newBook
            book.series = "Romanos"
            book.count = 4
            book.rotation = [ClassPick(member: classesBody.people.first?.token, name: nil), ClassPick(member: nil, name: "Todos")]
            try render(
                BookFormContent(
                    form: .constant(book),
                    people: classesBody.pickerPeople,
                    peopleNames: Dictionary(classesBody.people.map { ($0.token, $0.name) }, uniquingKeysWith: { a, _ in a }),
                    created: 1,
                    frozen: true,
                    message: ClassesCopy.stoppedAt(1, of: 4, "El lugar es demasiado largo o tiene saltos de línea."),
                    create: {}
                )
                .padding(20),
                scheme: scheme, to: "\(dir)/44-nuevo-libro-\(suffix).png"
            )
            // Oasis Kids (K1, K2): the volunteer's Sundays and «Planear Kids» with a changed Sunday, over the server's golden.
            let kidsMember = try KidsTests.golden(KidsMemberBody.self, "member")
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    KidsHomeScreen(phase: .loaded(kidsMember), availability: {}, plan: {}, retry: {})
                },
                scheme: scheme, to: "\(dir)/45-kids-\(suffix).png"
            )
            var kidsBoard = KidsBoard(try KidsTests.golden(KidsPlannerBody.self, "planner"))
            kidsBoard.choose(date: "2026-12-20", seat: .chiquitos, pairId: "aB2")
            try render(
                KidsPlannerContent(phase: .loaded, board: kidsBoard, section: .constant(.sundays), act: { _ in }),
                scheme: scheme, to: "\(dir)/46-planear-kids-\(suffix).png"
            )
            // The Calendario (N-C1): Alabanza, a Kids Sunday and a Jóvenes meeting in one window, Agenda then Mes.
            let calendar = CalendarController()
            let goldenMeetings = try JovenesTests.goldenBody().meetings.filter(\.published)
            calendar.present(
                CalendarWindow(
                    month: "2026-12", today: "2026-12-10",
                    services: Fixture.services,
                    kids: kidsMember.sundays, jovenes: Array(goldenMeetings.prefix(2))
                ),
                reads: CalendarController.Reads(kids: true, jovenes: true)
            )
            for (lens, name) in [(CalendarTabLens.agenda, "47-calendario"), (.month, "48-calendario-mes")] {
                try render(
                    VStack(spacing: 0) {
                        TopBar(me: me) {}
                        CalendarScreen(controller: calendar, zoom: nil, lens: .constant(lens), open: { _ in }, openMeeting: { _ in })
                    },
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            // «Mi disponibilidad» on the Calendario (moved from Inicio, Frank 2026-12-10): the row reads the app model.
            let rowModel = AppModel(config: AppConfig(origin: "https://owt-backstage.vercel.app"), store: MemoryTokenStore(), transport: ScriptedTransport())
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    CalendarScreen(controller: calendar, zoom: nil, open: { _ in }, openMeeting: { _ in }, myAvailability: {})
                }
                .environment(rowModel),
                scheme: scheme, to: "\(dir)/49-calendario-disponibilidad-\(suffix).png"
            )
            // The ministry switch in the top bar (Frank 2026-12-11): Alabanza showing, then Jóvenes showing with a dot,
            // because two proposals wait in Alabanza.
            let switchOptions: [AppMinistry] = [.worship, .kids, .jovenes]
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    HomeScreen(me: me, banner: nil, services: .loaded(today: "2026-11-25", services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                }
                .environment(\.ministrySwitch, MinistrySwitch(current: .worship, options: switchOptions) { _ in }),
                scheme: scheme, to: "\(dir)/50-ministerio-alabanza-\(suffix).png"
            )
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    JovenesHomeScreen(
                        phase: .loaded(jovenes), open: { _, _, _ in }, calendar: {}, availability: {}, plan: {}, addPhoto: {}, retry: {}
                    )
                }
                .environment(\.ministrySwitch, MinistrySwitch(current: .jovenes, options: switchOptions, avisos: [.worship: 1], proposals: [.worship: 2]) { _ in }),
                scheme: scheme, to: "\(dir)/51-ministerio-jovenes-\(suffix).png"
            )
            // Opening with no signal (Frank 2026-12-13): the strip over the tabs, the services the phone kept.
            try render(
                VStack(spacing: 0) {
                    OfflineStrip(shownSince: Date().addingTimeInterval(-2 * 3600)) {}
                    TopBar(me: me) {}
                    HomeScreen(me: me, banner: nil, services: .loaded(today: "2026-11-25", services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                },
                scheme: scheme, to: "\(dir)/52-sin-conexion-\(suffix).png"
            )
            // «Avisos» (N-N1 D8): the bell with its badge on the bar, then the sheet's list, every ministry together.
            let now = Date()
            func ago(_ seconds: TimeInterval) -> String { ISO8601DateFormatter().string(from: now.addingTimeInterval(-seconds)) }
            let avisos = [
                MemberNotice(
                    id: "memberNotice.3", ministry: .worship, kind: "setlist", title: "Setlist de la semana",
                    body: "Ya está el setlist del domingo 14.", path: "/?service=r1", createdAt: ago(20 * 60), unread: true
                ),
                MemberNotice(
                    id: "memberNotice.2", ministry: .worship, kind: "assignments", title: "Nuevo servicio asignado",
                    body: "Te asignaron a Teclado el sábado 20.", path: "/me", createdAt: ago(3 * 3600), unread: true
                ),
                MemberNotice(
                    id: "memberNotice.1", ministry: .jovenes, kind: "jovenesAssigned", title: "Te toca",
                    body: "Diriges la oración el viernes.", path: "/", createdAt: ago(30 * 3600), unread: false
                ),
            ]
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    NoticesScreen(items: avisos, loaded: true, line: nil, open: { _ in }, retry: {})
                }
                .environment(\.ministrySwitch, MinistrySwitch(current: .jovenes, options: switchOptions, avisos: [.worship: 2]) { _ in })
                .environment(\.noticesBell, NoticesBell(unread: 2) {}),
                scheme: scheme, to: "\(dir)/53-avisos-\(suffix).png"
            )
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    NoticesScreen(items: [], loaded: true, line: nil, open: { _ in }, retry: {})
                }
                .environment(\.noticesBell, NoticesBell(unread: 12) {}),
                scheme: scheme, to: "\(dir)/54-avisos-vacio-\(suffix).png"
            )
            // «Eliminar mi cuenta» (AD1 D5): what goes and what stays, and the one button, which only opens the alert.
            try render(
                AccountDeletionContent(state: AccountDeletionState(), ask: {}) { EmptyView() }.padding(20),
                scheme: scheme, to: "\(dir)/55-eliminar-cuenta-\(suffix).png"
            )
            // The ten transitions (2026-12-28), each one standing still. The fields that carry their label: empty (the
            // label where the words go), filled (small, above them), and with the biggest text.
            let fields = VStack(alignment: .leading, spacing: 18) {
                FloatingField("Alias", hint: "Cómo te ve el equipo.", example: "Tu alias", text: "") { prompt in
                    TextField("Tu alias", text: .constant(""), prompt: prompt)
                }
                FloatingField("Correo", example: "tu@correo.com", text: "persona@ejemplo.com") { prompt in
                    TextField("tu@correo.com", text: .constant("persona@ejemplo.com"), prompt: prompt)
                }
                FloatingField("Confirmar contraseña", text: "") { prompt in
                    SecureField("Repetir contraseña", text: .constant(""), prompt: prompt)
                }
                SearchLine(query: .constant(""))
                HStack(spacing: 12) {
                    LibraryFiltersPill(count: 0) {}
                    LibraryFiltersPill(count: 2) {}
                }
            }
            try render(fields.padding(20), scheme: scheme, to: "\(dir)/90-campos-\(suffix).png")
            try render(
                fields.padding(20).dynamicTypeSize(TextSize.cap),
                scheme: scheme, to: "\(dir)/90b-campos-texto-enorme-\(suffix).png"
            )
            // The light around the next service, caught halfway.
            try render(
                ServiceFullCard(service: services[1], today: "2026-11-25").overlay { LitEdge(turn: -0.4) }.padding(16),
                scheme: scheme, to: "\(dir)/91-tarjeta-con-luz-\(suffix).png"
            )
            // Inicio with the entrances on, as the app has them: every card is there and whole at the half second.
            try render(
                HomeScreen(me: me, banner: nil, services: .loaded(today: "2026-11-25", services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                    .environment(\.entrancesPlay, true),
                scheme: scheme, to: "\(dir)/92-inicio-llegando-\(suffix).png"
            )
            // iPad (a regular width): Inicio's two sides, and the Biblioteca's list beside the chosen song, as
            // `LibraryView`'s split view lays them out. No bar of the app's own: the system's tabs are the one at the top.
            try render(
                VStack(spacing: 0) {
                    HomeScreen(me: me, banner: nil, services: .loaded(today: "2026-11-25", services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                }
                .readableColumn(AdaptiveLayout.wide)
                .environment(\.pageTools, PageTools(me: me) {})
                .environment(\.ministrySwitch, MinistrySwitch(current: .worship, options: switchOptions) { _ in })
                .environment(\.noticesBell, NoticesBell(unread: 2) {}),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/60-ipad-inicio-\(suffix).png"
            )
            try render(
                VStack(spacing: 0) {
                    PageToolsRow()
                    HStack(alignment: .top, spacing: 0) {
                        LibraryScreen(catalogue: .loaded(Fixture.catalogue), query: .constant(""), open: { _ in }, retry: {})
                            .frame(width: 380)
                        Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1)
                        SongPage(seed: SongSeed(Fixture.detail.song), load: .loaded(Fixture.detail), retry: {})
                            .frame(maxWidth: .infinity)
                    }
                }
                .environment(\.pageTools, PageTools(me: me) {})
                .environment(\.noticesBell, NoticesBell(unread: 2) {}),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/61-ipad-biblioteca-\(suffix).png"
            )
            try render(
                VStack(spacing: 0) {
                    PageToolsRow()
                    HStack(spacing: 0) {
                        LibraryScreen(catalogue: .loaded(Fixture.catalogue), query: .constant(""), open: { _ in }, retry: {})
                            .frame(width: 380)
                        Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1)
                        LibraryEmptyDetail().frame(height: 700)
                    }
                }
                .environment(\.pageTools, PageTools(me: me) {})
                .environment(\.noticesBell, NoticesBell(unread: 2) {}),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/62-ipad-biblioteca-vacia-\(suffix).png"
            )
            // The Calendario beside the day chosen on it, and «Avisos» beside the one being read.
            let both: [CalendarEntry] = [.service(Fixture.services[1]), .kids(kidsMember.sundays[0])]
            try render(
                VStack(spacing: 0) {
                    PageToolsRow()
                    HStack(alignment: .top, spacing: 0) {
                        CalendarScreen(
                            controller: calendar, zoom: nil, lens: .constant(.month), open: { _ in }, openMeeting: { _ in },
                            pick: .constant(.day(kidsMember.sundays[0].date)), wide: true
                        )
                        .frame(width: 440)
                        Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1)
                        CalendarBesideContent(entries: both, today: "2026-12-10", pick: { _ in }, addPhoto: {})
                    }
                }
                .readableColumn(AdaptiveLayout.wide)
                .environment(\.pageTools, PageTools(me: me) {})
                .environment(\.noticesBell, NoticesBell(unread: 2) {}),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/79-ipad-calendario-\(suffix).png"
            )
            try render(
                HStack(alignment: .top, spacing: 0) {
                    NoticesScreen(items: avisos, loaded: true, line: nil, chosen: avisos[0].id, open: { _ in }, retry: {})
                        .frame(width: 340)
                    Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1)
                    NoticeDetail(notice: avisos[0], service: services[1], today: "2026-11-25") {}
                },
                scheme: scheme, width: 760, regular: true, to: "\(dir)/80-ipad-avisos-\(suffix).png"
            )
            try render(
                ServiceFullCard(service: services[1], today: "2026-11-25").padding(16).readableColumn(),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/63-ipad-servicio-\(suffix).png"
            )
            // A song opened from a setlist in another key than the catalogue's (2026-12-23): «G  orig. A», its chart
            // moved to G, «A−»/«A+», and «Últimas veces tocada».
            let inG = try XCTUnwrap(SongSeed(Fixture.setlistSong))
            try render(
                SongPage(seed: inG, load: .loaded(Fixture.played), retry: {}),
                scheme: scheme, to: "\(dir)/64-cancion-del-setlist-\(suffix).png"
            )
            // Opened from its set: «Sigue» after the words. Then Atril over the same set, and on a song that did not load.
            let set = SetRun(Fixture.playedSet)
            let inSet = try XCTUnwrap(set.song(at: 3))
            try render(
                SongPage(seed: inSet, load: .loaded(Fixture.played), openNext: { _ in }, retry: {}),
                scheme: scheme, to: "\(dir)/71-cancion-sigue-\(suffix).png"
            )
            // The bar over a set's songs: where this one stands, between Back and «Editar».
            try render(
                Color.clear.frame(height: 60).closablePage(
                    action: PageAction(label: "Editar") {}, veiled: false, steps: SetSteps(inSet) { _ in }
                ),
                scheme: scheme, width: 375, to: "\(dir)/71b-cancion-2-de-5-\(suffix).png"
            )
            for (index, name) in [(3, "72-atril"), (4, "73-atril-sin-cargar")] {
                try render(
                    StageScreen(
                        place: SetPlace(run: set, index: index),
                        loads: [inSet.slug: .loaded(Fixture.played), set.songs[4].slug: .failed("No hay conexión. Intenta de nuevo.")],
                        keys: SongKeyMemory(),
                        retry: { _ in }
                    )
                    .frame(height: 852),
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            // The first two times: where to tap. And an iPad's width, which opens in a bigger letter.
            try render(
                StageScreen(
                    place: SetPlace(run: set, index: 3), loads: [inSet.slug: .loaded(Fixture.played)], keys: SongKeyMemory(),
                    hinting: true, retry: { _ in }
                )
                .frame(height: 852),
                scheme: scheme, to: "\(dir)/75-atril-donde-tocar-\(suffix).png"
            )
            try render(
                StageScreen(
                    place: SetPlace(run: set, index: 3), loads: [inSet.slug: .loaded(Fixture.played)], keys: SongKeyMemory(), retry: { _ in }
                )
                .frame(height: 834),
                scheme: scheme, width: 1_194, regular: true, to: "\(dir)/76-ipad-atril-\(suffix).png"
            )
            // A mix slowed down, with a part marked to repeat.
            let practising = MixPlayer.fixture(
                track: Fixture.playingTrack, status: .playing, elapsed: 42, duration: 251, speed: 0.75, loop: MixLoop(start: 36, end: 58)
            )
            // «Ensayar el setlist»: the sheet, with nothing to hear, and the run in the full player and its bar.
            let rehearsal = try RehearsalTests.answer()
            for (load, name) in [
                (RehearsalLoad.loaded(rehearsal), "10f-ensayar"),
                (.loaded(Rehearsal(songs: 2, full: RehearsalRun(tracks: [], skipped: ["Alba", "Río de gracia"]), mine: nil, letras: nil, musica: nil)), "10g-ensayar-sin-nada"),
                (.failed("Sin conexión. Revisa tu internet."), "10h-ensayar-sin-senal"),
            ] {
                try render(
                    RehearsalContent(service: services[1], load: load, play: { _ in }, openList: { _ in }, retry: {}).padding(20).background(BS.card),
                    scheme: scheme, to: "\(dir)/\(name)-\(suffix).png"
                )
            }
            let runTracks = (rehearsal.mine?.tracks ?? []).map(\.mix)
            let rehearsing = MixPlayer.fixture(
                track: runTracks[1], status: .playing, elapsed: 42, duration: 251, run: MixPlayer.Run(tracks: runTracks, index: 1, missed: [0])
            )
            try render(
                MixPlayerSheet(player: rehearsing).frame(height: 620).background(BS.card),
                scheme: scheme, to: "\(dir)/10i-reproductor-de-corrido-\(suffix).png"
            )
            try render(
                MiniPlayerBar(player: rehearsing, track: runTracks[1], expand: {}).padding(12),
                scheme: scheme, to: "\(dir)/10j-barra-de-corrido-\(suffix).png"
            )
            try render(
                MixPlayerSheet(player: practising).frame(height: 360).background(BS.card),
                scheme: scheme, to: "\(dir)/74-reproductor-repetir-\(suffix).png"
            )
            // The same song on an iPad's whole width: the chart in two columns.
            try render(
                SongPage(seed: inG, load: .loaded(Fixture.played), retry: {}).readableColumn(AdaptiveLayout.wide),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/65-ipad-cancion-\(suffix).png"
            )
            // On its side the iPad is short: the cover goes beside the title.
            try render(
                SongPage(seed: inG, load: .loaded(Fixture.played), room: 760, retry: {}).readableColumn(AdaptiveLayout.wide),
                scheme: scheme, width: 1_180, regular: true, to: "\(dir)/77-ipad-cancion-acostado-\(suffix).png"
            )
            // The chords switched off: the row where the key was says so.
            do {
                UserDefaults.standard.set(false, forKey: SongChordsSwitch.storageKey)
                defer { UserDefaults.standard.removeObject(forKey: SongChordsSwitch.storageKey) }
                try render(
                    SongPage(seed: inG, load: .loaded(Fixture.played), retry: {}),
                    scheme: scheme, to: "\(dir)/78-cancion-sin-acordes-\(suffix).png"
                )
            }
            // «Set completo», what a tap on a play opens (Frank 2026-12-24); then the plays and the set at the biggest text.
            let play = Fixture.played.history[0]
            try render(
                PlayedSetSheet(play: play, slug: Fixture.setlistSong.slug ?? "", pick: { _ in }).frame(height: 800),
                scheme: scheme, to: "\(dir)/68-set-completo-\(suffix).png"
            )
            try render(
                SongHistorySection(plays: Fixture.played.history, slug: Fixture.setlistSong.slug ?? "").padding(20).dynamicTypeSize(TextSize.cap),
                scheme: scheme, to: "\(dir)/69-historial-texto-enorme-\(suffix).png"
            )
            try render(
                PlayedSetSheet(play: play, slug: Fixture.setlistSong.slug ?? "", pick: { _ in }).frame(height: 1_200).dynamicTypeSize(TextSize.cap),
                scheme: scheme, to: "\(dir)/70-set-completo-texto-enorme-\(suffix).png"
            )
            // The biggest text the app draws (`TextSize.cap`): a sheet, and Inicio with its big title.
            try render(
                DecisionSheetView(action: .approve, proposal: reviewList[0], published: false, confirm: { _ in .close })
                    .frame(height: 1_000)
                    .dynamicTypeSize(TextSize.cap),
                scheme: scheme, to: "\(dir)/66-hoja-texto-enorme-\(suffix).png"
            )
            try render(
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    HomeScreen(me: me, banner: nil, services: .loaded(today: "2026-11-25", services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                }
                .dynamicTypeSize(TextSize.cap),
                scheme: scheme, to: "\(dir)/67-inicio-texto-enorme-\(suffix).png"
            )
        }
    }

    /// Hosts the view in a real window and draws its layer tree: what the phone shows, fonts and
    /// dynamic colours resolved for `scheme`. (`ImageRenderer` timed out on this content.)
    /// `width` and `regular` draw an iPad's wide screen on the phone Simulator: the regular size class is set on the
    /// view itself, where the screens read it.
    /// The same proposal with no songs: the block then only leads to the review.
    private func reviewEmpty(_ proposal: AdminProposal) -> AdminProposal {
        AdminProposal(
            id: proposal.id, rev: proposal.rev, status: proposal.status, service: proposal.service,
            leadName: proposal.leadName, coLeads: proposal.coLeads, songs: [],
            pastorMessage: nil, teamNotes: nil,
            messages: [], earlierMessages: [], threadOpen: proposal.threadOpen
        )
    }

    private func render<V: View>(_ view: V, scheme: ColorScheme, width: CGFloat = 393, regular: Bool = false, to path: String) throws {
        let host = UIHostingController(
            rootView: view
                .frame(width: width)
                .background(BS.base)
                .environment(\.horizontalSizeClass, regular ? .regular : .compact)
        )
        let style: UIUserInterfaceStyle = scheme == .dark ? .dark : .light
        host.overrideUserInterfaceStyle = style
        host.safeAreaRegions = []
        var size = host.sizeThatFits(in: CGSize(width: width, height: 20_000))
        size.width = width
        // Over 8,192 px a side `drawHierarchy` hands back black: every iPad screen and one sheet were (2026-12-23). A
        // view that takes all the height it is offered gets a screen's worth.
        let tallest: CGFloat = regular ? 1_600 : 4_000
        size.height = size.height >= 20_000 ? (regular ? tallest : 1_000) : min(max(size.height, 100), tallest)
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.overrideUserInterfaceStyle = style
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.frame = window.bounds
        host.view.setNeedsLayout()
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.5))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true
        let data = try XCTUnwrap(image.pngData(), "nothing drawn for \(path)")
        try data.write(to: URL(fileURLWithPath: path))
    }
}

private enum Fixture {
    static let monthPlanJSON = """
    {"ok":true,"outcome":"stored","proposal":"0123456789abcdefghjkmnpqrs","expiresAt":"2027-01-08T00:00:00.000Z","months":["2027-01"],
     "runLine":"Plan óptimo en 3 etapas.","stages":["Etapa 1: probado","Etapa 2: probado"],"notices":[],
     "services":[
      {"service":"Sábado 2 de enero","date":"2027-01-02","type":"saturday_role","planned":true,"lead":["Jaime"],"bgv":["Luli","Sara"],"coro":[],
       "instruments":[{"seat":"Keys","person":"Mau"},{"seat":"Drums","person":"Toño"},{"seat":"Bass","person":"Beto"}],"foh":[{"seat":"Console","person":"Dani"}],"id":"s2ene01"},
      {"service":"Domingo 3 de enero","date":"2027-01-03","type":"sunday_role","planned":false,"lead":[],"bgv":[],"coro":[],"instruments":[],"foh":[],"id":"d3ene02"},
      {"service":"Noche de Reyes","date":"2027-01-06","type":"special_role","planned":true,"lead":["Sergio","Anel"],"bgv":["Luli"],"coro":["Coro 1","Coro 2"],
       "instruments":[{"seat":"Keys","person":"Mau"},{"seat":"EG","person":"Luis"}],"foh":[],"id":"r6ene03"},
      {"service":"Domingo 10 de enero","date":"2027-01-10","type":"sunday_role","planned":true,"lead":["Anel"],"bgv":["Sara"],"coro":[],
       "instruments":[{"seat":"Keys","person":"Mau"},{"seat":"Drums","person":"Toño"}],"foh":[{"seat":"Console","person":"Dani"}],"id":"d10ene04"}],
     "unfilled":[{"service":"Domingo 10 de enero","seat":"Bass"}],
     "refusedSpecials":[],
     "leftOut":[{"service":"Domingo 3 de enero","reasons":["Ya existe un servicio guardado para este destino."]}],
     "unavailability":[{"name":"Beto","date":"2027-01-10","service":"Domingo"}],
     "fairness":[{"name":"Anel","tabs":[{"tab":"Lead","enEstePlan":2,"queda":"a la par"}]},{"name":"Jaime","tabs":[{"tab":"Lead","enEstePlan":1,"queda":"1 a favor"}]}]}
    """
    static let monthApplyJSON = """
    {"ok":true,"complete":false,"months":["2027-01"],"recordsSaved":true,"next":"apply_schedule","retry":true,
     "services":[{"month":"2027-01","service":"Sábado 2 de enero","date":"2027-01-02","status":"created"},
                 {"month":"2027-01","service":"Noche de Reyes","date":"2027-01-06","status":"pending"},
                 {"month":"2027-01","service":"Domingo 10 de enero","date":"2027-01-10","status":"pending"}]}
    """
    static let monthDoneJSON = """
    {"ok":true,"complete":true,"months":["2027-01"],"recordsSaved":true,
     "services":[{"month":"2027-01","service":"Sábado 2 de enero","date":"2027-01-02","status":"created"},
                 {"month":"2027-01","service":"Noche de Reyes","date":"2027-01-06","status":"created"},
                 {"month":"2027-01","service":"Domingo 10 de enero","date":"2027-01-10","status":"created"}]}
    """
    static let serviceMessagesEmptyJSON = """
    {"service":{"id":"sun-6","kind":"sunday","date":"2026-12-06","title":"Domingo","published":true,"leads":[]},
     "open":true,"pastorMessage":null,"teamNotes":{"text":"","observed":{"id":"featuredSongs.sun-6","rev":"r1"}},
     "proposal":null,"serviceMessages":[],"proposalMessages":[]}
    """
    static let serviceMessagesNoSetlistJSON = """
    {"service":{"id":"sun-13","kind":"sunday","date":"2026-12-13","title":"Domingo","published":true,"leads":["Luis"]},
     "open":true,"pastorMessage":{"body":"Domingo de Santa Cena.","authorName":"Sergio","at":"2026-11-28T10:00:00.000Z","editedAt":null,"stamp":"2026-11-28T10:00:00.000Z"},
     "teamNotes":null,"proposal":null,"serviceMessages":[],"proposalMessages":[]}
    """
    static let serviceMessagesClosedJSON = """
    {"service":{"id":"spc-1","kind":"special","date":"2026-11-20","title":"Noche de alabanza","published":true,"leads":["Anel"]},
     "open":false,"pastorMessage":null,
     "teamNotes":{"text":"","observed":{"id":"spc-1","rev":"r3"}},"proposal":{"status":"approved","offeredPastorMessage":null},
     "serviceMessages":[{"key":"k1","authorName":"Sergio","authorRole":"admin","kind":"admin_change_request","body":"Gracias a todos por hoy.","at":"2026-11-20T22:00:00Z","editedAt":null,"mine":true,"editable":false}],
     "proposalMessages":[]}
    """
    static let adminProposalsJSON = """
    {"proposals":[
      {"id":"setlistProposal.a","rev":"r1","status":"pending","service":{"kind":"sunday","date":"2026-11-29","title":"Domingo"},
       "leadName":"Luis Peralta","coLeads":["Sara"],
       "songs":[
         {"songId":"s1","title":"Gracia Sublime Es","author":"Bethel Music","key":"G","playKey":"A","medleyTag":null},
         {"songId":"s2","title":"Way Maker","author":"Sinach","key":"E","playKey":"D","medleyTag":"A"},
         {"songId":"s3","title":"Tu Fidelidad","author":"Marcos Witt","key":"C","playKey":"C","medleyTag":"A"}
       ],
       "pastorMessage":"Domingo de Santa Cena: terminamos con una canción tranquila.",
       "teamNotes":"Llegar a las 9:00 para prueba de sonido.",
       "messages":[
         {"key":"m1","authorName":"Luis Peralta","authorRole":"lead","kind":"lead_note","body":"Propongo cerrar con Tu Fidelidad.","at":"2026-11-26T18:00:00Z","editedAt":null,"mine":false},
         {"key":"m2","authorName":"Sergio","authorRole":"admin","kind":"admin_change_request","body":"¿Podemos bajar Way Maker a D?","at":"2026-11-26T19:00:00Z","editedAt":null,"mine":true}
       ],
       "earlierMessages":[],"threadOpen":true},
      {"id":"setlistProposal.b","rev":"r1","status":"pending","service":{"kind":"special","date":"2026-12-05","title":"Noche de alabanza"},
       "leadName":"Anel","coLeads":[],"songs":[],"pastorMessage":null,"teamNotes":null,"messages":[],"earlierMessages":[],"threadOpen":true},
      {"id":"setlistProposal.c","rev":"r1","status":"changes_requested","service":{"kind":"saturday","date":"2026-11-28","title":"Sábado"},
       "leadName":"Sara","coLeads":[],"songs":[],"pastorMessage":null,"teamNotes":null,"messages":[],"earlierMessages":[],"threadOpen":true}
    ]}
    """
    static let proposalJSON = """
    {
      "role": { "id": "sun-6", "kind": "sunday", "date": "2026-12-06", "title": "Domingo" },
      "observed": { "state": "single", "id": "setlistProposal.sun-6", "rev": "rev-1" },
      "proposal": {
        "status": "draft",
        "songs": [
          { "songId": "a", "title": "Santo por siempre", "author": "Chris Tomlin", "key": "Db", "play_key": "Db", "medley_tag": null, "previous_keys": ["Db", "C"] },
          { "songId": "b", "title": "Por siempre cantaré", "author": "Bethel Music", "key": "A", "play_key": "G", "medley_tag": "t1", "previous_keys": [] },
          { "songId": "c", "title": "Amor sin condición", "author": "Su Presencia", "key": "G", "play_key": "G", "medley_tag": "t1", "previous_keys": ["G"] },
          { "songId": "d", "title": "Dios de imposibles", "author": "Toque de Fe", "key": "G", "play_key": "A", "medley_tag": null, "previous_keys": [] }
        ],
        "contributors": [{ "name": "Sergio", "mine": true }, { "name": "Luli", "mine": false }],
        "teamNotes": "Entramos con la banda completa desde el inicio.", "pastorMessage": "", "adminNotes": null,
        "messages": [
          { "key": "k1", "authorName": "Sergio", "authorRole": "lead", "kind": "lead_note", "body": "¿Podemos cerrar con Dios de imposibles?", "at": "2026-11-26T18:00:00Z", "editedAt": null, "mine": true },
          { "key": "k2", "authorName": "Anel", "authorRole": "admin", "kind": "admin_message", "body": "Sí, me parece bien.", "at": "2026-11-27T10:00:00Z", "editedAt": null, "mine": false }
        ]
      },
      "serviceThread": { "messages": [], "pastorMessage": "Hablaremos de la fidelidad de Dios." }
    }
    """

    static func person(_ name: String, _ seat: String, mine: Bool = false) -> AppPerson {
        AppPerson(name: name, seat: seat, photo: nil, mine: mine)
    }

    static func song(_ title: String, _ author: String, key: String, original: String? = nil, bpm: Int?, medley: String? = nil) -> AppSong {
        AppSong(id: title, slug: nil, title: title, author: author, key: key, songKey: original ?? key, bpm: bpm, timeSig: nil, cover: nil, coverLarge: nil, medley: medley, leads: [])
    }

    static func entry(_ title: String, original: String? = nil, artist: String, key: String, bpm: Int, added: String, tags: [String] = []) -> LibrarySong {
        LibrarySong(
            id: title, slug: title.lowercased().replacingOccurrences(of: " ", with: "-"), title: title, original: original,
            artist: artist, key: key, bpm: bpm, timeSig: "4/4", cover: nil, coverLarge: nil,
            tags: tags.map { SongTag(slug: $0.lowercased(), name: $0) }, addedAt: added
        )
    }

    static let catalogue: [LibrarySong] = [
        entry("Al que está sentado en el trono", artist: "Marcos Brunet", key: "D", bpm: 70, added: "2026-03-02T00:00:00Z"),
        entry("Cristo es mi vida", artist: "Su Presencia", key: "D", bpm: 74, added: "2026-11-20T00:00:00Z"),
        entry("Él es el Rey", artist: "Danilo Montero", key: "A", bpm: 120, added: "2026-02-11T00:00:00Z"),
        entry("Gracia sublime es", original: "This Is Amazing Grace", artist: "Elevation Worship", key: "A", bpm: 72, added: "2026-11-18T00:00:00Z", tags: ["Gracia"]),
        entry("Grande y fuerte", artist: "Miel San Marcos", key: "Bb", bpm: 132, added: "2026-05-01T00:00:00Z"),
        entry("León y Cordero", original: "Lion and The Lamb", artist: "Leeland", key: "G", bpm: 90, added: "2026-11-22T00:00:00Z"),
        entry("Nadie", artist: "Su Presencia", key: "D", bpm: 68, added: "2026-06-09T00:00:00Z"),
        entry("Tu fidelidad", artist: "Marcos Witt", key: "E", bpm: 70, added: "2026-01-15T00:00:00Z"),
        entry("10,000 razones", original: "10,000 Reasons", artist: "Matt Redman", key: "G", bpm: 73, added: "2026-04-04T00:00:00Z"),
    ]

    static let detail = SongDetail(
        song: catalogue[3],
        lyrics: nil,
        charts: [
            SongChart(key: "A", content: """
            # Verso 1
            [A]Tu gracia me en[E/G#]contró
            cuando [F#m]nadie más me [D]vio
            
            # Coro
            [A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
            que me le[A]vanta y me hace vi[E]vir
            [A] [D] [E]
            """, chordPro: true),
            SongChart(key: "G", content: "[G]Tu gracia me en[D/F#]contró", chordPro: true),
        ],
        links: [
            SongLink(kind: "reference", label: "Escuchar la referencia", url: "https://example.com/a"),
            SongLink(kind: "tutorial", label: "Tutorial de guitarra", url: "https://example.com/b"),
        ],
        mixes: [
            mix("full", "Banda completa", "full", "Banda completa", seed: 1),
            mix("keys1", "Keys 1", "keys", "Teclado", seed: 2),
            mix("keys2", "Keys 2", "keys", "Teclado", seed: 3),
            mix("drums", "Drums", "drums", "Batería", seed: 4),
            mix("eg1", "EG 1", "electric", "Guitarra eléctrica", seed: 5),
            mix("eg2", "EG 2", "electric", "Guitarra eléctrica", seed: 6),
            mix("full-g", "Banda completa", "full", "Banda completa", tone: "G", seed: 7),
        ],
        preferredFamily: "electric"
    )

    /// The catalogue's «Gracia sublime es» (A) as a service plays it (G), whole enough for two columns, with its
    /// last plays.
    static let setlistSong = AppSong(
        id: detail.song.id, slug: detail.song.slug, title: detail.song.title, author: detail.song.artist, key: "G", songKey: "A",
        bpm: 72, timeSig: "4/4", cover: nil, coverLarge: nil, medley: nil, leads: []
    )

    static let played = SongDetail(
        song: detail.song,
        lyrics: nil,
        charts: [
            SongChart(key: "A", content: """
            # Verso 1
            [A]Tu gracia me en[E/G#]contró
            cuando [F#m]nadie más me [D]vio
            [A]Tu luz en la [E]noche
            [F#m]me volvió a le[D]vantar
            
            # Verso 2
            [A]Yo no sabía a [E/G#]dónde ir
            y [F#m]tú saliste al [D]camino
            [A]Hoy tengo un [E]canto
            [F#m]que no puedo ca[D]llar
            
            # Coro
            [A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
            que me le[A]vanta y me hace vi[E]vir
            [A]Gracia sin [E]fin, [F#m]gracia sin [D]fin
            hoy [Bm]vengo a can[E]tar para [A]ti
            
            # Puente
            [Bm]Nada me sepa[D]ra
            [F#m]nada me hace [E]falta
            [Bm]todo lo que [D]soy
            [E]te lo doy a [E/G#]ti
            """, chordPro: true),
        ],
        links: [],
        history: [
            SongPlay(date: "2026-11-22", key: "G", leaders: ["Elisa", "Ulises"], songs: playedSet),
            SongPlay(date: "2026-10-04", key: "A", leaders: ["Jaime"], songs: Array(playedSet.prefix(2))),
            SongPlay(date: "2026-08-15", key: "A", leaders: [], songs: playedSet),
            // Nothing stored but the day: the card says it and does not open.
            SongPlay(date: "2025-02-02", key: nil, leaders: []),
        ]
    )

    /// The set of 22 November: a song, a medley of two, and the song whose page it is opened from.
    static let playedSet: [AppSong] = [
        inSet("Nadie", "Su Presencia", key: "D", original: "D", bpm: 68),
        inSet("Tu fidelidad", "Marcos Witt", key: "E", original: "E", bpm: 70, medley: "m1"),
        inSet("León y Cordero", "Leeland", key: "E", original: "G", bpm: 90, medley: "m1"),
        setlistSong,
        inSet("10,000 razones", "Matt Redman", key: "G", original: "G", bpm: 73),
    ]

    private static func inSet(_ title: String, _ author: String, key: String, original: String, bpm: Int, medley: String? = nil) -> AppSong {
        AppSong(
            id: title, slug: title.lowercased().replacingOccurrences(of: " ", with: "-"), title: title, author: author, key: key, songKey: original,
            bpm: bpm, timeSig: "4/4", cover: nil, coverLarge: nil, medley: medley, leads: []
        )
    }

    /// A waveform that looks like one: two swells, never the same for two mixes.
    static func mix(_ key: String, _ label: String, _ family: String, _ familyLabel: String, tone: String = "A", seed: Int) -> SongMix {
        let bars = (0..<60).map { i -> Int in
            let x = Double(i)
            let swell = 55 + 35 * sin(x / 9 + Double(seed)) * cos(x / 23)
            let grain = Double((i * 37 + seed * 11) % 17) - 8
            return Int(min(100, max(8, swell + grain)))
        }
        return SongMix(key: key, label: label, family: family, familyLabel: familyLabel, tone: tone, bars: bars)
    }

    static let playingTrack = MixPlayer.Track(
        slug: detail.song.slug, mixKey: "eg1", title: detail.song.title, label: "EG 1", artist: detail.song.artist, cover: nil,
        bars: (0..<60).map { 30 + ($0 * 37) % 60 }
    )

    static let lyricOnly = SongDetail(
        song: catalogue[7],
        lyrics: """
        # Verso
        Tu fidelidad es grande
        Tu fidelidad incomparable es
        
        # Coro
        Nadie como tú, bendito Dios (x2)
        Grande es tu fidelidad
        """,
        charts: [],
        links: []
    )

    static let team: [AppSection] = [
        AppSection(id: "voces", label: "Voces", people: [
            person("Jaime", "Lead"), person("Luli", "Lead"),
            person("Nadia", "BGV"), person("Poncho", "BGV"), person("Elisa", "BGV"),
            person("Mely", "Coro"),
        ]),
        AppSection(id: "banda", label: "Banda", people: [
            person("Mau", "Keys"), person("Iker", "Drums"), person("Sergio", "EG", mine: true), person("Omar", "AG"), person("Toño", "Bass"),
        ]),
        AppSection(id: "cabina", label: "Cabina", people: [person("Pau", "Console")]),
    ]

    static let services: [AppService] = [
        AppService(
            id: "sun-29", kind: .sunday, date: "2026-11-29", time: "11:00", title: "Domingo", worshipNight: false,
            seated: true, mySeats: ["EG"], sections: team, songs: [], teamNotes: nil, pastorMessage: nil
        ),
        AppService(
            id: "sat-5", kind: .saturday, date: "2026-12-05", time: "18:00", title: "Sábado", worshipNight: false,
            seated: true, mySeats: ["EG"], sections: team,
            songs: [
                song("Gracia sublime es", "Elevation Worship", key: "G", original: "A", bpm: 72),
                song("Nadie", "Su Presencia", key: "D", bpm: 68, medley: "A"),
                song("Cristo es mi vida", "Su Presencia", key: "D", bpm: 74, medley: "A"),
                song("Tu fidelidad", "Marcos Witt", key: "E", bpm: 70),
            ],
            teamNotes: "Llegar 9:30 para prueba de sonido.",
            pastorMessage: "Este domingo hablamos de la fidelidad de Dios en el desierto."
        ),
        AppService(
            id: "sp-12", kind: .special, date: "2026-12-12", time: "19:00", title: "Noche de alabanza", worshipNight: true,
            seated: false, mySeats: [], sections: team, songs: [song("Way Maker", "Sinach", key: "E", bpm: 68)], teamNotes: nil, pastorMessage: nil
        ),
    ]
}
