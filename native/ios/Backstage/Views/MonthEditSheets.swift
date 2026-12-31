import SwiftUI

// «Editar mes»'s second level (ADR-0091 A-M3): one service's page, and every sheet the month opens.
// The seat sheets are «Editar equipo»'s where they fit (the candidate picker, the board); the rest
// are new and follow the same look: a tracked eyebrow, a display title, cards, one house button.

// MARK: Small pieces

/// A 40 pt date leaf for lists and the date strip.
struct MiniLeaf: View {
    let date: String
    let tone: ServiceTone
    var selected = false

    var body: some View {
        let _ = Fluidez.hit("MiniLeaf")
        let leaf = ServiceDay.leaf(date)
        VStack(spacing: 0) {
            Text(leaf.weekday.uppercased())
                .font(.bsLabel(9))
                .tracking(9 * 0.12)
                .foregroundStyle(selected ? BS.base : tone.color)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 2)
                .background(selected ? tone.color : tone.wash)
            Text(leaf.day)
                .font(.bsDisplay(20))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .padding(.vertical, 4)
        }
        .frame(width: 42)
        .background(BS.base.opacity(0.6))
        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(selected ? tone.color : BS.ink.opacity(0.10), lineWidth: selected ? 2 : 1))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ServiceDay.longLabel(date))
    }
}

/// A sheet's top: the tracked eyebrow and the display title.
struct MonthSheetHeading: View {
    let eyebrow: String?
    let title: String

    var body: some View {
        let _ = Fluidez.hit("MonthSheetHeading")
        VStack(alignment: .leading, spacing: 4) {
            if let eyebrow { TeamEyebrow(text: eyebrow) }
            Text(title.uppercased())
                .font(.bsDisplay(26))
                .foregroundStyle(BS.ink)
                .lineLimit(2)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// A row of an action list: glyph, title, one line under it, chevron.
struct MonthActionRow: View {
    let icon: String
    let title: String
    let detail: String?
    var tone: Color = BS.accent
    var enabled = true
    let action: () -> Void

    var body: some View {
        let _ = Fluidez.hit("MonthActionRow")
        Button(action: action) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 17))
                    .foregroundStyle(tone)
                    .frame(width: 36, height: 36)
                    .background(RoundedRectangle(cornerRadius: 11, style: .continuous).fill(tone.opacity(0.12)))
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.bsBody(16, .semibold)).foregroundStyle(tone == BS.negative ? BS.negative : BS.ink)
                    if let detail {
                        Text(detail).font(.bsBody(13)).foregroundStyle(BS.inkDim).fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(minHeight: 60)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .disabled(!enabled)
    }
}

/// «Mantén para …»: a button that fires after a 1 s hold, filling as it goes (UX §8). A hold is only for a finger: with
/// VoiceOver, Switch Control or a keyboard it is «Borrar 4 servicios», and that asks before it deletes. The sheet that
/// deletes says how it ended; the hold itself only warns.
struct HoldButton: View {
    let title: String
    /// The same without the holding: what it does.
    let plain: String
    let action: () -> Void
    @State private var progress: CGFloat = 0
    @State private var held = 0
    @State private var asking = false

    var body: some View {
        let _ = Fluidez.hit("HoldButton")
        Text(title)
            .font(.bsBody(17, .semibold))
            .foregroundStyle(BS.negative)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(BS.negative.opacity(0.10))
                        Capsule().fill(BS.negative.opacity(0.28)).frame(width: geo.size.width * progress)
                    }
                }
            )
            .overlay(Capsule().strokeBorder(BS.negative.opacity(0.45), lineWidth: 1))
            .contentShape(Capsule())
            .onLongPressGesture(minimumDuration: Motion.hold, maximumDistance: 30) {
                held += 1
                progress = 0
                action()
            } onPressingChanged: { pressing in
                withAnimation(pressing ? .linear(duration: Motion.hold) : Motion.fade) { progress = pressing ? 1 : 0 }
            }
            .haptic(.warn, trigger: held)
            .focusable(interactions: .activate)
            .onKeyPress(keys: [.return, .space]) { _ in
                asking = true
                return .handled
            }
            .accessibilityElement(children: .ignore)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(plain)
            .accessibilityHint("Pide confirmar")
            .accessibilityAction { asking = true }
            .confirmationDialog("¿\(plain)?", isPresented: $asking, titleVisibility: .visible) {
                Button(plain, role: .destructive, action: action)
                Button("Cancelar", role: .cancel) {}
            } message: {
                Text("No se puede deshacer.")
            }
    }
}

// MARK: The sheets

struct MonthSheetView: View {
    @Bindable var controller: MonthEditController
    let sheet: MonthSheet
    let photos: [String: String]

    var body: some View {
        let _ = Fluidez.hit("MonthSheetView")
        switch sheet {
        case .candidates(let open, let number):
            TeamCandidateSheet(
                seat: TeamEditSheet.SeatSheet(
                    row: open.row, label: open.label, number: number, seated: open.seated,
                    replacing: open.replacing?.team, candidates: controller.candidates
                ),
                dayLine: open.dayLine
            ) { controller.pick($0, for: open) }
            .presentationDetents([.medium, .large])
            .presentationDragIndicator(.visible)
        case .person(let open):
            MonthPersonSheet(controller: controller, open: open, photos: photos)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .targets(let open, _):
            MonthTargetsSheet(controller: controller, open: open)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        case .question(let q):
            MonthAskSheet(title: q.title, lead: q.lead, rules: q.rules, yes: q.yes, no: q.no) { controller.answerQuestion(q, yes: $0) }
        case .ask:
            askSheet
        case .header(let id):
            MonthHeaderSheet(controller: controller, serviceId: id)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        case .confirmSave:
            MonthConfirmSheet(controller: controller)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .interactiveDismissDisabled(controller.state.saving)
        case .actions:
            MonthActionsSheet(controller: controller)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .create:
            MonthCreateSheet(controller: controller)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        case .swap(let first):
            MonthSwapSheet(controller: controller, first: first, photos: photos)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        case .deletes:
            MonthDeletesSheet(controller: controller)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        case .fairness:
            MonthFairnessSheet(controller: controller, photos: photos)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        case .newRow:
            MonthNewRowSheet(controller: controller)
                .presentationDetents([.medium])
                .presentationDragIndicator(.visible)
        case .fill:
            MonthFillSheet(controller: controller)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .copy(let open):
            MonthCopySheet(controller: controller, open: open)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .rules:
            MonthRulesSheet(controller: controller)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .personMonth(let token):
            MonthPersonMonthSheet(controller: controller, token: token, photos: photos)
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
        case .moveMonth(let id, let date):
            MonthMoveSheet(controller: controller, serviceId: id, date: date)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
        }
    }

    @ViewBuilder
    private var askSheet: some View {
        switch controller.state.ask {
        case .force(let sentence, let rules, let kind):
            let all = [sentence] + rules.filter { $0 != sentence }
            switch kind {
            case .assign:
                MonthAskSheet(title: MonthEditCopy.forceTitle, lead: "Este cambio rompe una regla del planeador.", rules: all, yes: "Asignar de todos modos", no: "No asignar") { controller.answerAsk($0) }
            case .move:
                MonthAskSheet(title: MonthEditCopy.moveForceTitle, lead: "Este movimiento rompe una regla del planeador.", rules: all, yes: "Mover de todos modos", no: "No mover") { controller.answerAsk($0) }
            case .replace:
                MonthAskSheet(title: MonthEditCopy.replaceForceTitle, lead: "Este reemplazo rompe una regla del planeador.", rules: all, yes: "Reemplazar de todos modos", no: "No reemplazar") { controller.answerAsk($0) }
            }
        case .confirm(_, let label, let findings):
            MonthAskSheet(
                title: MonthEditCopy.moveForceTitle,
                lead: "Con la fecha nueva, \(label) rompe reglas con quien ya sirve ahí. Nadie recibe aviso del cambio de fecha.",
                rules: findings.map { [$0.where, $0.sentence].compactMap { $0 }.joined(separator: ": ") },
                yes: "Mover de todos modos",
                no: "No mover"
            ) { controller.answerAsk($0) }
        case nil:
            Color.clear.onAppear { controller.close() }
        }
    }
}

/// «… de todos modos»: a rule question. Nothing is saved either way; only its two buttons close it.
struct MonthAskSheet: View {
    let title: String
    let lead: String
    let rules: [String]
    let yes: String
    let no: String
    let answer: (Bool) -> Void

    var body: some View {
        let _ = Fluidez.hit("MonthAskSheet")
        ScrollView {
            VStack(spacing: 16) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.system(size: 24, weight: .semibold))
                    .foregroundStyle(BS.warning)
                    .frame(width: 56, height: 56)
                    .background(Circle().fill(BS.warning.opacity(0.14)))
                    .accessibilityHidden(true)
                Text(title.uppercased())
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .multilineTextAlignment(.center)
                Text(lead)
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(rules.enumerated()), id: \.offset) { _, rule in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Image(systemName: "exclamationmark.triangle").font(.system(size: 14, weight: .semibold))
                            Text(rule).font(.bsBody(16, .semibold)).fixedSize(horizontal: false, vertical: true)
                        }
                        .foregroundStyle(BS.warning)
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.12)))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.warning.opacity(0.3), lineWidth: 1))
                Text("Nada se guarda todavía: después aún falta «Guardar».")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .multilineTextAlignment(.center)
                Button(no) { answer(false) }
                    .buttonStyle(BrandButtonStyle())
                Button { answer(true) } label: {
                    Text(yes)
                        .font(.bsBody(17, .semibold))
                        .foregroundStyle(BS.warning)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .overlay(Capsule().strokeBorder(BS.warning.opacity(0.6), lineWidth: 1))
                        .contentShape(Capsule())
                }
                .buttonStyle(CardPressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 28)
            .padding(.bottom, 16)
        }
        .background(BS.card.ignoresSafeArea())
        .presentationDetents([.height(580), .large])
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled()
    }
}

