import SwiftUI

// «Disponibilidad»'s sheets (ADR-0091 A-M5; UX §5–§7, §10): S1 «Otras opciones», S2 «Aplicar de todos
// modos», S3 a service, S4 a person, the team editor (A-W4) for «Abrir el servicio», «···» and the legend.
// S1 and S2 hold the conflict and the option as they were when they opened: a reread that lands while
// they are up never changes what their buttons send (spec D9).

struct AvailabilitySheetView: View {
    @Bindable var controller: AvailabilityController
    let sheet: AvailabilitySheet

    var body: some View {
        let _ = Fluidez.hit("AvailabilitySheetView")
        switch sheet {
        case .options(let conflict):
            AvailabilityOptionsSheet(controller: controller, conflict: conflict)
                .presentationDetents([.medium, .large])
        case .confirm(let confirm):
            AvailabilityConfirmSheet(controller: controller, confirm: confirm)
                .presentationDetents([.medium, .large])
        case .service(let roleId):
            AvailabilityServiceSheet(controller: controller, roleId: roleId)
                .presentationDetents([.large])
        case .person(let token):
            AvailabilityPersonSheet(controller: controller, token: token)
                .presentationDetents([.large])
        case .team(let roleId, let date):
            AvailabilityTeamEditor(roleId: roleId, date: date) { await controller.load() }
        case .more:
            AvailabilityMoreSheet(controller: controller)
                .presentationDetents([.medium])
        case .legend:
            AvailabilitySheetFrame(eyebrow: nil, title: "Qué significa cada marca") {
                AvailabilityLegend()
            } foot: {
                Button("Cerrar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
            }
            .presentationDetents([.medium])
        }
    }
}

/// A sheet's scroll, heading and pinned foot.
private struct AvailabilitySheetFrame<Content: View, Foot: View>: View {
    let eyebrow: String?
    let title: String
    @ViewBuilder let content: () -> Content
    @ViewBuilder let foot: () -> Foot

    var body: some View {
        let _ = Fluidez.hit("AvailabilitySheetFrame")
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MonthSheetHeading(eyebrow: eyebrow, title: title)
                content()
            }
            .padding(.horizontal, 20)
            .padding(.top, 24)
            .padding(.bottom, 16)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            HStack(spacing: 10) { foot() }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity)
                .background(BS.base.opacity(0.97))
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: S1 — «Otras opciones»

private struct AvailabilityOptionsSheet: View {
    @Bindable var controller: AvailabilityController
    /// The conflict as it was drawn when the sheet opened (D9).
    let conflict: AvailabilityOpen

    var body: some View {
        let _ = Fluidez.hit("AvailabilityOptionsSheet")
        let answer = controller.answer
        let name = answer?.name(conflict.key.person) ?? AvailabilityCopy.nobody
        let others = Array(conflict.options.dropFirst())
        AvailabilitySheetFrame(eyebrow: name, title: "Otras opciones") {
            HStack(spacing: 8) {
                Text(conflict.service).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                AvailabilityStatePill(published: conflict.published)
            }
            VStack(alignment: .leading, spacing: 12) {
                SheetTitle(text: "Elegir otro", hairline: true, count: others.count)
                if others.isEmpty {
                    Text(AvailabilityCopy.noOther).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                }
                if let answer {
                    ForEach(Array(others.enumerated()), id: \.offset) { _, option in
                        VStack(alignment: .leading, spacing: 10) {
                            AvailabilitySeatRows(seats: option.seats, answer: answer, emphasize: differing(option))
                            AvailabilityWriteButton(title: "Aplicar esta", busy: false, enabled: controller.canWrite(conflict.id)) {
                                let body = AvailabilityApplyBody.of(conflict, option: option)
                                controller.sheet = nil
                                Task { await controller.apply(body, service: conflict.service) }
                            }
                        }
                        .padding(12)
                        .cardSurface()
                    }
                }
            }
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: "O déjalo como está", hairline: true)
                MonthActionRow(icon: "pin", title: AvailabilityCopy.keep, detail: AvailabilityCopy.keepDetail(name), enabled: controller.canWrite(conflict.id)) {
                    controller.sheet = nil
                    Task { await controller.keep(conflict) }
                }
            }
        } foot: {
            Button(AvailabilityCopy.openService) { controller.sheet = .team(roleId: conflict.key.roleId, date: conflict.key.date) }
                .buttonStyle(RulesQuietStyle())
            Spacer(minLength: 0)
            Button("Cancelar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
        }
    }

