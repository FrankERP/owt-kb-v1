import SwiftUI

// «Clases del grupo» on the iPhone (ADR-0091 J2b, spec D5–D6): the third section of «Planear Jóvenes», the web's
// `GroupClasses` — the group chips, the roster with its count, the class cards with «Hecho» and their menu (Editar ·
// No hubo clase: recorrer · Cambiar con…), and the four sheets (a class, «Nuevo libro», «Recorrer», «Cambiar con…»).
// Drawn in J1's card language; a group's colour is identity only (rail, date leaf, chip dot), never a state.

// MARK: How a write ends (D5)

enum ClassesEnd {
    /// The class sheet's save or delete: J2a's table in a class's words.
    static func sheet(_ write: PlannerWrite, created: Bool, deleting: Bool, published: Bool = true) -> PlannerSheetEnd {
        switch write {
        case .saved:
            if !deleting, !published { return .close(toast: .good(ClassesCopy.savedDraft), month: nil) }
            return .close(toast: .good(deleting ? ClassesCopy.deleted : created ? ClassesCopy.created : ClassesCopy.saved), month: nil)
        case .alreadyCreated: return .close(toast: .info(ClassesCopy.alreadyCreated), month: nil)
        case .stale: return .close(toast: .bad(ClassesCopy.stale), month: nil)
        case .gone: return .close(toast: .bad(ClassesCopy.gone), month: nil)
        case .notAllowed(let text), .refused(let text): return .stay(text)
        case .notRun: return .stay(PlannerCopy.notRun)
        case .noAccess: return .lost
        case .unknown: return created && !deleting ? .frozen(PlannerCopy.unknownCreate) : .settled(PlannerCopy.unknownEdit)
        }
    }

    /// «Recorrer» and «Cambiar con…»: a held later class or a class that can no longer move stays on the sheet with
    /// the writer's words; a changed roster closes and reads again; a lost answer is NEVER repeated (a repeated shift
    /// answers 409, a repeated swap would trade back): it closes and reads.
    static func action(_ write: PlannerWrite, success: String) -> PlannerSheetEnd {
        switch write {
        case .saved: return .close(toast: .good(success), month: nil)
        case .alreadyCreated, .stale: return .close(toast: .bad(ClassesCopy.shiftChanged), month: nil)
        case .gone: return .close(toast: .bad(ClassesCopy.gone), month: nil)
        case .notAllowed(let text), .refused(let text): return .stay(text)
        case .notRun: return .stay(PlannerCopy.notRun)
        case .noAccess: return .lost
        case .unknown: return .close(toast: .bad(ClassesCopy.unknownWrite), month: nil)
        }
    }
}

// MARK: Pieces

extension View {
    /// `JovenesQuietStyle`'s look for a `Menu`'s label (a menu does not take a button style).
    fileprivate func quietCapsule() -> some View {
        font(.bsBody(15, .semibold))
            .foregroundStyle(BS.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Capsule().fill(BS.ink.opacity(0.05)))
            .overlay(Capsule().strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
            .contentShape(Capsule())
    }
}

/// A pill for a group: its dot (identity), its name; filled when chosen.
private struct ClassesGroupChip: View {
    let group: ClassesGroup
    let on: Bool
    let action: () -> Void

