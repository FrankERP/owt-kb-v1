import SwiftUI

// «Disponibilidad» on the iPhone (ADR-0091 A-M5; screen design `2026-12-08-native-availability-ux.md`).
// One read, three lenses: «Conflictos» (what needs a decision), «Fechas» (each service: who is on it and
// who cannot), «Personas» (each person: where they serve and what they marked). The phone shows; the
// server judges: every option, rule line and refusal is the server's, and «Aplicar» sends the option back
// exactly as it was drawn.

// MARK: The entry on the Admin tab

struct AvailabilityEntry: View {
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "calendar.badge.exclamationmark")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(AvailabilityCopy.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    // Static on purpose (spec D10): no count here, so it can never read as «sin conflictos».
                    Text(AvailabilityCopy.entrySubtitle)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }
}

/// One visit's screen: a new controller each time it is pushed (a new visit opens «Conflictos»).
struct AvailabilityScreenHost: View {
    @Environment(AppModel.self) private var model
    @State private var controller: AvailabilityController?

    var body: some View {
        Group {
            if let controller {
                AvailabilityScreen(controller: controller)
            } else {
                BS.base.ignoresSafeArea()
            }
        }
        .onAppear {
            if controller == nil { controller = AvailabilityController(calls: .live(model)) }
        }
    }
}

// MARK: D — the frame

struct AvailabilityScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Bindable var controller: AvailabilityController

    var body: some View {
        content
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(AvailabilityCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { controller.sheet = .more } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel("Más")
                }
            }
            .sheet(item: $controller.sheet) { sheet in
                AvailabilitySheetView(controller: controller, sheet: sheet)
            }
            .task {
                if controller.answer == nil { await controller.load() }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await controller.foreground() } }
            }
            .onChange(of: controller.toast) { _, line in
                if let line {
                    model.toast = line
                    controller.toast = nil
                }
            }
            .haptic(.done, trigger: controller.successes)
            .haptic(.warn, trigger: controller.refusals)
            .haptic(.warn, trigger: controller.failures)
    }

    @ViewBuilder
    private var content: some View {
        switch controller.phase {
        case .loading:
            VStack(spacing: 12) {
                ProgressView()
                Text(AvailabilityCopy.loading).font(.bsBody(15)).foregroundStyle(BS.inkDim)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement(children: .combine)
        case .failed(let line):
            AvailabilityNoData(detail: line) { Task { await controller.load() } }
        case .ready:
            if let answer = controller.answer {
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        switch controller.lens {
                        case .conflicts: AvailabilityConflictsLens(controller: controller, answer: answer)
                        case .dates: AvailabilityDatesLens(controller: controller, answer: answer)
                        case .people: AvailabilityPeopleLens(controller: controller, answer: answer)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 28)
                }
                .scrollDismissesKeyboard(.interactively)
                .refreshable { await controller.load() }
                .safeAreaInset(edge: .top, spacing: 0) {
                    AvailabilityHeader(controller: controller, answer: answer)
                }
            }
        }
    }
}

/// Level 1 of UX §9: nothing below the header, never «sin conflictos».
private struct AvailabilityNoData: View {
    let detail: String?
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(AvailabilityCopy.noData)
                .font(.bsDisplay(26))
                .foregroundStyle(BS.negative)
            Text(AvailabilityCopy.loadFailed)
                .font(.bsBody(16))
                .foregroundStyle(BS.ink)
            if let detail, !detail.isEmpty, detail != AvailabilityCopy.loadFailed {
                Text(detail).font(.bsBody(14)).foregroundStyle(BS.inkDim)
            }
            Button(AvailabilityCopy.retry, action: retry)
                .buttonStyle(BrandButtonStyle())
                .padding(.top, 4)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.card))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.negative.opacity(0.5), lineWidth: 1))
        .padding(16)
        .frame(maxHeight: .infinity, alignment: .top)
    }
}

