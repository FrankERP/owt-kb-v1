import UIKit
import SwiftUI
import UniformTypeIdentifiers

// «Planear Jóvenes» on the iPhone (ADR-0091 J2a, spec D6–D8): the web's `/jovenes/admin` — the month with its
// arrows, «Sábados» (the roster of whole-ministry meetings), «Grupos» (the groups' calendar) and «Clases» (J2b,
// `JovenesClassesViews.swift`); the meeting sheets, the person picker and the program editor. Drawn in J1's card language
// (date leaf, rail, small-caps titles, faces); a group's colour is identity only, never a state.

// MARK: Small pieces

extension View {
    /// J1's card surface with a rail in the audience's colours.
    func jovenesRail(_ keys: [String], muted: Bool = false) -> some View {
        modifier(JovenesCardSurface(rail: keys.map { JovenesTone.color($0) }, muted: muted))
    }
}

/// «Publicada» / «Borrador» (the web's `MeetingState`).
struct PlannerStatePill: View {
    let published: Bool

    var body: some View {
        let _ = Fluidez.hit("PlannerStatePill")
        let tone = published ? BS.positive : BS.warning
        HStack(spacing: 6) {
            Circle()
                .fill(published ? tone : .clear)
                .overlay(Circle().strokeBorder(tone, lineWidth: published ? 0 : 1))
                .frame(width: 6, height: 6)
            Text(published ? "Publicada" : "Borrador")
                .font(.bsBody(13, .semibold))
        }
        .foregroundStyle(tone)
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .background(Capsule().fill(tone.opacity(0.10)))
        .overlay(
            Capsule().strokeBorder(tone.opacity(published ? 0.3 : 0.5), style: StrokeStyle(lineWidth: 1, dash: published ? [] : [3, 2]))
        )
        .fixedSize()
    }
}

/// The clock, the arrival and the place, each optional (the web's `MeetingMeta`).
struct PlannerMeta: View {
    let time: String?
    let arrival: String?
    let place: String?

    var body: some View {
        let _ = Fluidez.hit("PlannerMeta")
        if time != nil || arrival != nil || place != nil {
            VStack(alignment: .leading, spacing: 4) {
                if time != nil || arrival != nil {
                    HStack(spacing: 6) {
                        Image(systemName: "clock").font(.system(size: 13)).foregroundStyle(BS.inkDim)
                        if let time {
                            Text(time).font(.bsBody(15, .semibold)).monospacedDigit().foregroundStyle(BS.ink)
                        }
                        if let arrival {
                            Text(time == nil ? "llegada \(arrival)" : "· llegada \(arrival)")
                                .font(.bsBody(15)).monospacedDigit().foregroundStyle(BS.inkMuted)
                        }
                    }
                }
                if let place {
                    HStack(spacing: 6) {
                        Image(systemName: "mappin.and.ellipse").font(.system(size: 13)).foregroundStyle(BS.inkDim)
                        Text(place).font(.bsBody(15)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
        }
    }
}

/// A meeting's notes in a quiet box (the web's note line).
struct PlannerNotes: View {
    let text: String

    var body: some View {
        let _ = Fluidez.hit("PlannerNotes")
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "note.text").font(.system(size: 14)).foregroundStyle(BS.inkDim).padding(.top, 2)
            Text(text).font(.bsBody(15)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.05)))
    }
}

/// «Anel: no disponible ese día» (the web's `AwayNote`, ADR-0090), in the availability colour.
struct PlannerAwayNote: View {
    let names: [String]

    var body: some View {
        let _ = Fluidez.hit("PlannerAwayNote")
        if let line = PlannerCopy.awayLine(names) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "calendar.badge.minus").font(.system(size: 13)).padding(.top, 2)
                Text(line).font(.bsBody(14)).fixedSize(horizontal: false, vertical: true)
            }
            .foregroundStyle(BS.availabilityInk)
        }
    }
}

/// A quiet card-sized button pair row («Editar», «Programa»).
private struct PlannerCardButton: View {
    let title: String
    var accessibility: String?
    var enabled = true
    let action: () -> Void

    var body: some View {
        let _ = Fluidez.hit("PlannerCardButton")
        Button(action: action) { Text(title).frame(maxWidth: .infinity) }
            .buttonStyle(JovenesQuietStyle())
            .disabled(!enabled)
            .accessibilityLabel(accessibility ?? title)
    }
}