    var body: some View {
        let tone = JovenesTone.color(group.id)
        Button(action: action) {
            HStack(spacing: 7) {
                Circle().fill(tone).frame(width: 8, height: 8)
                Text(group.name).font(.bsBody(15, on ? .semibold : .regular))
            }
            .foregroundStyle(on ? BS.ink : BS.inkMuted)
            .padding(.horizontal, 14)
            .frame(minHeight: 40)
            .background(Capsule().fill(on ? tone.opacity(0.16) : BS.ink.opacity(0.04)))
            .overlay(Capsule().strokeBorder(on ? tone : BS.ink.opacity(0.14), lineWidth: on ? 1.5 : 1))
            .contentShape(Capsule())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(group.name)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// «Libro» / «Corazón» beside the title; «Corazón» in the group's colour, as the web's chip.
private struct ClassTrackChip: View {
    let track: ClassTrack
    let tone: Color

    var body: some View {
        let accent = track == .corazon
        Text(track.label)
            .font(.bsBody(12, .semibold))
            .foregroundStyle(accent ? tone : BS.inkMuted)
            .padding(.horizontal, 9)
            .padding(.vertical, 3)
            .background(Capsule().fill(accent ? tone.opacity(0.12) : BS.ink.opacity(0.05)))
            .overlay(Capsule().strokeBorder(accent ? tone.opacity(0.4) : BS.ink.opacity(0.15), lineWidth: 1))
            .fixedSize()
    }
}

/// The card's «Hecho»: a round check with 44 pt of room. No optimistic flip: the card greys while the door runs.
private struct ClassDoneButton: View {
    let card: ClassCard
    let enabled: Bool
    let running: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 10) {
                ZStack {
                    Circle()
                        .fill(card.done ? BS.positive : .clear)
                        .overlay(Circle().strokeBorder(card.done ? BS.positive : BS.ink.opacity(0.35), lineWidth: 1.5))
                        .frame(width: 26, height: 26)
                    if running {
                        ProgressView().controlSize(.mini)
                    } else if card.done {
                        Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(BS.base)
                    }
                }
                Text("Hecho").font(.bsBody(15)).foregroundStyle(card.done ? BS.ink : BS.inkMuted)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(!enabled)
        .opacity(enabled || running ? 1 : 0.5)
        .accessibilityLabel("Hecho: \(card.heading), \(ServiceDay.longLabel(card.date))")
        .accessibilityAddTraits(card.done ? .isSelected : [])
        .haptic(.done, trigger: card.done) { _, now in now }
    }
}

/// One class (the web's card): date leaf, title with its track, the responsable's face, the marked-day note, the
/// clock and place, the notes; under a hairline, «Hecho» and the options.
struct ClassCardView: View {
    let card: ClassCard
    /// «Cambiar con…» has someone to trade with.
    let canSwap: Bool
    /// Some class's «Hecho» is on the way (every box waits, A9).
    let ticking: Bool
    /// This class's «Hecho» is the one on the way.
    let running: Bool
    let act: (JovenesClassesContent.Action) -> Void

    var body: some View {
        let tone = JovenesTone.color(card.form.group)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top, spacing: 14) {
                JovenesDateLeaf(date: card.date, color: tone)
                VStack(alignment: .leading, spacing: 8) {
                    Text(card.heading.uppercased())
                        .font(.bsDisplay(22))
                        .tracking(0.44)
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                    if !card.isGap || !card.published {
                        FlowLayout(spacing: 6, lineSpacing: 6) {
                            if !card.isGap { ClassTrackChip(track: card.track, tone: tone) }
                            if !card.published { PlannerStatePill(published: false) }
                        }
                    }
                    if !card.isGap {
                        HStack(spacing: 8) {
                            if let face = card.responsable {
                                FaceView(name: face.name, photo: face.photo, mine: face.mine, size: 28)
                                Text(face.name).font(.bsBody(15)).foregroundStyle(face.mine ? BS.positive : BS.ink)
                            } else {
                                Text("Sin responsable").font(.bsBody(15)).foregroundStyle(BS.inkDim)
                            }
                        }
                        PlannerAwayNote(names: card.awayNames)
                        PlannerMeta(time: card.time, arrival: nil, place: card.place)
                    }
                    if let notes = card.notes { PlannerNotes(text: notes) }
                }
            }
            .accessibilityElement(children: .combine)
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.top, 14).padding(.bottom, 6)
            HStack(spacing: 8) {
                if !card.isGap {
                    ClassDoneButton(card: card, enabled: card.rev != nil && !ticking, running: running) { act(.done(card)) }
                }
                Spacer(minLength: 8)
                Menu {
                    Button { act(.edit(card)) } label: { Label("Editar", systemImage: "pencil") }
                    if card.open {
                        Button { act(.shift(card)) } label: { Label("No hubo clase: recorrer", systemImage: "calendar.badge.clock") }
                        if canSwap {
                            Button { act(.swap(card)) } label: { Label("Cambiar con…", systemImage: "arrow.left.arrow.right") }
                        }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text("Opciones")
                        Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold))
                    }
                    .quietCapsule()
                }
                .disabled(card.rev == nil)
                .opacity(card.rev == nil ? 0.45 : 1)
                .accessibilityLabel("Opciones de \(card.heading), \(ServiceDay.longLabel(card.date))")
            }
            if card.rev == nil { PlannerNoRevNote().padding(.top, 6) }
        }
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .jovenesRail([card.form.group], muted: !card.published)
        .opacity(card.isGap ? 0.75 : 1)
        .opacity(running ? 0.6 : 1)
    }
}

// MARK: The section (D6)

/// The section's content, apart from the controller so a test can draw it.
struct JovenesClassesContent: View {
    enum Action {
        case retry
        case group(String)
        case roster(String)
        case togglePast
        case newClass
        case newBook
        case edit(ClassCard)
        case done(ClassCard)
        case shift(ClassCard)
        case swap(ClassCard)
    }