/// The pinned status line, the lenses, and the stale strip (UX §3, §9 level 3).
private struct AvailabilityHeader: View {
    @Bindable var controller: AvailabilityController
    let answer: AvailabilityAnswer

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                status
                    .font(.bsBody(15))
                    .fixedSize(horizontal: false, vertical: true)
                if controller.refreshing {
                    ProgressView().controlSize(.small)
                }
            }
            .accessibilityElement(children: .combine)
            BrandSegments(
                segments: [
                    .init(value: AvailabilityLens.conflicts, label: "Conflictos", count: answer.blocked == nil ? answer.counts.toResolve : controller.bareConflicts.count),
                    .init(value: AvailabilityLens.dates, label: "Fechas", count: answer.overview.services.count),
                    .init(value: AvailabilityLens.people, label: "Personas", count: answer.overview.people.count),
                ],
                selection: $controller.lens
            )
            if controller.stale {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(AvailabilityCopy.stale(controller.readTime))
                        .font(.bsBody(14))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 4)
                    Button(AvailabilityCopy.retry) { Task { await controller.load() } }
                        .buttonStyle(RulesQuietStyle(tone: BS.warning))
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.warning.opacity(0.12)))
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .background(BS.base.opacity(0.97))
        .overlay(alignment: .bottom) { Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1) }
    }

    /// Always from the read; never blanked to a reassuring default.
    private var status: Text {
        if answer.blocked != nil {
            return Text(AvailabilityCopy.conflicts(controller.bareConflicts.count)).foregroundColor(BS.negative).bold()
                + Text(" · sin propuestas").foregroundColor(BS.negative)
        }
        let open = answer.counts.toResolve
        let kept = answer.counts.kept
        let keptTail = Text(" · \(kept) se queda\(kept == 1 ? "" : "n") así").foregroundColor(BS.inkMuted)
        switch (open, kept) {
        case (0, 0):
            return Text("Sin conflictos").foregroundColor(BS.positive).bold() + Text(" en los próximos servicios").foregroundColor(BS.inkMuted)
        case (0, _):
            return Text("Nada por resolver").foregroundColor(BS.positive).bold() + keptTail
        case (_, 0):
            return Text("\(open) por resolver").foregroundColor(BS.negative).bold() + Text(" en los próximos servicios").foregroundColor(BS.inkMuted)
        default:
            return Text("\(open) por resolver").foregroundColor(BS.negative).bold() + keptTail
        }
    }
}

// MARK: D1 — «Conflictos»

private struct AvailabilityConflictsLens: View {
    @Bindable var controller: AvailabilityController
    let answer: AvailabilityAnswer
    @State private var allApplied = false

    var body: some View {
        if let top = controller.strips[AvailabilityController.top] {
            AvailabilityLine(strip: top) { controller.dismissTop() }
        }
        orphanUnknowns
        if let message = answer.blockedMessage {
            blocked(message)
        } else {
            proposals
        }
        if !answer.kept.isEmpty {
            kept
        }
        if !answer.applied.isEmpty {
            applied
        }
        foot
    }

    /// Unknown writes whose card is not drawn (a kept row, or a conflict gone from the read).
    @ViewBuilder
    private var orphanUnknowns: some View {
        let drawn = Set(answer.open.map(\.id))
        ForEach(controller.pending.keys.filter { !drawn.contains($0) }.sorted(), id: \.self) { id in
            AvailabilityUnknown(controller: controller, id: id)
        }
    }