// MARK: One service (UX §4)

struct MonthServicePage: View {
    @Bindable var controller: MonthEditController
    let serviceId: String
    let photos: [String: String]

    private var state: MonthEditState { controller.state }

    var body: some View {
        let _ = Fluidez.hit("MonthServicePage")
        let service = state.shown?.board.service(serviceId)
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MonthResultBanner(controller: controller)
                if let service {
                    heading(service)
                    dateStrip(service)
                    board(service)
                    notes(service)
                } else if state.board != nil {
                    Text("Este servicio ya no está en este mes.")
                        .font(.bsBody(16)).foregroundStyle(BS.inkMuted)
                        .frame(maxWidth: .infinity).padding(32)
                } else {
                    ProgressView().frame(maxWidth: .infinity).padding(32)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 12)
            .padding(.bottom, 32)
        }
        .background(BS.base.ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if state.board != nil, !(state.steps.isEmpty && state.pending == nil && !state.saving && !state.checking) {
                MonthEditBar(controller: controller).liftsToast()
            }
        }
        .navigationTitle(service?.label.capitalizedFirst ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if let service, service.editable, !service.past(today: controller.today) {
                    Menu {
                        Button("Editar fecha y datos") { controller.present(.header(service.service)) }
                        Button("Intercambiar con otro servicio…") { controller.present(.swap(service.service)) }
                            .disabled(!state.canWriteNow)
                    } label: {
                        Image(systemName: "ellipsis")
                            .font(.system(size: 16, weight: .semibold))
                            .frame(width: 36, height: 36)
                            .background(Circle().fill(BS.raised))
                            .reach(4)
                    }
                    .accessibilityLabel("Acciones del servicio")
                }
            }
        }
        .sheet(item: controller.sheetBinding(forServicePage: true), onDismiss: controller.closedSheet) { sheet in
            MonthSheetView(controller: controller, sheet: sheet, photos: photos)
        }
    }

    private func heading(_ service: MonthBoard.Service) -> some View {
        HStack(alignment: .center, spacing: 14) {
            DateLeaf(date: service.date, tone: service.tone)
                .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
            VStack(alignment: .leading, spacing: 4) {
                Text(title(service).uppercased())
                    .font(.bsDisplay(28))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                Text(facts(service))
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                HStack(spacing: 6) {
                    Text(service.published ? "Publicado" : "Borrador")
                        .font(.bsBody(12, .semibold))
                        .foregroundStyle(service.published ? BS.positive : BS.inkDim)
                        .padding(.horizontal, 8).padding(.vertical, 2)
                        .background(Capsule().fill((service.published ? BS.positive : BS.inkDim).opacity(0.12)))
                    if service.moved {
                        Text("Antes: \(ServiceDay.longLabel(service.storedDate))")
                            .font(.bsBody(12, .semibold))
                            .foregroundStyle(BS.accent)
                    }
                }
            }
            Spacer(minLength: 0)
        }
    }

    private func title(_ service: MonthBoard.Service) -> String {
        if let name = service.name, !name.isEmpty { return name }
        switch service.kind {
        case .sunday: return "Domingo"
        case .saturday: return "Sábado"
        case .special: return "Especial"
        }
    }

    private func facts(_ service: MonthBoard.Service) -> String {
        var parts: [String] = []
        if let time = service.time { parts.append(time) }
        parts.append("\(service.people) \(service.people == 1 ? "persona" : "personas")")
        parts.append(service.countsForFairness ? "Cuenta para equidad" : "No cuenta para equidad")
        return parts.joined(separator: " · ")
    }

    /// One mini leaf per service of the month; the open one filled, a dot on those with changes.
    private func dateStrip(_ service: MonthBoard.Service) -> some View {
        let services = state.shown?.board.services ?? []
        let changed = state.changedServices
        return ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(services) { other in
                        Button {
                            controller.openService = MonthServiceOpen(id: other.service)
                        } label: {
                            VStack(spacing: 4) {
                                MiniLeaf(date: other.date, tone: other.tone, selected: other.service == service.service)
                                Circle().fill(changed[other.service] != nil ? BS.positive : .clear).frame(width: 6, height: 6)
                            }
                        }
                        .buttonStyle(PressStyle())
                        .id(other.service)
                        .opacity(other.past(today: controller.today) ? 0.5 : 1)
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollClipDisabled()
            .onAppear { proxy.scrollTo(service.service, anchor: .center) }
        }
    }

    private func board(_ service: MonthBoard.Service) -> some View {
        let revising = Set((state.shown?.revising ?? []).filter { $0.service == service.service }.map(\.row))
        let entering = Set(state.entering.filter { $0.service == service.service }.map { TeamSeatRef(row: $0.row, member: $0.member) })
        let past = service.past(today: controller.today)
        let editable = service.editable && !past
        let team = TeamCheckAnswer.Service(service: service.service, label: service.label, date: service.date, editable: editable, seats: service.seats.map(\.team))
        return TeamEditBoardView(
            shown: TeamEditState.Shown(service: team, revising: revising),
            entering: entering,
            notice: state.notice,
            checking: state.checking,
            readOnlyLine: past ? MonthEditCopy.pastService : TeamEditCopy.readOnly,
            footer: nil,
            photos: photos,
            enabled: state.canEdit && editable,
            add: { seat in
                controller.openSeat(MonthSeatOpen(
                    service: service.service, row: seat.row, label: seat.label, dayLine: service.label.capitalizedFirst,
                    seated: Set(seat.members.map(\.token))
                ))
            },
            open: { seat, member in
                guard let monthSeat = service.seats.first(where: { $0.row == seat.row }),
                      let monthMember = monthSeat.members.first(where: { $0.token == member.token }) else { return }
                controller.present(.person(MonthPersonOpen(service: service, seat: monthSeat, member: monthMember)))
            }
        )
        .allowsHitTesting(state.canEdit || !editable)
    }

    /// What the board does not draw: a Tipo that does not fit, an undeclared instrument, a rule.
    @ViewBuilder
    private func notes(_ service: MonthBoard.Service) -> some View {
        let people = service.seats.flatMap { seat in seat.members.compactMap { member -> String? in
            guard !member.unavailable, let note = MonthPersonNote.of(member, entering: false, label: seat.label) else { return nil }
            return "\(member.name) (\(seat.label)): \(note.text.lowercased())"
        } }
        let findings = (state.answer?.seatFindings ?? []).filter { $0.service == service.service }
        if !people.isEmpty || !findings.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                SheetTitle(text: "Notas", hairline: true)
                ForEach(Array(people.enumerated()), id: \.offset) { _, line in
                    Text("⚠ " + line).font(.bsBody(14)).foregroundStyle(BS.warning)
                }
                ForEach(Array(findings.enumerated()), id: \.offset) { _, finding in
                    let names = finding.members.compactMap { token in service.seats.flatMap(\.members).first { $0.token == token }?.name }
                    Text((finding.waived ? "Regla anulada — " : "⚠ ") + (names.isEmpty ? "" : MonthEditCopy.joined(names) + ": ") + finding.sentence)
                        .font(.bsBody(14))
                        .foregroundStyle(finding.waived ? BS.inkDim : BS.warning)
                }
            }
        }
    }
}

// MARK: One person

struct MonthPersonSheet: View {
    @Bindable var controller: MonthEditController
    let open: MonthPersonOpen
    let photos: [String: String]