    let phase: JovenesClassesController.Phase
    var reloadFailed = false
    var moving = false
    var picked: String?
    var showPast = false
    var ticking: String?
    let act: (Action) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                SheetTitle(text: "Clases del grupo", hairline: true)
                Text("El rol de clases de cada grupo, por libro.").font(.bsBody(14)).foregroundStyle(BS.inkMuted)
            }
            .padding(.top, 28)
            switch phase {
            case .loading:
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(0..<3, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                            .fill(BS.ink.opacity(0.05))
                            .frame(height: 132)
                    }
                }
                .padding(.top, 16)
                .accessibilityLabel("Cargando las clases")
            case .failed:
                VStack(alignment: .leading, spacing: 16) {
                    quiet(ClassesCopy.failed)
                    Button("Intentar de nuevo") { act(.retry) }.buttonStyle(BrandButtonStyle())
                }
                .padding(.top, 12)
            case .notAllowed(let words):
                quiet(words)
            case .unavailable:
                quiet(JovenesCopy.unavailable)
            case .loaded(let body):
                loaded(body)
            }
        }
    }

    @ViewBuilder
    private func loaded(_ body: ClassesBody) -> some View {
        HStack(spacing: 8) {
            Button { act(.newClass) } label: { Label("Nueva clase", systemImage: "plus") }
                .buttonStyle(JovenesQuietStyle())
            Button { act(.newBook) } label: { Label("Nuevo libro", systemImage: "books.vertical") }
                .buttonStyle(JovenesQuietStyle())
        }
        .padding(.top, 14)
        if reloadFailed {
            HStack(spacing: 10) {
                Image(systemName: "wifi.exclamationmark")
                Text(ClassesCopy.reloadFailed).font(.bsBody(14))
            }
            .foregroundStyle(BS.warning)
            .padding(.top, 12)
        }
        if body.groups.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(body.groups) { g in
                        ClassesGroupChip(group: g, on: g.id == body.group) { act(.group(g.id)) }
                            .disabled(ticking != nil || moving)
                    }
                    if moving { ProgressView().padding(.leading, 4) }
                }
                .padding(.vertical, 2)
            }
            .scrollClipDisabled()
            .haptic(.pick, trigger: body.group)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Grupo")
            .padding(.top, 16)
        }
        if let roster = body.roster(picked) {
            rosterView(roster, body: body)
        } else {
            VStack(spacing: 12) {
                Image(systemName: "calendar.badge.exclamationmark").font(.system(size: 24)).foregroundStyle(BS.inkDim)
                Text(ClassesCopy.empty(body.groupName))
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 40)
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.16), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            )
            .padding(.top, 16)
        }
    }

    @ViewBuilder
    private func rosterView(_ roster: ClassRoster, body: ClassesBody) -> some View {
        let tone = JovenesTone.color(body.group)
        HStack(alignment: .bottom, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(body.groupName.uppercased()).font(.bsLabel(11)).tracking(1.5).foregroundStyle(tone)
                Text(roster.series.uppercased())
                    .font(.bsDisplay(28))
                    .tracking(0.56)
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text(ClassesCopy.held(roster.held, of: roster.total)).font(.bsBody(14)).foregroundStyle(BS.inkDim)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 8)
            if body.rosters.count > 1 {
                Menu {
                    ForEach(body.rosters) { r in
                        Button { act(.roster(r.series)) } label: {
                            if r.series == roster.series { Label(r.series, systemImage: "checkmark") } else { Text(r.series) }
                        }
                    }
                } label: {
                    HStack(spacing: 6) {
                        Text("Rol")
                        Image(systemName: "chevron.up.chevron.down").font(.system(size: 11, weight: .semibold))
                    }
                    .quietCapsule()
                }
                .accessibilityLabel("Rol: \(roster.series)")
            }
        }
        .padding(.top, 20)
        if !roster.past.isEmpty {
            Button { act(.togglePast) } label: {
                HStack(spacing: 6) {
                    Image(systemName: "chevron.down")
                        .font(.system(size: 12, weight: .semibold))
                        .rotationEffect(.degrees(showPast ? 180 : 0))
                    Text("Anteriores (\(roster.past.count))").font(.bsBody(15, .semibold))
                }
                .foregroundStyle(BS.inkMuted)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityValue(showPast ? "abiertas" : "cerradas")
            .padding(.top, 10)
            if showPast {
                cards(roster.past, roster: roster)
            }
        }
        if roster.months.isEmpty {
            Text(ClassesCopy.nothingAhead).font(.bsBody(15)).foregroundStyle(BS.inkMuted).padding(.top, 16)
        } else {
            ForEach(roster.months) { m in
                Text(m.label.uppercased())
                    .font(.bsLabel(12))
                    .tracking(1.7)
                    .foregroundStyle(BS.inkDim)
                    .padding(.top, 22)
                    .padding(.bottom, 10)
                    .accessibilityAddTraits(.isHeader)
                cards(m.classes, roster: roster)
            }
        }
    }

    private func cards(_ list: [ClassCard], roster: ClassRoster) -> some View {
        VStack(spacing: 12) {
            ForEach(list) { card in
                ClassCardView(
                    card: card,
                    canSwap: !ClassesChecks.swapCandidates(roster, card).isEmpty,
                    ticking: ticking != nil,
                    running: ticking == card.token,
                    act: act
                )
            }
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .padding(.vertical, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Which class sheet is open.
enum ClassesSheet: Identifiable {
    /// The body as it was when the sheet opened: a later read that fails or refuses never blanks an open sheet.
    case klass(ClassForm, stored: ClassCard?, token: String, body: ClassesBody)
    case book(BookForm, body: ClassesBody)
    case shift(ClassCard)
    case swap(ClassCard, candidates: [ClassCard])

    var id: String {
        switch self {
        case .klass(_, _, let token, _): "class-\(token)"
        case .book: "book"
        case .shift(let card): "shift-\(card.token)"
        case .swap(let card, _): "swap-\(card.token)"
        }
    }
}

/// The section with its sheets, on the planner's screen.
struct JovenesClassesSection: View {
    @Environment(AppModel.self) private var model
    let controller: JovenesClassesController
    @State private var sheet: ClassesSheet?

    var body: some View {
        JovenesClassesContent(
            phase: controller.phase,
            reloadFailed: controller.reloadFailed,
            moving: controller.moving,
            picked: controller.picked,
            showPast: controller.showPast,
            ticking: controller.ticking,
            act: act
        )
        .task { await controller.loadIfNeeded() }
        .sheet(item: $sheet) { item in sheetView(item) }
    }

    private func act(_ action: JovenesClassesContent.Action) {
        if case .retry = action {
            Task { await controller.retry() }
            return
        }
        guard let body = controller.body else { return }
        switch action {
        case .retry:
            break
        case .group(let id):
            Task { await controller.show(group: id) }
        case .roster(let series):
            controller.picked = series
            controller.showPast = false
        case .togglePast:
            withAnimation(Motion.slide) { controller.showPast.toggle() }
        case .newClass:
            // The web's `openClass(null)`: the roster on screen, today's date, the group's defaults.
            var form = body.newClass
            form.series = body.roster(controller.picked)?.series ?? ""
            sheet = .klass(form, stored: nil, token: PlannerSheet.newToken(), body: body)
        case .newBook:
            sheet = .book(body.newBook, body: body)
        case .edit(let card):
            sheet = .klass(card.form, stored: card, token: card.token, body: body)
        case .done(let card):
            Task { await controller.toggleDone(card) { model.toast = $0 } }
        case .shift(let card):
            sheet = .shift(card)
        case .swap(let card):
            guard let roster = body.roster(controller.picked) else { return }
            sheet = .swap(card, candidates: ClassesChecks.swapCandidates(roster, card))
        }
    }

    @ViewBuilder
    private func sheetView(_ item: ClassesSheet) -> some View {
        switch item {
        case .klass(let form, let stored, let token, let body):
            ClassSheet(controller: controller, body: body, form: form, stored: stored, token: token)
        case .book(let form, let body):
            BookSheet(controller: controller, body: body, form: form)
        case .shift(let card):
            ShiftSheet(controller: controller, card: card)
        case .swap(let card, let candidates):
            SwapSheet(controller: controller, card: card, candidates: candidates)
        }
    }
}

// MARK: Sheet pieces

/// Acts on a sheet's end: close with a toast and a fresh read, stay with words, or the account lost Jóvenes.
@MainActor
@Observable
final class ClassSheetState {
    var message: String?
    var saving = false
    var confirmDelete = false
    /// An unknown create: the form is frozen, «Intentar de nuevo» repeats it with the same token.
    var frozen = false
    /// An unknown edit or delete: «Guardar» stays off until the sheet is closed.
    var settled = false

    /// True when the sheet should close.
    func apply(_ end: PlannerSheetEnd, controller: JovenesClassesController, toast: (AppToast) -> Void) async -> Bool {
        switch end {
        case .close(let line, _):
            toast(line)
            Task { await controller.reload() }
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

/// «Tipo»: the three tracks as pills; «Corazón» explains itself (the web's `TrackPicker`).
private struct ClassTrackPicker: View {
    @Binding var track: ClassTrack
    let tone: Color
    var disabled = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("TIPO").font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            FlowLayout(spacing: 8, lineSpacing: 8) {
                ForEach(ClassTrack.allCases, id: \.self) { t in
                    let on = t == track
                    Button { track = t } label: {
                        Text(t.label)
                            .font(.bsBody(15, on ? .semibold : .regular))
                            .foregroundStyle(on ? BS.ink : BS.inkMuted)
                            .padding(.horizontal, 14)
                            .frame(minHeight: 40)
                            .background(Capsule().fill(on ? tone.opacity(0.16) : BS.ink.opacity(0.04)))
                            .overlay(Capsule().strokeBorder(on ? tone : BS.ink.opacity(0.14), lineWidth: on ? 1.5 : 1))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(PressStyle())
                    .disabled(disabled)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .haptic(.pick, trigger: track)
            if track == .corazon {
                Text(ClassesCopy.corazonHelp).font(.bsBody(13)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// A whole number with a field and − / + (the web's numeric inputs).
private struct ClassesNumberRow: View {
    let label: String
    @Binding var value: Int
    let range: ClosedRange<Int>
    var disabled = false

    var body: some View {
        HStack(spacing: 12) {
            Text(label).font(.bsBody(17)).foregroundStyle(BS.ink)
            Spacer(minLength: 8)
            TextField("", text: Binding(
                get: { value == 0 ? "" : String(value) },
                set: { value = Int(String($0.filter { $0.isASCII && $0.isNumber }.prefix(3))) ?? 0 }
            ))
            .keyboardType(.numberPad)
            .multilineTextAlignment(.trailing)
            .font(.bsBody(17, .semibold))
            .monospacedDigit()
            .frame(width: 56)
            .padding(.vertical, 8)
            .padding(.horizontal, 8)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
            .accessibilityLabel(label)
            Stepper(label, value: Binding(get: { min(max(value, range.lowerBound), range.upperBound) }, set: { value = $0 }), in: range)
                .labelsHidden()
        }
        .disabled(disabled)
    }
}

// MARK: One class (create, edit, delete)

struct ClassSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesClassesController
    let body_: ClassesBody
    let stored: ClassCard?
    let token: String
    @State private var form: ClassForm
    @State private var opened: ClassForm
    @State private var state = ClassSheetState()
    @State private var confirmDiscard = false
    /// How a save that made the class visible ended, said in this sheet as a meeting's is.
    @State private var published: PublishedEnd?

    init(controller: JovenesClassesController, body: ClassesBody, form: ClassForm, stored: ClassCard?, token: String) {
        self.controller = controller
        body_ = body
        self.stored = stored
        self.token = token
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    private var locked: Bool { state.saving || state.frozen || state.settled }
    private var dirty: Bool { form != opened }
    private var tone: Color { JovenesTone.color(form.group) }
    /// The group's other rosters, offered under «Rol» (the web's suggestions).
    private var suggestions: [String] {
        body_.rosters.map(\.series).filter { $0 != JovenesText.trim(form.series) }
    }

    var body: some View {
        if let published { PublishedEndView(end: published) { dismiss() } } else { editor }
    }

    private var editor: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 10) {
                        PlannerField(label: "Rol (libro)", placeholder: "Por ejemplo, El Caos Dentro de Mi", text: $form.series, limit: 80, disabled: locked)
                        if !suggestions.isEmpty {
                            FlowLayout(spacing: 6, lineSpacing: 6) {
                                ForEach(suggestions, id: \.self) { s in
                                    Button { form.series = s } label: { JovenesChip(text: s) }
                                        .buttonStyle(PressStyle())
                                        .disabled(locked)
                                        .accessibilityLabel("Usar el rol \(s)")
                                }
                            }
                        }
                    }
                    PlannerDateField(label: "Fecha", date: $form.date, disabled: locked)
                    PlannerClockField(label: "Hora", value: $form.time, fallback: "11:40", disabled: locked)
                    PlannerField(
                        label: "Título",
                        placeholder: form.track == .sinClase ? "No hubo clase" : "Por ejemplo, Cap 5",
                        text: $form.title, limit: 80, disabled: locked
                    )
                    ClassTrackPicker(track: $form.track, tone: tone, disabled: locked)
                    if form.track != .sinClase {
                        PersonPickRow(
                            label: "Responsable",
                            member: form.responsable.member,
                            typedName: form.responsable.name,
                            storedName: form.responsable.storedName,
                            people: body_.pickerPeople,
                            date: form.date,
                            allowsTyped: true,
                            disabled: locked,
                            pick: { choice in
                                switch choice {
                                case .nobody: form.responsable.member = nil; form.responsable.name = nil
                                case .member(let t): form.responsable.member = t; form.responsable.name = nil
                                case .typed: form.responsable.member = nil; form.responsable.name = ""
                                }
                            },
                            onType: { form.responsable.name = $0 }
                        )
                    }
                    PlannerField(label: "Lugar", placeholder: "Por ejemplo, Oasis Tepepan", text: $form.place, limit: 120, disabled: locked)
                    PlannerField(label: "Notas", placeholder: "", text: $form.notes, limit: 2000, oneLine: false, disabled: locked)
                    PlannerPublishedRow(published: $form.published, note: ClassesCopy.published, disabled: locked)
                    if let message = state.message { plannerLine(message, tone: BS.negative) }
                    actions
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(stored == nil ? "Nueva clase · \(body_.groupName)" : "Editar clase")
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
        // A create we could not confirm may have landed: read the roster so it shows if it did.
        if state.frozen { Task { await controller.reload() } }
        dismiss()
    }

    @ViewBuilder
    private var actions: some View {
        Button {
            Task { await save() }
        } label: {
            if state.saving { ProgressView().tint(BS.onBrand) } else { Text(state.frozen ? "Intentar de nuevo" : "Guardar") }
        }
        .buttonStyle(BrandButtonStyle())
        .disabled(state.saving || state.settled)
        .opacity(state.settled ? 0.45 : 1)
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
                Button("Borrar clase") { state.confirmDelete = true }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.negative)
                    .frame(maxWidth: .infinity)
                    .disabled(locked)
            }
        }
    }

    private func save() async {
        guard !state.saving else { return }
        if let problem = ClassesChecks.classProblem(form) {
            state.message = problem
            return
        }
        var sent = form
        sent.time = JovenesText.trim(sent.time)
        let request: ClassWriteRequest
        if let stored {
            guard let rev = stored.rev else {
                state.message = ClassesCopy.noRev
                return
            }
            request = .update(token: stored.token, body: ClassUpdateBody(rev: rev, seenDate: stored.date, form: sent))
        } else {
            request = .create(ClassCreateBody(token: token, form: sent))
        }
        state.saving = true
        state.message = nil
        let write = await controller.write(request)
        state.saving = false
        let end = ClassesEnd.sheet(write, created: stored == nil, deleting: false, published: sent.published)
        if case .close = end, case .saved = write { controller.picked = JovenesText.trim(sent.series) }
        // A save that publishes it says so here, as a meeting's does; any other end keeps its toast.
        let made = PublishedEnd.lesson(sent, wasPublished: stored?.published == true)
        var line: AppToast?
        let closes = await state.apply(end, controller: controller) { line = $0 }
        if closes, let made, line?.tone == .good {
            published = made
        } else {
            if let line { model.toast = line }
            if closes { dismiss() }
        }
    }

    private func remove(_ stored: ClassCard) async {
        guard !state.saving else { return }
        guard let rev = stored.rev else {
            state.message = ClassesCopy.noRev
            return
        }
        state.saving = true
        state.message = nil
        let write = await controller.write(.delete(token: stored.token, body: PlannerDeleteBody(rev: rev)))
        state.saving = false
        if await state.apply(ClassesEnd.sheet(write, created: false, deleting: true), controller: controller, toast: { model.toast = $0 }) {
            dismiss()
        }
    }
}

// MARK: «Nuevo libro» (D4d, D5, A2–A4)

/// The book's form and the rows it will create, apart so a test can draw it.
struct BookFormContent: View {
    @Binding var form: BookForm
    let people: [PlannerPerson]
    let peopleNames: [String: String]
    /// Rows known stored (marked in the list).
    var created = 0
    /// The tokens exist: the form no longer changes (a retry must name the same rows).
    var frozen = false
    var sending = false
    var message: String?
    let create: () -> Void

    private var rows: [ClassForm] { ClassesChecks.bookProblem(form) == nil ? ClassesChecks.bookRows(form) : [] }
    private var locked: Bool { frozen || sending }

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            PlannerField(label: "Libro", placeholder: "Por ejemplo, El Caos Dentro de Mi", text: $form.series, limit: 80, disabled: locked)
            VStack(spacing: 14) {
                ClassesNumberRow(label: "Desde el capítulo", value: $form.firstChapter, range: 1...999, disabled: locked)
                ClassesNumberRow(label: "Cuántas clases", value: $form.count, range: 1...ClassesChecks.maxNewClasses, disabled: locked)
            }
            PlannerDateField(label: "Primera clase", date: $form.firstDate, disabled: locked)
            ClassesNumberRow(label: "Cada cuántos días", value: $form.everyDays, range: 1...60, disabled: locked)
            PlannerClockField(label: "Hora", value: $form.time, fallback: "11:40", disabled: locked)
            PlannerField(label: "Lugar", placeholder: "Por ejemplo, Oasis Tepepan", text: $form.place, limit: 120, disabled: locked)
            rotation
            PlannerPublishedRow(published: $form.published, note: ClassesCopy.published, disabled: locked)
            if !rows.isEmpty { list }
            if let message { plannerLine(message, tone: BS.negative) }
            Button(action: create) {
                if sending { ProgressView().tint(BS.onBrand) } else { Text(frozen ? "Intentar de nuevo" : "Crear clases") }
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(sending)
        }
    }

    private var rotation: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("RESPONSABLES, EN EL ORDEN EN QUE ROTAN").font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            ForEach(form.rotation.indices, id: \.self) { i in
                HStack(alignment: .top, spacing: 8) {
                    Text("\(i + 1).").font(.bsBody(15)).monospacedDigit().foregroundStyle(BS.inkDim).frame(width: 22, alignment: .trailing).padding(.top, 32)
                    PersonPickRow(
                        label: "Responsable \(i + 1)",
                        member: form.rotation[i].member,
                        typedName: form.rotation[i].name,
                        storedName: nil,
                        people: people,
                        date: nil,
                        allowsTyped: true,
                        disabled: locked,
                        pick: { choice in
                            guard form.rotation.indices.contains(i) else { return }
                            switch choice {
                            case .nobody: form.rotation[i] = .nobody
                            case .member(let t): form.rotation[i] = ClassPick(member: t, name: nil)
                            case .typed: form.rotation[i] = ClassPick(member: nil, name: "")
                            }
                        },
                        onType: { name in
                            guard form.rotation.indices.contains(i) else { return }
                            form.rotation[i].name = name
                        }
                    )
                    if form.rotation.count > 1 {
                        VStack(spacing: 0) {
                            small("arrow.up", label: "Subir responsable \(i + 1)", enabled: i > 0) {
                                if i > 0, form.rotation.indices.contains(i) { form.rotation.swapAt(i, i - 1) }
                            }
                            small("minus.circle", label: "Quitar responsable \(i + 1)", enabled: true) {
                                if form.rotation.count > 1, form.rotation.indices.contains(i) { form.rotation.remove(at: i) }
                            }
                        }
                        .padding(.top, 22)
                    }
                }
            }
            if form.rotation.count < ClassesChecks.maxNewClasses {
                Button { form.rotation.append(.nobody) } label: { Label("Agregar responsable", systemImage: "plus") }
                    .buttonStyle(JovenesQuietStyle())
                    .disabled(locked)
            }
        }
    }

    private func small(_ icon: String, label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 15, weight: .semibold)).foregroundStyle(BS.inkMuted).frame(width: 44, height: 44)
        }
        .buttonStyle(PressStyle())
        .disabled(locked || !enabled)
        .opacity(enabled ? 1 : 0.3)
        .accessibilityLabel(label)
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(ClassesCopy.willCreate(rows.count).uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                    let done = i < created
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Image(systemName: done ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 13))
                            .foregroundStyle(done ? BS.positive : BS.inkDim)
                        (Text("\(ServiceDay.longLabel(row.date)) · ").foregroundColor(BS.inkMuted)
                            + Text(row.title).foregroundColor(BS.ink)
                            + Text(" · \(name(row.responsable))").foregroundColor(BS.inkMuted))
                            .font(.bsBody(14))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityValue(done ? "creada" : "")
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.04)))
        }
    }

    private func name(_ r: ClassResponsable) -> String {
        if let typed = r.name { return JovenesText.trim(typed) }
        return r.member.flatMap { peopleNames[$0] } ?? "Sin responsable"
    }
}