    @ViewBuilder
    private var proposals: some View {
        VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Propuestas de reemplazo", hairline: true, count: answer.open.count)
            if answer.open.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Image(systemName: "checkmark.circle").foregroundStyle(BS.positive)
                    Text(AvailabilityCopy.emptyConflicts).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cardSurface()
            } else {
                Text(AvailabilityCopy.lede).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                ForEach(answer.open) { conflict in
                    AvailabilityConflictCard(controller: controller, answer: answer, conflict: conflict)
                        .transition(.opacity)
                }
                if controller.anyUnchecked {
                    Text(AvailabilityCopy.uncheckedFoot).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
            }
        }
        .animation(Motion.slide, value: answer.open.map(\.id))
    }

    /// Level 2 of UX §9: the server read everything but cannot judge; the bare conflicts, no write buttons.
    private func blocked(_ message: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Conflictos", hairline: true, count: controller.bareConflicts.count)
            TeamStrip(text: "No se pudo revisar: \(message) Estos son los conflictos sin propuesta:", tone: BS.negative)
            if controller.bareConflicts.isEmpty {
                Text(AvailabilityCopy.emptyConflicts).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
            ForEach(controller.bareConflicts) { item in
                bareRow(item.service, item.marked)
            }
        }
    }

    private func bareRow(_ service: AvailabilityOverview.Service, _ marked: AvailabilityOverview.Marked) -> some View {
        let person = answer.people[marked.person]
        let leaf = ServiceDay.leaf(service.date)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                FaceView(name: person?.name ?? "", photo: person?.photo, size: 36)
                VStack(alignment: .leading, spacing: 3) {
                    (Text(person?.name ?? AvailabilityCopy.nobody).bold() + Text(" marcó ") + Text("\(leaf.day) \(leaf.month)").bold() + Text(" como no disponible"))
                        .font(.bsBody(15))
                        .foregroundStyle(BS.ink)
                    Text(service.service).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    if let note = marked.note { AvailabilityNote(text: note, lines: 3) }
                }
            }
            if service.editable {
                Button(AvailabilityCopy.openService) { controller.sheet = .team(roleId: service.roleId, date: service.date) }
                    .buttonStyle(RulesQuietStyle())
            }
        }
        .padding(14)
        .cardSurface()
    }

    private var kept: some View {
        VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: "Se quedan así", hairline: true, count: answer.kept.count)
            ForEach(answer.kept) { row in
                let person = answer.people[row.key.person]
                HStack(alignment: .center, spacing: 12) {
                    FaceView(name: person?.name ?? "", photo: person?.photo, size: 32)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(AvailabilityCopy.keptRow(person?.name ?? AvailabilityCopy.nobody, row.service))
                            .font(.bsBody(15))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        if let note = row.note { AvailabilityNote(text: note, lines: 2) }
                        if case .refused(let line)? = controller.strips[row.id] {
                            Text(line).font(.bsBody(13)).foregroundStyle(BS.negative)
                        }
                    }
                    Spacer(minLength: 4)
                    AvailabilityWriteButton(title: "Deshacer", busy: controller.busy == row.id, enabled: controller.canWrite(row.id)) {
                        Task { await controller.undo(row) }
                    }
                }
                .frame(minHeight: 56)
                .accessibilityElement(children: .combine)
                .accessibilityAction(named: "Deshacer") { Task { await controller.undo(row) } }
            }
        }
    }

    private var applied: some View {
        VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: "Aplicados · últimos 30 días", hairline: true, count: answer.applied.count)
            Text(AvailabilityCopy.appliedLede).font(.bsBody(13)).foregroundStyle(BS.inkDim)
            ForEach(allApplied ? answer.applied : Array(answer.applied.prefix(3))) { row in
                VStack(alignment: .leading, spacing: 4) {
                    Text(row.service).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                    ForEach(Array(row.seats.enumerated()), id: \.offset) { _, seat in
                        Text("\(seat.seat): \(seat.fromName) → \(seat.toName ?? AvailabilityCopy.emptySeat)")
                            .font(.bsBody(14))
                            .foregroundStyle(seat.toName == nil ? BS.warning : BS.inkMuted)
                    }
                }
                .padding(.vertical, 4)
                .accessibilityElement(children: .combine)
            }
            if answer.applied.count > 3, !allApplied {
                Button("Ver los \(answer.applied.count)") { allApplied = true }
                    .buttonStyle(RulesQuietStyle())
            }
        }
    }

    private var foot: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                Task { await controller.sweep() }
            } label: {
                HStack(spacing: 10) {
                    if controller.busy == "sweep" {
                        ProgressView().controlSize(.small)
                    } else {
                        Image(systemName: "arrow.clockwise")
                    }
                    Text(controller.busy == "sweep" ? AvailabilityCopy.sweeping : AvailabilityCopy.sweepTitle)
                        .font(.bsBody(16, .semibold))
                    Spacer()
                }
                .foregroundStyle(BS.accent)
                .padding(.horizontal, 14)
                .frame(minHeight: 50)
                .background(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.accent.opacity(0.3), lineWidth: 1))
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .disabled(!controller.canSweep)
            .opacity(controller.canSweep || controller.busy == "sweep" ? 1 : 0.4)
            Text(AvailabilityCopy.sweepHint).font(.bsBody(13)).foregroundStyle(BS.inkDim)
            if let line = controller.sweepLine {
                Text(line).font(.bsBody(14)).foregroundStyle(BS.negative)
            }
        }
        .padding(.top, 6)
    }
}