    var body: some View {
        let _ = Fluidez.hit("MonthPersonSheet")
        let section = TeamSection.of(row: open.seat.row)
        let member = open.member
        let entering = controller.state.entering.contains(MonthSeatRef(service: open.service.service, row: open.seat.row, member: member.token))
        let partners = open.service.seats.filter { $0.row != open.seat.row }.flatMap { seat in
            seat.members.filter { $0.token != member.token }.map { (seat, $0) }
        }
        let count = controller.state.answer?.participation?.people.first { $0.token == member.token }?.total
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 14) {
                    TeamFace(name: member.name, photo: member.photo ?? (entering ? nil : photos[member.name]), size: 56, badge: section.badge(open.seat.label), entering: entering, unavailable: member.unavailable)
                    VStack(alignment: .leading, spacing: 2) {
                        TeamEyebrow(text: "\(open.seat.label) · \(open.service.label)")
                        Text(member.name.uppercased())
                            .font(.bsDisplay(26))
                            .foregroundStyle(BS.ink)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                    Spacer(minLength: 8)
                }
                if member.unavailable {
                    TeamStrip(text: "Marcó que no está disponible ese día.", tone: BS.warning)
                }
                if let note = MonthPersonNote.of(member, entering: false, label: open.seat.label), !member.unavailable {
                    TeamStrip(text: note.text, tone: note.tone)
                }
                MonthActionRow(icon: "person.crop.circle.badge.plus", title: "Cambiar por otra persona", detail: "Sale \(member.name) y eliges quién entra a \(open.seat.label)") {
                    controller.change(open)
                }
                if !partners.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        HStack(spacing: 8) {
                            Image(systemName: "arrow.left.arrow.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(BS.sheetTitle)
                            TeamEyebrow(text: "Intercambiar lugar con · este servicio")
                        }
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(alignment: .top, spacing: 8) {
                                ForEach(Array(partners.enumerated()), id: \.offset) { _, pair in
                                    let other = TeamSection.of(row: pair.0.row)
                                    Button {
                                        controller.exchange(
                                            MonthSeatRef(service: open.service.service, row: open.seat.row, member: member.token),
                                            MonthSeatRef(service: open.service.service, row: pair.0.row, member: pair.1.token)
                                        )
                                    } label: {
                                        VStack(spacing: 4) {
                                            FaceView(name: pair.1.name, photo: pair.1.photo ?? photos[pair.1.name], size: 48, badge: other.badge(pair.0.label))
                                            Text(pair.1.name).font(.bsBody(13, .semibold)).foregroundStyle(BS.ink).lineLimit(1)
                                            Text(pair.0.label).font(.bsBody(11)).foregroundStyle(BS.inkDim).lineLimit(1)
                                        }
                                        .frame(width: 68)
                                        .contentShape(Rectangle())
                                    }
                                    .buttonStyle(CardPressStyle())
                                    .accessibilityLabel("Intercambiar con \(pair.1.name), \(pair.0.label)")
                                }
                            }
                            .padding(.vertical, 2)
                        }
                    }
                }
                MonthActionRow(icon: "arrow.right.circle", title: "Llevar a otro servicio", detail: "A un lugar libre, o intercambiar con quien esté ahí") {
                    controller.openTargets(open)
                }
                MonthActionRow(
                    icon: "scope",
                    title: "Ver a \(member.name) en el mes",
                    detail: count.map { "\($0) \($0 == 1 ? "vez" : "veces") en \(controller.monthLabel(controller.month).lowercased())" }
                ) {
                    controller.close { controller.present(.personMonth(member.token)) }
                }
                Button {
                    controller.remove(open)
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: "person.badge.minus").font(.system(size: 16, weight: .semibold))
                        Text("Quitar de \(open.seat.label)").font(.bsBody(16, .semibold))
                    }
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity, minHeight: 50)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.negative.opacity(0.10)))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.negative.opacity(0.35), lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(CardPressStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 16)
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: «¿A dónde va?» (UX §5)

struct MonthTargetsSheet: View {
    @Bindable var controller: MonthEditController
    let open: MonthPersonOpen

    var body: some View {
        let _ = Fluidez.hit("MonthTargetsSheet")
        let member = open.member
        VStack(spacing: 0) {
            MonthSheetHeading(eyebrow: "\(open.seat.label) · \(open.service.label)", title: "¿A dónde va \(member.name)?")
                .padding(.horizontal, 16)
                .padding(.top, 24)
                .padding(.bottom, 12)
            if let targets = controller.targets {
                let list = targets.filter { !($0.service == open.service.service && $0.row == open.seat.row) && !$0.occupants.contains(member.token) }
                if list.isEmpty {
                    QuietState("No hay otro servicio con ese lugar este mes.", .icon("calendar"))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ScrollView {
                        VStack(spacing: 10) {
                            ForEach(list) { target in row(target) }
                            Text("La revisión final la hace el servidor al tocar; nada se guarda hasta «Guardar».")
                                .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                                .padding(.top, 4)
                        }
                        .padding(.horizontal, 16)
                        .padding(.bottom, 24)
                    }
                }
            } else {
                VStack(spacing: 10) {
                    ForEach(0..<4, id: \.self) { _ in SkeletonBlock(height: 72, radius: 14) }
                }
                .padding(.horizontal, 16)
                Spacer()
            }
        }
        .background(BS.base.ignoresSafeArea())
    }

    private func row(_ target: MonthCheckAnswer.Target) -> some View {
        let service = controller.state.board?.service(target.service)
        let seat = service?.seats.first { $0.row == target.row }
        let occupants = target.occupants.compactMap { token in seat?.members.first { $0.token == token } }
        let free = (seat?.missing ?? 0) > 0 || occupants.isEmpty
        let name = open.member.name
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                if let service { MiniLeaf(date: service.date, tone: service.tone) }
                VStack(alignment: .leading, spacing: 2) {
                    Text((service?.label ?? "").capitalizedFirst).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    Text(occupants.isEmpty ? "Libre" : "Ahí: " + MonthEditCopy.joined(occupants.map(\.name)))
                        .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
                Spacer()
            }
            if let blocked = target.blocked {
                Text(blocked).font(.bsBody(13)).foregroundStyle(BS.inkDim)
            } else {
                if !target.available {
                    Text("\(name) marcó «No disponible» ese día").font(.bsBody(13)).foregroundStyle(BS.warning)
                }
                if target.undeclared {
                    Text("\(name) no declara \(seat?.label ?? "ese lugar")").font(.bsBody(13)).foregroundStyle(BS.warning)
                }
                if let rule = target.rule {
                    Text("Te pregunta antes: \(rule)").font(.bsBody(13)).foregroundStyle(BS.warning)
                }
                HStack(spacing: 8) {
                    if free {
                        small("Mover aquí") { controller.move(open, to: target, with: nil, replace: false) }
                    }
                    ForEach(occupants, id: \.token) { occupant in
                        small("Intercambiar con \(occupant.name)") { controller.move(open, to: target, with: occupant.token, replace: false) }
                        small("Reemplazarlo") { controller.move(open, to: target, with: occupant.token, replace: true) }
                            .accessibilityLabel("Reemplazar a \(occupant.name)")
                    }
                }
            }
        }
        .padding(12)
        .opacity(target.blocked == nil ? 1 : 0.55)
        .cardSurface(tone: service?.tone)
    }

    private func small(_ title: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.bsBody(14, .semibold))
                .foregroundStyle(BS.accent)
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(Capsule().fill(BS.accent.opacity(0.10)))
                .overlay(Capsule().strokeBorder(BS.accent.opacity(0.35), lineWidth: 1))
        }
        .buttonStyle(PressStyle())
    }
}

// MARK: «Editar fecha y datos» (UX §4, D4b)

struct MonthHeaderSheet: View {
    @Bindable var controller: MonthEditController
    let serviceId: String
    @State private var date = ""
    @State private var name = ""
    @State private var time = ""
    @State private var counts = true
    @State private var loaded = false
    /// What the sheet opened on (the board as the draft replays it): only a field the admin changes
    /// here goes into the step; the rest of the service's header step is kept.
    @State private var shownName = ""
    @State private var shownTime = ""
    @State private var shownCounts = true

