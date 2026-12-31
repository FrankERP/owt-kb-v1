import SwiftUI

// «Reglas del planeador»'s sheets (UX §4–§9): R2 the lists, S1 a person (S1a counts, S1b weeks), P the
// person picker, S2 a pair, S3 a group, S4 «Guardar reglas». A sheet edits a local copy; its «Listo»
// hands per-clause keys to the controller (spec D6b), which checks the whole draft.

// MARK: Shared pieces

/// The eleven places grouped so no label needs an abbreviation (UX §5).
enum RulesPlaces {
    struct Section: Identifiable {
        let title: String
        let patterns: [RulesView.Vocabulary.Pattern]
        var id: String { title }
    }

    static func sections(_ vocabulary: RulesView.Vocabulary, whole: String = "Días completos") -> [Section] {
        let all = vocabulary.patterns
        let parts: [(String, [RulesView.Vocabulary.Pattern])] = [
            (whole, all.filter { $0.seat == "todo" }),
            ("En domingo", all.filter { $0.seat != "todo" && $0.day == "domingo" }),
            ("En sábado", all.filter { $0.seat != "todo" && $0.day == "sábado" }),
            ("Cualquier día", all.filter { $0.seat != "todo" && $0.day == "ambos" }),
        ]
        return parts.filter { !$0.1.isEmpty }.map { Section(title: $0.0, patterns: $0.1) }
    }
}

/// A grouped single choice of a place.
private struct RulesPlaceChoice: View {
    let vocabulary: RulesView.Vocabulary
    @Binding var selection: RulePattern
    var whole = "Todo el servicio"
    var notation = false
    /// A label to show instead of the vocabulary's for one place («Nada (semana libre)»).
    var relabel: [RulePattern: String] = [:]

    var body: some View {
        let _ = Fluidez.hit("RulesPlaceChoice")
        VStack(alignment: .leading, spacing: 14) {
            ForEach(RulesPlaces.sections(vocabulary, whole: whole)) { section in
                VStack(alignment: .leading, spacing: 8) {
                    TeamEyebrow(text: section.title, tone: BS.inkDim)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 8)], alignment: .leading, spacing: 8) {
                        ForEach(section.patterns) { pattern in
                            let on = pattern.wire == selection
                            Button {
                                selection = pattern.wire
                            } label: {
                                VStack(spacing: 2) {
                                    Text(relabel[pattern.wire] ?? pattern.label)
                                        .font(.bsBody(14, on ? .semibold : .regular))
                                        .multilineTextAlignment(.center)
                                    if notation {
                                        Text(pattern.code).font(.system(size: 10, design: .monospaced))
                                    }
                                }
                                .frame(maxWidth: .infinity, minHeight: 46)
                                .padding(.horizontal, 6)
                                .chosen(on, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            }
                            .buttonStyle(PressStyle())
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                }
            }
        }
        .haptic(.pick, trigger: selection)
    }
}

private struct RulesSheetHeader: View {
    let eyebrow: String
    let title: String
    var name: String?
    var photo: String?
    let close: () -> Void

    var body: some View {
        let _ = Fluidez.hit("RulesSheetHeader")
        HStack(spacing: 14) {
            if let name {
                FaceView(name: name, photo: photo, size: 56)
            }
            VStack(alignment: .leading, spacing: 2) {
                TeamEyebrow(text: eyebrow)
                Text(title.uppercased())
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                    .minimumScaleFactor(0.7)
            }
            Spacer(minLength: 8)
            Button("Cerrar", action: close).buttonStyle(TeamCapsuleStyle())
        }
        .padding(.horizontal, 16)
        .padding(.top, 24)
        .padding(.bottom, 12)
    }
}

/// The pinned foot: a reason when «Listo» waits, «Listo», «Cancelar».
private struct RulesSheetFoot: View {
    let note: String?
    var noteTone: Color = BS.inkDim
    let done: String
    let enabled: Bool
    let commit: () -> Void
    let cancel: () -> Void

    var body: some View {
        let _ = Fluidez.hit("RulesSheetFoot")
        VStack(spacing: 8) {
            if let note {
                Text(note).font(.bsBody(13)).foregroundStyle(noteTone).frame(maxWidth: .infinity, alignment: .leading)
            }
            Button(done, action: commit)
                .buttonStyle(BrandButtonStyle())
                .disabled(!enabled)
            Button("Cancelar", action: cancel)
                .buttonStyle(WordButtonStyle())
                .font(.bsBody(15, .semibold))
                .foregroundStyle(BS.inkMuted)
                .frame(minHeight: 40)
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 8)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
    }
}

extension RulesController {
    /// Whether these keys would take the draft past 30 ops (D6c): the sheet's «Listo» waits.
    func wouldPassCap(_ changes: [RuleKey: RuleValue]) -> Bool {
        guard let base else { return false }
        var next = draft
        next.apply(changes, base: base)
        return next.ops(base: base).ops.count > RulesDraft.maxOps
    }
}

// MARK: R2 «Quién puede»

struct RulesListsScreen: View {
    @Bindable var controller: RulesController
    @State private var list: String
    @State private var query = ""
    /// Ticks not yet handed to the draft (this screen's «Listo»).
    @State private var pending: [String: Bool] = [:]
    @State private var hiddenOpen = false

    init(controller: RulesController, start: String) {
        self.controller = controller
        _list = State(initialValue: start)
    }