/// A conflict card (UX §4.1): head, note, the proposal or the reason or the fallbacks, and its buttons.
struct AvailabilityConflictCard: View {
    @Bindable var controller: AvailabilityController
    let answer: AvailabilityAnswer
    let conflict: AvailabilityOpen
    @State private var moreFallbacks = false

    private var person: AvailabilityPerson? { answer.people[conflict.key.person] }
    private var busy: Bool { controller.busy == conflict.id }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            head
            if let note = conflict.note { AvailabilityNote(text: note, lines: 3) }
            Divider().overlay(BS.ink.opacity(0.08))
            if let first = conflict.options.first {
                proposal(first)
            } else if let fallbacks = conflict.fallbacks, !fallbacks.isEmpty {
                fallbackBlocks(fallbacks)
            } else {
                noProposal
            }
            line
        }
        .padding(14)
        .cardSurface()
        .id(conflict.id)
        .accessibilityElement(children: .contain)
    }

    private var head: some View {
        HStack(alignment: .top, spacing: 12) {
            FaceView(name: person?.name ?? "", photo: person?.photo, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                Text(person?.name ?? AvailabilityCopy.nobody).font(.bsBody(17, .semibold)).foregroundStyle(BS.ink)
                Text("no puede el \(conflict.service.lowercasedFirst)").font(.bsBody(14)).foregroundStyle(BS.inkMuted)
            }
            Spacer(minLength: 4)
            AvailabilityStatePill(published: conflict.published)
        }
        .accessibilityElement(children: .combine)
    }

    private func proposal(_ option: AvailabilityOption) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            TeamEyebrow(text: "Propuesta")
            AvailabilitySeatRows(seats: option.seats, answer: answer)
            HStack(spacing: 10) {
                AvailabilityWriteButton(title: "Aplicar", primary: true, busy: busy, enabled: controller.canWrite(conflict.id)) {
                    let body = AvailabilityApplyBody.of(conflict, option: option)
                    Task { await controller.apply(body, service: conflict.service) }
                }
                Button(conflict.options.count > 1 ? "Otras opciones" : "Más") { controller.sheet = .options(conflict) }
                    .buttonStyle(RulesQuietStyle())
            }
        }
        .accessibilityAction(named: "Aplicar") {
            let body = AvailabilityApplyBody.of(conflict, option: option)
            Task { await controller.apply(body, service: conflict.service) }
        }
    }

    private var noProposal: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let none = conflict.none {
                Text("Tiene: \(none.seats.map(\.seat).joined(separator: ", "))").font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                Text(none.message).font(.bsBody(15)).foregroundStyle(BS.negative).fixedSize(horizontal: false, vertical: true)
            }
            serviceAndKeep
        }
    }

    private var serviceAndKeep: some View {
        HStack(spacing: 10) {
            Button(AvailabilityCopy.openService) { controller.sheet = .team(roleId: conflict.key.roleId, date: conflict.key.date) }
                .buttonStyle(RulesQuietStyle())
            AvailabilityWriteButton(title: AvailabilityCopy.keep, busy: busy, enabled: controller.canWrite(conflict.id)) {
                Task { await controller.keep(conflict) }
            }
        }
    }

    private func fallbackBlocks(_ fallbacks: [AvailabilityFallback]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(AvailabilityCopy.fallbackIntro).font(.bsBody(14)).foregroundStyle(BS.warning).fixedSize(horizontal: false, vertical: true)
            ForEach(Array((moreFallbacks ? fallbacks : Array(fallbacks.prefix(2))).enumerated()), id: \.offset) { _, fallback in
                VStack(alignment: .leading, spacing: 8) {
                    AvailabilitySeatRows(seats: fallback.seats, answer: answer)
                    TeamEyebrow(text: "Rompe · \(fallback.breaks.count)", tone: BS.warning)
                    ForEach(Array(fallback.breaks.enumerated()), id: \.offset) { _, rule in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Circle().fill(BS.warning).frame(width: 6, height: 6)
                            Text(rule.line).font(.bsBody(14)).foregroundStyle(BS.ink).fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    Button("Aplicar de todos modos") {
                        controller.sheet = .confirm(AvailabilityConfirm(conflict, fallback: fallback, person: person?.name ?? AvailabilityCopy.nobody))
                    }
                    .buttonStyle(RulesQuietStyle(tone: BS.warning))
                    .disabled(!controller.canWrite(conflict.id))
                    .opacity(controller.canWrite(conflict.id) ? 1 : 0.4)
                    .accessibilityHint("Pide confirmación")
                }
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(BS.warning).frame(width: 2) }
            }
            if fallbacks.count > 2, !moreFallbacks {
                Button("Ver \(fallbacks.count - 2) opci\(fallbacks.count - 2 == 1 ? "ón" : "ones") más") { moreFallbacks = true }
                    .buttonStyle(RulesQuietStyle())
            }
            serviceAndKeep
        }
    }

    @ViewBuilder
    private var line: some View {
        switch controller.strips[conflict.id] {
        case .refused(let text)?:
            TeamStrip(text: text, tone: BS.negative)
        case .unknown?:
            AvailabilityUnknown(controller: controller, id: conflict.id)
        case .settled(let text)?:
            TeamStrip(text: text, tone: BS.positive)
        case nil:
            EmptyView()
        }
    }
}