    /// The seats whose person is not the proposal's: decoration over the server's data, not a judgement.
    private func differing(_ option: AvailabilityOption) -> Set<String> {
        let first = Dictionary(uniqueKeysWithValues: (conflict.options.first?.seats ?? []).map { ($0.rowId, $0.to) })
        return Set(option.seats.filter { first[$0.rowId] != .some($0.to) }.map(\.rowId))
    }
}

// MARK: S2 — «Aplicar de todos modos»

private struct AvailabilityConfirmSheet: View {
    @Bindable var controller: AvailabilityController
    /// Frozen when the sheet opened: what it shows and the exact body it sends (D9).
    let confirm: AvailabilityConfirm
    @State private var sent = false

    private var saving: Bool { controller.busy == confirm.conflictId }
    private var strip: AvailabilityController.Strip? { controller.strips[confirm.conflictId] }

    var body: some View {
        let _ = Fluidez.hit("AvailabilityConfirmSheet")
        AvailabilitySheetFrame(eyebrow: "\(confirm.person) · \(confirm.service)", title: "Aplicar de todos modos") {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: "Así queda", hairline: true)
                if let answer = controller.answer {
                    AvailabilitySeatRows(seats: confirm.seats, answer: answer)
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                TeamEyebrow(text: "Rompe · \(confirm.lines.count)", tone: BS.warning)
                ForEach(Array(confirm.lines.enumerated()), id: \.offset) { _, line in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Circle().fill(BS.warning).frame(width: 6, height: 6)
                        Text(line).font(.bsBody(15)).foregroundStyle(BS.ink).fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.warning.opacity(0.10)))
            Text(AvailabilityCopy.publishedLine(confirm.published)).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            if sent, let strip {
                switch strip {
                case .refused(let line): TeamStrip(text: line, tone: BS.negative)
                case .unknown: TeamStrip(text: AvailabilityCopy.unknown, tone: BS.warning)
                case .settled(let line): TeamStrip(text: line, tone: BS.positive)
                }
            }
            Text(AvailabilityCopy.confirmFoot).font(.bsBody(13)).foregroundStyle(BS.inkDim)
        } foot: {
            if sent, strip != nil {
                Button("Cerrar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
            } else {
                Button("Cancelar") { controller.sheet = nil }
                    .buttonStyle(TeamCapsuleStyle())
                    .disabled(saving)
                AvailabilityWriteButton(title: "Aplicar de todos modos", primary: true, busy: saving, enabled: controller.canWrite(confirm.conflictId)) {
                    sent = true
                    Task {
                        await controller.apply(confirm.body, service: confirm.service)
                        if controller.strips[confirm.conflictId] == nil { controller.sheet = nil }
                    }
                }
            }
        }
        .interactiveDismissDisabled(saving)
    }
}

// MARK: S3 — a service

private struct AvailabilityServiceSheet: View {
    @Bindable var controller: AvailabilityController
    let roleId: String