    var body: some View {
        let _ = Fluidez.hit("RulesListsScreen")
        ScrollView {
            if let base = controller.base, let current = base.list(list) {
                VStack(alignment: .leading, spacing: 18) {
                    BrandSegments(
                        segments: base.lists.map { BrandSegments<String>.Segment(value: $0.list, label: $0.title, count: $0.members.count) },
                        selection: $list
                    )
                    Text(RulesCopy.listMeaning(current.list))
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                    tipoWarning(current)
                    cadenceWarning(base, current)
                    SearchLine(query: $query, prompt: "Buscar en \(current.title)")
                    if controller.editable {
                        HStack(spacing: 10) {
                            Button("Todos") { setAll(current, true) }.buttonStyle(RulesQuietStyle())
                            Button("Ninguno") { setAll(current, false) }.buttonStyle(RulesQuietStyle())
                        }
                    }
                    candidates(current)
                    hidden(base, current)
                    if current.outside > 0 {
                        Text(current.outside == 1
                             ? "1 persona de la lista ya no está en Alabanza; Auto no la toma en cuenta."
                             : "\(current.outside) personas de la lista ya no están en Alabanza; Auto no las toma en cuenta.")
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                    Text(RulesCopy.listsFootnote).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 24)
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Quién puede")
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !pending.isEmpty {
                RulesSheetFoot(note: overLimit ? RulesCopy.poolLimit : (passCap ? RulesCopy.tooMany : nil), noteTone: BS.warning, done: "Listo", enabled: !overLimit && !passCap, commit: commit) {
                    pending = [:]
                }
            } else if !controller.draft.isEmpty {
                RulesBar(controller: controller)
            }
        }
        .onDisappear {
            if !pending.isEmpty, !overLimit, !passCap { commit() }
        }
    }

    private var changes: [RuleKey: RuleValue] {
        var out: [RuleKey: RuleValue] = [:]
        for (id, on) in pending {
            let parts = id.split(separator: "|", maxSplits: 1).map(String.init)
            guard parts.count == 2 else { continue }
            out[.pool(list: parts[0], pkey: parts[1])] = .flag(on)
        }
        return out
    }

    /// A8: one `pool` op names at most 40 people in `add` or in `remove`.
    private var overLimit: Bool {
        guard let base = controller.base else { return false }
        var next = controller.draft
        next.apply(changes, base: base)
        let live = next.live(on: base)
        for l in base.lists {
            var adds = 0, removes = 0
            for (key, value) in live {
                guard case .pool(let name, _) = key, name == l.list else { continue }
                if value == .flag(true) { adds += 1 } else { removes += 1 }
            }
            if adds > 40 || removes > 40 { return true }
        }
        return false
    }

    private var passCap: Bool { controller.wouldPassCap(changes) }

    private func commit() {
        let next = changes
        pending = [:]
        Task { await controller.commit(next, touched: nil) }
    }

    private func isIn(_ list: String, _ pkey: String) -> Bool {
        pending["\(list)|\(pkey)"] ?? controller.inList(list, pkey)
    }

    private func set(_ list: String, _ pkey: String, _ on: Bool) {
        if on == controller.inList(list, pkey) {
            pending.removeValue(forKey: "\(list)|\(pkey)")
        } else {
            pending["\(list)|\(pkey)"] = on
        }
    }

    private func setAll(_ current: RulesView.RuleList, _ on: Bool) {
        for row in current.candidates where row.toggle == .ok { set(current.list, row.pkey, on) }
        if !on {
            for row in current.members where row.toggle == .ok { set(current.list, row.pkey, false) }
        }
    }

    @ViewBuilder
    private func tipoWarning(_ current: RulesView.RuleList) -> some View {
        let wrong = current.members.filter { !$0.fits }
        if !wrong.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("En esta lista sin el Tipo que pide").font(.bsBody(15, .semibold)).foregroundStyle(BS.warning)
                Text("No entra a Auto desde la lista. Si una regla todavía la nombra, el mes no se genera hasta que quites esa regla.")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkMuted)
                ForEach(wrong) { member in
                    HStack(spacing: 10) {
                        FaceView(name: member.name, photo: member.photo, size: 32)
                        Text("\(member.name) — \(current.title)").font(.bsBody(15)).foregroundStyle(BS.ink)
                        Spacer(minLength: 4)
                        if controller.editable, member.toggle == .ok {
                            let leaving = !isIn(current.list, member.pkey)
                            Button(leaving ? "Sale · sin guardar" : "Quitar de la lista") {
                                set(current.list, member.pkey, leaving)
                            }
                            .buttonStyle(RulesQuietStyle(tone: BS.warning))
                        }
                    }
                }
            }
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.08)))
            .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.warning.opacity(0.4), lineWidth: 1))
        }
    }

    @ViewBuilder
    private func cadenceWarning(_ base: RulesView, _ current: RulesView.RuleList) -> some View {
        let lines = current.list == "líder domingo" ? base.warnings.filter { $0.kind == "cadenceOutside" } : []
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("Mes por medio fuera de Líderes Domingo").font(.bsBody(15, .semibold)).foregroundStyle(BS.warning)
                ForEach(lines, id: \.text) { line in
                    Text(line.text).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.08)))
        }
    }

    @ViewBuilder
    private func candidates(_ current: RulesView.RuleList) -> some View {
        let wanted = Library.fold(query.trimmingCharacters(in: .whitespaces))
        // Ticked rows first as read, so rows do not jump while editing.
        let rows = current.candidates
            .filter { wanted.isEmpty || Library.fold($0.name).contains(wanted) }
            .sorted { ($0.isIn ? 0 : 1, $0.name) < ($1.isIn ? 0 : 1, $1.name) }
        let ticked = current.candidates.filter { isIn(current.list, $0.pkey) }.count
        VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Pueden estar · \(ticked) de \(current.candidates.count)")
            if current.candidates.isEmpty {
                Text("Nadie en \(current.title).").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            } else if rows.isEmpty {
                Text("Nadie se llama así.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            }
            ForEach(rows) { row in
                let on = isIn(current.list, row.pkey)
                let moved = on != row.isIn
                RulesCheckRow(
                    name: row.name,
                    photo: row.photo,
                    detail: whereNow(row.pkey),
                    on: on,
                    mark: moved ? (on ? "Entra · sin guardar" : "Sale · sin guardar") : nil,
                    markTone: on ? BS.positive : BS.negative,
                    disabledWhy: controller.editable ? row.toggle.why : RulesCopy.forbidden
                ) {
                    set(current.list, row.pkey, !on)
                }
            }
        }
    }

    /// «Hoy: Soporte» / «Hoy: en ninguna lista».
    private func whereNow(_ pkey: String) -> String {
        guard let base = controller.base else { return "" }
        let inLists = base.lists.filter { l in l.members.contains { $0.pkey == pkey } }.map(\.title)
        return inLists.isEmpty ? "Hoy: en ninguna lista" : "Hoy: \(inLists.joined(separator: ", "))"
    }

    @ViewBuilder
    private func hidden(_ base: RulesView, _ current: RulesView.RuleList) -> some View {
        let fits = Set(current.candidates.map(\.pkey))
        let others = base.voices.filter { !fits.contains($0.pkey) }
        if !others.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    withAnimation(Motion.slide) { hiddenOpen.toggle() }
                } label: {
                    HStack {
                        SheetTitle(text: "No aparecen aquí", count: others.count)
                        Spacer()
                        Image(systemName: "chevron.down").foregroundStyle(BS.inkDim).rotationEffect(.degrees(hiddenOpen ? 180 : 0))
                    }
                }
                .buttonStyle(PressStyle())
                if hiddenOpen {
                    Text("Su Tipo no incluye «\(current.title)». Se cambia en Personas, en la web.")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                    FlowLayout(lineSpacing: 8) {
                        ForEach(others) { voice in
                            HStack(spacing: 6) {
                                FaceView(name: voice.name, photo: voice.photo, size: 24)
                                Text(voice.name).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                            }
                            .padding(.trailing, 10)
                        }
                    }
                }
            }
        }
    }
}