/// «No sabemos si se guardó.» · «Comprobar».
struct AvailabilityUnknown: View {
    @Bindable var controller: AvailabilityController
    let id: String

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            Text(AvailabilityCopy.unknown).font(.bsBody(14, .semibold)).foregroundStyle(BS.warning)
            Spacer(minLength: 4)
            Button {
                Task { await controller.check(id) }
            } label: {
                if controller.checking == id { ProgressView().controlSize(.small) } else { Text(AvailabilityCopy.check) }
            }
            .buttonStyle(RulesQuietStyle(tone: BS.warning))
            .disabled(controller.checking != nil || controller.busy != nil)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.warning.opacity(0.12)))
    }
}

/// A strip whose card is gone (UX §8): the refusal, or «Ya no está pendiente.»
private struct AvailabilityLine: View {
    let strip: AvailabilityController.Strip
    let close: () -> Void

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            switch strip {
            case .refused(let text): TeamStrip(text: text, tone: BS.negative)
            case .settled(let text): TeamStrip(text: text, tone: BS.positive)
            case .unknown: TeamStrip(text: AvailabilityCopy.unknown, tone: BS.warning)
            }
            Button(action: close) { Image(systemName: "xmark").font(.system(size: 13, weight: .semibold)) }
                .buttonStyle(PressStyle())
                .foregroundStyle(BS.inkDim)
                .frame(width: 44, height: 44)
                .accessibilityLabel("Cerrar")
        }
    }
}

// MARK: Pieces shared by the lenses and the sheets

/// The seat rows of an option: «Lead → (face) Marisela  pasa de BGV», «Bass → ( ╌ ) queda vacío».
struct AvailabilitySeatRows: View {
    let seats: [AvailabilitySeat]
    let answer: AvailabilityAnswer
    /// S1: the names that differ from the proposal in `ink` semibold, the rest muted.
    var emphasize: Set<String>?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(seats) { seat in
                HStack(spacing: 8) {
                    Text(seat.seat)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                        .frame(width: 64, alignment: .leading)
                    Text("→").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    if let token = seat.to {
                        let person = answer.people[token]
                        FaceView(name: person?.name ?? "", photo: person?.photo, size: 28)
                            .overlay(Circle().strokeBorder(BS.positive, lineWidth: 2))
                        Text(person?.name ?? AvailabilityCopy.nobody)
                            .font(.bsBody(15, emphasized(seat) ? .semibold : .regular))
                            .foregroundStyle(emphasized(seat) ? BS.ink : BS.inkMuted)
                            .lineLimit(1)
                        if let from = seat.movedFrom {
                            Text("pasa de \(from)").font(.bsBody(13)).foregroundStyle(BS.inkDim).lineLimit(1)
                        }
                    } else {
                        Circle()
                            .strokeBorder(BS.warning, style: StrokeStyle(lineWidth: 1.5, dash: [3, 3]))
                            .frame(width: 28, height: 28)
                        Text(AvailabilityCopy.emptySeat).font(.bsBody(15)).foregroundStyle(BS.warning)
                    }
                    Spacer(minLength: 0)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label(seat))
            }
        }
    }

    private func emphasized(_ seat: AvailabilitySeat) -> Bool { emphasize.map { $0.contains(seat.rowId) } ?? true }

    private func label(_ seat: AvailabilitySeat) -> String {
        guard let token = seat.to else { return "\(seat.seat), \(AvailabilityCopy.emptySeat)" }
        let name = answer.name(token)
        return seat.movedFrom.map { "\(seat.seat), \(name), pasa de \($0)" } ?? "\(seat.seat), \(name)"
    }
}