struct BookSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesClassesController
    let body_: ClassesBody
    @State private var form: BookForm
    @State private var opened: BookForm
    @State private var run: BookRun?
    @State private var message: String?
    @State private var sending = false
    @State private var confirmDiscard = false

    init(controller: JovenesClassesController, body: ClassesBody, form: BookForm) {
        self.controller = controller
        body_ = body
        _form = State(initialValue: form)
        _opened = State(initialValue: form)
    }

    private var dirty: Bool { form != opened }

    var body: some View {
        NavigationStack {
            ScrollView {
                BookFormContent(
                    form: $form,
                    people: body_.pickerPeople,
                    peopleNames: Dictionary(body_.people.map { ($0.token, $0.name) }, uniquingKeysWith: { a, _ in a }),
                    created: run?.created ?? 0,
                    frozen: run != nil,
                    sending: sending,
                    message: message,
                    create: { Task { await create() } }
                )
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Nuevo libro · \(body_.groupName)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(run == nil ? "Cancelar" : "Cerrar") { close() }.disabled(sending)
                }
            }
        }
        .interactiveDismissDisabled(dirty || sending || run != nil)
        .confirmationDialog(PlannerCopy.discard, isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
    }

    private func close() {
        if run == nil, dirty { confirmDiscard = true; return }
        // A book that stopped part way (or whose answer was lost) may have created classes: show them, so nobody
        // starts it again with fresh tokens and duplicates it.
        if let run, run.created > 0 || run.sawUnknown {
            controller.picked = JovenesText.trim(form.series)
            Task { await controller.reload() }
        }
        dismiss()
    }

    private func create() async {
        guard !sending else { return }
        if run == nil {
            if let problem = ClassesChecks.bookProblem(form) {
                message = problem
                return
            }
            var clean = form
            clean.time = JovenesText.trim(clean.time)
            form = clean
            // One token per row, minted ONCE: the form freezes, and every retry names the same classes.
            run = BookRun(tokens: ClassesChecks.bookRows(clean).map { _ in UUID().uuidString.lowercased() })
        }
        guard var current = run else { return }
        sending = true
        message = nil
        defer { sending = false }
        var from = current.created
        while true {
            let answer = await controller.book(BookChunkBody(form: form, tokens: current.tokens, from: from))
            let step = current.land(answer)
            run = current
            switch step {
            case .next(let next):
                from = next
            case .finished(let n):
                model.toast = .good(ClassesCopy.booked(n))
                controller.picked = JovenesText.trim(form.series)
                Task { await controller.reload() }
                dismiss()
                return
            case .stopped(let words):
                message = words
                return
            case .unfrozen(let words):
                run = nil
                message = words
                return
            case .lost:
                message = JovenesCopy.unavailable
                await controller.lostAccess()
                return
            }
        }
    }
}