// MARK: S1 «Reglas de …»

private enum RulesPersonStep: Hashable {
    case count(RulesCountID?)
    case week(RulesView.Week?)
}

struct RulesPersonSheet: View {
    let controller: RulesController
    let base: RulesView
    let pkey: String
    @State private var edit: RulesPersonDraft
    private let initial: RulesPersonDraft
    @State private var step: RulesPersonStep?
    @State private var confirmClear = false

    init(controller: RulesController, base: RulesView, pkey: String) {
        self.controller = controller
        self.base = base
        self.pkey = pkey
        let shown = RulesPersonDraft.shown(pkey, base: base, draft: controller.draft)
        initial = shown
        _edit = State(initialValue: shown)
    }

    private var card: RulesView.Card? { base.card(pkey) }
    private var canAdd: Bool { base.voice(pkey)?.addable ?? false }
    private var locked: String? { card?.locked }
    private var editable: Bool { controller.editable && locked == nil }
    private var name: String { base.name(pkey) }
    private var changes: [RuleKey: RuleValue] { edit.changes(pkey, from: initial) }

    var body: some View {
        let _ = Fluidez.hit("RulesPersonSheet")
        NavigationStack {
            VStack(spacing: 0) {
                RulesSheetHeader(eyebrow: "Reglas de", title: name, name: name, photo: base.photo(pkey)) { controller.sheet = nil }
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        notices
                        neverSection
                        countsSection
                        weeksSection
                        cadenceSection
                        balanceSection
                        clearButton
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 24)
                }
                if editable {
                    RulesSheetFoot(note: footNote, noteTone: footTone, done: "Listo", enabled: canCommit, commit: commit) {
                        controller.sheet = nil
                    }
                }
            }
            .background(BS.base.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(item: $step) { step in
                switch step {
                case .count(let id):
                    RulesCountEditor(base: base, edit: $edit, original: id, canAdd: canAdd && card?.countsLocked == nil, name: name)
                case .week(let week):
                    RulesWeekEditor(base: base, edit: $edit, original: week, canAdd: canAdd)
                }
            }
        }
        .presentationDetents([.large])
    }

    private var canCommit: Bool {
        guard edit != initial else { return false }
        if card == nil && edit.isEmpty { return false }
        return !controller.wouldPassCap(changes)
    }

    private var emptied: Bool { card != nil && card?.keyless == false && edit.isEmpty }

    private var footNote: String? {
        if edit == initial { return "Sin cambios" }
        if card == nil && edit.isEmpty { return "Elige al menos una regla." }
        if controller.wouldPassCap(changes) { return RulesCopy.tooMany }
        if emptied { return RulesCopy.emptied(name) }
        return nil
    }

    private var footTone: Color { emptied ? BS.negative : (controller.wouldPassCap(changes) ? BS.warning : BS.inkDim) }

    private func commit() {
        let next = changes
        controller.sheet = nil
        Task { await controller.commit(next, touched: .person(pkey)) }
    }

    // MARK: Sections

    @ViewBuilder
    private var notices: some View {
        if let locked {
            RulesStrip(text: locked, tone: BS.warning)
        } else if !canAdd {
            RulesStrip(text: (card?.whyNot ?? base.voice(pkey)?.why ?? RulesCopy.noVoice) + " Aquí solo puedes quitar reglas.", tone: BS.warning)
        }
        if let overlap = card?.flags.overlap { RulesStrip(text: overlap, tone: BS.negative) }
        if let issue = card?.flags.nameIssue { RulesStrip(text: issue, tone: BS.warning) }
        if let countsLocked = card?.countsLocked { RulesStrip(text: countsLocked, tone: BS.warning) }
        if let chips = card?.chips, controller.showNotation {
            Text(chips.map(\.notation).joined(separator: " · "))
                .font(.system(size: 12, design: .monospaced))
                .foregroundStyle(BS.inkDim)
        }
    }

    private var neverSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Nunca le toca", count: edit.never.count)
            ForEach(RulesPlaces.sections(base.vocabulary)) { section in
                VStack(alignment: .leading, spacing: 8) {
                    TeamEyebrow(text: section.title, tone: BS.inkDim)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 104), spacing: 8)], spacing: 8) {
                        ForEach(section.patterns) { pattern in
                            neverToggle(pattern)
                        }
                    }
                }
            }
        }
    }

    private func neverToggle(_ pattern: RulesView.Vocabulary.Pattern) -> some View {
        let on = edit.never.contains(pattern.wire)
        let can = editable && (on || canAdd)
        return Button {
            if on { edit.never.remove(pattern.wire) } else { edit.never.insert(pattern.wire) }
        } label: {
            VStack(spacing: 2) {
                Text(pattern.label)
                    .font(.bsBody(13, on ? .semibold : .regular))
                    .multilineTextAlignment(.center)
                if controller.showNotation {
                    Text(pattern.code).font(.system(size: 10, design: .monospaced))
                }
            }
            .foregroundStyle(on ? BS.negative : BS.ink)
            .frame(maxWidth: .infinity, minHeight: 46)
            .padding(.horizontal, 4)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(on ? BS.negative.opacity(0.16) : BS.ink.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(on ? BS.negative.opacity(0.5) : BS.ink.opacity(0.10), lineWidth: 1))
        }
        .buttonStyle(PressStyle())
        .disabled(!can)
        .haptic(.toggle, trigger: on)
        .accessibilityLabel("\(pattern.label), nunca le toca")
        .accessibilityValue(on ? "activado" : "desactivado")
    }

    private var countsSection: some View {
        let ids = edit.counts.keys.sorted { (base.place($0.pattern), $0.limit) < (base.place($1.pattern), $1.limit) }
        return VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Veces al mes", count: edit.counts.count)
            ForEach(ids, id: \.self) { id in
                Button {
                    step = .count(id)
                } label: {
                    RulesClauseRow(title: base.label(id.pattern), detail: countDetail(id, edit.counts[id]), changed: initial.counts[id] != edit.counts[id])
                }
                .buttonStyle(PressStyle())
                .disabled(!editable)
            }
            if editable, canAdd, card?.countsLocked == nil {
                Button("+ Añadir un número") { step = .count(nil) }.buttonStyle(RulesQuietStyle())
            }
        }
    }

    private func countDetail(_ id: RulesCountID, _ amount: RuleAmount?) -> String {
        switch amount {
        case .value(let n)?: "\(id.limit) \(n) al mes"
        case .minus(let n)?: "\(id.limit) los domingos del mes menos \(n)"
        case nil: ""
        }
    }

    private var weeksSection: some View {
        let weeks = edit.weeks.sorted { ($0.week, base.place($0.pattern)) < ($1.week, base.place($1.pattern)) }
        return VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Semanas libres", count: edit.weeks.count)
            ForEach(weeks, id: \.self) { week in
                Button {
                    step = .week(week)
                } label: {
                    RulesClauseRow(
                        title: week.pattern == RulesWeekEditor.whole ? "Semana \(week.week) libre" : "Semana \(week.week)",
                        detail: week.pattern == RulesWeekEditor.whole ? "No le toca nada esa semana" : "Sin \(base.label(week.pattern).lowercased())",
                        changed: !initial.weeks.contains(week)
                    )
                }
                .buttonStyle(PressStyle())
                .disabled(!editable)
            }
            if editable, canAdd {
                Button("+ Añadir una semana") { step = .week(nil) }.buttonStyle(RulesQuietStyle())
            }
        }
    }

    private var cadenceSection: some View {
        let target = card.map { "card:\($0.id)" }
        let outside = base.warnings.first { $0.kind == "cadenceOutside" && $0.target == target }
        return VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Domingos")
            Toggle(isOn: Binding(get: { edit.cadence }, set: { edit.cadence = $0 })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Mes por medio").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    Text("Dirige domingo un mes sí y uno no.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
            }
            .toggleStyle(BrandToggleStyle())
            .disabled(!editable || (!edit.cadence && !canAdd))
            if edit.cadence {
                Text("Solo cambia cuántas veces dirige domingo; en BGV y Coro participa igual que todos. Le toca el mes siguiente a uno en que no dirigió domingo, si puede al menos un domingo. En el mes que no le toca, de preferencia dirige un sábado. Solo aplica si está en Líder Domingo.")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkMuted)
                if let outside {
                    Text(outside.text).font(.bsBody(13)).foregroundStyle(BS.warning)
                }
            }
        }
    }

    private var balanceSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            SheetTitle(text: "Equidad")
            Toggle(isOn: Binding(
                get: { edit.balance == .exempt },
                set: { on in
                    if on {
                        edit.balance = .exempt
                    } else if case .slack = initial.balance {
                        edit.balance = initial.balance
                    } else {
                        edit.balance = .plain
                    }
                }
            )) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Fuera del balance total").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    Text("Su carga total del mes no se compara con la del resto.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
            }
            .toggleStyle(BrandToggleStyle())
            .disabled(!editable || (edit.balance != .exempt && !canAdd))
            if edit.balance == .exempt {
                Text("Sigue contando para la equidad de cada lugar que puede cubrir (por ejemplo, Lead de domingo).")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkMuted)
            }
            if case .slack(let n) = edit.balance {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Holgura \(n.formatted())").font(.bsBody(15, .semibold)).foregroundStyle(BS.inkDim).strikethrough()
                        Text("Auto ya no la usa; solo pesa al llenar especiales").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    Spacer(minLength: 4)
                    if editable {
                        Button("Quitar") { edit.balance = .plain }.buttonStyle(RulesQuietStyle(tone: BS.negative))
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var clearButton: some View {
        if editable, let card, !card.keyless, !edit.isEmpty {
            Button {
                if confirmClear {
                    edit = edit.cleared()
                    confirmClear = false
                } else {
                    confirmClear = true
                    Task {
                        try? await Task.sleep(for: .seconds(3))
                        confirmClear = false
                    }
                }
            } label: {
                Text(confirmClear ? "Tocar otra vez para quitar" : "Quitar todas las reglas de \(name)")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(RulesQuietStyle(tone: BS.negative))
        }
    }
}

private struct RulesClauseRow: View {
    let title: String
    let detail: String
    let changed: Bool

    var body: some View {
        let _ = Fluidez.hit("RulesClauseRow")
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                Text(detail).font(.bsBody(13)).foregroundStyle(BS.inkDim)
            }
            Spacer(minLength: 4)
            if changed { RulesPill(text: "Sin guardar", tone: BS.warning) }
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold)).foregroundStyle(BS.inkDim)
        }
        .padding(14)
        .frame(minHeight: 56)
        .cardSurface()
        .contentShape(Rectangle())
    }
}