/// The day's note: glyph + the person's words.
struct AvailabilityNote: View {
    let text: String
    var lines: Int?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "text.bubble").font(.system(size: 12))
            Text("«\(text)»").font(.bsBody(14)).lineLimit(lines).fixedSize(horizontal: false, vertical: true)
        }
        .foregroundStyle(BS.inkDim)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Nota: \(text)")
    }
}

struct AvailabilityStatePill: View {
    let published: Bool

    var body: some View {
        Text(AvailabilityCopy.state(published))
            .font(.bsBody(12, .semibold))
            .foregroundStyle(published ? BS.accent : BS.inkDim)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .overlay(Capsule().strokeBorder((published ? BS.accent : BS.inkDim).opacity(0.5), lineWidth: 1))
    }
}

/// A write button: its own spinner and «Guardando…» while it runs; every other write dims meanwhile.
struct AvailabilityWriteButton: View {
    let title: String
    var primary = false
    let busy: Bool
    let enabled: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if busy { ProgressView().controlSize(.small) }
                Text(busy ? AvailabilityCopy.saving : title)
            }
        }
        .modifier(AvailabilityButtonLook(primary: primary))
        .disabled(!enabled || busy)
        .opacity(enabled || busy ? 1 : 0.4)
    }
}

private struct AvailabilityButtonLook: ViewModifier {
    let primary: Bool

    func body(content: Content) -> some View {
        if primary {
            content.buttonStyle(BrandButtonStyle())
        } else {
            content.buttonStyle(RulesQuietStyle())
        }
    }
}

/// A mark of the matrix (UX §6): a shape and a tone per state.
struct AvailabilityMarkView: View {
    let mark: AvailabilityMark
    var size: CGFloat = 22

    var body: some View {
        ZStack {
            switch mark {
            case .conflict:
                Circle().fill(BS.negative.opacity(0.22))
                Text("!").font(.system(size: size * 0.6, weight: .bold)).foregroundStyle(BS.negative)
            case .assigned:
                Circle().strokeBorder(BS.accent, lineWidth: 1.5)
                Image(systemName: "checkmark").font(.system(size: size * 0.45, weight: .bold)).foregroundStyle(BS.accent)
            case .away:
                Circle().strokeBorder(BS.warning, lineWidth: 1.5)
                Image(systemName: "xmark").font(.system(size: size * 0.42, weight: .bold)).foregroundStyle(BS.warning)
            case .none:
                Circle().fill(BS.inkDim).frame(width: size * 0.22, height: size * 0.22)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

/// The legend: the four marks with their words.
struct AvailabilityLegend: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(AvailabilityMark.allCases, id: \.self) { mark in
                HStack(spacing: 10) {
                    AvailabilityMarkView(mark: mark)
                    Text(mark.words).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                }
            }
        }
    }
}

// MARK: D2 — «Fechas»

private enum DatesFilter: Hashable { case all, conflict, away }
private enum PeopleFilter: Hashable { case all, conflict, marked }

private struct AvailabilityDatesLens: View {
    @Bindable var controller: AvailabilityController
    let answer: AvailabilityAnswer
    @State private var filter: DatesFilter = .all

    private var services: [AvailabilityOverview.Service] {
        switch filter {
        case .all: answer.overview.services
        case .conflict: answer.overview.services.filter { !$0.conflicts.isEmpty }
        case .away: answer.overview.services.filter { !$0.marked.isEmpty }
        }
    }