/// Under a card's buttons when the read carried no revision (spec D2: the web's «Recarga la página…»).
struct PlannerNoRevNote: View {
    var body: some View {
        let _ = Fluidez.hit("PlannerNoRevNote")
        Text(PlannerCopy.noRev)
            .font(.bsBody(13))
            .foregroundStyle(BS.inkDim)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// MARK: The month map (the web's `MonthMap`)

struct PlannerMonthMap: View {
    let body_: PlannerBody

    init(_ body: PlannerBody) { body_ = body }

    var body: some View {
        let _ = Fluidez.hit("PlannerMonthMap")
        let month = body_.month
        let entries = body_.map.filter { $0.date.hasPrefix(month) }
        let byDay = Dictionary(grouping: entries, by: \.date)
        let columns = Array(repeating: GridItem(.flexible(), spacing: 0), count: 7)
        VStack(alignment: .leading, spacing: 12) {
            LazyVGrid(columns: columns, spacing: 4) {
                ForEach(Array(["L", "M", "M", "J", "V", "S", "D"].enumerated()), id: \.offset) { _, d in
                    Text(d).font(.bsLabel(10)).tracking(1.2).foregroundStyle(BS.inkDim).frame(maxWidth: .infinity)
                }
                ForEach(Array(JovenesCalendar.cells(month).enumerated()), id: \.offset) { _, cell in
                    if let cell {
                        day(cell, marks: byDay[cell.date] ?? [])
                    } else {
                        Color.clear.frame(height: 36)
                    }
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Mapa del mes: \(entries.count == 1 ? "1 reunión" : "\(entries.count) reuniones")")
            legend(entries)
        }
        .padding(16)
        .cardSurface()
    }

    private func day(_ cell: JovenesCalendar.Cell, marks: [PlannerMapEntry]) -> some View {
        let dots = marks.flatMap { e in body_.badges(e.audience).map { (key: $0.key, draft: !e.published) } }
        return VStack(spacing: 3) {
            Text("\(cell.day)")
                .font(.bsBody(13, dots.isEmpty ? .regular : .semibold))
                .monospacedDigit()
                .foregroundStyle(dots.isEmpty ? BS.inkDim : BS.ink)
                .frame(width: 24, height: 24)
                .overlay(Circle().strokeBorder(cell.date == body_.today ? BS.accent : .clear, lineWidth: 1))
            HStack(spacing: 3) {
                ForEach(Array(dots.prefix(3).enumerated()), id: \.offset) { _, dot in
                    let color = JovenesTone.color(dot.key)
                    Circle()
                        .fill(dot.draft ? .clear : color)
                        .overlay(Circle().strokeBorder(color, lineWidth: dot.draft ? 1 : 0))
                        .frame(width: 6, height: 6)
                }
            }
            .frame(height: 6)
        }
        .frame(maxWidth: .infinity, minHeight: 36, alignment: .top)
    }

    /// Each audience once, in the order the month meets it.
    private func legendBadges(_ entries: [PlannerMapEntry]) -> [JovenesAudience] {
        var seen = Set<String>()
        return entries.flatMap { body_.badges($0.audience) }.filter { seen.insert($0.key).inserted }
    }

    @ViewBuilder
    private func legend(_ entries: [PlannerMapEntry]) -> some View {
        let badges = legendBadges(entries)
        if !badges.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.bottom, 10)
                FlowLayout(spacing: 14, lineSpacing: 6) {
                    ForEach(badges, id: \.key) { b in
                        HStack(spacing: 6) {
                            Circle().fill(JovenesTone.color(b.key)).frame(width: 8, height: 8)
                            Text(b.label).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                        }
                    }
                    if entries.contains(where: { !$0.published }) {
                        HStack(spacing: 6) {
                            Circle().strokeBorder(BS.inkMuted, lineWidth: 1).frame(width: 8, height: 8)
                            Text("Borrador").font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                        }
                    }
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

// MARK: Cards

/// A whole-ministry meeting (the web's `SaturdayPlanner` card): the leaf, the three seats as faces, the notes.
struct PlannerSaturdayCard: View {
    let card: PlannerCard
    let isManager: Bool
    let edit: () -> Void
    let program: () -> Void

    var body: some View {
        let _ = Fluidez.hit("PlannerSaturdayCard")
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 14) {
                JovenesDateLeaf(date: card.date, color: JovenesTone.color("ministry"))
                VStack(alignment: .leading, spacing: 8) {
                    Text(card.heading.uppercased())
                        .font(.bsDisplay(22))
                        .tracking(0.44)
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                    PlannerStatePill(published: card.published)
                    PlannerMeta(time: card.time, arrival: card.arrival, place: card.place)
                }
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(card.heading), \(ServiceDay.longLabel(card.date))\(card.published ? "" : ", borrador")")
            hairline
            VStack(alignment: .leading, spacing: 12) {
                ForEach(card.columns, id: \.role) { column in seat(column) }
                PlannerAwayNote(names: card.awayNames)
                if let notes = card.notes { PlannerNotes(text: notes) }
            }
            if isManager {
                hairline
                HStack(spacing: 8) {
                    if card.canEdit { PlannerCardButton(title: "Editar", enabled: card.rev != nil, action: edit) }
                    PlannerCardButton(title: "Programa", accessibility: "Editar programa", enabled: card.rev != nil, action: program)
                }
                if card.rev == nil { PlannerNoRevNote().padding(.top, 8) }
            }
        }
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .jovenesRail(card.railKeys, muted: !card.published)
    }

    private var hairline: some View {
        Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.vertical, 14)
    }

    private func seat(_ column: PlannerColumn) -> some View {
        let filled = !column.names.isEmpty && column.face != nil
        return HStack(spacing: 10) {
            if let face = column.face {
                FaceView(name: face.name, photo: face.photo, size: 36)
            } else {
                Image(systemName: "person")
                    .font(.system(size: 14))
                    .foregroundStyle(BS.inkDim)
                    .frame(width: 36, height: 36)
                    .overlay(Circle().strokeBorder(BS.ink.opacity(0.18), style: StrokeStyle(lineWidth: 1, dash: [3, 3])))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(column.label.uppercased()).font(.bsLabel(10)).tracking(1.6).foregroundStyle(BS.inkDim)
                if filled {
                    Text(column.names.joined(separator: ", ")).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    Text("Sin asignar").font(.bsBody(16)).italic().foregroundStyle(BS.inkMuted)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// A Saturday with nothing yet: an outline that asks for it.
struct PlannerEmptySaturday: View {
    let date: String
    let canCreate: Bool
    let create: () -> Void

    var body: some View {
        let _ = Fluidez.hit("PlannerEmptySaturday")
        HStack(spacing: 14) {
            JovenesDateLeaf(date: date, color: BS.inkDim).opacity(0.7)
            Text("Sin reunión").font(.bsBody(15)).italic().foregroundStyle(BS.inkMuted)
                .accessibilityLabel("\(ServiceDay.longLabel(date)), sin reunión")
            Spacer(minLength: 8)
            if canCreate {
                Button(action: create) { Label("Crear", systemImage: "plus") }
                    .buttonStyle(JovenesQuietStyle())
                    .accessibilityLabel("Crear reunión el \(ServiceDay.longLabel(date))")
            }
        }
        .padding(.vertical, 12)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(
            RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                .strokeBorder(BS.ink.opacity(0.16), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
        )
    }
}

/// A group's meeting (the web's `GroupCalendar` card).
struct PlannerGroupCard: View {
    let card: PlannerCard
    let badges: [JovenesAudience]
    let edit: () -> Void

    var body: some View {
        let _ = Fluidez.hit("PlannerGroupCard")
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 14) {
                JovenesDateLeaf(date: card.date, color: JovenesTone.color(card.railKeys.first ?? "none"))
                VStack(alignment: .leading, spacing: 8) {
                    Text(card.heading.uppercased())
                        .font(.bsDisplay(22))
                        .tracking(0.44)
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                    PlannerStatePill(published: card.published)
                    PlannerMeta(time: card.time, arrival: card.arrival, place: card.place)
                    FlowLayout(spacing: 6, lineSpacing: 6) { AudienceChips(audience: badges) }
                    if card.isJoint {
                        Text("Creada por \(card.createdByName ?? "alguien que ya no está")")
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                    if let notes = card.notes { PlannerNotes(text: notes) }
                }
            }
            .accessibilityElement(children: .combine)
            if card.canEdit {
                Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.vertical, 14)
                PlannerCardButton(title: "Editar", accessibility: "Editar \(card.heading)", enabled: card.rev != nil, action: edit)
                if card.rev == nil { PlannerNoRevNote().padding(.top, 8) }
            }
        }
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .jovenesRail(card.railKeys, muted: !card.published)
    }
}

// MARK: The screen (D7)

enum PlannerSection: Hashable { case saturday, classes, groups }

/// Which sheet is open: a meeting (new or stored) or a program.
enum PlannerSheet: Identifiable {
    case saturday(PlannerSaturdayForm, stored: PlannerCard?, token: String)
    case group(PlannerGroupForm, stored: PlannerCard?, token: String)
    case program(token: String, date: String)

    var id: String {
        switch self {
        case .saturday(_, _, let token), .group(_, _, let token): "meeting-\(token)"
        case .program(let token, _): "program-\(token)"
        }
    }

    /// A create token is minted when the sheet opens, so a repeat of the same create names the same meeting (W6).
    static func newToken() -> String { UUID().uuidString.lowercased() }
}

struct JovenesPlannerScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    /// Opens a meeting natively (D3b): «Llenar una parte por alguien más».
    let openMeeting: (_ token: String, _ date: String) -> Void
    /// The planner's door said this account no longer plans: Jóvenes' Inicio reads again (A12).
    let lostAccess: () -> Void
    @State private var controller = JovenesPlannerController()
    @State private var section: PlannerSection?
    @State private var sheet: PlannerSheet?
    /// «Clases del grupo» (J2b): its own reads, by group; read the first time the section shows.
    @State private var classes = JovenesClassesController()
    /// The planner and «Clases» can both learn the account no longer plans: leave once.
    @State private var left = false

    var body: some View {
        let _ = Fluidez.hit("JovenesPlannerScreen")
        ScrollView {
            JovenesPlannerContent(
                phase: controller.phase,
                reloadFailed: controller.reloadFailed,
                moving: controller.moving,
                section: Binding(get: { section ?? .saturday }, set: { section = $0 }),
                classesView: AnyView(JovenesClassesSection(controller: classes)),
                act: act
            )
        }
        .background(BS.base.ignoresSafeArea())
        .refreshable {
            if section == .classes { await classes.reload() } else { await controller.reload() }
        }
        .closablePage()
        .sheet(item: $sheet) { item in sheetView(item) }
        .task {
            controller.attach(.live(model))
            classes.attach(.live(model))
            await controller.loadIfNeeded()
        }
        .onChange(of: controller.phase) { _, phase in
            switch phase {
            case .loaded(let body):
                // Admins start on the roster, leaders on their groups' classes, as on the web (J2b D6).
                if section == nil { section = body.viewer.isManager ? .saturday : .classes }
            case .unavailable:
                leave()
            default:
                break
            }
        }
        .onChange(of: classes.phase) { _, phase in
            if phase == .unavailable { leave() }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            Task {
                await controller.refreshIfStale()
                await classes.refreshIfStale()
            }
        }
    }

    /// A door said this account no longer plans Jóvenes (A12).
    private func leave() {
        guard !left else { return }
        left = true
        model.toast = .bad("Ya no puedes planear Jóvenes.")
        lostAccess()
        dismiss()
    }

    private func act(_ action: JovenesPlannerContent.Action) {
        // «Intentar de nuevo» and the month arrows must work with no month read yet (a failed first load).
        switch action {
        case .month(let month):
            Task { await controller.show(month: month) }
            return
        case .retry:
            Task { await controller.retry() }
            return
        default:
            break
        }
        guard action.needsBody, let body = controller.body else { return }
        switch action {
        case .month, .retry:
            break
        case .copy:
            UIPasteboard.general.string = body.whatsapp
            model.toast = .good(PlannerCopy.copied)
        case .newSaturday(let date):
            var form = body.newSaturday
            if let date { form.date = date }
            sheet = .saturday(form, stored: nil, token: PlannerSheet.newToken())
        case .newGroup:
            sheet = .group(body.newGroup, stored: nil, token: PlannerSheet.newToken())
        case .edit(let card):
            switch card.form {
            case .saturday(let form): sheet = .saturday(form, stored: card, token: card.token)
            case .group(let form): sheet = .group(form, stored: card, token: card.token)
            }
        case .program(let card):
            sheet = .program(token: card.token, date: card.date)
        }
    }

    @ViewBuilder
    private func sheetView(_ item: PlannerSheet) -> some View {
        if let body = controller.body {
            switch item {
            case .saturday(let form, let stored, let token):
                PlannerSaturdaySheet(controller: controller, body: body, form: form, stored: stored, token: token)
            case .group(let form, let stored, let token):
                PlannerGroupSheet(controller: controller, body: body, form: form, stored: stored, token: token)
            case .program(let token, let date):
                ProgramEditorSheet(
                    calls: .planner(controller),
                    token: token,
                    date: date,
                    fillForOthers: {
                        sheet = nil
                        openMeeting(token, date)
                    },
                    plannerPeople: body.people
                )
            }
        }
    }
}

/// The planner's content (the web's page under the navbar), apart from the controller so a test can draw it.
struct JovenesPlannerContent: View {
    enum Action {
        case month(String)
        case retry
        case copy
        case newSaturday(date: String?)
        case newGroup
        case edit(PlannerCard)
        case program(PlannerCard)

        /// False for the actions that work before any month is read (a failed first load offers «Intentar de nuevo»).
        var needsBody: Bool {
            switch self {
            case .month, .retry: return false
            default: return true
            }
        }
    }

    let phase: JovenesPlannerController.Phase
    var reloadFailed = false
    var moving = false
    @Binding var section: PlannerSection
    /// «Clases del grupo» (J2b), which reads on its own; nil draws nothing there (a test of the other sections).
    var classesView: AnyView?
    let act: (Action) -> Void

    var body: some View {
        let _ = Fluidez.hit("JovenesPlannerContent")
        VStack(alignment: .leading, spacing: 0) {
            switch phase {
            case .loading:
                Text("Planear")
                    .font(.bsDisplay(46, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .padding(.top, 8)
                ServicesSkeleton(title: "Rol del sábado", whole: false).accessibilityLabel("Cargando el mes")
            case .unavailable:
                QuietState(JovenesCopy.unavailable, .closed)
            case .failed:
                QuietState(PlannerCopy.failed, .failed) { act(.retry) }
                    .padding(.top, 24)
            case .loaded(let body):
                loaded(body)
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 48)
    }

    @ViewBuilder
    private func loaded(_ body: PlannerBody) -> some View {
        header(body)
        if reloadFailed {
            HStack(spacing: 10) {
                Image(systemName: "wifi.exclamationmark")
                Text("No pudimos actualizar el mes.").font(.bsBody(14))
            }
            .foregroundStyle(BS.warning)
            .padding(.top, 12)
        }
        BrandSegments<PlannerSection>(
            segments: [
                .init(value: .saturday, label: "Sábados"),
                .init(value: .classes, label: "Clases"),
                .init(value: .groups, label: "Grupos"),
            ],
            selection: $section
        )
        .padding(.top, 22)
        .accessibilityLabel("Sección")
        switch section {
        case .saturday: saturdays(body)
        case .groups: groups(body)
        case .classes: classesView
        }
    }

    private func header(_ body: PlannerBody) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .bottom, spacing: 12) {
                Text(body.title.name)
                    .font(.bsDisplay(46, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .accessibilityLabel("\(body.title.name) \(body.title.year)")
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                if moving { ProgressView().padding(.bottom, 12) }
                round("chevron.left", label: "Mes anterior") { act(.month(body.prev)) }
                round("chevron.right", label: "Mes siguiente") { act(.month(body.next)) }
            }
            .padding(.top, 8)
            lede(body)
        }
    }

    private func round(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .background(Circle().fill(BS.ink.opacity(0.05)))
                .overlay(Circle().strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                .contentShape(Circle())
        }
        .buttonStyle(PressStyle())
        .disabled(moving)
        .accessibilityLabel(label)
        .padding(.bottom, 4)
    }

    private func lede(_ body: PlannerBody) -> some View {
        var text = Text("\(body.title.year)").foregroundColor(BS.inkMuted)
        for part in body.lede {
            text = text + Text(" · ").foregroundColor(BS.inkMuted) + Text(part.text).foregroundColor(part.strong ? BS.ink : BS.inkMuted)
        }
        return text.font(.bsBody(17)).fixedSize(horizontal: false, vertical: true)
    }

    private func sectionHead(_ title: String, note: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            SheetTitle(text: title, hairline: true)
            Text(note).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
        }
        .padding(.top, 28)
    }

    @ViewBuilder
    private func saturdays(_ body: PlannerBody) -> some View {
        sectionHead("Rol del sábado", note: "Las reuniones de todo Jóvenes.")
        HStack(spacing: 8) {
            if body.viewer.isManager {
                Button { act(.newSaturday(date: nil)) } label: { Label("Nueva reunión", systemImage: "plus") }
                    .buttonStyle(JovenesQuietStyle())
            }
            Button { act(.copy) } label: { Label("Copiar para WhatsApp", systemImage: "doc.on.doc") }
                .buttonStyle(JovenesQuietStyle())
        }
        .padding(.top, 14)
        VStack(spacing: 12) {
            ForEach(body.saturdays) { row in
                if row.meetings.isEmpty {
                    PlannerEmptySaturday(date: row.date, canCreate: body.viewer.isManager) { act(.newSaturday(date: row.date)) }
                } else {
                    ForEach(row.meetings) { card in
                        PlannerSaturdayCard(
                            card: card,
                            isManager: body.viewer.isManager,
                            edit: { act(.edit(card)) },
                            program: { act(.program(card)) }
                        )
                    }
                }
            }
        }
        .padding(.top, 16)
        PlannerMonthMap(body).padding(.top, 24)
    }

    @ViewBuilder
    private func groups(_ body: PlannerBody) -> some View {
        sectionHead("Calendario de grupos", note: "Las de cada grupo y las compartidas.")
        if body.viewer.canCreateGroup {
            Button { act(.newGroup) } label: { Label("Nueva reunión", systemImage: "plus") }
                .buttonStyle(JovenesQuietStyle())
                .accessibilityLabel("Nueva reunión de grupo")
                .padding(.top, 14)
        }
        if body.groupMeetings.isEmpty {
            QuietState(PlannerCopy.noGroupMeetings, .icon("calendar"))
        } else {
            VStack(spacing: 12) {
                ForEach(body.groupMeetings) { card in
                    PlannerGroupCard(card: card, badges: body.badges(card.audience)) { act(.edit(card)) }
                }
            }
            .padding(.top, 16)
        }
        PlannerMonthMap(body).padding(.top, 24)
    }
}

// MARK: The person picker (D6)

/// What a pick row shows and the picker returns.
enum PlannerChoice: Equatable {
    case nobody
    case member(String)
    /// «Escribir un nombre…» (Saturday seats only).
    case typed
}

/// One person for a seat or a program line: a row that opens the picker, and, in typed mode, the name field.
struct PersonPickRow: View {
    let label: String
    let member: String?
    /// nil unless typed mode (a string, possibly empty, while typing).
    let typedName: String?
    let storedName: String?
    let people: [PlannerPerson]
    let date: String?
    var allowsTyped = false
    var disabled = false
    let pick: (PlannerChoice) -> Void
    var onType: (String) -> Void = { _ in }
    @State private var picking = false

    private var picked: PlannerPerson? { member.flatMap { m in people.first { $0.token == m } } }

    var body: some View {
        let _ = Fluidez.hit("PersonPickRow")
        VStack(alignment: .leading, spacing: 6) {
            Text(label.uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            Button { picking = true } label: {
                HStack {
                    shown
                    Spacer(minLength: 8)
                    Image(systemName: "chevron.up.chevron.down").font(.system(size: 12, weight: .semibold)).foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .disabled(disabled)
            .accessibilityLabel("\(label): \(spoken)")
            .accessibilityHint("Elegir a alguien")
            if typedName == nil, picked?.isAway(on: date) == true {
                Text("No disponible ese día.").font(.bsBody(13)).foregroundStyle(BS.availabilityInk)
            }
            if let typedName {
                TextField("Nombre (por ejemplo Anel, o Emprendedores)", text: Binding(
                    get: { typedName },
                    set: { onType(JovenesText.clip(JovenesText.oneLine($0), limit: 60)) }
                ))
                .font(.bsBody(17))
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                .disabled(disabled)
                .accessibilityLabel("\(label): nombre")
                Text(PlannerCopy.typedHelp).font(.bsBody(13)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
        }
        .sheet(isPresented: $picking) {
            PersonPickerSheet(
                title: label,
                people: people,
                date: date,
                current: choice,
                unknownName: member != nil && picked == nil ? unknownLabel : nil,
                allowsTyped: allowsTyped
            ) { choice in
                picking = false
                pick(choice)
            }
        }
    }

    private var unknownLabel: String { "\(storedName ?? "Persona anterior") (ya no está en Jóvenes)" }

    private var choice: PlannerChoice {
        if typedName != nil { return .typed }
        if let member { return .member(member) }
        return .nobody
    }

    private var spoken: String {
        if typedName != nil { return "nombre escrito" }
        if let picked { return picked.name }
        if member != nil { return unknownLabel }
        return "sin asignar"
    }

    @ViewBuilder
    private var shown: some View {
        if typedName != nil {
            Text("Escribir un nombre…").font(.bsBody(17)).foregroundStyle(BS.ink)
        } else if let picked {
            Text(picked.name).font(.bsBody(17)).foregroundStyle(BS.ink)
        } else if member != nil {
            Text(unknownLabel).font(.bsBody(17)).foregroundStyle(BS.inkMuted)
        } else {
            Text("Sin asignar").font(.bsBody(17)).italic().foregroundStyle(BS.inkMuted)
        }
    }
}

/// The list: a search, «Sin asignar», the people (with «· no disponible» on that date), «Escribir un nombre…».
struct PersonPickerSheet: View {
    let title: String
    let people: [PlannerPerson]
    let date: String?
    let current: PlannerChoice
    /// A stored person no longer in the list, as the row draws them; kept selectable so nothing is dropped.
    let unknownName: String?
    let allowsTyped: Bool
    let choose: (PlannerChoice) -> Void
    @State private var query = ""
    @Environment(\.dismiss) private var dismiss

    private var shown: [PlannerPerson] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return people }
        return people.filter { $0.name.range(of: q, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
    }

    var body: some View {
        let _ = Fluidez.hit("PersonPickerSheet")
        NavigationStack {
            List {
                if query.isEmpty {
                    row("Sin asignar", italic: true, on: current == .nobody) { choose(.nobody) }
                    if let unknownName, case .member(let token) = current {
                        row(unknownName, on: true) { choose(.member(token)) }
                    }
                }
                ForEach(shown) { p in
                    let away = p.isAway(on: date)
                    Button { choose(.member(p.token)) } label: {
                        HStack {
                            Text(p.name).font(.bsBody(17)).foregroundStyle(BS.ink)
                            if away { Text("· no disponible").font(.bsBody(15)).foregroundStyle(BS.availabilityInk) }
                            Spacer()
                            if current == .member(p.token) { Image(systemName: "checkmark").foregroundStyle(BS.accent) }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel(away ? "\(p.name), no disponible ese día" : p.name)
                    .accessibilityAddTraits(current == .member(p.token) ? .isSelected : [])
                }
                if allowsTyped, query.isEmpty {
                    row("Escribir un nombre…", on: current == .typed) { choose(.typed) }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(BS.base.ignoresSafeArea())
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Buscar")
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func row(_ text: String, italic: Bool = false, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(text).font(.bsBody(17)).italic(italic).foregroundStyle(italic ? BS.inkMuted : BS.ink)
                Spacer()
                if on { Image(systemName: "checkmark").foregroundStyle(BS.accent) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: Form pieces

struct PlannerField: View {
    let label: String
    let placeholder: String
    @Binding var text: String
    let limit: Int
    var oneLine = true
    var disabled = false

    var body: some View {
        let _ = Fluidez.hit("PlannerField")
        VStack(alignment: .leading, spacing: 6) {
            Text(label.uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            Group {
                if oneLine {
                    TextField(placeholder, text: $text)
                } else {
                    TextField(placeholder, text: $text, axis: .vertical).lineLimit(3...8)
                }
            }
            .font(.bsBody(17))
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
            .disabled(disabled)
            .accessibilityLabel(label)
            .onChange(of: text) { _, now in
                let clipped = JovenesText.clip(oneLine ? JovenesText.oneLine(now) : now, limit: limit)
                if clipped != now { text = clipped }
            }
        }
    }
}

/// A calendar day as `YYYY-MM-DD`, through UTC so no device zone moves it.
struct PlannerDateField: View {
    let label: String
    @Binding var date: String
    var disabled = false

    var body: some View {
        let _ = Fluidez.hit("PlannerDateField")
        DatePicker(
            label,
            selection: Binding(
                get: { DayMath.date(date) ?? DayMath.date(JovenesController.cdmxDay(Date())) ?? Date() },
                set: { date = DayMath.iso($0) }
            ),
            displayedComponents: .date
        )
        .font(.bsBody(17))
        .environment(\.timeZone, TimeZone(identifier: "UTC") ?? .current)
        .environment(\.locale, Locale(identifier: "es_MX"))
        .disabled(disabled)
    }
}

/// An optional clock (`HH:mm`, or "" for none): «Sin hora» clears it, «Agregar» sets the web's example.
struct PlannerClockField: View {
    let label: String
    @Binding var value: String
    let fallback: String
    var disabled = false

    private static let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    private func date(_ clock: String) -> Date {
        let p = (PlannerChecks.isClock(clock) ? clock : fallback).split(separator: ":").compactMap { Int($0) }
        return Self.utc.date(from: DateComponents(year: 2000, month: 1, day: 1, hour: p.first ?? 0, minute: p.last ?? 0)) ?? Date()
    }

    var body: some View {
        let _ = Fluidez.hit("PlannerClockField")
        HStack {
            Text(label).font(.bsBody(17)).foregroundStyle(BS.ink)
            Spacer()
            if value.isEmpty {
                Button("Agregar") { value = fallback }
                    .buttonStyle(WordButtonStyle(tone: BS.accent))
                    .font(.bsBody(15, .semibold))
                    .disabled(disabled)
                    .accessibilityLabel("Agregar \(label.lowercased())")
                Text("Sin hora").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            } else {
                DatePicker(
                    label,
                    selection: Binding(
                        get: { date(value) },
                        set: {
                            let c = Self.utc.dateComponents([.hour, .minute], from: $0)
                            value = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
                        }
                    ),
                    displayedComponents: .hourAndMinute
                )
                .labelsHidden()
                .environment(\.timeZone, TimeZone(identifier: "UTC") ?? .current)
                .disabled(disabled)
                Button {
                    value = ""
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(BS.inkDim)
                }
                .buttonStyle(PressStyle())
                .disabled(disabled)
                .accessibilityLabel("Sin \(label.lowercased())")
            }
        }
    }
}

struct PlannerPublishedRow: View {
    @Binding var published: Bool
    let note: String
    var disabled = false

    var body: some View {
        let _ = Fluidez.hit("PlannerPublishedRow")
        Toggle(isOn: $published) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Publicada").font(.bsBody(17)).foregroundStyle(BS.ink)
                Text(note).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
            }
        }
        .toggleStyle(BrandToggleStyle())
        .disabled(disabled)
        .padding(.top, 12)
        .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
    }
}

/// A line under the form in a colour: the error, the warning, an unknown outcome.
func plannerLine(_ text: String, tone: Color) -> some View {
    Text(text)
        .font(.bsBody(15))
        .foregroundStyle(tone)
        .padding(.leading, 12)
        .overlay(alignment: .leading) { Rectangle().fill(tone.opacity(0.6)).frame(width: 2) }
        .fixedSize(horizontal: false, vertical: true)
}

// MARK: The meeting sheets (D5, D7)

/// What one save or delete of a meeting sheet ended as, for the sheet to act on.
enum PlannerSheetEnd: Equatable {
    /// Close, toast, read the month (or move to the meeting's month).
    case close(toast: AppToast, month: String?)
    /// Stay open with a message.
    case stay(String)
    /// Stay open, frozen: an unknown create offers «Intentar de nuevo» with the same token and form.
    case frozen(String)
    /// Stay open with the text kept and «Guardar» off: an unknown edit or delete (no blind repeat).
    case settled(String)
    /// The guard said Jóvenes is no longer this account's.
    case lost

    /// D5's table for a meeting write. `created`: a create; `date`: the form's date; `month`: the month on screen.
    /// `published`: the form's switch, as it was sent.
    static func of(_ write: PlannerWrite, created: Bool, deleting: Bool, published: Bool = true, date: String, month: String) -> PlannerSheetEnd {
        switch write {
        case .saved:
            if deleting { return .close(toast: .good("Reunión borrada"), month: nil) }
            let elsewhere = !date.hasPrefix(month)
            return .close(toast: .good(PlannerCopy.savedToast(created: created, published: published, date: date, month: month)), month: elsewhere ? String(date.prefix(7)) : nil)
        case .alreadyCreated:
            // A repeat of a create that landed: show the meeting's month, as a fresh «saved» would.
            return .close(toast: .info(PlannerCopy.alreadyCreated), month: date.hasPrefix(month) ? nil : String(date.prefix(7)))
        case .stale: return .close(toast: .bad(PlannerCopy.stale), month: nil)
        case .gone: return .close(toast: .bad(PlannerCopy.gone), month: nil)
        case .notAllowed(let text), .refused(let text): return .stay(text)
        case .notRun: return .stay(PlannerCopy.notRun)
        case .noAccess: return .lost
        case .unknown: return created && !deleting ? .frozen(PlannerCopy.unknownCreate) : .settled(PlannerCopy.unknownEdit)
        }
    }
}

/// The common half of both meeting sheets: saving, deleting, the two-step delete, the outcomes.
@MainActor
@Observable
final class PlannerSheetState {
    var message: String?
    var saving = false
    var confirmDelete = false
    /// An unknown create: the form is frozen, «Intentar de nuevo» repeats it with the same token.
    var frozen = false
    /// An unknown edit or delete: «Guardar» stays off until the sheet is closed.
    var settled = false

    /// Sends, then acts on D5's table. True when the sheet should close.
    func run(
        _ request: PlannerWriteRequest,
        created: Bool,
        deleting: Bool,
        published: Bool = true,
        date: String,
        controller: JovenesPlannerController,
        toast: (AppToast) -> Void
    ) async -> Bool {
        guard !saving, let month = controller.body?.month else { return false }
        saving = true
        message = nil
        defer { saving = false }
        let end = PlannerSheetEnd.of(await controller.write(request), created: created, deleting: deleting, published: published, date: date, month: month)
        switch end {
        case .close(let line, let moveTo):
            toast(line)
            Task {
                if let moveTo { await controller.show(month: moveTo) } else { await controller.reload() }
            }
            return true
        case .stay(let text):
            message = text
        case .frozen(let text):
            frozen = true
            message = text
        case .settled(let text):
            settled = true
            message = text
            Task { await controller.reload() }
        case .lost:
            message = JovenesCopy.unavailable
            await controller.lostAccess()
        }
        return false
    }
}

struct PlannerSaturdaySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesPlannerController
    let body_: PlannerBody
    let stored: PlannerCard?
    let token: String
    @State private var form: PlannerSaturdayForm
    @State private var opened: PlannerSaturdayForm
    @State private var state = PlannerSheetState()
    @State private var confirmDiscard = false
    /// The meeting this save published, until «Listo».
    @State private var end: PublishedEnd?

    init(controller: JovenesPlannerController, body: PlannerBody, form: PlannerSaturdayForm, stored: PlannerCard?, token: String) {
        self.controller = controller
        body_ = body
        self.stored = stored
        self.token = token
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    private var locked: Bool { state.saving || state.frozen || state.settled }
    private var dirty: Bool { form != opened }

    var body: some View {
        let _ = Fluidez.hit("PlannerSaturdaySheet")
        if let end { PublishedEndView(end: end) { dismiss() } } else { editor }
    }

    private var editor: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    (Text(PlannerChecks.isIsoDay(form.date) ? "\(ServiceDay.longLabel(form.date).capitalizedFirst) · " : "")
                        .foregroundColor(BS.inkDim) + Text("Todo Jóvenes").foregroundColor(BS.ink))
                        .font(.bsBody(17))
                    VStack(alignment: .leading, spacing: 6) {
                        PlannerDateField(label: "Fecha", date: $form.date, disabled: locked)
                        if stored == nil, body_.hasWideMeeting(on: form.date) {
                            Text(PlannerCopy.sameDay).font(.bsBody(13)).foregroundStyle(BS.warning)
                        }
                    }
                    PlannerClockField(label: "Hora", value: $form.time, fallback: "18:10", disabled: locked)
                    PlannerClockField(label: "Llegada", value: $form.arrival, fallback: "17:30", disabled: locked)
                    PlannerField(label: "Qué", placeholder: "Por ejemplo Estudio «Daniel», Gotcha, Posada", text: $form.title, limit: 80, disabled: locked)
                    PlannerField(label: "Lugar", placeholder: "Por ejemplo Oasis Tlalpan", text: $form.place, limit: 120, disabled: locked)
                    ForEach(PlannerPickRole.allCases, id: \.self) { role in
                        let pick = form.picks[role]
                        PersonPickRow(
                            label: role.label,
                            member: pick.member,
                            typedName: pick.name,
                            storedName: pick.storedName,
                            people: body_.people,
                            date: form.date,
                            allowsTyped: true,
                            disabled: locked,
                            pick: { choice in
                                switch choice {
                                case .nobody: form.picks[role].member = nil; form.picks[role].name = nil
                                case .member(let t): form.picks[role].member = t; form.picks[role].name = nil
                                case .typed: form.picks[role].member = nil; form.picks[role].name = form.picks[role].name ?? ""
                                }
                            },
                            onType: { form.picks[role].name = $0 }
                        )
                    }
                    PlannerField(label: "Notas", placeholder: "", text: $form.notes, limit: 2000, oneLine: false, disabled: locked)
                    PlannerPublishedRow(published: $form.published, note: "La ven todos los pastores", disabled: locked)
                    if let message = state.message { plannerLine(message, tone: BS.negative) }
                    actions
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(stored == nil ? "Nueva reunión" : "Editar reunión")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { close() }.disabled(state.saving)
                }
            }
        }
        .interactiveDismissDisabled(dirty || state.saving || state.frozen)
        .confirmationDialog(PlannerCopy.discard, isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
    }

    private func close() {
        if dirty, !state.frozen, !state.settled { confirmDiscard = true; return }
        // A create we could not confirm may have landed: read the month so it shows if it did.
        if state.frozen { Task { await controller.reload() } }
        dismiss()
    }

    @ViewBuilder
    private var actions: some View {
        Button {
            Task { await save() }
        } label: {
            SaveButtonLabel(title: state.frozen ? "Intentar de nuevo" : "Guardar", stage: state.saving ? .working : .idle)
        }
        .buttonStyle(BrandButtonStyle())
        .disabled(state.saving || state.settled)
        .staysBright(state.saving)
        if let stored, !state.frozen {
            if state.confirmDelete {
                Button(role: .destructive) {
                    Task { await remove(stored) }
                } label: {
                    Text("Sí, borrar").foregroundStyle(BS.negative).frame(maxWidth: .infinity)
                }
                .buttonStyle(JovenesQuietStyle())
                .disabled(locked)
            } else {
                Button("Borrar reunión") { state.confirmDelete = true }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity)
                    .disabled(locked)
            }
        }
    }

    private func save() async {
        // The date first: with no date there is nothing to save, whatever the clocks say.
        if let problem = PlannerChecks.saturdayProblem(date: form.date, time: form.time, arrival: form.arrival) {
            state.message = problem
            return
        }
        let request: PlannerWriteRequest
        if let stored {
            guard let rev = stored.rev else {
                state.message = "Vuelve a abrir el planeador para editar esta reunión."
                return
            }
            request = .update(token: stored.token, body: PlannerUpdateBody(rev: rev, seenDate: stored.date, form: .saturday(trimmed)))
        } else {
            request = .create(PlannerCreateBody(token: token, form: .saturday(trimmed)))
        }
        // A save that publishes it says so here, as in Alabanza and Kids; any other end keeps its toast.
        let published = PublishedEnd.meeting(
            date: form.date, time: form.time, title: form.title,
            publishes: form.published, wasPublished: stored?.published == true
        )
        var line: AppToast?
        let closes = await state.run(request, created: stored == nil, deleting: false, published: form.published, date: form.date, controller: controller) { line = $0 }
        if closes, let published, line?.tone == .good {
            end = published
        } else {
            if let line { model.toast = line }
            if closes { dismiss() }
        }
    }

    private func remove(_ stored: PlannerCard) async {
        guard let rev = stored.rev else {
            state.message = "Vuelve a abrir el planeador para borrar esta reunión."
            return
        }
        let closes = await state.run(
            .delete(token: stored.token, body: PlannerDeleteBody(rev: rev)), created: false, deleting: true, date: stored.date, controller: controller
        ) { model.toast = $0 }
        if closes { dismiss() }
    }

    /// The clocks trimmed, as the web sends them.
    private var trimmed: PlannerSaturdayForm {
        var f = form
        f.time = JovenesText.trim(f.time)
        f.arrival = JovenesText.trim(f.arrival)
        return f
    }
}

struct PlannerGroupSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesPlannerController
    let body_: PlannerBody
    let stored: PlannerCard?
    let token: String
    @State private var form: PlannerGroupForm
    @State private var opened: PlannerGroupForm
    @State private var state = PlannerSheetState()
    @State private var confirmDiscard = false
    /// The meeting this save published, until «Listo».
    @State private var end: PublishedEnd?

    init(controller: JovenesPlannerController, body: PlannerBody, form: PlannerGroupForm, stored: PlannerCard?, token: String) {
        self.controller = controller
        body_ = body
        self.stored = stored
        self.token = token
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    private var locked: Bool { state.saving || state.frozen || state.settled }
    private var dirty: Bool { form != opened }
    private var losing: Bool {
        PlannerChecks.editLosesAccess(
            stored: stored?.audience?.groups, createdByMe: stored?.createdByMe ?? true, groups: form.groups,
            isManager: body_.viewer.isManager, led: body_.viewer.led
        )
    }

    var body: some View {
        let _ = Fluidez.hit("PlannerGroupSheet")
        if let end { PublishedEndView(end: end) { dismiss() } } else { editor }
    }

    private var editor: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    PlannerDateField(label: "Fecha", date: $form.date, disabled: locked)
                    PlannerClockField(label: "Hora", value: $form.time, fallback: "19:30", disabled: locked)
                    PlannerField(label: "Qué", placeholder: "Reunión de grupo", text: $form.title, limit: 80, disabled: locked)
                    PlannerField(label: "Lugar", placeholder: "Por ejemplo Casa Fam Varela", text: $form.place, limit: 120, disabled: locked)
                    groupsField
                    PlannerField(label: "Notas", placeholder: "", text: $form.notes, limit: 2000, oneLine: false, disabled: locked)
                    PlannerPublishedRow(published: $form.published, note: "La ven sus grupos", disabled: locked)
                    if losing { plannerLine(PlannerCopy.losesAccess, tone: BS.warning) }
                    if let message = state.message { plannerLine(message, tone: BS.negative) }
                    actions
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(stored == nil ? "Nueva reunión de grupo" : "Editar reunión de grupo")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { close() }.disabled(state.saving)
                }
            }
        }
        .interactiveDismissDisabled(dirty || state.saving || state.frozen)
        .confirmationDialog(PlannerCopy.discard, isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
    }

    private func close() {
        if dirty, !state.frozen, !state.settled { confirmDiscard = true; return }
        // A create we could not confirm may have landed: read the month so it shows if it did.
        if state.frozen { Task { await controller.reload() } }
        dismiss()
    }

    private var groupsField: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("GRUPOS").font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            FlowLayout(spacing: 8, lineSpacing: 8) {
                ForEach(body_.viewer.groups, id: \.id) { g in
                    let on = form.groups.contains(g.id)
                    let tone = JovenesTone.color(g.id)
                    Button {
                        if on { form.groups.removeAll { $0 == g.id } } else { form.groups.append(g.id) }
                    } label: {
                        HStack(spacing: 6) {
                            Text(g.monogram).font(.bsLabel(11)).tracking(1)
                            Text(g.name).font(.bsBody(15, on ? .semibold : .regular))
                        }
                        .foregroundStyle(on ? BS.ink : BS.inkMuted)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 44)
                        .background(Capsule().fill(on ? tone.opacity(0.18) : BS.ink.opacity(0.04)))
                        .overlay(Capsule().strokeBorder(on ? tone : BS.ink.opacity(0.14), lineWidth: on ? 1.5 : 1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(PressStyle())
                    .disabled(locked)
                    .accessibilityLabel(g.name)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .haptic(.pick, trigger: form.groups)
            if form.groups.count > 1 {
                Text(PlannerCopy.sharedNote).font(.bsBody(13)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder
    private var actions: some View {
        Button {
            Task { await save() }
        } label: {
            SaveButtonLabel(title: state.frozen ? "Intentar de nuevo" : "Guardar", stage: state.saving ? .working : .idle)
        }
        .buttonStyle(BrandButtonStyle())
        .disabled(state.saving || state.settled)
        .staysBright(state.saving)
        if let stored, !state.frozen {
            if state.confirmDelete {
                Button(role: .destructive) {
                    Task { await remove(stored) }
                } label: {
                    Text("Sí, borrar").foregroundStyle(BS.negative).frame(maxWidth: .infinity)
                }
                .buttonStyle(JovenesQuietStyle())
                .disabled(locked)
            } else {
                Button("Borrar reunión") { state.confirmDelete = true }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity)
                    .disabled(locked)
            }
        }
    }

    private func save() async {
        if let problem = PlannerChecks.groupEventProblem(form, isManager: body_.viewer.isManager, led: body_.viewer.led) {
            state.message = problem
            return
        }
        var sent = form
        sent.time = JovenesText.trim(sent.time)
        let request: PlannerWriteRequest
        if let stored {
            guard let rev = stored.rev else {
                state.message = "Vuelve a abrir el planeador para editar esta reunión."
                return
            }
            request = .update(token: stored.token, body: PlannerUpdateBody(rev: rev, seenDate: stored.date, form: .group(sent)))
        } else {
            request = .create(PlannerCreateBody(token: token, form: .group(sent)))
        }
        // A save that publishes it says so here, as in Alabanza and Kids; any other end keeps its toast.
        let published = PublishedEnd.meeting(
            date: form.date, time: form.time, title: form.title,
            publishes: form.published, wasPublished: stored?.published == true
        )
        var line: AppToast?
        let closes = await state.run(request, created: stored == nil, deleting: false, published: form.published, date: form.date, controller: controller) { line = $0 }
        if closes, let published, line?.tone == .good {
            end = published
        } else {
            if let line { model.toast = line }
            if closes { dismiss() }
        }
    }

    private func remove(_ stored: PlannerCard) async {
        guard let rev = stored.rev else {
            state.message = "Vuelve a abrir el planeador para borrar esta reunión."
            return
        }
        let closes = await state.run(
            .delete(token: stored.token, body: PlannerDeleteBody(rev: rev)), created: false, deleting: true, date: stored.date, controller: controller
        ) { model.toast = $0 }
        if closes { dismiss() }
    }
}

// MARK: The program editor (D3, D7)

/// Where the program editor reads and writes, and what it reads again after: the planner's month, or the meeting
/// screen it was opened from.
struct ProgramEditorCalls {
    let load: @MainActor (_ token: String, _ date: String) async -> PlannerRead<PlannerProgram>
    let write: @MainActor (_ request: PlannerWriteRequest) async -> PlannerWrite
    /// After a landed, stale, gone or unknown write.
    let after: @MainActor () async -> Void
    let lostAccess: @MainActor () async -> Void

    @MainActor
    static func planner(_ controller: JovenesPlannerController) -> ProgramEditorCalls {
        ProgramEditorCalls(
            load: { await controller.program(token: $0, date: $1) },
            write: { await controller.write($0) },
            after: { await controller.reload() },
            lostAccess: { await controller.lostAccess() }
        )
    }

    @MainActor
    static func meeting(_ model: AppModel, _ controller: JovenesController) -> ProgramEditorCalls {
        ProgramEditorCalls(
            load: { await model.jovenesProgram(token: $0, date: $1) },
            write: { await model.jovenesPlannerWrite($0) },
            after: { await controller.reload() },
            lostAccess: { await controller.lostAccess() }
        )
    }
}

struct ProgramEditorSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    let calls: ProgramEditorCalls
    let token: String
    let date: String
    /// «Llenar una parte por alguien más»: nil where the editor was opened from the meeting itself.
    var fillForOthers: (() -> Void)?
    /// The planner's people (an admin's marked days, as in the web's Planear); nil: the program read's, which carry
    /// none (as the web's editor outside Planear, ADR-0090).
    var plannerPeople: [PlannerPerson]?

    private enum Phase: Equatable { case loading, loaded, failed(String) }

    @State private var phase: Phase = .loading
    @State private var program: PlannerProgram?
    @State private var lines: [PlannerLine] = []
    @State private var opened: [PlannerLine] = []
    /// Every step's ref, first to last (`ProgramOrder`).
    @State private var order: [String] = []
    @State private var openedOrder: [String] = []
    @State private var draggingStep: String?
    @State private var message: String?
    @State private var saving = false
    @State private var settled = false
    @State private var confirmDiscard = false

    private var dirty: Bool { lines != opened || order != openedOrder }

    var body: some View {
        let _ = Fluidez.hit("ProgramEditorSheet")
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    switch phase {
                    case .loading:
                        ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40)
                    case .failed(let text):
                        QuietState(text, .failed) { Task { await load() } }
                    case .loaded:
                        if let program { editor(program) }
                    }
                }
                .padding(20)
                // A step let go outside its list ends its drag too, as on the setlist's editors.
                .onDrop(of: [UTType.setlistRow], isTargeted: nil) { _ in
                    draggingStep = nil
                    return true
                }
                .simultaneousGesture(TapGesture().onEnded { if draggingStep != nil { draggingStep = nil } })
                .onChange(of: scenePhase) { draggingStep = nil }
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Programa")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { close() }.disabled(saving)
                }
            }
        }
        .interactiveDismissDisabled(dirty || saving)
        .confirmationDialog(PlannerCopy.discard, isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
        .task { if program == nil { await load() } }
    }

    private func close() {
        if dirty, !settled { confirmDiscard = true } else { dismiss() }
    }

    private func load() async {
        phase = .loading
        switch await calls.load(token, date) {
        case .loaded(let answer):
            program = answer
            lines = answer.lines
            opened = answer.lines
            order = ProgramOrder.opened(answer)
            openedOrder = order
            phase = .loaded
        case .gone:
            model.toast = .bad(PlannerCopy.gone)
            await calls.after()
            dismiss()
        case .notAllowed(let text):
            phase = .failed(text)
        case .unavailable:
            phase = .failed(JovenesCopy.unavailable)
            await calls.lostAccess()
        case .failed:
            phase = .failed(PlannerCopy.programFailed)
        }
    }

    @ViewBuilder
    private func editor(_ program: PlannerProgram) -> some View {
        let locked = saving || settled
        (Text("\(program.dayTitle) · ").foregroundColor(BS.inkDim) + Text(program.name ?? "Todo Jóvenes").foregroundColor(BS.ink))
            .font(.bsBody(17))
        let parts = lines.indices.filter { lines[$0].part != nil }
        // The free lines in the order they are drawn, each with its place in the whole program.
        let free = order.enumerated().compactMap { place, ref -> FreeLine? in
            guard let i = ProgramOrder.line(ref), lines.indices.contains(i) else { return nil }
            return FreeLine(index: i, place: place + 1)
        }
        if program.steps != nil, order.count > 1 { orderList(program, locked: locked) }
        if !parts.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SheetTitle(text: "Partes de la reunión", hairline: true)
                Text("Elige quién tiene cada parte. Cada responsable recibe un correo y llena lo suyo.")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                if let fillForOthers {
                    Button(action: fillForOthers) {
                        HStack(spacing: 4) {
                            Text("Llenar una parte por alguien más")
                            Image(systemName: "arrow.right").font(.system(size: 12, weight: .semibold))
                        }
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                    }
                    .buttonStyle(PressStyle())
                    .disabled(saving)
                }
            }
            ForEach(parts, id: \.self) { i in partRow(i, program: program, locked: locked) }
        }
        VStack(alignment: .leading, spacing: 8) {
            if !parts.isEmpty { SheetTitle(text: "Otros momentos", hairline: true) }
            if free.isEmpty {
                Text(parts.isEmpty ? "Aún no hay líneas. Agrega la oración, la dinámica y lo demás." : "Bienvenida, anuncios, lo que no sea una de las partes de arriba.")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        ForEach(free) { line in
            freeRow(line.index, number: line.place, program: program, parts: !parts.isEmpty, locked: locked)
        }
        if lines.count < program.max {
            Button {
                order = ProgramOrder.adding(line: lines.count, to: order)
                lines.append(.blank())
            } label: {
                Label("Agregar línea", systemImage: "plus")
            }
            .buttonStyle(JovenesQuietStyle())
            .disabled(locked)
        }
        if let message { plannerLine(message, tone: BS.negative) }
        Button {
            Task { await save(program) }
        } label: {
            if saving { ProgressView().tint(BS.onBrand) } else { Text("Guardar programa") }
        }
        .buttonStyle(BrandButtonStyle())
        .disabled(saving || settled)
        .staysBright(saving)
    }

    private struct FreeLine: Identifiable {
        let index: Int
        let place: Int
        var id: Int { index }
    }

    // MARK: «Orden del programa» (ADR-0104)

    /// Every step in one short list, moved by holding it or with ↑ ↓. Apart from the forms because Alabanza and Plática
    /// have none here, and because the forms are tall: a step is moved while seeing where it lands.
    private func orderList(_ program: PlannerProgram, locked: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Orden del programa", hairline: true)
            Text("Mantén presionado un punto para arrastrarlo, o usa las flechas.")
                .font(.bsBody(15))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            VStack(spacing: 0) {
                ForEach(Array(order.enumerated()), id: \.element) { place, ref in
                    stepRow(ref, place: place, program: program, locked: locked)
                        .opacity(draggingStep == ref ? 0.35 : 1)
                        .modifier(SongReorder(
                            enabled: !locked,
                            id: ref,
                            dragging: $draggingStep,
                            preview: stepName(ref, program: program).padding(12),
                            move: moveStep
                        ))
                }
            }
            // A drop between two rows ends the drag too.
            .onDrop(of: [UTType.setlistRow], isTargeted: nil) { _ in
                draggingStep = nil
                return true
            }
            .haptic(.pick, trigger: order) { before, now in before.count == now.count }
        }
    }

    private func label(_ ref: String, program: PlannerProgram) -> String {
        if let i = ProgramOrder.line(ref) { return JovenesText.trim(lineAt(i)?.label ?? "") }
        return program.steps?.first(where: { $0.ref == ref })?.label ?? ""
    }

    private func stepName(_ ref: String, program: PlannerProgram) -> some View {
        let name = label(ref, program: program)
        return Text(name.isEmpty ? PlannerCopy.unnamedStep : name)
            .font(.bsBody(17))
            .italic(name.isEmpty)
            .foregroundStyle(name.isEmpty ? BS.inkMuted : BS.ink)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func stepRow(_ ref: String, place: Int, program: PlannerProgram, locked: Bool) -> some View {
        let name = label(ref, program: program)
        let spoken = name.isEmpty ? PlannerCopy.unnamedStep : name
        let position = "lugar \(place + 1) de \(order.count)"
        return HStack(spacing: 8) {
            Text("\(place + 1)")
                .font(.bsLabel(12))
                .monospacedDigit()
                .foregroundStyle(BS.inkMuted)
                .frame(width: 24)
                .accessibilityHidden(true)
            stepName(ref, program: program)
                .accessibilityValue(position)
            // The place on the arrows too: VoiceOver says a focused button's new value, so it hears where the step went.
            icon("chevron.up", label: "Subir \(spoken)", disabled: place == 0 || locked) { order = ProgramOrder.move(order, from: place, to: place - 1) }
                .accessibilityValue(position)
            icon("chevron.down", label: "Bajar \(spoken)", disabled: place == order.count - 1 || locked) { order = ProgramOrder.move(order, from: place, to: place + 1) }
                .accessibilityValue(position)
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        .overlay(alignment: .bottom) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
    }

    private func moveStep(_ moving: String, over target: String) {
        guard let from = order.firstIndex(of: moving), let to = order.firstIndex(of: target) else { return }
        withAnimation(Motion.move) { order = ProgramOrder.move(order, from: from, to: to) }
    }

    /// The line at `i`, or nil once it has gone (a row can draw once more after its line is removed).
    private func lineAt(_ i: Int) -> PlannerLine? { lines.indices.contains(i) ? lines[i] : nil }

    private func update(_ i: Int, _ change: (inout PlannerLine) -> Void) {
        guard lines.indices.contains(i) else { return }
        change(&lines[i])
    }

    private func text(_ i: Int, _ field: WritableKeyPath<PlannerLine, String>) -> Binding<String> {
        Binding(
            get: { lines.indices.contains(i) ? lines[i][keyPath: field] : "" },
            set: { value in update(i) { $0[keyPath: field] = value } }
        )
    }

    private func partRow(_ i: Int, program: PlannerProgram, locked: Bool) -> some View {
        let line = lineAt(i) ?? .blank()
        let spec = program.spec(line.part)
        let people = spec?.people ?? 1
        return VStack(alignment: .leading, spacing: 12) {
            Text(line.label.uppercased())
                .font(.bsDisplay(20))
                .tracking(0.4)
                .foregroundStyle(BS.ink)
                .accessibilityAddTraits(.isHeader)
            if people == 0 {
                (Text("La da quien está en «Comparte»: ").foregroundColor(BS.inkMuted)
                    + Text(program.speakers.isEmpty ? "sin asignar" : program.speakers.joined(separator: " y ")).foregroundColor(BS.ink)
                    + Text(". Se cambia al editar la reunión.").foregroundColor(BS.inkMuted))
                    .font(.bsBody(15))
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                PersonPickRow(
                    label: people == 2 ? "Responsable" : "Quién",
                    member: line.member,
                    typedName: nil,
                    storedName: line.storedName,
                    people: plannerPeople ?? program.people,
                    date: program.date,
                    disabled: locked,
                    pick: { choice in update(i) { $0.member = Self.member(choice) } }
                )
                if people == 2 {
                    PersonPickRow(
                        label: "Segundo responsable (opcional)",
                        member: line.member2,
                        typedName: nil,
                        storedName: line.storedName2,
                        people: plannerPeople ?? program.people,
                        date: program.date,
                        disabled: locked,
                        pick: { choice in update(i) { $0.member2 = Self.member(choice) } }
                    )
                }
            }
            if let filled = spec?.filled {
                (Text("Ya llenó: ").foregroundColor(BS.inkDim) + Text(filled).foregroundColor(BS.inkMuted))
                    .font(.bsBody(14))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 6)
    }

    private func freeRow(_ i: Int, number: Int, program: PlannerProgram, parts: Bool, locked: Bool) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(number)")
                .font(.bsDisplay(22))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .frame(width: 24)
                .padding(.top, 24)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 14) {
                PlannerField(
                    label: "Qué",
                    placeholder: parts ? "Bienvenida, anuncios…" : "Oración, dinámica, alabanza…",
                    text: text(i, \.label),
                    limit: 60,
                    disabled: locked
                )
                PersonPickRow(
                    label: "Quién",
                    member: lineAt(i)?.member,
                    typedName: nil,
                    storedName: lineAt(i)?.storedName,
                    people: plannerPeople ?? program.people,
                    date: program.date,
                    disabled: locked,
                    pick: { choice in update(i) { $0.member = Self.member(choice) } }
                )
                PlannerField(label: "Nota", placeholder: "Opcional", text: text(i, \.note), limit: 300, disabled: locked)
            }
            icon("xmark", label: "Quitar línea \(number)", disabled: locked, tone: BS.negative) {
                guard lines.indices.contains(i) else { return }
                lines.remove(at: i)
                order = ProgramOrder.removing(line: i, from: order)
            }
            .padding(.top, 20)
        }
        .padding(.vertical, 8)
        .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
    }

    private func icon(_ name: String, label: String, disabled: Bool, tone: Color = BS.inkMuted, action: @escaping () -> Void) -> some View {
        Button(action: { withAnimation(Motion.slide) { action() } }) {
            Image(systemName: name)
                .font(.system(size: 14, weight: .semibold))
                .foregroundStyle(tone)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(disabled)
        .accessibilityLabel(label)
    }

    private static func member(_ choice: PlannerChoice) -> String? {
        if case .member(let token) = choice { return token }
        return nil
    }

    private func save(_ program: PlannerProgram) async {
        guard !saving, !settled else { return }
        if let twice = PlannerChecks.twice(lines) {
            message = twice
            return
        }
        guard let rev = program.rev else {
            message = "Vuelve a abrir el programa para editarlo."
            return
        }
        saving = true
        message = nil
        defer { saving = false }
        let write = await calls.write(.program(token: token, body: PlannerProgramBody(rev: rev, seenDate: program.date, lines: lines, order: program.steps == nil ? nil : order)))
        switch write {
        case .saved:
            model.toast = .good("Programa guardado")
            dismiss()
            Task { await calls.after() }
        case .stale, .alreadyCreated:
            model.toast = .bad(PlannerCopy.stale)
            dismiss()
            Task { await calls.after() }
        case .gone:
            model.toast = .bad(PlannerCopy.gone)
            dismiss()
            Task { await calls.after() }
        case .notAllowed(let text), .refused(let text):
            message = text
        case .notRun:
            message = PlannerCopy.notRun
        case .noAccess:
            message = JovenesCopy.unavailable
            await calls.lostAccess()
        case .unknown:
            settled = true
            message = PlannerCopy.unknownEdit
            await calls.after()
        }
    }
}

// MARK: A meeting opened from the planner (D3b)

/// J1's meeting page over the by-token door, so a draft opens and «Mi parte» saves as on the tab.
struct PlannedMeetingScreen: View {
    @Environment(AppModel.self) private var model
    let token: String
    let date: String
    let addPhoto: () -> Void
    @State private var controller = JovenesController()

    var body: some View {
        let _ = Fluidez.hit("PlannedMeetingScreen")
        JovenesMeetingScreen(controller: controller, route: JovenesMeetingRoute(token: token, part: nil, origin: nil), addPhoto: addPhoto)
            .task {
                controller.attach(.meeting(model, token: token, date: date))
                await controller.loadIfNeeded()
            }
    }
}