// MARK: S1a «¿Cuántas veces al mes?»

private struct RulesCountEditor: View {
    @Environment(\.dismiss) private var dismiss
    let base: RulesView
    @Binding var edit: RulesPersonDraft
    let original: RulesCountID?
    let canAdd: Bool
    let name: String
    @State private var pattern: RulePattern
    @State private var limit: String
    @State private var bySundays: Bool
    @State private var number: Int
    @State private var minus: Int

    init(base: RulesView, edit: Binding<RulesPersonDraft>, original: RulesCountID?, canAdd: Bool, name: String) {
        self.base = base
        _edit = edit
        self.original = original
        self.canAdd = canAdd
        self.name = name
        let amount = original.flatMap { edit.wrappedValue.counts[$0] }
        _pattern = State(initialValue: original?.pattern ?? RulePattern(day: "domingo", seat: "todo"))
        _limit = State(initialValue: original?.limit ?? "como máximo")
        if case .minus(let n)? = amount {
            _bySundays = State(initialValue: true)
            _minus = State(initialValue: n)
            _number = State(initialValue: 2)
        } else if case .value(let n)? = amount {
            _bySundays = State(initialValue: false)
            _number = State(initialValue: n)
            _minus = State(initialValue: 1)
        } else {
            _bySundays = State(initialValue: false)
            _number = State(initialValue: 2)
            _minus = State(initialValue: 1)
        }
    }