    var body: some View {
        if answer.overview.services.isEmpty {
            Text(AvailabilityCopy.noServices).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
        } else {
            BrandSegments(
                segments: [
                    .init(value: DatesFilter.all, label: "Todos"),
                    .init(value: DatesFilter.conflict, label: "Con conflicto", count: answer.overview.services.filter { !$0.conflicts.isEmpty }.count),
                    .init(value: DatesFilter.away, label: "Alguien no puede", count: answer.overview.services.filter { !$0.marked.isEmpty }.count),
                ],
                selection: $filter
            )
            ForEach(months) { month in
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: month.title, hairline: true)
                    ForEach(month.services) { service in
                        Button { controller.sheet = .service(service.roleId) } label: {
                            AvailabilityServiceCard(answer: answer, service: service)
                        }
                        .buttonStyle(CardPressStyle())
                    }
                }
            }
        }
    }

    private struct Month: Identifiable {
        let title: String
        var services: [AvailabilityOverview.Service]
        var id: String { title }
    }

    private var months: [Month] {
        var out: [Month] = []
        for s in services {
            let title = ServiceDay.monthHeader(s.date)
            if out.last?.title == title { out[out.count - 1].services.append(s) } else { out.append(Month(title: title, services: [s])) }
        }
        return out
    }
}

private struct AvailabilityServiceCard: View {
    let answer: AvailabilityAnswer
    let service: AvailabilityOverview.Service

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 12) {
                MiniLeaf(date: service.date, tone: service.tone)
                VStack(alignment: .leading, spacing: 3) {
                    Text(service.service).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink).multilineTextAlignment(.leading)
                    Text(countLine).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                }
                Spacer(minLength: 4)
                AvailabilityStatePill(published: service.published)
            }
            ForEach(service.conflicts, id: \.person) { marked in
                let person = answer.people[marked.person]
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    AvailabilityMarkView(mark: .conflict, size: 18)
                    Text(person?.name ?? AvailabilityCopy.nobody).font(.bsBody(14, .semibold)).foregroundStyle(marked.kept ? BS.inkDim : BS.ink)
                    Text("— \(service.seats(of: marked.person).map(\.label).joined(separator: ", "))").font(.bsBody(13)).foregroundStyle(BS.inkDim).lineLimit(1)
                    if marked.kept {
                        Text("se queda así").font(.bsBody(11, .semibold)).foregroundStyle(BS.inkDim)
                            .padding(.horizontal, 6).padding(.vertical, 2)
                            .overlay(Capsule().strokeBorder(BS.inkDim.opacity(0.5), lineWidth: 1))
                    }
                }
                if let note = marked.note { AvailabilityNote(text: note, lines: 1).padding(.leading, 26) }
            }
            if !service.away.isEmpty {
                HStack(spacing: 8) {
                    AvailabilityMarkView(mark: .away, size: 18)
                    FaceStack(people: service.away.prefix(4).map { faceOf($0.person) }, max: 4, size: 22)
                    Text(AvailabilityCopy.cannot(service.away.map { answer.name($0.person) }))
                        .font(.bsBody(13)).foregroundStyle(BS.inkMuted).lineLimit(2)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BS.card)
        .overlay(alignment: .leading) {
            if !service.conflicts.filter({ !$0.kept }).isEmpty { Rectangle().fill(BS.negative).frame(width: 3) }
        }
        .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var countLine: String {
        let n = service.assigned.count
        let assigned = n == 1 ? "1 asignado" : "\(n) asignados"
        let away = service.marked.count
        if away == 0 { return "\(assigned) · nadie marcó este día" }
        return "\(assigned) · \(away) no \(away == 1 ? "puede" : "pueden")"
    }

    private func faceOf(_ token: String) -> AppPerson {
        let p = answer.people[token]
        return AppPerson(name: p?.name ?? "", seat: "", photo: p?.photo, mine: false)
    }
}

// MARK: D3 — «Personas»

private struct AvailabilityPeopleLens: View {
    @Bindable var controller: AvailabilityController
    let answer: AvailabilityAnswer
    @State private var query = ""
    @State private var filter: PeopleFilter = .all

    private func conflicts(_ token: String) -> Int {
        answer.overview.services.filter { s in s.conflicts.contains { $0.person == token } }.count
    }