    var body: some View {
        let _ = Fluidez.hit("AvailabilityServiceSheet")
        if let answer = controller.answer, let service = answer.overview.services.first(where: { $0.roleId == roleId }) {
            content(answer, service)
        } else {
            AvailabilitySheetFrame(eyebrow: nil, title: "Servicio") {
                Text("Este servicio ya no está en la lista.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            } foot: {
                Button("Cerrar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
            }
        }
    }

    private func content(_ answer: AvailabilityAnswer, _ service: AvailabilityOverview.Service) -> some View {
        AvailabilitySheetFrame(eyebrow: AvailabilityCopy.state(service.published), title: service.service) {
            HStack(spacing: 12) {
                MiniLeaf(date: service.date, tone: service.tone)
                Text(ServiceDay.longLabel(service.date)).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
            if !service.conflicts.isEmpty {
                section("Asignado y no disponible", service.conflicts.count) {
                    ForEach(service.conflicts, id: \.person) { marked in
                        personRow(answer, marked.person, detail: service.seats(of: marked.person).map(\.label).joined(separator: ", "), note: marked.note) {
                            if marked.kept {
                                Text("Se queda así").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                            } else if answer.open.contains(where: { $0.key.roleId == roleId && $0.key.person == marked.person }) {
                                Button("Ver propuesta") { seeProposal() }.buttonStyle(RulesQuietStyle())
                            }
                        }
                    }
                }
            }
            if !service.away.isEmpty {
                section("No disponibles", service.away.count) {
                    ForEach(service.away, id: \.person) { marked in
                        personRow(answer, marked.person, detail: nil, note: marked.note) { EmptyView() }
                    }
                }
            }
            section("Asignados", service.assigned.count) {
                ForEach(groups(service), id: \.title) { group in
                    TeamEyebrow(text: group.title)
                    ForEach(group.people, id: \.person) { assigned in
                        personRow(answer, assigned.person, detail: assigned.seats.map(\.label).joined(separator: ", "), note: nil) { EmptyView() }
                    }
                }
            }
            if let others = answer.overview.unassignedUnmarked[roleId], others > 0 {
                Text(AvailabilityCopy.otherPeople(others)).font(.bsBody(13)).foregroundStyle(BS.inkDim)
            }
        } foot: {
            if service.editable {
                Button(AvailabilityCopy.openService) { controller.sheet = .team(roleId: service.roleId, date: service.date) }
                    .buttonStyle(RulesQuietStyle())
            }
            Spacer(minLength: 0)
            Button("Cerrar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
        }
    }

    private struct Group {
        let title: String
        let people: [AvailabilityOverview.Assigned]
    }

    /// Voces · Banda · Cabina, as the service cards group seats.
    private func groups(_ service: AvailabilityOverview.Service) -> [Group] {
        let order: [(String, String)] = [("voz", "Voces"), ("instrumento", "Banda"), ("foh", "Cabina")]
        return order.compactMap { category, title in
            let people = service.assigned.filter { $0.seats.contains { $0.category == category } }
                .map { AvailabilityOverview.Assigned(person: $0.person, seats: $0.seats.filter { $0.category == category }) }
            return people.isEmpty ? nil : Group(title: title, people: people)
        }
    }

    private func seeProposal() {
        controller.sheet = nil
        controller.lens = .conflicts
    }

    private func section<Rows: View>(_ title: String, _ count: Int, @ViewBuilder rows: () -> Rows) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: title, hairline: true, count: count)
            rows()
        }
    }

    private func personRow<Trailing: View>(_ answer: AvailabilityAnswer, _ token: String, detail: String?, note: String?, @ViewBuilder trailing: () -> Trailing) -> some View {
        let person = answer.people[token]
        return HStack(alignment: .top, spacing: 12) {
            FaceView(name: person?.name ?? "", photo: person?.photo, size: 36)
            VStack(alignment: .leading, spacing: 3) {
                Text(person?.name ?? AvailabilityCopy.nobody).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                if let detail, !detail.isEmpty { Text(detail).font(.bsBody(14)).foregroundStyle(BS.inkMuted) }
                if let note { AvailabilityNote(text: note) }
            }
            Spacer(minLength: 4)
            trailing()
        }
        .frame(minHeight: 44)
    }
}

// MARK: S4 — a person

private struct AvailabilityPersonSheet: View {
    @Bindable var controller: AvailabilityController
    let token: String