    private var id: RulesCountID { RulesCountID(pattern: pattern, limit: limit) }
    private var duplicate: Bool { id != original && edit.counts[id] != nil }

    var body: some View {
        let _ = Fluidez.hit("RulesCountEditor")
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Text("¿CUÁNTAS VECES AL MES?").font(.bsDisplay(24)).foregroundStyle(BS.ink)
                    if !canAdd {
                        RulesStrip(text: "Aquí solo puedes quitar este número.", tone: BS.warning)
                    }
                    SheetTitle(text: "Dónde")
                    RulesPlaceChoice(vocabulary: base.vocabulary, selection: $pattern, whole: "Días completos")
                        .disabled(!canAdd)
                    SheetTitle(text: "Límite")
                    BrandSegments(segments: base.vocabulary.limits.map { BrandSegments<String>.Segment(value: $0.limit, label: $0.limit.capitalizedFirst) }, selection: $limit)
                        .disabled(!canAdd)
                    SheetTitle(text: "Cuántas")
                    Toggle(isOn: $bySundays) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Según los domingos del mes").font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                            Text("En vez de un número fijo: «los domingos del mes menos…»").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                        }
                    }
                    .toggleStyle(BrandToggleStyle())
                    .disabled(!canAdd)
                    if bySundays {
                        Stepper(value: $minus, in: 0...5) {
                            Text("menos \(minus)").font(.bsDisplay(40, relativeTo: .largeTitle)).monospacedDigit().foregroundStyle(BS.ink)
                        }
                        .disabled(!canAdd)
                        Text("En un mes de 4 domingos: \(max(0, 4 - minus)). En uno de 5: \(max(0, 5 - minus)).")
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    } else {
                        Stepper(value: $number, in: 0...31) {
                            Text("\(number)").font(.bsDisplay(48, relativeTo: .largeTitle)).bigTitle().monospacedDigit().foregroundStyle(BS.ink)
                        }
                        .disabled(!canAdd)
                        .accessibilityLabel("\(number) veces al mes")
                    }
                    if duplicate {
                        Text("\(name) ya tiene un número «\(limit)» para \(base.label(pattern).lowercased()): cámbialo ahí.")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.warning)
                    }
                    if let original {
                        Button("Quitar este número") {
                            edit.counts.removeValue(forKey: original)
                            dismiss()
                        }
                        .buttonStyle(RulesQuietStyle(tone: BS.negative))
                    }
                }
                .padding(16)
            }
            if canAdd {
                RulesSheetFoot(note: duplicate ? "Ese número ya existe." : nil, noteTone: BS.warning, done: "Listo", enabled: !duplicate && changed) {
                    if let original, original != id { edit.counts.removeValue(forKey: original) }
                    edit.counts[id] = bySundays ? .minus(minus) : .value(number)
                    dismiss()
                } cancel: {
                    dismiss()
                }
            }
        }
        .background(BS.base.ignoresSafeArea())
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var changed: Bool {
        guard let original else { return true }
        let amount: RuleAmount = bySundays ? .minus(minus) : .value(number)
        return original != id || edit.counts[original] != amount
    }
}

// MARK: S1b «Semana libre»

private struct RulesWeekEditor: View {
    static let whole = RulePattern(day: "ambos", seat: "todo")

    @Environment(\.dismiss) private var dismiss
    let base: RulesView
    @Binding var edit: RulesPersonDraft
    let original: RulesView.Week?
    let canAdd: Bool
    @State private var week: Int
    @State private var pattern: RulePattern

    init(base: RulesView, edit: Binding<RulesPersonDraft>, original: RulesView.Week?, canAdd: Bool) {
        self.base = base
        _edit = edit
        self.original = original
        self.canAdd = canAdd
        _week = State(initialValue: original?.week ?? 1)
        _pattern = State(initialValue: original?.pattern ?? Self.whole)
    }

    private var current: RulesView.Week { RulesView.Week(week: week, pattern: pattern) }
    private var duplicate: Bool { current != original && edit.weeks.contains(current) }

    var body: some View {
        let _ = Fluidez.hit("RulesWeekEditor")
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Text("SEMANA LIBRE").font(.bsDisplay(24)).foregroundStyle(BS.ink)
                    if !canAdd {
                        RulesStrip(text: "Aquí solo puedes quitar esta semana.", tone: BS.warning)
                    }
                    SheetTitle(text: "Semana")
                    HStack(spacing: 10) {
                        ForEach(1...5, id: \.self) { n in
                            Button {
                                week = n
                            } label: {
                                Text("\(n)")
                                    .font(.bsBody(18, .semibold))
                                    .frame(width: 48, height: 48)
                                    .chosen(week == n, in: Circle())
                            }
                            .buttonStyle(PressStyle())
                            .disabled(!canAdd)
                            .accessibilityLabel("Semana \(n)")
                            .accessibilityAddTraits(week == n ? .isSelected : [])
                        }
                    }
                    .haptic(.pick, trigger: week)
                    SheetTitle(text: "Qué no le toca esa semana")
                    RulesPlaceChoice(vocabulary: base.vocabulary, selection: $pattern, whole: "Días completos", relabel: [Self.whole: "Nada (semana libre)"])
                        .disabled(!canAdd)
                    if let original {
                        Button("Quitar esta semana") {
                            edit.weeks.remove(original)
                            dismiss()
                        }
                        .buttonStyle(RulesQuietStyle(tone: BS.negative))
                    }
                }
                .padding(16)
            }
            if canAdd {
                RulesSheetFoot(note: duplicate ? "Esa semana ya está." : nil, noteTone: BS.warning, done: "Listo", enabled: !duplicate && current != original) {
                    if let original { edit.weeks.remove(original) }
                    edit.weeks.insert(current)
                    dismiss()
                } cancel: {
                    dismiss()
                }
            }
        }
        .background(BS.base.ignoresSafeArea())
        .toolbar(.visible, for: .navigationBar)
        .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: P «Elegir persona»