    var body: some View {
        let _ = Fluidez.hit("MonthHeaderSheet")
        let state = controller.state
        if let service = state.board?.service(serviceId) {
            let blocker = state.dateBlocker(service: serviceId, label: service.label)
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    MonthSheetHeading(eyebrow: service.label, title: "Fecha y datos")
                    VStack(alignment: .leading, spacing: 8) {
                        SheetTitle(text: "Fecha", hairline: true)
                        if service.dateLocked {
                            TeamStrip(text: "Algo depende de esta fecha (otro documento la nombra): no se puede cambiar desde aquí.", tone: BS.warning)
                        } else if let blocker {
                            TeamStrip(text: blocker, tone: BS.warning)
                        }
                        // With unsaved seat steps on this service, its date (new, changed or back to
                        // stored) stays as the draft has it: those steps were judged at that date (D6).
                        dates(service, enabled: !service.dateLocked && blocker == nil)
                        if date != service.storedDate {
                            Text(dateLine(service))
                                .font(.bsBody(14)).foregroundStyle(BS.accent)
                            if service.published {
                                Text("Su equipo no recibe aviso del cambio de fecha.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                            }
                        }
                    }
                    if service.kind == .special {
                        VStack(alignment: .leading, spacing: 8) {
                            SheetTitle(text: "Nombre y hora", hairline: true)
                            TextField("Nombre", text: $name)
                                .font(.bsBody(16))
                                .padding(12)
                                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
                            TextField("Hora (HH:mm)", text: $time)
                                .font(.bsBody(16))
                                .keyboardType(.numbersAndPunctuation)
                                .padding(12)
                                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
                            if service.type == "special_role", service.label.lowercased().contains("noche de alabanza") {
                                Text("Es una Noche de alabanza: eso se decide al crearlo y no cambia.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Toggle(isOn: $counts) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Cuenta para equidad").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                                Text("Entra al saldo de quien sirva ese día").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                            }
                        }
                        .toggleStyle(BrandToggleStyle())
                    }
                    Button("Listo") { done(service) }
                        .buttonStyle(BrandButtonStyle())
                        .disabled(!valid(service))
                    Text("Entra a tus cambios; se guarda con «Guardar».")
                        .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                        .frame(maxWidth: .infinity)
                }
                .padding(.horizontal, 16)
                .padding(.top, 24)
                .padding(.bottom, 24)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .onAppear { load(service) }
        } else {
            Color.clear.onAppear { controller.close() }
        }
    }

    private func load(_ service: MonthBoard.Service) {
        guard !loaded else { return }
        loaded = true
        date = service.date
        name = service.name ?? ""
        time = service.time ?? ""
        counts = service.countsForFairness
        shownName = name
        shownTime = time
        shownCounts = counts
    }

    private func dateLine(_ service: MonthBoard.Service) -> String {
        "La fecha cambia del \(ServiceDay.longLabel(service.storedDate)) al \(ServiceDay.longLabel(date))."
    }

    /// The days this service may move to (D4b): today to the end of +3; a weekend service only to
    /// its own weekday, a special to any day. Taken days of this month are left out.
    private func choices(_ service: MonthBoard.Service) -> [String] {
        let months = controller.months
        let taken = Set((controller.state.board?.services ?? []).filter { $0.service != service.service && $0.kind == service.kind && service.kind != .special }.map(\.date))
        return months.flatMap(MonthCalendar.days).filter { day in
            guard day >= controller.today, !taken.contains(day) else { return false }
            switch service.kind {
            case .sunday: return MonthCalendar.weekday(day) == 0
            case .saturday: return MonthCalendar.weekday(day) == 6
            case .special: return true
            }
        }
    }

    private func dates(_ service: MonthBoard.Service, enabled: Bool) -> some View {
        let days = choices(service)
        let all = days.contains(service.storedDate) ? days : [service.storedDate] + days
        return ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(all, id: \.self) { day in
                        Button {
                            date = day
                        } label: {
                            VStack(spacing: 2) {
                                MiniLeaf(date: day, tone: service.tone, selected: day == date)
                                Text(String(day.prefix(7)) == controller.month ? " " : MonthCalendar.label(String(day.prefix(7)), current: String(controller.today.prefix(7))).prefix(3).lowercased())
                                    .font(.bsBody(10)).foregroundStyle(BS.inkDim)
                            }
                        }
                        .buttonStyle(PressStyle())
                        .id(day)
                    }
                }
                .padding(.vertical, 2)
            }
            .scrollClipDisabled()
            .disabled(!enabled)
            .onAppear { proxy.scrollTo(date.isEmpty ? service.date : date, anchor: .center) }
        }
    }

    private func valid(_ service: MonthBoard.Service) -> Bool {
        if service.kind == .special {
            if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return false }
            if !time.isEmpty, time.range(of: #"^([01]\d|2[0-3]):[0-5]\d$"#, options: .regularExpression) == nil { return false }
        }
        return true
    }

    private func done(_ service: MonthBoard.Service) {
        // A date in another month leaves the draft: its own check and save (D4l), only with no steps.
        if date.prefix(7) != controller.month.prefix(7) {
            guard controller.state.canWriteNow else {
                controller.info = MonthEditCopy.finishFirst(controller.state.steps.count, before: "moverlo a otro mes")
                controller.close()
                return
            }
            controller.present(.moveMonth(service.service, date: date))
            return
        }
        // The service's header step so far is the base; this sheet changes only what the admin touched.
        let kept = controller.state.header(of: service.service)
        var header = kept ?? MonthHeader(service: service.service)
        let draftDate = kept?.date ?? service.storedDate
        if date != draftDate, let blocker = controller.state.dateBlocker(service: service.service, label: service.label) {
            controller.info = blocker
            controller.close()
            return
        }
        header.date = date != service.storedDate ? date : nil
        // A re-shown move keeps the findings the admin already confirmed for it; another date asks again.
        if header.date == nil || header.date != kept?.date { header.confirms = [] }
        if service.kind == .special {
            let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed != shownName { header.name = trimmed }
            if time != shownTime { header.time = time }
        }
        if counts != shownCounts { header.countsForFairness = counts }
        controller.setHeader(header)
    }
}

// MARK: The confirmation (UX §7, D8)

struct MonthConfirmSheet: View {
    @Bindable var controller: MonthEditController

