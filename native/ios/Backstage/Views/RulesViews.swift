import SwiftUI
import UIKit

// «Reglas del planeador» on the iPhone (ADR-0091 A-M4; screen design `2026-12-08-native-rules-ux.md`,
// spec `2026-12-08-native-rules-design.md`). R1 is the rules as sentences; a sheet edits one person,
// one pair, one group, or one list, and its «Listo» puts the result in the draft; the bar checks the
// draft after every step and opens «Guardar reglas». Every sentence is the server's.

// MARK: The entry

/// The Admin tab's row, after «Editar mes». Its subtitle is static: no read on the Admin tab (D6a).
struct RulesEntry: View {
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("RulesEntry")
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(RulesCopy.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(RulesCopy.entrySubtitle)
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

/// One visit's screen: a new controller (and an empty draft) each time it is pushed (D7).
struct RulesScreenHost: View {
    @Environment(AppModel.self) private var model
    @State private var controller: RulesController?

    var body: some View {
        let _ = Fluidez.hit("RulesScreenHost")
        Group {
            if let controller {
                RulesScreen(controller: controller)
            } else {
                BS.base.ignoresSafeArea()
            }
        }
        .onAppear {
            if controller == nil { controller = RulesController(calls: .live(model)) }
        }
    }
}

// MARK: R1

struct RulesScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Bindable var controller: RulesController
    @State private var query = ""
    @State private var onlyChanged = false
    @State private var listOpen: String?
    @State private var askLeave = false
    @State private var askReload = false

    var body: some View {
        let _ = Fluidez.hit("RulesScreen")
        content
            .background(BS.base.ignoresSafeArea())
            .navigationTitle(RulesCopy.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .navigationBarBackButtonHidden(true)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        if controller.draft.isEmpty { dismiss() } else { askLeave = true }
                    } label: {
                        Image(systemName: "chevron.left").font(.system(size: 17, weight: .semibold))
                    }
                    .accessibilityLabel("Atrás")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Toggle("Mostrar notación del solver", isOn: $controller.showNotation)
                        Button("Volver a cargar") {
                            if controller.draft.isEmpty { Task { await controller.reload() } } else { askReload = true }
                        }
                    } label: {
                        Image(systemName: "ellipsis.circle")
                    }
                    .accessibilityLabel("Más")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !controller.draft.isEmpty {
                    RulesBar(controller: controller).liftsToast()
                }
            }
            .navigationDestination(item: $listOpen) { list in
                RulesListsScreen(controller: controller, start: list)
            }
            .sheet(item: $controller.sheet) { open in
                sheet(open)
            }
            .confirmationDialog(RulesCopy.discard(controller.changeCount), isPresented: $askLeave, titleVisibility: .visible) {
                Button("Descartar", role: .destructive) {
                    controller.discard()
                    dismiss()
                }
                Button(RulesCopy.keepEditing, role: .cancel) {}
            }
            .confirmationDialog("Se repiten tus \(controller.changeCount) cambios sobre las reglas nuevas.", isPresented: $askReload, titleVisibility: .visible) {
                Button("Volver a cargar") { Task { await controller.reload() } }
                Button("Cancelar", role: .cancel) {}
            }
            .task {
                if controller.base == nil { await controller.load() }
            }
            .onChange(of: controller.toast) { _, line in
                if let line {
                    model.toast = line
                    controller.toast = nil
                }
            }
            .haptic(.warn, trigger: controller.refusals)
            .haptic(.done, trigger: controller.saves)
            .haptic(.toggle, trigger: controller.taps)
    }

    @ViewBuilder
    private var content: some View {
        switch controller.phase {
        case .loading:
            VStack(spacing: 12) {
                ProgressView()
                Text(RulesCopy.loading).font(.bsBody(15)).foregroundStyle(BS.inkDim)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed:
            QuietState(controller.readOnly ?? RulesCopy.loadFailed, .failed) { Task { await controller.load() } }
                .frame(maxHeight: .infinity)
        case .absent:
            QuietState(RulesCopy.absent)
                .frame(maxHeight: .infinity)
        case .ready:
            if let base = controller.base {
                ScrollView {
                    VStack(alignment: .leading, spacing: 26) {
                        if let line = controller.readOnly {
                            RulesStrip(text: line, tone: BS.warning)
                        }
                        if controller.rebased {
                            rebasedStrip
                        }
                        searchRow
                        attention(base)
                        lists(base)
                        cards(base)
                        pairs(base)
                        groups(base)
                        instruments(base)
                        Text(RulesCopy.rulesFootnote)
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                    }
                    .padding(.horizontal, 16)
                    .padding(.top, 12)
                    .padding(.bottom, 24)
                }
                .scrollDismissesKeyboard(.interactively)
                .refreshable {
                    if controller.draft.isEmpty { await controller.load() } else { askReload = true }
                }
            }
        }
    }

    private var rebasedStrip: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(RulesCopy.rebased)
                .font(.bsBody(15))
                .foregroundStyle(BS.ink)
            HStack(spacing: 10) {
                Button("Revisar de nuevo") { Task { await controller.openReview() } }
                    .buttonStyle(RulesQuietStyle())
                    .disabled(!controller.canSave)
                Button("Descartar mis cambios") { controller.discard() }
                    .buttonStyle(RulesQuietStyle(tone: BS.negative))
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.warning.opacity(0.4), lineWidth: 1))
    }

    private var searchRow: some View {
        HStack(spacing: 10) {
            SearchLine(query: $query, prompt: "Buscar persona")
            if !controller.draft.isEmpty {
                Button {
                    onlyChanged.toggle()
                } label: {
                    Text("Con cambios")
                        .font(.bsBody(14, onlyChanged ? .semibold : .regular))
                        .padding(.horizontal, 12)
                        .frame(minHeight: 36)
                        .chosen(onlyChanged, in: Capsule())
                        .frame(minHeight: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
                .accessibilityAddTraits(onlyChanged ? .isSelected : [])
            }
        }
    }

    // MARK: Filters

    private func matches(_ names: [String]) -> Bool {
        let wanted = Library.fold(query.trimmingCharacters(in: .whitespaces))
        guard !wanted.isEmpty else { return true }
        return names.contains { Library.fold($0).contains(wanted) }
    }

    // MARK: Sections

    @ViewBuilder
    private func attention(_ base: RulesView) -> some View {
        if !base.warnings.isEmpty, query.isEmpty, !onlyChanged {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: "Atención", count: base.warnings.count)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(base.warnings.enumerated()), id: \.offset) { index, warning in
                        Button {
                            open(warning.target, in: base)
                        } label: {
                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .font(.system(size: 13))
                                    .foregroundStyle(BS.warning)
                                    .padding(.top, 2)
                                Text(warning.text)
                                    .font(.bsBody(15))
                                    .foregroundStyle(BS.ink)
                                    .multilineTextAlignment(.leading)
                                Spacer(minLength: 4)
                                if warning.target != nil {
                                    Image(systemName: "chevron.right")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(BS.inkDim)
                                }
                            }
                            .padding(.horizontal, 14)
                            .padding(.vertical, 12)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle())
                        .disabled(warning.target == nil)
                        .staysBright()
                        if index < base.warnings.count - 1 {
                            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 14)
                        }
                    }
                }
                .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.warning.opacity(0.06)))
                .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.warning.opacity(0.4), lineWidth: 1))
            }
        }
    }

    private func open(_ target: String?, in base: RulesView) {
        guard let target else { return }
        if target.hasPrefix("list:") {
            listOpen = String(target.dropFirst(5))
        } else if target.hasPrefix("card:"), let card = base.cards.first(where: { $0.id == String(target.dropFirst(5)) }) {
            controller.sheet = .person(card.pkey)
        }
    }

    @ViewBuilder
    private func lists(_ base: RulesView) -> some View {
        let shown = base.lists.filter { list in
            matches(list.members.map(\.name)) && (!onlyChanged || list.candidates.contains { controller.listChanged(list.list, $0.pkey) })
        }
        if !shown.isEmpty || query.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: "Quién puede", count: base.lists.count)
                Text("Quién puede dirigir y quién apoya. Auto solo elige de estas listas.")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                VStack(spacing: 0) {
                    ForEach(shown) { list in
                        Button {
                            listOpen = list.list
                        } label: {
                            RulesListRow(list: list, changed: list.candidates.contains { controller.listChanged(list.list, $0.pkey) })
                        }
                        .buttonStyle(PressStyle())
                        if list.id != shown.last?.id {
                            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 14)
                        }
                    }
                }
                .cardSurface()
            }
        }
    }

    @ViewBuilder
    private func cards(_ base: RulesView) -> some View {
        let shownView = controller.shown ?? base
        let newKeys = Set(controller.draft.values.keys.compactMap(\.cardPkey)).subtracting(base.cards.map(\.pkey))
        let rows: [RulesCardRow.Model] = base.cards.map { card in
            RulesCardRow.Model(
                pkey: card.pkey,
                card: shownView.card(card.pkey) ?? card,
                photo: card.member?.photo,
                changed: controller.touches(card.pkey),
                removed: controller.removesCard(card.pkey),
                pending: false
            )
        } + newKeys.sorted().map { pkey in
            RulesCardRow.Model(
                pkey: pkey,
                card: shownView.card(pkey),
                fallbackName: base.name(pkey),
                photo: base.photo(pkey),
                changed: true,
                removed: false,
                pending: shownView.card(pkey) == nil
            )
        }
        let filtered = rows.filter { matches([$0.name]) && (!onlyChanged || $0.changed) }
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SheetTitle(text: "Por persona", count: base.cards.count)
                Spacer()
                if controller.editable {
                    Button("+ Añadir") { controller.sheet = .pickPerson }
                        .buttonStyle(RulesQuietStyle())
                        .disabled(controller.atCap)
                }
            }
            Text("Lo que Auto respeta con cada quien. Toca a alguien para cambiarlo.")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkDim)
            if filtered.isEmpty {
                RulesEmpty(text: query.isEmpty ? "Nadie tiene reglas propias." : "Nadie se llama así.")
            } else {
                VStack(spacing: 10) {
                    ForEach(filtered) { row in
                        RulesCardRow(
                            model: row,
                            notation: controller.showNotation,
                            open: { controller.sheet = .person(row.pkey) },
                            undo: { Task { await controller.drop(controller.draft.values.keys.filter { $0.cardPkey == row.pkey }) } }
                        )
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func pairs(_ base: RulesView) -> some View {
        let shownView = controller.shown ?? base
        let existing = base.pairs.filter { matches([$0.a.name, $0.b.name]) && (!onlyChanged || controller.removes($0.key)) }
        let added = controller.addedPairs
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SheetTitle(text: "No coinciden", count: base.pairs.count)
                Spacer()
                if controller.editable {
                    Button("+ Añadir") { controller.sheet = .pair(nil) }
                        .buttonStyle(RulesQuietStyle())
                        .disabled(controller.atCap)
                }
            }
            Text("Dos personas que Auto no pone juntas.")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkDim)
            if existing.isEmpty && added.isEmpty {
                RulesEmpty(text: query.isEmpty ? "Ninguna pareja." : "Nadie se llama así.")
            }
            VStack(spacing: 10) {
                ForEach(existing) { pair in
                    let removed = controller.removes(pair.key)
                    RulesRuleRow(
                        faces: [pair.a, pair.b],
                        sentence: pair.sentence,
                        notation: controller.showNotation ? pair.notation : nil,
                        locked: pair.locked,
                        state: removed ? .removed : .stored,
                        open: { controller.sheet = .pair(pair.key) },
                        undo: { if let key = pair.key { Task { await controller.drop([key]) } } },
                        remove: controller.editable && pair.key != nil && !removed
                            ? { if let key = pair.key { Task { await controller.commit([key: .flag(false)], touched: nil) } } }
                            : nil
                    )
                }
                ForEach(added, id: \.self) { key in
                    if let pair = shownView.pairs.first(where: { $0.key == key }) {
                        RulesRuleRow(
                            faces: [pair.a, pair.b], sentence: pair.sentence, notation: controller.showNotation ? pair.notation : nil,
                            locked: nil, state: .added, open: { controller.sheet = .pair(key) },
                            undo: { Task { await controller.drop([key]) } }, remove: nil
                        )
                    } else {
                        RulesPendingRow(names: key.people.map { base.name($0) }, place: placeLabel(key, base), undo: { Task { await controller.drop([key]) } })
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func groups(_ base: RulesView) -> some View {
        let shownView = controller.shown ?? base
        let existing = base.groups.filter { matches($0.persons.map(\.name)) && (!onlyChanged || controller.removes($0.key)) }
        let added = controller.addedGroups
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                SheetTitle(text: "Cada semana", count: base.groups.count)
                Spacer()
                if controller.editable {
                    Button("+ Añadir") { controller.sheet = .group(nil) }
                        .buttonStyle(RulesQuietStyle())
                        .disabled(controller.atCap)
                }
            }
            Text("Grupos de los que siempre debe haber al menos una persona.")
                .font(.bsBody(14))
                .foregroundStyle(BS.inkDim)
            if existing.isEmpty && added.isEmpty {
                RulesEmpty(text: query.isEmpty ? "Ningún grupo." : "Nadie se llama así.")
            }
            VStack(spacing: 10) {
                ForEach(existing) { group in
                    let removed = controller.removes(group.key)
                    RulesRuleRow(
                        faces: group.persons,
                        sentence: group.sentence,
                        notation: controller.showNotation ? group.notation : nil,
                        locked: group.locked,
                        state: removed ? .removed : .stored,
                        open: { controller.sheet = .group(group.key) },
                        undo: { if let key = group.key { Task { await controller.drop([key]) } } },
                        remove: controller.editable && group.key != nil && !removed
                            ? { if let key = group.key { Task { await controller.commit([key: .flag(false)], touched: nil) } } }
                            : nil
                    )
                }
                ForEach(added, id: \.self) { key in
                    if let group = shownView.groups.first(where: { $0.key == key }) {
                        RulesRuleRow(
                            faces: group.persons, sentence: group.sentence, notation: controller.showNotation ? group.notation : nil,
                            locked: nil, state: .added, open: { controller.sheet = .group(key) },
                            undo: { Task { await controller.drop([key]) } }, remove: nil
                        )
                    } else {
                        RulesPendingRow(names: key.people.map { base.name($0) }, place: placeLabel(key, base), undo: { Task { await controller.drop([key]) } })
                    }
                }
            }
        }
    }

    /// The instrument rules, read only (ADR-0103): no draft key names one, so there is nothing to open.
    /// Left out while searching for a person or showing only what changed, and when there are none.
    @ViewBuilder
    private func instruments(_ base: RulesView) -> some View {
        let rules = base.instruments ?? []
        if !rules.isEmpty && query.isEmpty && !onlyChanged {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: RulesCopy.instruments, count: rules.count)
                Text(RulesCopy.instrumentsLede)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkDim)
                ForEach(rules) { rule in
                    VStack(alignment: .leading, spacing: 4) {
                        RulesSentenceText(parts: rule.sentence)
                            .multilineTextAlignment(.leading)
                        if controller.showNotation {
                            Text(rule.notation).font(.system(size: 11, design: .monospaced)).foregroundStyle(BS.inkDim)
                        }
                        ForEach(rule.warnings, id: \.self) { warning in
                            Text(warning).font(.bsBody(12)).foregroundStyle(BS.warning)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .cardSurface()
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private func placeLabel(_ key: RuleKey, _ base: RulesView) -> String {
        switch key {
        case .pairKey(_, _, let p), .groupKey(_, let p): base.label(p)
        default: ""
        }
    }

    // MARK: Sheets

    @ViewBuilder
    private func sheet(_ open: RulesOpen) -> some View {
        if let base = controller.base {
            switch open {
            case .person(let pkey):
                RulesPersonSheet(controller: controller, base: base, pkey: pkey)
            case .pair(let key):
                RulesPairSheet(controller: controller, base: base, key: key)
            case .group(let key):
                RulesGroupSheet(controller: controller, base: base, key: key)
            case .pickPerson:
                RulesPickerSheet(base: base, excluded: [], newCard: true) { pkey in
                    controller.sheet = .person(pkey)
                }
            case .review:
                RulesReviewSheet(controller: controller)
            }
        }
    }
}

// MARK: Rows

private struct RulesListRow: View {
    let list: RulesView.RuleList
    let changed: Bool

    var body: some View {
        let _ = Fluidez.hit("RulesListRow")
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    Text(list.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    if list.members.contains(where: { !$0.fits }) {
                        Circle().fill(BS.warning).frame(width: 7, height: 7)
                    }
                    if changed { RulesPill(text: "Sin guardar", tone: BS.warning) }
                }
                Text(list.members.isEmpty ? "Nadie" : (list.members.count == 1 ? "1 persona" : "\(list.members.count) personas"))
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
            }
            Spacer(minLength: 8)
            RulesFaces(people: list.members.map { ($0.name, $0.photo) }, max: 4)
            Image(systemName: "chevron.right")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(BS.inkDim)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(minHeight: 56)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

struct RulesFaces: View {
    let people: [(name: String, photo: String?)]
    var max = 4
    var size: CGFloat = 28

    var body: some View {
        let _ = Fluidez.hit("RulesFaces")
        HStack(spacing: -8) {
            ForEach(Array(people.prefix(max).enumerated()), id: \.offset) { _, person in
                FaceView(name: person.name, photo: person.photo, size: size)
                    .padding(2)
                    .background(Circle().fill(BS.card))
            }
            if people.count > max {
                Text("+\(people.count - max)")
                    .font(.bsLabel(size * 0.36))
                    .foregroundStyle(BS.inkMuted)
                    .frame(width: size, height: size)
                    .background(Circle().fill(BS.raised))
                    .padding(2)
                    .background(Circle().fill(BS.card))
            }
        }
        .accessibilityHidden(true)
    }
}

struct RulesCardRow: View {
    struct Model: Identifiable {
        let pkey: String
        let card: RulesView.Card?
        var fallbackName: String = ""
        let photo: String?
        let changed: Bool
        let removed: Bool
        /// A new card whose check has not answered yet.
        let pending: Bool

        var id: String { pkey }
        var name: String { card?.name ?? fallbackName }
    }

    let model: Model
    let notation: Bool
    let open: () -> Void
    let undo: () -> Void

    var body: some View {
        let _ = Fluidez.hit("RulesCardRow")
        Button(action: open) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    FaceView(name: model.name, photo: model.photo, size: 32)
                    Text(model.name)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                        .strikethrough(model.removed)
                    Spacer(minLength: 4)
                    if model.removed {
                        RulesPill(text: "Se quita", tone: BS.negative)
                    } else if model.changed {
                        RulesPill(text: "Sin guardar", tone: BS.warning)
                    }
                    if model.card?.locked != nil {
                        Image(systemName: "lock.fill").font(.system(size: 12)).foregroundStyle(BS.inkDim)
                    }
                }
                if let card = model.card {
                    FlowLayout(lineSpacing: 6) {
                        ForEach(Array(card.chips.enumerated()), id: \.offset) { _, chip in
                            RulesChipView(chip: chip, notation: notation).padding(.trailing, 6)
                        }
                    }
                    if let overlap = card.flags.overlap {
                        Text(overlap).font(.bsBody(13)).foregroundStyle(BS.negative)
                    }
                    if let issue = card.flags.nameIssue {
                        Text(issue).font(.bsBody(13)).foregroundStyle(BS.warning)
                    }
                } else if model.pending {
                    Text(RulesCopy.checking).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
                if model.removed {
                    Button("Deshacer", action: undo)
                        .buttonStyle(RulesQuietStyle())
                }
            }
            .padding(14)
            .opacity(model.removed ? 0.6 : 1)
            .cardSurface()
            // Not saved yet: the card's own edge says so (amber, or red for one on its way out), with its words inside.
            .overlay {
                if model.changed {
                    RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                        .strokeBorder(model.removed ? BS.negative : BS.warning, lineWidth: 1.5)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .contextMenu {
            if let card = model.card {
                ForEach(Array(card.chips.enumerated()), id: \.offset) { _, chip in
                    Button {
                        UIPasteboard.general.string = chip.notation
                    } label: {
                        Label(chip.notation, systemImage: "doc.on.doc")
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Toca dos veces para cambiar sus reglas.")
        .animation(Motion.slide, value: model.changed)
    }
}

struct RulesChipView: View {
    let chip: RulesView.Chip
    var notation = false
    /// A chip this draft takes away.
    var removing = false

    var body: some View {
        let _ = Fluidez.hit("RulesChipView")
        let stale = chip.tone == "stale" || removing
        VStack(alignment: .leading, spacing: 2) {
            Text(chip.text)
                .font(.bsBody(13, .semibold))
                .foregroundStyle(tone)
                .strikethrough(stale)
            if notation {
                Text(chip.notation)
                    .font(.system(size: 11, design: .monospaced))
                    .foregroundStyle(BS.inkDim)
            }
            if let note = chip.note {
                Text(note).font(.bsBody(11)).foregroundStyle(BS.inkDim)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Capsule().fill(tone.opacity(chip.tone == "cad" ? 0.04 : 0.12)))
        .overlay {
            if stale {
                Capsule().strokeBorder(tone.opacity(0.5), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
            } else if chip.tone == "cad" {
                Capsule().strokeBorder(BS.accent.opacity(0.4), lineWidth: 1)
            }
        }
        .accessibilityLabel(removing ? "Se quita: \(chip.text)" : chip.text)
    }

    private var tone: Color {
        switch chip.tone {
        case "no": BS.negative
        case "num": BS.accent
        case "cad", "stale": BS.inkDim
        case "warn": BS.warning
        default: BS.info
        }
    }
}

/// A rule sentence with its connective words dimmed, as the web (`RuleSentence.dim`).
struct RulesSentenceText: View {
    let parts: [RulesView.SentencePart]
    var struck = false

    var body: some View {
        let _ = Fluidez.hit("RulesSentenceText")
        parts.enumerated().reduce(Text("")) { text, item in
            let part = Text((item.offset == 0 ? "" : " ") + item.element.text)
                .foregroundStyle(item.element.dim == true ? BS.inkDim : BS.ink)
            return text + (struck ? part.strikethrough() : part)
        }
        .font(.bsBody(15))
    }
}

private struct RulesRuleRow: View {
    enum State { case stored, removed, added }

    let faces: [RulesView.Person]
    let sentence: [RulesView.SentencePart]
    let notation: String?
    let locked: String?
    let state: State
    let open: () -> Void
    let undo: () -> Void
    let remove: (() -> Void)?

    var body: some View {
        let _ = Fluidez.hit("RulesRuleRow")
        Button(action: open) {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 12) {
                    HStack(spacing: -8) {
                        ForEach(Array(faces.prefix(4).enumerated()), id: \.offset) { _, person in
                            TeamFace(name: person.name, photo: person.photo, size: 30, entering: state == .added)
                                .padding(2)
                                .background(Circle().fill(BS.card))
                        }
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        RulesSentenceText(parts: sentence, struck: state == .removed)
                            .multilineTextAlignment(.leading)
                        if let notation {
                            Text(notation).font(.system(size: 11, design: .monospaced)).foregroundStyle(BS.inkDim)
                        }
                        if let locked {
                            Text(locked).font(.bsBody(12)).foregroundStyle(BS.warning)
                        }
                    }
                    Spacer(minLength: 4)
                }
                HStack(spacing: 8) {
                    switch state {
                    case .removed:
                        RulesPill(text: "Se quita", tone: BS.negative)
                        Button("Deshacer", action: undo).buttonStyle(RulesQuietStyle())
                    case .added:
                        RulesPill(text: "Nueva · sin guardar", tone: BS.positive)
                        Button("Deshacer", action: undo).buttonStyle(RulesQuietStyle())
                    case .stored:
                        EmptyView()
                    }
                }
            }
            .padding(14)
            .opacity(state == .removed ? 0.6 : 1)
            .cardSurface()
            .overlay {
                if state != .stored {
                    RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                        .strokeBorder(state == .removed ? BS.negative : BS.warning, lineWidth: 1.5)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .contextMenu {
            if let notation {
                Button { UIPasteboard.general.string = notation } label: { Label(notation, systemImage: "doc.on.doc") }
            }
            Button("Editar", action: open)
            if let remove {
                Button("Quitar", role: .destructive, action: remove)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAction(named: "Editar", open)
    }
}

private struct RulesPendingRow: View {
    let names: [String]
    let place: String
    let undo: () -> Void

    var body: some View {
        let _ = Fluidez.hit("RulesPendingRow")
        VStack(alignment: .leading, spacing: 8) {
            Text("\(names.joined(separator: ", ")) · \(place)")
                .font(.bsBody(15))
                .foregroundStyle(BS.ink)
            HStack(spacing: 8) {
                RulesPill(text: "Nueva · sin guardar", tone: BS.positive)
                Text(RulesCopy.checking).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                Spacer()
                Button("Deshacer", action: undo).buttonStyle(RulesQuietStyle())
            }
        }
        .padding(14)
        .cardSurface()
    }
}

// MARK: Small pieces

struct RulesPill: View {
    let text: String
    let tone: Color

    var body: some View {
        let _ = Fluidez.hit("RulesPill")
        Text(text)
            .font(.bsBody(12, .semibold))
            .foregroundStyle(tone)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(tone.opacity(0.14)))
    }
}

struct RulesStrip: View {
    let text: String
    let tone: Color

    var body: some View {
        let _ = Fluidez.hit("RulesStrip")
        Text(text)
            .font(.bsBody(14))
            .foregroundStyle(BS.ink)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(tone.opacity(0.10)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tone.opacity(0.4), lineWidth: 1))
    }
}

private struct RulesEmpty: View {
    let text: String

    var body: some View {
        let _ = Fluidez.hit("RulesEmpty")
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .cardSurface()
    }
}

struct RulesQuietStyle: ButtonStyle {
    var tone: Color = BS.accent

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(15, .semibold))
            .foregroundStyle(tone)
            .lineLimit(1)
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .background(Capsule().strokeBorder(tone.opacity(0.35), lineWidth: 1))
            .contentShape(Capsule())
            .pressFeel(configuration.isPressed)
    }
}

/// A checkbox row target (R2, S3): the whole row toggles.
struct RulesCheckRow: View {
    let name: String
    let photo: String?
    let detail: String?
    let on: Bool
    var mark: String?
    var markTone: Color = BS.accent
    var disabledWhy: String?
    let toggle: () -> Void

    var body: some View {
        let _ = Fluidez.hit("RulesCheckRow")
        Button(action: toggle) {
            HStack(spacing: 12) {
                TeamFace(name: name, photo: photo, size: 40, entering: mark != nil && on)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                    if let disabledWhy, !disabledWhy.isEmpty {
                        Text(disabledWhy).font(.bsBody(13)).foregroundStyle(BS.warning)
                    } else if let detail {
                        Text(detail).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                    if let mark {
                        Text(mark).font(.bsBody(12, .semibold)).foregroundStyle(markTone)
                    }
                }
                Spacer(minLength: 8)
                Image(systemName: on ? "checkmark.square.fill" : "square")
                    .font(.system(size: 26))
                    .foregroundStyle(on ? BS.accent : BS.inkDim)
            }
            .frame(minHeight: 56)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .disabled(disabledWhy != nil)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: The bar (UX §9)

struct RulesBar: View {
    @Bindable var controller: RulesController
    @State private var notesOpen = false

    var body: some View {
        let _ = Fluidez.hit("RulesBar")
        VStack(alignment: .leading, spacing: 10) {
            strip
            if controller.strip == nil, !controller.derivation.blocked.isEmpty {
                ForEach(Array(controller.derivation.blocked.enumerated()), id: \.offset) { _, blocked in
                    HStack(alignment: .top, spacing: 8) {
                        Text(RulesCopy.cannotApply(blocked.name, blocked.why))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.warning)
                        Spacer(minLength: 4)
                        Button("Quitar") { Task { await controller.drop([blocked.key]) } }
                            .buttonStyle(RulesQuietStyle(tone: BS.warning))
                    }
                }
            }
            HStack(alignment: .center, spacing: 12) {
                summary
                Spacer(minLength: 4)
                Menu {
                    Button(RulesCopy.undoLast) { Task { await controller.undo() } }
                        .disabled(!controller.draft.canUndo)
                    Button(RulesCopy.discardAll, role: .destructive) { controller.discard() }
                } label: {
                    Image(systemName: "arrow.uturn.backward")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(BS.ink)
                        .frame(width: 48, height: 48)
                        .background(Circle().fill(BS.ink.opacity(0.06)))
                } primaryAction: {
                    Task { await controller.undo() }
                }
                .accessibilityLabel(RulesCopy.undoLast)
            }
            Button {
                Task { await controller.openReview() }
            } label: {
                if controller.checking {
                    HStack(spacing: 8) {
                        ProgressView().tint(BS.onBrand)
                        Text(RulesCopy.checking)
                    }
                } else {
                    Text(RulesCopy.review)
                }
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(!controller.canSave)
            .staysBright(controller.checking)
        }
        .padding(.horizontal, 16)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .background(.ultraThinMaterial)
        .overlay(alignment: .top) { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
        .animation(Motion.slide, value: controller.strip)
    }

    @ViewBuilder
    private var summary: some View {
        VStack(alignment: .leading, spacing: 3) {
            switch controller.answer {
            case .changed(let result, _, _):
                Text(RulesCopy.changes(result.items.count))
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
                if let first = result.items.first {
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(BS.positive)
                        Text(first.short).font(.bsBody(13)).foregroundStyle(BS.positive).lineLimit(1)
                        if result.items.count > 1 {
                            Text("y \(result.items.count - 1) más").font(.bsBody(13)).foregroundStyle(BS.inkDim)
                        }
                    }
                }
                if !result.notes.isEmpty {
                    Button {
                        notesOpen.toggle()
                    } label: {
                        Text(result.notes.count == 1 ? "1 aviso" : "\(result.notes.count) avisos")
                            .font(.bsBody(13, .semibold))
                            .foregroundStyle(BS.warning)
                    }
                    .buttonStyle(PressStyle())
                    if notesOpen {
                        ForEach(result.notes, id: \.self) { note in
                            Text(note).font(.bsBody(13)).foregroundStyle(BS.warning)
                        }
                    }
                }
            case .unchanged(let noops, _, _):
                Text(RulesCopy.nothing).font(.bsBody(15, .semibold)).foregroundStyle(BS.ink)
                ForEach(noops, id: \.self) { line in
                    Text(line).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                }
            case nil:
                Text(controller.derivation.ops.isEmpty && controller.strip == nil ? RulesCopy.nothing : RulesCopy.changes(controller.derivation.ops.count))
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
            }
            let left = RulesDraft.maxOps - controller.derivation.ops.count
            if left <= 5, left >= 0 {
                Text(left == 0 ? RulesCopy.tooMany : RulesCopy.remaining(left)).font(.bsBody(12)).foregroundStyle(BS.warning)
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private var strip: some View {
        switch controller.strip {
        case .refused(let message, let afterListo):
            VStack(alignment: .leading, spacing: 8) {
                Text(message).font(.bsBody(14)).foregroundStyle(BS.ink)
                HStack(spacing: 8) {
                    Button(afterListo ? RulesCopy.undoThat : RulesCopy.undoLast) { Task { await controller.undo() } }
                        .buttonStyle(RulesQuietStyle(tone: BS.negative))
                    if afterListo, let touched = controller.lastTouched {
                        Button("Abrir") { controller.sheet = touched }.buttonStyle(RulesQuietStyle())
                    } else {
                        Button(RulesCopy.discardAll) { controller.discard() }.buttonStyle(RulesQuietStyle())
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.negative.opacity(0.10)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.negative.opacity(0.4), lineWidth: 1))
            .accessibilityElement(children: .contain)
        case .network:
            stripLine(RulesCopy.checkFailed, BS.warning, action: RulesCopy.retry) { Task { await controller.retry() } }
        case .invalid:
            stripLine(RulesCopy.invalid, BS.negative, action: RulesCopy.undoLast) { Task { await controller.undo() } }
        case .churning:
            stripLine(RulesCopy.churning, BS.warning, action: RulesCopy.retry) { Task { await controller.retry() } }
        case .overCap(let n):
            RulesStrip(text: RulesCopy.overCap(n), tone: BS.warning)
        case .forbidden:
            RulesStrip(text: RulesCopy.forbidden, tone: BS.negative)
        case nil:
            EmptyView()
        }
    }

    private func stripLine(_ text: String, _ tone: Color, action: String, run: @escaping () -> Void) -> some View {
        HStack(spacing: 8) {
            Text(text).font(.bsBody(14)).foregroundStyle(BS.ink)
            Spacer(minLength: 4)
            Button(action, action: run).buttonStyle(RulesQuietStyle(tone: tone))
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(tone.opacity(0.10)))
    }
}