struct RulesPickerSheet: View {
    @Environment(\.dismiss) private var dismiss
    let base: RulesView
    /// Already in the rule being built: shown, not offered.
    let excluded: Set<String>
    /// «+ Añadir» in «Por persona»: two groups, and someone with a card opens it.
    let newCard: Bool
    let pick: (String) -> Void
    @State private var query = ""

    var body: some View {
        let _ = Fluidez.hit("RulesPickerSheet")
        VStack(spacing: 0) {
            RulesSheetHeader(eyebrow: newCard ? "Reglas nuevas" : "Elegir", title: "Elegir persona") { dismiss() }
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SearchLine(query: $query, prompt: "Buscar por nombre")
                    let wanted = Library.fold(query.trimmingCharacters(in: .whitespaces))
                    let shown = base.voices.filter { wanted.isEmpty || Library.fold($0.name).contains(wanted) }
                    if shown.isEmpty {
                        Text("Nadie se llama así.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    }
                    if newCard {
                        group("Sin reglas propias", shown.filter { !$0.card })
                        group("Ya tienen reglas", shown.filter { $0.card })
                    } else {
                        group("Quienes cantan", shown)
                    }
                    Text("¿No está? Solo aparecen quienes tienen «Voz» en su Tipo.")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(BS.base.ignoresSafeArea())
        .presentationDetents([.large])
    }

    @ViewBuilder
    private func group(_ title: String, _ voices: [RulesView.Voice]) -> some View {
        if !voices.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                SheetTitle(text: title, count: voices.count)
                ForEach(voices) { voice in
                    let taken = excluded.contains(voice.pkey)
                    // Someone who already has a card opens it, even when no add can name them.
                    let why: String? = taken ? "Ya está en esta regla" : (voice.addable || (newCard && voice.card) ? nil : voice.why)
                    Button {
                        pick(voice.pkey)
                    } label: {
                        HStack(spacing: 12) {
                            FaceView(name: voice.name, photo: voice.photo, size: 44)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(voice.name).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                                if let why {
                                    Text(why).font(.bsBody(13)).foregroundStyle(taken ? BS.inkDim : BS.warning)
                                }
                            }
                            Spacer()
                        }
                        .frame(minHeight: 56)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(PressStyle())
                    .disabled(why != nil)
                }
            }
        }
    }
}

// MARK: S2 «No coinciden»

private enum RulesSlot: String, Identifiable {
    case a, b
    var id: String { rawValue }
}

struct RulesPairSheet: View {
    let controller: RulesController
    let base: RulesView
    /// The rule being edited (in the rules or added by this draft), or nil for a new one.
    let key: RuleKey?
    @State private var a: String?
    @State private var b: String?
    @State private var pattern: RulePattern
    @State private var picking: RulesSlot?

    init(controller: RulesController, base: RulesView, key: RuleKey?) {
        self.controller = controller
        self.base = base
        self.key = key
        if case .pairKey(let x, let y, let p)? = key {
            _a = State(initialValue: x)
            _b = State(initialValue: y)
            _pattern = State(initialValue: p)
        } else {
            _a = State(initialValue: nil)
            _b = State(initialValue: nil)
            _pattern = State(initialValue: RulePattern(day: "ambos", seat: "líder"))
        }
    }

    private var newKey: RuleKey? {
        guard let a, let b, a != b else { return nil }
        return .pair(a, b, pattern)
    }

    /// A9: a rule naming someone no add can name can only be removed.
    private var onlyRemove: Bool {
        guard key != nil else { return false }
        return [a, b].compactMap { $0 }.contains { !(base.voice($0)?.addable ?? false) }
    }

    private var exists: Bool {
        guard let newKey, newKey != key else { return false }
        return controller.draft.value(newKey, in: base) == .flag(true)
    }

    private var changes: [RuleKey: RuleValue] {
        guard let newKey, newKey != key else { return [:] }
        var out: [RuleKey: RuleValue] = [newKey: .flag(true)]
        if let key { out[key] = .flag(false) }
        return out
    }

    var body: some View {
        let _ = Fluidez.hit("RulesPairSheet")
        VStack(spacing: 0) {
            RulesSheetHeader(eyebrow: key == nil ? "Regla nueva" : "Regla", title: "No coinciden") { controller.sheet = nil }
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Text("Auto no pone a estas dos personas juntas.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    if onlyRemove {
                        RulesStrip(text: "Esta regla nombra a alguien que ya no canta en Alabanza o cuyo nombre no es único: solo puedes quitarla.", tone: BS.warning)
                    }
                    HStack(alignment: .center, spacing: 12) {
                        slot(.a, a)
                        Text("y").font(.bsBody(16, .semibold)).foregroundStyle(BS.info)
                        slot(.b, b)
                    }
                    SheetTitle(text: "¿Dónde no coinciden?")
                    RulesPlaceChoice(vocabulary: base.vocabulary, selection: $pattern, notation: controller.showNotation)
                        .disabled(onlyRemove || !controller.editable)
                    alreadyLine
                    if let key, controller.editable {
                        Button("Quitar esta regla") {
                            controller.sheet = nil
                            Task { await controller.commit([key: .flag(false)], touched: nil) }
                        }
                        .buttonStyle(RulesQuietStyle(tone: BS.negative))
                    }
                    Text(RulesCopy.draftFootnote).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            if controller.editable, !onlyRemove {
                RulesSheetFoot(
                    note: exists ? "Esa regla ya existe." : (key != nil && !changes.isEmpty ? "Se quita la regla anterior y se añade esta." : nil),
                    noteTone: exists ? BS.warning : BS.inkDim,
                    done: key == nil ? "Añadir a mis cambios" : "Listo",
                    enabled: !changes.isEmpty && !exists && !controller.wouldPassCap(changes),
                    commit: {
                        let next = changes
                        controller.sheet = nil
                        Task { await controller.commit(next, touched: newKey.map { RulesOpen.pair($0) }) }
                    },
                    cancel: { controller.sheet = nil }
                )
            }
        }
        .background(BS.base.ignoresSafeArea())
        .presentationDetents([.large])
        .sheet(item: $picking) { slot in
            RulesPickerSheet(base: base, excluded: Set([slot == .a ? b : a].compactMap { $0 }), newCard: false) { pkey in
                if slot == .a { a = pkey } else { b = pkey }
                picking = nil
            }
        }
    }