    var body: some View {
        let _ = Fluidez.hit("MonthConfirmSheet")
        let state = controller.state
        let groups = state.confirmationGroups
        let lines = groups.reduce(0) { $0 + $1.lines.count }
        let warnings = (state.answer?.warnings ?? []).map(\.sentence)
        let notified = state.notified
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MonthSheetHeading(
                    eyebrow: "\(lines) \(lines == 1 ? "cambio" : "cambios") · \(groups.count) \(groups.count == 1 ? "servicio" : "servicios")",
                    title: "Guardar \(controller.monthLabel(controller.month))"
                )
                ForEach(groups, id: \.id) { group in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            Circle().fill(group.service?.tone.color ?? BS.inkDim).frame(width: 8, height: 8)
                            Text((group.service?.label ?? "").uppercased()).font(.bsLabel(12)).tracking(12 * 0.16).foregroundStyle(BS.ink)
                            if let service = group.service {
                                Text(service.published ? "Publicado" : "Borrador")
                                    .font(.bsBody(11, .semibold))
                                    .foregroundStyle(service.published ? BS.positive : BS.inkDim)
                            }
                        }
                        ForEach(Array(group.lines.enumerated()), id: \.offset) { _, line in
                            Text(TeamEditBar.trim(line, label: group.service?.label ?? ""))
                                .font(.bsBody(15))
                                .foregroundStyle(BS.inkMuted)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .padding(12)
                    .cardSurface(tone: group.service?.tone)
                }
                if !warnings.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        SheetTitle(text: "Avisos", hairline: true, count: warnings.count)
                        ForEach(Array(warnings.enumerated()), id: \.offset) { _, w in
                            Text(w).font(.bsBody(14)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                VStack(alignment: .leading, spacing: 6) {
                    SheetTitle(text: "Quién recibe aviso", hairline: true)
                    if notified.isEmpty {
                        Text("Son borradores: nadie recibe aviso.").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    }
                    ForEach(Array(notified.enumerated()), id: \.offset) { _, entry in
                        VStack(alignment: .leading, spacing: 2) {
                            if !entry.names.isEmpty {
                                Text("\(entry.label.capitalizedFirst) está publicado: \(MonthEditCopy.joined(entry.names)) \(entry.names.count == 1 ? "recibe" : "reciben") el aviso del cambio.")
                                    .font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                            }
                            if entry.moved {
                                Text("\(entry.label.capitalizedFirst): su equipo no recibe aviso del cambio de fecha.")
                                    .font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                            }
                        }
                    }
                }
                if state.saving {
                    HStack(spacing: 10) {
                        ProgressView()
                        Text("Guardando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    }
                    .frame(maxWidth: .infinity)
                } else {
                    Button("Guardar \(groups.count) \(groups.count == 1 ? "servicio" : "servicios")") { Task { await controller.save() } }
                        .buttonStyle(BrandButtonStyle())
                        .disabled(!state.canSave)
                    Button("Seguir editando") { controller.close() }
                        .buttonStyle(WordButtonStyle(tone: BS.accent))
                        .font(.bsBody(15, .semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                Text("Se guarda todo junto y se revisa otra vez al guardar; si algo cambió mientras tanto, te decimos qué.")
                    .font(.bsBody(12)).foregroundStyle(BS.inkDim)
                    .multilineTextAlignment(.center)
                    .frame(maxWidth: .infinity)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: «Acciones del mes» (UX §8)

struct MonthActionsSheet: View {
    @Bindable var controller: MonthEditController

    var body: some View {
        let _ = Fluidez.hit("MonthActionsSheet")
        let state = controller.state
        let now = state.canWriteNow
        let wait: (String) -> String? = { action in now ? nil : MonthEditCopy.finishFirst(state.steps.count, before: action) }
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: "Acciones del mes")
                    .padding(.bottom, 6)
                MonthActionRow(icon: "plus.circle", title: "Nuevo servicio", detail: wait("crear un servicio") ?? "Domingo, sábado o especial, vacío y como borrador", enabled: now) {
                    controller.present(.create)
                }
                MonthActionRow(icon: "arrow.left.arrow.right", title: "Intercambiar", detail: wait("intercambiar") ?? "El equipo completo o una sección entre dos servicios", enabled: now) {
                    controller.present(.swap(nil))
                }
                MonthActionRow(icon: "wand.and.stars", title: "Llenar especiales…", detail: "Propone gente para los lugares vacíos de los especiales", enabled: state.canEdit) {
                    controller.present(.fill)
                }
                MonthActionRow(icon: "music.note.list", title: "Nuevo instrumento o rol FOH", detail: "Un lugar nuevo en todo el mes", enabled: state.canEdit) {
                    controller.present(.newRow)
                }
                MonthActionRow(icon: "scalemass", title: "Equidad · saldo acumulado", detail: "Y registrar la elegibilidad de \(controller.monthLabel(controller.month).lowercased())") {
                    controller.present(.fairness)
                }
                MonthActionRow(icon: "trash", title: "Limpiar mes…", detail: wait("limpiar el mes") ?? "Borra los servicios que aún no pasan", tone: BS.negative, enabled: now) {
                    controller.present(.deletes)
                }
                Text("«Nuevo servicio», «Intercambiar» y «Limpiar mes…» escriben al momento; todo lo demás entra a tus cambios y espera a «Guardar».")
                    .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    .padding(.top, 6)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: «Nuevo servicio» (D7)

struct MonthCreateSheet: View {
    @Bindable var controller: MonthEditController
    @State private var form = MonthCreateForm()
    @State private var sending = false
    /// The body of an attempt whose answer was lost: «Crear de nuevo» sends it again.
    @State private var unsettled: Data?
    @State private var line: String?

    var body: some View {
        let _ = Fluidez.hit("MonthCreateSheet")
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: "Nuevo servicio")
                HStack(spacing: 8) {
                    ForEach(MonthCreateType.allCases, id: \.self) { type in
                        typeChip(type)
                    }
                }
                if form.type == .special {
                    Toggle(isOn: $form.worshipNight) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Noche de alabanza").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                            Text("Se decide al crearlo y no cambia después").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                        }
                    }
                    .toggleStyle(BrandToggleStyle())
                    .disabled(unsettled != nil)
                }
                VStack(alignment: .leading, spacing: 8) {
                    SheetTitle(text: "Fecha", hairline: true)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(days, id: \.self) { day in
                                Button { form.date = day } label: {
                                    MiniLeaf(date: day, tone: tone, selected: form.date == day)
                                }
                                .buttonStyle(PressStyle())
                                .disabled(unsettled != nil)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                    .scrollClipDisabled()
                }
                if form.type == .special {
                    TextField("Nombre", text: $form.name)
                        .font(.bsBody(16))
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
                        .disabled(unsettled != nil)
                    TextField("Hora (HH:mm), opcional", text: $form.time)
                        .font(.bsBody(16))
                        .keyboardType(.numbersAndPunctuation)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
                        .disabled(unsettled != nil)
                }
                Toggle(isOn: $form.countsForFairness) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Cuenta para equidad").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                        Text("Entra al saldo de quien sirva ese día").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                }
                .toggleStyle(BrandToggleStyle())
                .disabled(unsettled != nil)
                TeamStrip(text: "Se crea vacío y como borrador: nadie recibe aviso hasta que lo publiques.", tone: BS.accent)
                if let line {
                    TeamStrip(text: line, tone: BS.warning)
                }
                if sending {
                    HStack(spacing: 10) { ProgressView(); Text("Creando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted) }
                        .frame(maxWidth: .infinity)
                } else if let unsettled {
                    Button("Crear de nuevo") { Task { await send(unsettled) } }
                        .buttonStyle(BrandButtonStyle())
                } else {
                    let problem = form.problem(today: controller.today) ?? (form.type == .special && !form.time.isEmpty && form.time.range(of: #"^([01]\d|2[0-3]):[0-5]\d$"#, options: .regularExpression) == nil ? "Escribe la hora como 18:30." : nil)
                    if let problem, !form.date.isEmpty {
                        Text(problem).font(.bsBody(13)).foregroundStyle(BS.warning)
                    }
                    Button("Crear servicio") {
                        guard let body = MonthEditBodies.create(form) else { return }
                        Task { await send(body) }
                    }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(problem != nil)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
        .scrollDismissesKeyboard(.interactively)
        .interactiveDismissDisabled(sending || unsettled != nil)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { if unsettled != nil { Button("Cerrar") { controller.close { Task { await controller.reopen() } } } } }
        }
    }

    private var tone: ServiceTone {
        switch form.type {
        case .sunday: .sunday
        case .saturday: .saturday
        case .special: .special
        }
    }

    private var days: [String] {
        MonthCalendar.days(controller.month).filter { day in
            guard day >= controller.today else { return false }
            switch form.type {
            case .sunday: return MonthCalendar.weekday(day) == 0
            case .saturday: return MonthCalendar.weekday(day) == 6
            case .special: return true
            }
        }
    }

    private func typeChip(_ type: MonthCreateType) -> some View {
        let on = form.type == type
        return Button {
            form.type = type
            form.countsForFairness = type.countsByDefault
            if !form.date.isEmpty, !days.contains(form.date) { form.date = "" }
        } label: {
            Text(type.title)
                .font(.bsBody(15, on ? .semibold : .regular))
                .padding(.horizontal, 14)
                .frame(minHeight: 38)
                .chosen(on, in: Capsule())
                .frame(minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(unsettled != nil)
    }

    private func send(_ body: Data) async {
        sending = true
        line = nil
        let outcome = await controller.model.monthCreate(body: body)
        sending = false
        switch outcome {
        case .created(let service, let already):
            unsettled = nil
            controller.close {
                Task { await controller.written(toast: already ? .info("Ese servicio ya estaba creado") : .good("Servicio creado"), open: service) }
            }
        case .unknown:
            unsettled = body
            line = MonthEditCopy.createUnknown
        case .refused(let code, let detail):
            unsettled = nil
            line = MonthEditCopy.createRefusal(code: code, detail: detail, typeTitle: form.type.title)
        case .invalid:
            unsettled = nil
            line = form.date < controller.model.todayIso ? MonthEditCopy.createPast : "No se pudo crear el servicio."
        case .forbidden:
            unsettled = nil
            line = MonthEditCopy.forbidden
        }
    }
}

// MARK: «Intercambiar» (D7)

struct MonthSwapSheet: View {
    @Bindable var controller: MonthEditController
    let first: String?
    let photos: [String: String]
    @State private var kind: MonthSwapKind = .team
    @State private var a: String?
    @State private var b: String?
    @State private var sending = false
    @State private var line: String?
    /// After a lost answer or a refusal: only «Volver a cargar» (never a resend, D7).
    @State private var settled = false

    var body: some View {
        let _ = Fluidez.hit("MonthSwapSheet")
        let services = (controller.state.board?.services ?? []).filter { $0.editable && !$0.past(today: controller.today) }
        let sa = a.flatMap { id in services.first { $0.service == id } }
        let sb = b.flatMap { id in services.first { $0.service == id } }
        let blocked = (sa != nil && sb != nil) ? kind.refusal(sa!.kind, sb!.kind) : nil
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: "Intercambiar")
                BrandSegments<MonthSwapKind>(segments: MonthSwapKind.allCases.map { .init(value: $0, label: $0.title) }, selection: $kind)
                    .disabled(settled)
                SheetTitle(text: "Dos servicios", hairline: true)
                ForEach(services) { service in
                    let chosen = service.service == a || service.service == b
                    Button { toggle(service.service) } label: {
                        HStack(spacing: 12) {
                            MiniLeaf(date: service.date, tone: service.tone, selected: chosen)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(service.label.capitalizedFirst).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                                Text(team(service).isEmpty ? "Nadie" : team(service).map(\.name).joined(separator: ", "))
                                    .font(.bsBody(13)).foregroundStyle(BS.inkDim).lineLimit(1)
                            }
                            Spacer()
                            Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                                .font(.system(size: 20)).foregroundStyle(chosen ? BS.accent : BS.inkDim)
                        }
                        .padding(10)
                        .cardSurface(tone: service.tone)
                    }
                    .buttonStyle(CardPressStyle())
                    .disabled(settled || (!chosen && a != nil && b != nil))
                }
                if let sa, let sb {
                    if let blocked {
                        TeamStrip(text: blocked, tone: BS.warning)
                    } else {
                        preview(sa, sb)
                    }
                }
                if let line {
                    TeamStrip(text: line, tone: BS.warning)
                }
                if sending {
                    HStack(spacing: 10) { ProgressView(); Text("Intercambiando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted) }
                        .frame(maxWidth: .infinity)
                } else if settled {
                    Button("Volver a cargar") { controller.close { Task { await controller.reopen() } } }
                        .buttonStyle(BrandButtonStyle())
                } else {
                    Button("Intercambiar") { Task { await send(sa, sb) } }
                        .buttonStyle(BrandButtonStyle())
                        .disabled(sa == nil || sb == nil || blocked != nil)
                    Text("Se escribe al momento. Las reglas se revisan después: el mes te muestra lo que rompa.")
                        .font(.bsBody(12)).foregroundStyle(BS.inkDim)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
        // After an answer that may have written, only «Volver a cargar» leaves (the board's revs are old).
        .interactiveDismissDisabled(sending || settled)
        .onAppear { if a == nil { a = first } }
    }

    private func toggle(_ id: String) {
        if a == id { a = nil } else if b == id { b = nil } else if a == nil { a = id } else if b == nil { b = id }
        line = nil
    }

    /// Who moves: the people in the rows this swap moves.
    private func team(_ service: MonthBoard.Service) -> [MonthBoard.Member] {
        var seen = Set<String>()
        return service.seats.filter { kind.moves(row: $0.row) }.flatMap(\.members).filter { seen.insert($0.token).inserted }
    }

    private func preview(_ sa: MonthBoard.Service, _ sb: MonthBoard.Service) -> some View {
        let ta = team(sa), tb = team(sb)
        let both = Set(ta.map(\.token)).intersection(tb.map(\.token))
        return VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Así quedaría", hairline: true)
            side(sa, gets: tb, both: both)
            side(sb, gets: ta, both: both)
            ForEach([sa, sb].filter(\.published), id: \.service) { service in
                let names = (service.service == sa.service ? ta + tb : tb + ta).filter { !both.contains($0.token) }.map(\.name)
                if !names.isEmpty {
                    Text("\(service.label.capitalizedFirst) está publicado: \(MonthEditCopy.joined(names.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } })) reciben el aviso del cambio.")
                        .font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                }
            }
        }
    }

    private func side(_ service: MonthBoard.Service, gets: [MonthBoard.Member], both: Set<String>) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(service.label.capitalizedFirst).font(.bsBody(14, .semibold)).foregroundStyle(BS.ink)
            Text(gets.isEmpty ? "queda sin nadie en \(kind.title.lowercased())" : gets.map { both.contains($0.token) ? "\($0.name) (no cambia)" : $0.name }.joined(separator: ", "))
                .font(.bsBody(14)).foregroundStyle(BS.inkMuted)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface(tone: service.tone)
    }

    private func send(_ sa: MonthBoard.Service?, _ sb: MonthBoard.Service?) async {
        guard let sa, let sb, let ra = sa.rev, let rb = sb.rev,
              let body = MonthEditBodies.swap(month: controller.month, kind: kind, a: (sa.service, ra), b: (sb.service, rb)) else { return }
        sending = true
        line = nil
        let outcome = await controller.model.monthSwap(body: body)
        sending = false
        switch outcome {
        case .done:
            controller.close { Task { await controller.written(toast: .good("Intercambiado")) } }
        case .unknown:
            settled = true
            line = MonthEditCopy.swapUnknown
        case .refused(let code, let detail, let service):
            settled = code == "stale_revision"
            let label = service.flatMap { id in [sa, sb].first { $0.service == id }?.label.capitalizedFirst }
            line = MonthEditCopy.swapRefusal(code: code, detail: detail, label: label)
        case .invalid:
            settled = true
            line = "Esos servicios ya no se pueden intercambiar (uno pasó o cambió de mes)."
        case .forbidden:
            line = MonthEditCopy.forbidden
        }
    }
}

// MARK: «Limpiar mes…» (D7)

struct MonthDeletesSheet: View {
    @Bindable var controller: MonthEditController
    @State private var includePublished = false
    @State private var check: MonthDeletesCheck?
    @State private var raw: Data?
    @State private var loading = false
    @State private var sending = false
    @State private var line: String?
    /// The body of an attempt to repeat; one «Borrar de nuevo», then only a fresh check (the card's rule).
    @State private var unsettled: Data?
    @State private var repeats = 0
    /// A delete was sent and did not finish cleanly: the month must be read again on the way out.
    @State private var touched = false

    var body: some View {
        let _ = Fluidez.hit("MonthDeletesSheet")
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                MonthSheetHeading(eyebrow: nil, title: "Limpiar \(controller.monthLabel(controller.month))")
                Toggle(isOn: $includePublished) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Incluir los publicados").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                        Text(includePublished ? "Su equipo recibe el correo «ya no participas»." : "Solo se borran los borradores.")
                            .font(.bsBody(13)).foregroundStyle(includePublished ? BS.warning : BS.inkDim)
                    }
                }
                .toggleStyle(BrandToggleStyle(tint: BS.negative, edge: .clear))
                .disabled(sending || unsettled != nil)
                if loading {
                    ProgressView().frame(maxWidth: .infinity)
                } else if let check {
                    let n = check.deletes.count
                    Text(n == 0 ? "No hay nada que borrar." : "Se \(n == 1 ? "borra 1 servicio" : "borran \(n) servicios"):")
                        .font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    ForEach(check.deletes, id: \.service) { item in
                        Text(item.line).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    }
                    if check.overflow > 0 {
                        Text("Y \(check.overflow) más. Borra estos primero y vuelve a abrir «Limpiar mes».")
                            .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    if !includePublished, check.publishedSkipped > 0 {
                        Text("\(check.publishedSkipped) \(check.publishedSkipped == 1 ? "publicado se queda" : "publicados se quedan").")
                            .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    if !check.kept.isEmpty {
                        SheetTitle(text: "No se borran", hairline: true)
                        ForEach(Array(check.kept.enumerated()), id: \.offset) { _, kept in
                            Text("\(kept.label): \(kept.reason)").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                        }
                    }
                    Text("Los servicios que ya pasaron nunca se borran. No se puede deshacer.")
                        .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    if let line { TeamStrip(text: line, tone: BS.warning) }
                    if sending {
                        HStack(spacing: 10) { ProgressView(); Text("Borrando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted) }
                            .frame(maxWidth: .infinity)
                    } else if let unsettled, repeats == 0 {
                        Button("Borrar de nuevo") {
                            repeats += 1
                            Task { await send(unsettled) }
                        }
                        .buttonStyle(BrandButtonStyle())
                    } else if unsettled != nil {
                        Button("Revisar de nuevo") { Task { await runCheck() } }
                            .buttonStyle(BrandButtonStyle())
                    } else if n > 0, let raw, let body = MonthEditBodies.delete(month: controller.month, checkAnswer: raw) {
                        let what = "\(n) \(n == 1 ? "servicio" : "servicios")"
                        HoldButton(title: "Mantén para borrar \(what)", plain: "Borrar \(what)") {
                            Task { await send(body) }
                        }
                    }
                } else if let line {
                    TeamStrip(text: line, tone: BS.warning)
                    Button("Intentar de nuevo") { Task { await runCheck() } }.buttonStyle(BrandButtonStyle())
                }
                if touched, !sending {
                    Button("Volver al mes") { controller.close { Task { await controller.written(toast: nil) } } }
                        .buttonStyle(WordButtonStyle(tone: BS.accent))
                        .font(.bsBody(15, .semibold))
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
        .interactiveDismissDisabled(sending || touched)
        .task(id: includePublished) { await runCheck() }
    }

    private func runCheck() async {
        loading = true
        unsettled = nil
        repeats = 0
        guard let body = MonthEditBodies.deletesCheck(month: controller.month, includePublished: includePublished) else { return }
        let outcome = await controller.model.monthDeletesCheck(body: body)
        loading = false
        switch outcome {
        case .list(let list, let data):
            check = list
            raw = data
        case .refused(_, _, _), .failed:
            check = nil
            raw = nil
            line = "No se pudo revisar el mes. Intenta de nuevo."
        case .forbidden:
            check = nil
            line = MonthEditCopy.forbidden
        }
    }

    private func send(_ body: Data) async {
        sending = true
        line = nil
        let outcome = await controller.model.monthDelete(body: body)
        sending = false
        if case .done = outcome {} else { touched = true }
        switch outcome {
        case .done(let count):
            controller.close { Task { await controller.written(toast: .good(count == 1 ? "Se borró 1 servicio" : "Se borraron \(count) servicios")) } }
        case .repeatSame:
            unsettled = body
            line = MonthEditCopy.deleteUnknown
        case .recheck(let text):
            await runCheck()
            line = text
        case .refused:
            line = "No se pudo borrar. Revisa de nuevo."
            await runCheck()
        case .forbidden:
            line = MonthEditCopy.forbidden
        }
    }
}

// MARK: «Equidad» and «Registrar elegibilidad» (D11)

struct MonthFairnessSheet: View {
    @Bindable var controller: MonthEditController
    let photos: [String: String]
    @State private var load: MonthFairnessOutcome?
    @State private var tab = "DL"
    @State private var confirming = false
    @State private var registering = false
    @State private var line: String?
    @State private var lines: [String] = []

    var body: some View {
        let _ = Fluidez.hit("MonthFairnessSheet")
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MonthSheetHeading(eyebrow: "Según lo guardado", title: "Equidad · \(controller.monthLabel(controller.month))")
                switch load {
                case .loaded(let fairness):
                    content(fairness)
                case .forbidden:
                    QuietState(MonthEditCopy.forbidden, .closed)
                case .failed:
                    QuietState("No se pudo leer la equidad.", .failed) { Task { await read() } }
                case nil:
                    ForEach(0..<6, id: \.self) { _ in SkeletonBlock(height: 52, radius: 12) }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
        .task { await read() }
        .alert("¿Registrar la elegibilidad de \(controller.monthLabel(controller.month).lowercased())?", isPresented: $confirming) {
            Button("Cancelar", role: .cancel) {}
            Button("Registrar") { Task { await register() } }
        } message: {
            Text(confirmation)
        }
    }

    private var fairness: MonthFairness? {
        if case .loaded(let f) = load { return f }
        return nil
    }

    private var confirmation: String {
        guard let f = fairness else { return "" }
        var parts = [MonthEditCopy.registerBody, MonthEditCopy.registerSavedRules]
        if let record = f.record { parts.append(MonthEditCopy.registerReplace(record.recordedAt)) }
        if f.storedServices > 0 { parts.append(MonthEditCopy.registerFrozen) }
        if f.environment == "preview" || f.environment == "development" { parts.append(MonthEditCopy.registerDev) }
        return parts.joined(separator: "\n\n")
    }

    @ViewBuilder
    private func content(_ f: MonthFairness) -> some View {
        if f.offersRegister {
            VStack(alignment: .leading, spacing: 8) {
                Text(f.record == nil ? "Falta registrar la elegibilidad de \(controller.monthLabel(controller.month).lowercased())" : "Elegibilidad registrada; puedes reemplazarla")
                    .font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                if registering {
                    HStack(spacing: 10) { ProgressView(); Text("Registrando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted) }
                } else {
                    let now = controller.state.canWriteNow
                    Button("Registrar elegibilidad de \(controller.monthLabel(controller.month).lowercased())") { confirming = true }
                        .buttonStyle(BrandButtonStyle())
                        .disabled(!now)
                    // D7: a write never lands under a draft (its month check and changes predate it).
                    if !now, !controller.state.steps.isEmpty {
                        Text(MonthEditCopy.finishFirst(controller.state.steps.count, before: "registrar"))
                            .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                }
            }
            .padding(12)
            .cardSurface()
        } else if f.recordBinds {
            Text(MonthEditCopy.registerBinds).font(.bsBody(13)).foregroundStyle(BS.inkDim)
        }
        if let line { TeamStrip(text: line, tone: line.hasPrefix("Registrado") ? BS.positive : BS.warning) }
        ForEach(Array(lines.enumerated()), id: \.offset) { _, l in
            Text(l).font(.bsBody(14)).foregroundStyle(BS.warning)
        }
        if !f.span.isEmpty || !f.chips.isEmpty {
            Text(([f.span] + f.chips).filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.bsBody(12)).foregroundStyle(BS.inkDim)
        }
        ForEach(Array(f.diagnostics.enumerated()), id: \.offset) { _, d in
            Text(d).font(.bsBody(13)).foregroundStyle(BS.warning)
        }
        BrandSegments(segments: f.tabs.map { BrandSegments<String>.Segment(value: $0.tab, label: $0.label) }, selection: $tab)
        if let current = f.tabs.first(where: { $0.tab == tab }) ?? f.tabs.first {
            let top = max(1, (current.rows + current.out).map { abs($0.balance) }.max() ?? 1)
            VStack(spacing: 8) {
                ForEach(current.rows) { row in BalanceRow(row: row, top: top, photo: photos[row.name]) }
            }
            if !current.out.isEmpty {
                SheetTitle(text: "Fuera de la fila", hairline: true, count: current.out.count)
                ForEach(current.out) { row in
                    HStack(spacing: 10) {
                        FaceView(name: row.name, photo: photos[row.name], size: 30)
                        Text(row.name).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                        Spacer()
                        if !row.motivo.isEmpty { Text(row.motivo).font(.bsBody(12)).foregroundStyle(BS.inkDim).lineLimit(2) }
                    }
                }
            }
        }
    }

    private func read() async {
        load = await controller.model.monthFairness(month: controller.month)
    }

    private func register() async {
        guard controller.state.canWriteNow, let f = fairness, let body = MonthEditBodies.register(month: controller.month, expectedRev: f.record?.rev) else { return }
        registering = true
        line = nil
        lines = []
        let outcome = await controller.model.monthRegister(body: body)
        registering = false
        switch outcome {
        case .done: line = "Registrado ✓"
        case .eligibility(let list): lines = list
        case .refused(let code, let detail): line = MonthEditCopy.registerRefusal(code: code, detail: detail)
        case .unknown: line = MonthEditCopy.registerUnknown
        case .invalid: line = "No se pudo registrar."
        case .forbidden: line = MonthEditCopy.forbidden
        }
        // Never retried on the refused revision (WR-15): the sheet reads the record again first.
        await read()
        // The month's check judges fairness against the record: read the month again under the sheet.
        switch outcome {
        case .done, .unknown: await controller.reopen()
        default: break
        }
    }
}

/// One person's balance: a bar left (they had more) or right (they are owed) of a centre line.
private struct BalanceRow: View {
    let row: MonthFairness.Row
    let top: Int
    let photo: String?

    var body: some View {
        let _ = Fluidez.hit("BalanceRow")
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 10) {
                FaceView(name: row.name, photo: photo, size: 30)
                Text(row.name).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink).lineLimit(1)
                Spacer()
                Text(row.saldo).font(.bsBody(13, .semibold)).foregroundStyle(row.balance > 0 ? BS.accent : row.balance < 0 ? BS.warning : BS.inkDim)
            }
            GeometryReader { geo in
                let half = geo.size.width / 2
                let width = half * CGFloat(abs(row.balance)) / CGFloat(top)
                ZStack(alignment: .leading) {
                    Rectangle().fill(BS.ink.opacity(0.06)).frame(height: 6)
                    Rectangle().fill(BS.ink.opacity(0.25)).frame(width: 1, height: 10).offset(x: half)
                    Rectangle()
                        .fill(row.balance >= 0 ? BS.accent : BS.warning)
                        .frame(width: width, height: 6)
                        .offset(x: row.balance >= 0 ? half : half - width)
                }
            }
            .frame(height: 10)
            Text("Le tocaba \(row.leTocaba) · tuvo \(row.tuvo)" + (row.motivo.isEmpty ? "" : " · \(row.motivo)"))
                .font(.bsBody(12)).foregroundStyle(BS.inkDim).lineLimit(2)
        }
        .padding(10)
        .cardSurface()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(row.name): \(row.saldo). Le tocaba \(row.leTocaba), tuvo \(row.tuvo).")
    }
}

// MARK: «Nuevo instrumento o rol FOH» (D4a)

struct MonthNewRowSheet: View {
    @Bindable var controller: MonthEditController
    @State private var kind = "instrument"
    @State private var label = ""

    var body: some View {
        let _ = Fluidez.hit("MonthNewRowSheet")
        VStack(alignment: .leading, spacing: 16) {
            MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: "Nuevo lugar")
            BrandSegments(
                segments: [BrandSegments<String>.Segment(value: "instrument", label: "Instrumento"), BrandSegments<String>.Segment(value: "foh", label: "Rol FOH")],
                selection: $kind
            )
            TextField("Nombre", text: $label)
                .font(.bsBody(16))
                .padding(12)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.raised))
            Text("Aparece como un lugar vacío en cada servicio del mes que se pueda editar.")
                .font(.bsBody(13)).foregroundStyle(BS.inkDim)
            Button("Añadir al mes") {
                controller.addRow(kind: kind, label: label.trimmingCharacters(in: .whitespacesAndNewlines))
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(trimmed.isEmpty || trimmed.count > 80)
            Spacer()
        }
        .padding(.horizontal, 16)
        .padding(.top, 24)
        .background(BS.base.ignoresSafeArea())
    }

    private var trimmed: String { label.trimmingCharacters(in: .whitespacesAndNewlines) }
}

// MARK: «Llenar especiales…» (D4d)

struct MonthFillSheet: View {
    @Bindable var controller: MonthEditController
    @State private var chosen: Set<String> = []

    var body: some View {
        let _ = Fluidez.hit("MonthFillSheet")
        let specials = (controller.state.board?.services ?? []).filter { $0.kind == .special && $0.editable && !$0.past(today: controller.today) }
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: "Llenar especiales")
                Text("El servidor propone gente para los lugares vacíos, con las reglas del planeador. Entra a tus cambios para revisarlo antes de guardar.")
                    .font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                if specials.isEmpty {
                    Text("Este mes no tiene especiales que se puedan llenar.").font(.bsBody(15)).foregroundStyle(BS.inkDim)
                }
                ForEach(specials) { service in
                    let on = chosen.contains(service.service)
                    Button {
                        if on { chosen.remove(service.service) } else if chosen.count < 10 { chosen.insert(service.service) }
                    } label: {
                        HStack(spacing: 12) {
                            MiniLeaf(date: service.date, tone: service.tone, selected: on)
                            VStack(alignment: .leading, spacing: 2) {
                                Text((service.name ?? service.label).capitalizedFirst).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                                Text(service.missing == 0 ? "Completo" : "\(service.missing) \(service.missing == 1 ? "lugar vacío" : "lugares vacíos")")
                                    .font(.bsBody(13)).foregroundStyle(service.missing == 0 ? BS.inkDim : BS.warning)
                            }
                            Spacer()
                            Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.system(size: 20)).foregroundStyle(on ? BS.accent : BS.inkDim)
                        }
                        .padding(10)
                        .cardSurface(tone: service.tone)
                    }
                    .buttonStyle(CardPressStyle())
                }
                Button("Llenar \(chosen.count) \(chosen.count == 1 ? "especial" : "especiales")") {
                    let order = specials.map(\.service).filter { chosen.contains($0) }
                    controller.fill(order)
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(chosen.isEmpty)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
        .onAppear {
            if chosen.isEmpty { chosen = Set(specials.filter { $0.missing > 0 }.prefix(10).map(\.service)) }
        }
    }
}

// MARK: «Copiar a todo el mes» (D4d)

struct MonthCopySheet: View {
    @Bindable var controller: MonthEditController
    let open: MonthCopyOpen

    var body: some View {
        let _ = Fluidez.hit("MonthCopySheet")
        let board = controller.state.board
        let places = open.edits.compactMap { edit -> (MonthBoard.Service, String, String?)? in
            guard case .place(let service, let row, let member, _) = edit, let s = board?.service(service) else { return nil }
            let leaving = s.seats.first { $0.row == row }?.members.first { $0.token != member }?.name
            return (s, member, leaving)
        }
        let who = places.first.flatMap { p in board?.services.flatMap { $0.seats.flatMap(\.members) }.first { $0.token == p.1 }?.name } ?? ""
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                MonthSheetHeading(eyebrow: open.label, title: "Copiar a todo el mes")
                Text("\(who) entra en \(places.count) \(places.count == 1 ? "servicio" : "servicios").")
                    .font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                ForEach(Array(places.enumerated()), id: \.offset) { _, p in
                    HStack(spacing: 10) {
                        MiniLeaf(date: p.0.date, tone: p.0.tone)
                        Text(p.0.label.capitalizedFirst).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                        Spacer()
                        if let leaving = p.2 { Text("junto a \(leaving)").font(.bsBody(12)).foregroundStyle(BS.inkDim) }
                    }
                }
                if !open.skipped.isEmpty {
                    SheetTitle(text: "No se copia a", hairline: true)
                    ForEach(Array(open.skipped.enumerated()), id: \.offset) { _, s in
                        Text("\(controller.label(of: s.service).capitalizedFirst): \(s.sentence)").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    }
                }
                Text("Los servicios que ya pasaron no se tocan.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                Button("Copiar a \(places.count) \(places.count == 1 ? "servicio" : "servicios")") { controller.confirmCopy(open) }
                    .buttonStyle(BrandButtonStyle())
                Button("Cancelar") { controller.close() }
                    .buttonStyle(WordButtonStyle(tone: BS.accent))
                    .font(.bsBody(15, .semibold))
                    .frame(maxWidth: .infinity, minHeight: 44)
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: «Reglas que el mes rompe» (UX §3)

struct MonthRulesSheet: View {
    @Bindable var controller: MonthEditController

    var body: some View {
        let _ = Fluidez.hit("MonthRulesSheet")
        let answer = controller.state.answer
        let findings = answer?.seatFindings ?? []
        let open = findings.filter { !$0.waived }
        let waived = findings.filter(\.waived)
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: "Reglas que el mes rompe")
                ForEach(Array((answer?.monthCheck?.rules ?? []).enumerated()), id: \.offset) { _, rule in
                    Text("⚠ " + rule).font(.bsBody(15)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
                }
                ForEach(Array(open.enumerated()), id: \.offset) { _, f in findingRow(f) }
                if !waived.isEmpty {
                    SheetTitle(text: "Reglas anuladas", hairline: true, count: waived.count)
                    ForEach(Array(waived.enumerated()), id: \.offset) { _, f in findingRow(f) }
                }
                if (answer?.monthCheck?.rules ?? []).isEmpty, findings.isEmpty {
                    Text("El mes no rompe ninguna regla.").font(.bsBody(15)).foregroundStyle(BS.inkDim)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
    }

    private func findingRow(_ f: MonthCheckAnswer.SeatFinding) -> some View {
        let service = controller.state.board?.service(f.service)
        let names = f.members.compactMap { token in service?.seats.flatMap(\.members).first { $0.token == token }?.name }
        return Button {
            controller.close { controller.openService = MonthServiceOpen(id: f.service) }
        } label: {
            HStack(spacing: 10) {
                if let service { MiniLeaf(date: service.date, tone: service.tone) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(names.isEmpty ? f.sentence : MonthEditCopy.joined(names) + ": " + f.sentence)
                        .font(.bsBody(14, .semibold)).foregroundStyle(f.waived ? BS.inkDim : BS.warning)
                        .fixedSize(horizontal: false, vertical: true)
                    Text((service?.label ?? "").capitalizedFirst).font(.bsBody(12)).foregroundStyle(BS.inkDim)
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(BS.inkDim)
            }
            .padding(10)
            .cardSurface(tone: service?.tone)
        }
        .buttonStyle(CardPressStyle())
    }
}

// MARK: One person in the month (UX §9)

struct MonthPersonMonthSheet: View {
    @Bindable var controller: MonthEditController
    let token: String
    let photos: [String: String]

    var body: some View {
        let _ = Fluidez.hit("MonthPersonMonthSheet")
        let board = controller.state.shown?.board
        let places: [(MonthBoard.Service, MonthBoard.Seat)] = (board?.services ?? []).flatMap { service in
            service.seats.filter { $0.members.contains { $0.token == token } }.map { (service, $0) }
        }
        let member = places.first.flatMap { $0.1.members.first { $0.token == token } }
        let person = controller.state.answer?.participation?.people.first { $0.token == token }
        let name = member?.name ?? person?.name ?? controller.state.answer?.participation?.pool.first { $0.token == token }?.name ?? ""
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 14) {
                    FaceView(name: name, photo: photos[name], size: 56)
                    MonthSheetHeading(eyebrow: controller.monthLabel(controller.month), title: name)
                }
                if let person {
                    Text("Lead \(person.sunLead + person.satLead) · BGV \(person.sunBGV + person.satBGV) · Coro \(person.coro) · Especial \(person.especial) · Banda \(person.instrWeeks) · FOH \(person.fohWeeks)")
                        .font(.bsBody(13)).monospacedDigit().foregroundStyle(BS.inkDim)
                }
                if places.isEmpty {
                    Text("No sirve en ningún servicio de este mes.").font(.bsBody(15)).foregroundStyle(BS.inkDim)
                }
                ForEach(Array(places.enumerated()), id: \.offset) { _, place in
                    Button {
                        controller.close { controller.openService = MonthServiceOpen(id: place.0.service) }
                    } label: {
                        HStack(spacing: 10) {
                            MiniLeaf(date: place.0.date, tone: place.0.tone)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(place.0.label.capitalizedFirst).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                                Text(place.1.label + (place.1.members.first { $0.token == token }?.unavailable == true ? " · No disponible" : ""))
                                    .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(BS.inkDim)
                        }
                        .padding(10)
                        .cardSurface(tone: place.0.tone)
                    }
                    .buttonStyle(CardPressStyle())
                }
                Button(controller.highlight == token ? "Dejar de resaltar" : "Resaltar en el mes") {
                    controller.highlight = controller.highlight == token ? nil : token
                    controller.close()
                }
                .buttonStyle(BrandButtonStyle())
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: To another month (D4l)

/// A service's date in another month: its own check and save at the destination month's door,
/// with the service as `incoming`, the forcing question if the move breaks a rule there, and D6's
/// answers. The source month re-opens from stored after it.
struct MonthMoveSheet: View {
    @Bindable var controller: MonthEditController
    let serviceId: String
    let date: String
    @State private var dest: MonthEditState?

    var body: some View {
        let _ = Fluidez.hit("MonthMoveSheet")
        let label = controller.label(of: serviceId)
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                MonthSheetHeading(eyebrow: label, title: "Mover a \(MonthCalendar.label(String(date.prefix(7)), current: String(controller.today.prefix(7))).lowercased())")
                Text("\(label.capitalizedFirst) pasa al \(ServiceDay.longLabel(date)).")
                    .font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                if let dest {
                    if dest.checking || dest.saving {
                        HStack(spacing: 10) { ProgressView(); Text(dest.saving ? "Moviendo…" : "Revisando…").font(.bsBody(15)).foregroundStyle(BS.inkMuted) }
                    }
                    ForEach(Array(dest.changes.flatMap(\.lines).enumerated()), id: \.offset) { _, line in
                        Text(line).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                    }
                    if case .confirm(_, _, let findings) = dest.ask {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Con la fecha nueva rompe reglas con quien ya sirve ahí:").font(.bsBody(14, .semibold)).foregroundStyle(BS.warning)
                            ForEach(Array(findings.enumerated()), id: \.offset) { _, f in
                                Text("⚠ " + [f.where, f.sentence].compactMap { $0 }.joined(separator: ": ")).font(.bsBody(14)).foregroundStyle(BS.warning)
                            }
                            Button("Mover de todos modos") { answer(true) }.buttonStyle(BrandButtonStyle())
                            Button("No mover") { controller.close() }.buttonStyle(WordButtonStyle(tone: BS.accent)).font(.bsBody(15, .semibold)).frame(maxWidth: .infinity, minHeight: 44)
                        }
                    }
                    if let notice = dest.notice { TeamStrip(text: notice, tone: BS.warning) }
                    if let result = dest.saveResult { TeamStrip(text: result.line, tone: BS.warning) }
                    if dest.board?.service(serviceId)?.published == true {
                        Text("Su equipo no recibe aviso del cambio de fecha.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    actions(dest)
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .background(BS.base.ignoresSafeArea())
        .interactiveDismissDisabled(dest?.saving == true || dest?.pending != nil)
        .task {
            guard dest == nil else { return }
            dest = MonthEditState(month: String(date.prefix(7)), today: controller.today, incoming: serviceId)
            await check([MonthStep(kind: .date, edits: [.header(MonthHeader(service: serviceId, date: date))])])
        }
    }

    @ViewBuilder
    private func actions(_ dest: MonthEditState) -> some View {
        switch dest.saveResult {
        case .unknown:
            Button("Guardar de nuevo") { Task { await resend() } }.buttonStyle(BrandButtonStyle())
            Button("Descartar y volver a cargar") { finish(toast: nil) }.buttonStyle(WordButtonStyle(tone: BS.accent)).font(.bsBody(15, .semibold)).frame(maxWidth: .infinity, minHeight: 44)
        case .retry:
            Button("Intentar de nuevo") { Task { await resend() } }.buttonStyle(BrandButtonStyle())
        case .unfinished:
            Button("Terminar de guardar") { Task { await resend() } }.buttonStyle(BrandButtonStyle())
        case .some:
            Button("Volver al mes") { finish(toast: nil) }.buttonStyle(BrandButtonStyle())
        case nil:
            if dest.ask == nil, !dest.checking {
                Button("Mover") { Task { await save() } }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(!dest.canSave)
                Button("Cancelar") { controller.close() }.buttonStyle(WordButtonStyle(tone: BS.accent)).font(.bsBody(15, .semibold)).frame(maxWidth: .infinity, minHeight: 44)
            }
        }
    }

    private func check(_ steps: [MonthStep]) async {
        guard var state = dest, let ticket = state.begin(steps) else { return }
        dest = state
        let body = MonthEditBodies.check(month: state.month, edits: ticket.steps.flatMap(\.edits), incoming: serviceId)
        let outcome = body == nil ? MonthCheckOutcome.invalid : await controller.model.monthEditCheck(body: body!)
        state = dest ?? state
        let again = state.land(ticket, outcome)
        dest = state
        if let again, !again.isEmpty { await check(again) }
    }

    private func answer(_ yes: Bool) {
        guard var state = dest, let next = state.answerAsk(yes) else { return }
        dest = state
        Task { await check(next) }
    }

    private func save() async {
        guard var state = dest, let body = state.beginSave() else { return }
        dest = state
        await send(body)
    }

    private func resend() async {
        guard var state = dest, let body = state.resendSave() else { return }
        dest = state
        await send(body)
    }

    private func send(_ body: Data) async {
        let outcome = await controller.model.monthEditSave(body: body)
        guard var state = dest else { return }
        state.settle(outcome)
        dest = state
        if case .done = state.saveResult {
            let month = MonthCalendar.label(String(date.prefix(7)), current: String(controller.today.prefix(7)))
            finish(toast: .good("\(controller.label(of: serviceId).capitalizedFirst) pasó al \(ServiceDay.longLabel(date)). Míralo en \(month.lowercased())."))
        }
    }

    /// The source month re-opens from stored: it shows whether the service left.
    private func finish(toast: AppToast?) {
        controller.close { Task { await controller.written(toast: toast) } }
    }
}