    var body: some View {
        let _ = Fluidez.hit("AvailabilityPersonSheet")
        if let answer = controller.answer {
            let person = answer.people[token]
            let row = answer.overview.people.first { $0.person == token }
            let windowDays = Set(answer.overview.services.map(\.date))
            let otherDays = (row?.marked ?? []).filter { !windowDays.contains($0.date) }
            AvailabilitySheetFrame(eyebrow: "Disponibilidad de", title: person?.name ?? AvailabilityCopy.nobody) {
                FaceView(name: person?.name ?? "", photo: person?.photo, size: 56)
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: "Próximos servicios", hairline: true, count: answer.overview.services.count)
                    ForEach(answer.overview.services) { service in
                        serviceRow(answer, service, note: row?.marked.first { $0.date == service.date }?.note)
                    }
                }
                if !otherDays.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        SheetTitle(text: "Otros días que marcó", hairline: true, count: otherDays.count)
                        ForEach(otherDays, id: \.date) { day in
                            VStack(alignment: .leading, spacing: 3) {
                                Text(ServiceDay.longLabel(day.date)).font(.bsBody(15)).foregroundStyle(BS.ink)
                                if let note = day.note { AvailabilityNote(text: note) }
                            }
                        }
                    }
                }
            } foot: {
                Spacer(minLength: 0)
                Button("Cerrar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
            }
        }
    }

    private func serviceRow(_ answer: AvailabilityAnswer, _ service: AvailabilityOverview.Service, note: String?) -> some View {
        let mark = answer.state(token, on: service)
        let seats = service.seats(of: token).map(\.label).joined(separator: ", ")
        let words: String = switch mark {
        case .conflict: "\(mark.words) · \(seats)"
        case .assigned: "\(mark.words) · \(seats)"
        case .away, .none: mark.words
        }
        let hasProposal = mark == .conflict && answer.open.contains { $0.key.roleId == service.roleId && $0.key.person == token }
        return HStack(alignment: .top, spacing: 10) {
            AvailabilityMarkView(mark: mark)
            MiniLeaf(date: service.date, tone: service.tone)
            VStack(alignment: .leading, spacing: 3) {
                Text(service.service).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                Text(words).font(.bsBody(14)).foregroundStyle(mark == .conflict ? BS.negative : (mark == .none ? BS.inkDim : BS.inkMuted))
                if let note, mark == .conflict || mark == .away { AvailabilityNote(text: note) }
            }
            Spacer(minLength: 4)
            if hasProposal {
                Button("Ver propuesta") {
                    controller.sheet = nil
                    controller.lens = .conflicts
                }
                .buttonStyle(RulesQuietStyle())
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: «Abrir el servicio»

/// The team editor (A-W4) for one service, with its own state for this opening.
private struct AvailabilityTeamEditor: View {
    let date: String
    let onSaved: () async -> Void
    @State private var state: TeamEditState

    init(roleId: String, date: String, onSaved: @escaping () async -> Void) {
        self.date = date
        self.onSaved = onSaved
        _state = State(initialValue: TeamEditState(roleId: roleId, month: String(date.prefix(7))))
    }

    var body: some View {
        let _ = Fluidez.hit("AvailabilityTeamEditor")
        TeamEditSheet(state: $state, context: TeamEditContext(date: date), onSaved: onSaved)
    }
}

// MARK: «···»

private struct AvailabilityMoreSheet: View {
    @Bindable var controller: AvailabilityController

    var body: some View {
        let _ = Fluidez.hit("AvailabilityMoreSheet")
        AvailabilitySheetFrame(eyebrow: nil, title: AvailabilityCopy.title) {
            MonthActionRow(icon: "arrow.clockwise", title: AvailabilityCopy.sweepTitle, detail: AvailabilityCopy.sweepHint, enabled: controller.canSweep) {
                controller.sheet = nil
                Task { await controller.sweep() }
            }
            MonthActionRow(icon: "questionmark.circle", title: "Qué significa cada marca", detail: nil) {
                controller.sheet = .legend
            }
            MonthActionRow(icon: "arrow.down.circle", title: "Volver a cargar", detail: nil) {
                controller.sheet = nil
                Task { await controller.load() }
            }
        } foot: {
            Spacer(minLength: 0)
            Button("Cerrar") { controller.sheet = nil }.buttonStyle(TeamCapsuleStyle())
        }
    }
}