    private func slot(_ slot: RulesSlot, _ pkey: String?) -> some View {
        Button {
            picking = slot
        } label: {
            VStack(spacing: 6) {
                if let pkey {
                    FaceView(name: base.name(pkey), photo: base.photo(pkey), size: 56)
                    Text(base.name(pkey)).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink).lineLimit(1)
                    Text("Cambiar").font(.bsBody(13)).foregroundStyle(BS.accent)
                } else {
                    Circle()
                        .strokeBorder(BS.inkDim, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
                        .frame(width: 56, height: 56)
                    Text("Elegir").font(.bsBody(15, .semibold)).foregroundStyle(BS.accent)
                }
            }
            .frame(maxWidth: .infinity, minHeight: 110)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(onlyRemove || !controller.editable)
    }

    /// What the two already have between them (UX §6).
    @ViewBuilder
    private var alreadyLine: some View {
        if let a, let b {
            let between = base.pairs.filter { Set([$0.a.pkey, $0.b.pkey]) == Set([a, b]) && $0.key != key }
            if between.isEmpty {
                Text("\(base.name(a)) y \(base.name(b)) no tienen otra regla entre ellos.").font(.bsBody(14)).foregroundStyle(BS.inkDim)
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Ya tienen:").font(.bsBody(14, .semibold)).foregroundStyle(BS.inkMuted)
                    ForEach(between) { pair in
                        RulesSentenceText(parts: pair.sentence)
                    }
                }
            }
        }
    }
}

// MARK: S3 «Cada semana»

struct RulesGroupSheet: View {
    let controller: RulesController
    let base: RulesView
    let key: RuleKey?
    @State private var chosen: Set<String>
    @State private var pattern: RulePattern
    @State private var query = ""

    init(controller: RulesController, base: RulesView, key: RuleKey?) {
        self.controller = controller
        self.base = base
        self.key = key
        if case .groupKey(let keys, let p)? = key {
            _chosen = State(initialValue: Set(keys))
            _pattern = State(initialValue: p)
        } else {
            _chosen = State(initialValue: [])
            _pattern = State(initialValue: RulePattern(day: "domingo", seat: "BGV"))
        }
    }

    private var newKey: RuleKey? { chosen.count >= 2 && chosen.count <= 12 ? .group(Array(chosen), pattern) : nil }

    private var onlyRemove: Bool {
        guard case .groupKey(let keys, _)? = key else { return false }
        return keys.contains { !(base.voice($0)?.addable ?? false) }
    }

    private var exists: Bool {
        guard let newKey, newKey != key else { return false }
        return controller.draft.value(newKey, in: base) == .flag(true)
    }

    private var changes: [RuleKey: RuleValue] {
        guard let newKey, newKey != key else { return [:] }
        var out: [RuleKey: RuleValue] = [newKey: .flag(true)]
        if let key { out[key] = .flag(false) }
        return out
    }