// MARK: «Recorrer» (D3, D4e)

struct ShiftSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesClassesController
    let card: ClassCard
    @State private var preview: PlannerRead<ShiftPreview>?
    @State private var message: String?
    @State private var sending = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    content
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("No hubo clase: recorrer")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }.disabled(sending)
                }
            }
        }
        .interactiveDismissDisabled(sending)
        .presentationDetents([.medium, .large])
        .task { preview = await controller.preview(token: card.token) }
    }

    @ViewBuilder
    private var content: some View {
        if let preview {
            answer(preview)
        } else {
            ProgressView().frame(maxWidth: .infinity).padding(.vertical, 40).accessibilityLabel("Calculando el rol")
        }
    }

    @ViewBuilder
    private func answer(_ preview: PlannerRead<ShiftPreview>) -> some View {
        switch preview {
        case .loaded(let p):
            Text(ClassesCopy.shiftLead(anchor: card.date, moves: p.moves.count))
                .font(.bsBody(16))
                .foregroundStyle(BS.ink)
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 8) {
                ForEach(p.moves) { m in
                    (Text(m.title ?? "Clase").foregroundColor(BS.ink)
                        + Text(": \(ServiceDay.longLabel(m.from)) → \(ServiceDay.longLabel(m.to))").foregroundColor(BS.inkMuted))
                        .font(.bsBody(15))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.04)))
            if let warning = ClassesCopy.collisions(p.collisions) { plannerLine(warning, tone: BS.warning) }
            Text(ClassesCopy.shiftUndo).font(.bsBody(13)).foregroundStyle(BS.inkDim).fixedSize(horizontal: false, vertical: true)
            if let message { plannerLine(message, tone: BS.negative) }
            if p.rev == nil {
                PlannerNoRevNote()
            } else {
                Button {
                    Task { await confirm(p) }
                } label: {
                    if sending { ProgressView().tint(BS.onBrand) } else { Text("Recorrer") }
                }
                .buttonStyle(BrandButtonStyle())
                .disabled(sending)
            }
        case .gone:
            plannerLine(ClassesCopy.gone, tone: BS.negative)
        case .notAllowed(let words):
            plannerLine(words, tone: BS.negative)
        case .unavailable:
            plannerLine(JovenesCopy.unavailable, tone: BS.negative)
        case .failed:
            plannerLine(ClassesCopy.failed, tone: BS.negative)
            Button("Intentar de nuevo") {
                self.preview = nil
                Task { self.preview = await controller.preview(token: card.token) }
            }
            .buttonStyle(JovenesQuietStyle())
        }
    }

    private func confirm(_ p: ShiftPreview) async {
        guard !sending, let rev = p.rev else { return }
        sending = true
        message = nil
        let body = ClassShiftBody(rev: rev, seenDate: card.date, marker: p.marker, moves: p.moves.map(\.token))
        let write = await controller.write(.shift(token: card.token, body: body))
        sending = false
        switch ClassesEnd.action(write, success: ClassesCopy.shifted) {
        case .close(let line, _):
            model.toast = line
            Task { await controller.reload() }
            dismiss()
        case .stay(let text), .frozen(let text), .settled(let text):
            message = text
        case .lost:
            await controller.lostAccess()
            dismiss()
        }
    }
}