    private var rows: [AvailabilityOverview.Person] {
        let q = query.trimmingCharacters(in: .whitespaces).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es_MX"))
        return answer.overview.people.filter { p in
            switch filter {
            case .all: break
            case .conflict: if conflicts(p.person) == 0 { return false }
            case .marked: if p.marked.isEmpty { return false }
            }
            guard !q.isEmpty else { return true }
            return answer.name(p.person).folding(options: [.diacriticInsensitive, .caseInsensitive], locale: Locale(identifier: "es_MX")).contains(q)
        }
    }

    var body: some View {
        if answer.overview.people.isEmpty {
            Text(answer.overview.services.isEmpty ? AvailabilityCopy.noServices : AvailabilityCopy.noPeople)
                .font(.bsBody(15)).foregroundStyle(BS.inkMuted)
        } else {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(BS.inkDim)
                TextField("Buscar persona", text: $query)
                    .font(.bsBody(16))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.05)))
            BrandSegments(
                segments: [
                    .init(value: PeopleFilter.all, label: "Todos"),
                    .init(value: PeopleFilter.conflict, label: "Con conflicto", count: answer.overview.people.filter { conflicts($0.person) > 0 }.count),
                    .init(value: PeopleFilter.marked, label: "Marcaron fechas", count: answer.overview.people.filter { !$0.marked.isEmpty }.count),
                ],
                selection: $filter
            )
            if rows.isEmpty {
                Text(AvailabilityCopy.noMatch).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
            VStack(spacing: 0) {
                ForEach(rows) { row in
                    Button { controller.sheet = .person(row.person) } label: {
                        AvailabilityPersonRow(answer: answer, row: row, conflicts: conflicts(row.person))
                    }
                    .buttonStyle(CardPressStyle())
                    Divider().overlay(BS.ink.opacity(0.08))
                }
            }
            AvailabilityLegend().padding(.top, 8)
        }
    }
}

private struct AvailabilityPersonRow: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let answer: AvailabilityAnswer
    let row: AvailabilityOverview.Person
    let conflicts: Int

    private var serves: Int { answer.overview.services.filter { s in s.assigned.contains { $0.person == row.person } }.count }
    private var conflictDays: Set<String> {
        Set(answer.overview.services.filter { s in s.conflicts.contains { $0.person == row.person } }.map(\.date))
    }

    var body: some View {
        let person = answer.people[row.person]
        HStack(alignment: .top, spacing: 12) {
            FaceView(name: person?.name ?? "", photo: person?.photo, size: 36)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(person?.name ?? AvailabilityCopy.nobody).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    Spacer(minLength: 4)
                    Text(conflicts > 0 ? AvailabilityCopy.conflicts(conflicts) : "Sirve \(serves)")
                        .font(.bsBody(13, conflicts > 0 ? .semibold : .regular))
                        .foregroundStyle(conflicts > 0 ? BS.negative : BS.inkDim)
                }
                if !row.run.isEmpty {
                    run.font(.bsBody(14)).lineLimit(2)
                }
                if typeSize.isAccessibilitySize {
                    Text("Sirve \(serves) · no puede \(row.marked.count) · \(AvailabilityCopy.conflicts(conflicts))")
                        .font(.bsBody(13)).foregroundStyle(BS.inkDim)
                } else {
                    HStack(spacing: 2) {
                        ForEach(answer.overview.services) { service in
                            AvailabilityMarkView(mark: answer.state(row.person, on: service), size: 20)
                        }
                    }
                }
            }
        }
        .padding(.vertical, 10)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(person?.name ?? ""). Sirve \(serves). \(conflicts > 0 ? AvailabilityCopy.conflicts(conflicts) : "Sin conflictos").")
    }

    /// «No puede: » + the server's run, a conflicting day in `negative` semibold.
    private var run: Text {
        row.run.reduce(Text("No puede: ").foregroundColor(BS.inkMuted)) { text, part in
            if let iso = part.iso, conflictDays.contains(iso) {
                return text + Text(part.text).foregroundColor(BS.negative).bold()
            }
            return text + Text(part.text).foregroundColor(BS.inkMuted)
        }
    }
}