    var body: some View {
        let _ = Fluidez.hit("RulesGroupSheet")
        VStack(spacing: 0) {
            RulesSheetHeader(eyebrow: key == nil ? "Regla nueva" : "Regla", title: "Cada semana") { controller.sheet = nil }
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    Text("Cada semana debe estar al menos una de estas personas.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    if onlyRemove {
                        RulesStrip(text: "Este grupo nombra a alguien que ya no canta en Alabanza o cuyo nombre no es único: solo puedes quitarlo.", tone: BS.warning)
                    }
                    SheetTitle(text: "¿Dónde?")
                    RulesPlaceChoice(vocabulary: base.vocabulary, selection: $pattern, notation: controller.showNotation)
                        .disabled(onlyRemove || !controller.editable)
                    SheetTitle(text: "Personas · \(chosen.count) de 12")
                    if chosen.count < 2 {
                        Text("Elige al menos dos.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    } else if chosen.count >= 12 {
                        Text("Máximo 12.").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    SearchLine(query: $query, prompt: "Buscar por nombre")
                    people
                    if let key, controller.editable {
                        Button("Quitar este grupo") {
                            controller.sheet = nil
                            Task { await controller.commit([key: .flag(false)], touched: nil) }
                        }
                        .buttonStyle(RulesQuietStyle(tone: BS.negative))
                    }
                    Text(RulesCopy.draftFootnote).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            if controller.editable, !onlyRemove {
                RulesSheetFoot(
                    note: exists ? "Esa regla ya existe." : (key != nil && !changes.isEmpty ? "Se quita el grupo anterior y se añade este." : nil),
                    noteTone: exists ? BS.warning : BS.inkDim,
                    done: key == nil ? "Añadir a mis cambios" : "Listo",
                    enabled: !changes.isEmpty && !exists && !controller.wouldPassCap(changes),
                    commit: {
                        let next = changes
                        controller.sheet = nil
                        Task { await controller.commit(next, touched: newKey.map { RulesOpen.group($0) }) }
                    },
                    cancel: { controller.sheet = nil }
                )
            }
        }
        .background(BS.base.ignoresSafeArea())
        .presentationDetents([.large])
    }

    @ViewBuilder
    private var people: some View {
        let wanted = Library.fold(query.trimmingCharacters(in: .whitespaces))
        // The chosen first, as the sheet opened (no jumping while ticking).
        let start: Set<String> = { if case .groupKey(let keys, _)? = key { return Set(keys) } else { return [] } }()
        let extra = chosen.subtracting(base.voices.map(\.pkey))
        let voices = base.voices
            .filter { wanted.isEmpty || Library.fold($0.name).contains(wanted) }
            .sorted { (start.contains($0.pkey) ? 0 : 1, $0.name) < (start.contains($1.pkey) ? 0 : 1, $1.name) }
        VStack(spacing: 4) {
            ForEach(Array(extra).sorted(), id: \.self) { pkey in
                RulesCheckRow(name: base.name(pkey), photo: base.photo(pkey), detail: nil, on: true, disabledWhy: RulesCopy.noVoice) {}
            }
            ForEach(voices) { voice in
                let on = chosen.contains(voice.pkey)
                RulesCheckRow(
                    name: voice.name,
                    photo: voice.photo,
                    detail: nil,
                    on: on,
                    disabledWhy: onlyRemove || !controller.editable
                        ? ""
                        : (!on && !voice.addable ? voice.why : (!on && chosen.count >= 12 ? "Máximo 12." : nil))
                ) {
                    if on { chosen.remove(voice.pkey) } else { chosen.insert(voice.pkey) }
                }
            }
        }
    }
}

// MARK: S4 «Guardar reglas»

struct RulesReviewSheet: View {
    @Bindable var controller: RulesController

    var body: some View {
        let _ = Fluidez.hit("RulesReviewSheet")
        VStack(spacing: 0) {
            if case .changed(let result, _, _) = controller.answer {
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        VStack(alignment: .leading, spacing: 2) {
                            TeamEyebrow(text: result.items.count == 1 ? "1 cambio" : "\(result.items.count) cambios")
                            Text("GUARDAR REGLAS").font(.bsDisplay(28)).foregroundStyle(BS.ink)
                        }
                        .padding(.top, 24)
                        if let line = controller.saveLine {
                            RulesStrip(text: line, tone: BS.negative)
                        }
                        if controller.unknownSave {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(RulesCopy.unknown).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                                Button(RulesCopy.verify) { Task { await controller.verifyUnknown() } }
                                    .buttonStyle(RulesQuietStyle())
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.10)))
                        }
                        lists(result.items.filter { $0.kind == "pool" })
                        rules(result.items.filter { $0.kind != "pool" })
                        plain("Ya estaba así", result.noops, tone: BS.inkDim)
                        VStack(alignment: .leading, spacing: 8) {
                            SheetTitle(text: "Avisos", count: result.notes.count)
                            if result.notes.isEmpty {
                                Text(RulesCopy.noNotes).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                            }
                            ForEach(result.notes, id: \.self) { note in
                                Text(note).font(.bsBody(14)).foregroundStyle(BS.warning)
                            }
                        }
                        if !result.existing.isEmpty {
                            VStack(alignment: .leading, spacing: 8) {
                                SheetTitle(text: "Problemas que las reglas ya tenían", count: result.existing.count)
                                Text(RulesCopy.existingLede).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                                ForEach(result.existing, id: \.self) { line in
                                    Text(line).font(.bsBody(14)).foregroundStyle(BS.warning)
                                }
                            }
                        }
                        VStack(alignment: .leading, spacing: 8) {
                            SheetTitle(text: "A quién le llega")
                            Text(RulesCopy.whoHears).font(.bsBody(14)).foregroundStyle(BS.inkMuted)
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 24)
                }
                VStack(spacing: 8) {
                    Button {
                        Task { await controller.save() }
                    } label: {
                        if controller.saving {
                            HStack(spacing: 8) {
                                ProgressView().tint(BS.onBrand)
                                Text(RulesCopy.saving)
                            }
                        } else {
                            Text(RulesCopy.save)
                        }
                    }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(controller.saving || controller.unknownSave || !controller.canSave)
                    .staysBright(controller.saving)
                    Button(RulesCopy.keepEditing) { controller.sheet = nil }
                        .buttonStyle(WordButtonStyle())
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.inkMuted)
                        .frame(minHeight: 40)
                        .disabled(controller.saving)
                    Text(RulesCopy.saveFootnote).font(.bsBody(12)).foregroundStyle(BS.inkDim).multilineTextAlignment(.center)
                }
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 8)
                .background(.ultraThinMaterial)
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .presentationDetents([.large])
        .interactiveDismissDisabled(controller.saving || controller.unknownSave)
    }

    @ViewBuilder
    private func lists(_ items: [RuleLineItem]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: "Listas", count: items.count)
                ForEach(items, id: \.self) { item in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(item.list ?? ""): \(item.sign ?? "") \(item.person ?? "")")
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(item.sign == "+" ? BS.positive : BS.negative)
                        if let effect = item.effect {
                            Text(effect.capitalizedFirst).font(.bsBody(13)).foregroundStyle(BS.inkMuted)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    @ViewBuilder
    private func rules(_ items: [RuleLineItem]) -> some View {
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 12) {
                SheetTitle(text: "Reglas", count: items.count)
                ForEach(items, id: \.self) { item in
                    VStack(alignment: .leading, spacing: 4) {
                        switch item.kind {
                        case "removed":
                            TeamEyebrow(text: "Se quita", tone: BS.negative)
                            Text(item.text ?? "").font(.bsBody(15)).foregroundStyle(BS.inkMuted).strikethrough()
                        case "changed":
                            TeamEyebrow(text: "Cambia · \(item.person ?? "")", tone: BS.accent)
                            Text(item.before ?? "").font(.bsBody(14)).foregroundStyle(BS.inkDim).strikethrough()
                            Text(item.after ?? "").font(.bsBody(15)).foregroundStyle(BS.ink)
                        case "new":
                            TeamEyebrow(text: "Nueva regla", tone: BS.positive)
                            Text(item.text ?? "").font(.bsBody(15)).foregroundStyle(BS.ink)
                        default:
                            Text(item.line).font(.bsBody(15)).foregroundStyle(BS.ink)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    @ViewBuilder
    private func plain(_ title: String, _ lines: [String], tone: Color) -> some View {
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                SheetTitle(text: title, count: lines.count)
                ForEach(lines, id: \.self) { line in
                    Text(line).font(.bsBody(14)).foregroundStyle(tone)
                }
            }
        }
    }
}