// MARK: «Cambiar con…» (D4f)

struct SwapSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesClassesController
    let card: ClassCard
    let candidates: [ClassCard]
    @State private var chosen: ClassCard?
    @State private var message: String?
    @State private var sending = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(ClassesCopy.swapLead(card))
                        .font(.bsBody(16))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(spacing: 8) {
                        ForEach(candidates) { c in row(c) }
                    }
                    if let message { plannerLine(message, tone: BS.negative) }
                    Button {
                        Task { await confirm() }
                    } label: {
                        if sending { ProgressView().tint(BS.onBrand) } else { Text("Cambiar") }
                    }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(sending || chosen == nil)
                    .opacity(chosen == nil ? 0.45 : 1)
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("Cambiar con…")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { dismiss() }.disabled(sending)
                }
            }
        }
        .interactiveDismissDisabled(sending)
        .presentationDetents([.medium, .large])
    }

    private func row(_ c: ClassCard) -> some View {
        let on = chosen?.token == c.token
        return Button { chosen = c } label: {
            HStack(spacing: 12) {
                JovenesDateLeaf(date: c.date, color: JovenesTone.color(c.form.group), scale: 0.7)
                VStack(alignment: .leading, spacing: 3) {
                    Text(c.heading).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    Text(c.responsable?.name ?? "Sin responsable").font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                }
                Spacer(minLength: 8)
                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 20))
                    .foregroundStyle(on ? BS.accent : BS.inkDim)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(on ? BS.accent.opacity(0.08) : BS.card))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(on ? BS.accent : BS.ink.opacity(0.12), lineWidth: on ? 1.5 : 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(sending)
        .accessibilityLabel("\(ServiceDay.longLabel(c.date)), \(c.heading), \(c.responsable?.name ?? "sin responsable")")
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func confirm() async {
        guard !sending, let other = chosen else { return }
        guard let rev = card.rev, let otherRev = other.rev else {
            message = ClassesCopy.noRev
            return
        }
        sending = true
        message = nil
        let body = ClassSwapBody(rev: rev, seenDate: card.date, with: .init(token: other.token, rev: otherRev, seenDate: other.date))
        let write = await controller.write(.swap(token: card.token, body: body))
        sending = false
        switch ClassesEnd.action(write, success: ClassesCopy.swapped) {
        case .close(let line, _):
            model.toast = line
            Task { await controller.reload() }
            dismiss()
        case .stay(let text), .frozen(let text), .settled(let text):
            message = text
        case .lost:
            await controller.lostAccess()
            dismiss()
        }
    }
}
