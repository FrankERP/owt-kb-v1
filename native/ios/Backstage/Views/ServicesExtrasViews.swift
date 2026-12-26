import SwiftUI
import UIKit

// «Copiar la banda» and «Datos de servicios» (ADR-0091 N-SV1; spec
// `docs/superpowers/specs/2026-12-10-native-services-extras-design.md`). Every rule lives in
// `BandCopyState` and the integrity models (`API/ServicesExtras.swift`); these views only draw them.

// MARK: «Copiar la banda» — the row

/// D1: on a service's page (published or draft) for admins, on the days «Editar equipo» is offered.
struct BandCopyEntry: View {
    let roleId: String
    /// After a copy landed: the page reads its service again.
    var onCopied: () async -> Void = {}

    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            AdminEntryRow(
                icon: "square.on.square",
                tint: BS.accent,
                title: BandCopyCopy.title,
                subtitle: BandCopyCopy.entrySubtitle
            )
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
        .sheet(isPresented: $open) {
            BandCopySheet(roleId: roleId, onCopied: onCopied)
        }
    }
}

/// The admin rows' one look: an icon in a rounded square, a title and a subtitle, a chevron.
struct AdminEntryRow: View {
    let icon: String
    let tint: Color
    let title: String
    let subtitle: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: icon)
                .font(.system(size: 15))
                .foregroundStyle(tint)
                .frame(width: 32, height: 32)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(tint.opacity(0.14)))
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                Text(subtitle)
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
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(tint.opacity(0.05)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(tint.opacity(0.25), lineWidth: 1))
        .contentShape(Rectangle())
    }
}

// MARK: «Copiar la banda» — the sheet

@MainActor
struct BandCopySheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let roleId: String
    let onCopied: () async -> Void

    @State private var state: BandCopyState
    /// The pair the confirmation shows (from one read; its revisions are what the write asserts).
    @State private var confirming: BandCopyState.Pair?
    @State private var copies = 0

    init(roleId: String, onCopied: @escaping () async -> Void) {
        self.roleId = roleId
        self.onCopied = onCopied
        _state = State(initialValue: BandCopyState(roleId: roleId))
    }

    var body: some View {
        NavigationStack {
            content
                .background(BS.base.ignoresSafeArea())
                .navigationTitle(BandCopyCopy.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        // Locked while a copy or its settling read is on its way (D7); the first load may close.
                        Button("Cerrar") { dismiss() }
                            .disabled(state.busy && state.read != nil)
                    }
                }
        }
        // D7: while the copy is on its way nothing closes the sheet.
        .interactiveDismissDisabled(state.busy)
        .task {
            state.refused = model.bandCopyRefused
            if state.read == nil, state.problem == nil { await read() }
        }
        .onChange(of: state.refused) { _, refused in model.bandCopyRefused.formUnion(refused) }
        .sensoryFeedback(.success, trigger: copies)
        .sensoryFeedback(.warning, trigger: state.message)
        .alert(
            confirming.map { BandCopyCopy.confirmTitle(from: $0.source, to: $0.target) } ?? "",
            isPresented: Binding(get: { confirming != nil }, set: { if !$0 { confirming = nil } }),
            presenting: confirming
        ) { pair in
            Button(BandCopyCopy.confirm) { Task { await copy(pair) } }
            Button("Cancelar", role: .cancel) {}
        } message: { pair in
            Text(confirmation(pair))
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        if let loaded = state.read {
            ScrollView {
                BandCopyContent(
                    state: $state,
                    read: loaded,
                    choose: { row in
                        guard state.choosable(row, in: loaded) else { return }
                        confirming = state.pair(for: row, in: loaded)
                    },
                    retry: { Task { await read(clearing: true) } }
                )
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .refreshable { if !state.busy { await self.read(clearing: true) } }
        } else if let problem = state.problem {
            VStack(spacing: 16) {
                quiet(line(for: problem))
                if problem == .failed {
                    Button(BandCopyCopy.retry) { Task { await read(clearing: true) } }
                        .buttonStyle(BrandButtonStyle())
                        .padding(.horizontal, 40)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ProgressView().tint(BS.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(16))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .padding(32)
            .frame(maxWidth: .infinity)
    }

    private func line(for problem: BandCopyState.Problem) -> String {
        switch problem {
        case .notFound: BandCopyCopy.notFound
        case .ambiguous: BandCopyCopy.ambiguous
        case .forbidden: BandCopyCopy.forbidden
        case .failed: BandCopyCopy.loadFailed
        }
    }

    private func confirmation(_ pair: BandCopyState.Pair) -> String {
        var lines = [BandCopyCopy.loses(pair.target)]
        // An unpublished target notifies nobody, as on the web (D7).
        if pair.target.published { lines.append(BandCopyCopy.notifies) }
        return lines.joined(separator: "\n")
    }

    // MARK: Work

    private func read(clearing: Bool = false) async {
        guard state.sending == nil else { return }
        state.beginRead(clearing: clearing)
        state.readLanded(await model.bandCopyRead(roleId: roleId))
    }

    private func copy(_ pair: BandCopyState.Pair) async {
        guard !state.busy else { return }
        state.begin(pair)
        let body = BandCopyBody(
            source: .init(id: pair.source.id, rev: pair.source.rev),
            target: .init(id: pair.target.id, rev: pair.target.rev)
        )
        let outcome = await model.bandCopy(body)
        switch state.answer(outcome, for: pair) {
        case .close:
            await landed()
        case .reread:
            await read()
        case .settle:
            // D7: ONE read decides; nothing is ever sent again by itself.
            state.beginRead()
            if state.settle(await model.bandCopyRead(roleId: roleId), for: pair) { await landed() }
        case .stay:
            break
        }
    }

    /// A copy known stored: the toast, the page and the lists read again, the sheet closes.
    private func landed() async {
        copies += 1
        await model.bandCopied()
        await onCopied()
        dismiss()
    }
}

/// Presentational: the sheet's body from one `BandCopyState`.
struct BandCopyContent: View {
    @Binding var state: BandCopyState
    let read: BandCopyRead
    let choose: (BandSide) -> Void
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(BandCopyCopy.lede)
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)

            BrandSegments(
                segments: [
                    .init(value: BandCopyState.Direction.take, label: BandCopyCopy.take),
                    .init(value: BandCopyState.Direction.bring, label: BandCopyCopy.bring),
                ],
                selection: $state.direction
            )
            .disabled(state.busy)

            if let message = state.message {
                BandCopyBanner(message: message, retry: state.unsettled ? retry : nil)
            }

            hereCard

            if let problem = state.hereProblem(read) {
                BandCopyBanner(message: .init(text: problem, tone: .warning), retry: nil)
            }

            list
        }
    }

    private var hereCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: state.direction == .take ? "Se copia de" : "Se copia a", hairline: true)
            HStack(alignment: .top, spacing: 14) {
                DateLeaf(date: read.here.date, tone: ServiceTone(read.here.kind))
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        Text(read.here.title.uppercased())
                            .font(.bsDisplay(18))
                            .tracking(0.36)
                            .foregroundStyle(BS.ink)
                            .lineLimit(2)
                        if !read.here.published { DraftBadge() }
                    }
                    if read.here.band.isEmpty {
                        Text(BandCopyCopy.noBand)
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkDim)
                    } else {
                        VStack(alignment: .leading, spacing: 4) {
                            ForEach(Array(read.here.band.enumerated()), id: \.offset) { _, seat in
                                BandSeatLine(seat: seat)
                            }
                        }
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        }
    }

    @ViewBuilder
    private var list: some View {
        let rows = state.rows(read)
        VStack(alignment: .leading, spacing: 10) {
            SheetTitle(text: state.direction == .take ? "Copiar a" : "Copiar de", hairline: true, count: rows.count)
            if rows.isEmpty {
                Text(state.direction == .take ? BandCopyCopy.noneTake : BandCopyCopy.noneBring)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
            } else {
                ForEach(BandCopyWeeks.group(rows)) { week in
                    Text(week.label)
                        .font(.bsLabel(12))
                        .tracking(12 * 0.12)
                        .foregroundStyle(BS.inkDim)
                        .padding(.top, 6)
                    ForEach(week.rows) { row in
                        let reason = state.reason(for: row, in: read)
                        let sending = state.sending.map { $0.source.id == row.id || $0.target.id == row.id } ?? false
                        Button { choose(row) } label: {
                            BandCopyRow(row: row, reason: reason, sending: sending)
                        }
                        .buttonStyle(CardPressStyle())
                        .disabled(!state.choosable(row, in: read))
                    }
                }
            }
        }
    }
}

struct BandSeatLine: View {
    let seat: BandSeat

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(seat.instrument)
                .font(.bsBody(14, .semibold))
                .foregroundStyle(BS.inkMuted)
            Text(name)
                .font(.bsBody(14))
                .foregroundStyle(seat.state == .person ? BS.ink : (seat.state == .missing ? BS.warning : BS.inkDim))
        }
    }

    private var name: String {
        switch seat.state {
        case .person: seat.name ?? ""
        case .empty: BandCopyCopy.unassigned
        case .missing: BandCopyCopy.missingPerson
        }
    }
}

struct DraftBadge: View {
    var body: some View {
        Text(BandCopyCopy.draft.uppercased())
            .font(.bsLabel(10))
            .tracking(10 * 0.16)
            .foregroundStyle(BS.warning)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(Capsule().fill(BS.warning.opacity(0.14)))
    }
}

struct BandCopyRow: View {
    let row: BandSide
    let reason: String?
    let sending: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: row.date, tone: ServiceTone(row.kind))
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(row.title.uppercased())
                        .font(.bsDisplay(17))
                        .tracking(0.34)
                        .foregroundStyle(BS.ink)
                        .lineLimit(2)
                    if !row.published { DraftBadge() }
                }
                if let time = row.time {
                    Label(time, systemImage: "clock")
                        .font(.bsLabel(12))
                        .foregroundStyle(BS.inkDim)
                }
                Text(row.bandLine)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                if let reason {
                    Text(reason)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
            if sending {
                ProgressView().tint(BS.accent).padding(.top, 6)
            } else if reason == nil {
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
                    .padding(.top, 6)
            }
        }
        .padding(.vertical, 12)
        .padding(.leading, 12)
        .padding(.trailing, 14)
        .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        .opacity(reason == nil ? 1 : 0.6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

struct BandCopyBanner: View {
    let message: BandCopyState.Message
    let retry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: icon)
                    .foregroundStyle(tint)
                Text(message.text)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            if let retry {
                Button(BandCopyCopy.retry, action: retry)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.accent)
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(tint.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(tint.opacity(0.30), lineWidth: 1))
    }

    private var tint: Color {
        switch message.tone {
        case .info: BS.accent
        case .warning: BS.warning
        case .danger: BS.negative
        }
    }

    private var icon: String {
        switch message.tone {
        case .info: "arrow.triangle.2.circlepath"
        case .warning: "exclamationmark.triangle"
        case .danger: "xmark.octagon"
        }
    }
}

// MARK: «Datos de servicios» — the Admin entry

/// D11: an Admin entry inside «Opciones de servicios», after «Disponibilidad».
struct ServiceIntegrityEntry: View {
    /// nil while the first read is in flight.
    let load: IntegrityLoad?
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            AdminEntryRow(icon: "checklist", tint: tint, title: IntegrityCopy.title, subtitle: IntegrityCopy.subtitle(load))
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }

    private var tint: Color {
        if case .loaded(let answer) = load, answer.clean { return BS.positive }
        if case .loaded = load { return BS.warning }
        return BS.accent
    }
}

// MARK: «Datos de servicios» — the screen

struct ServiceIntegrityScreen: View {
    let load: IntegrityLoad?
    /// True when a read landed.
    let reload: () async -> Bool
    @State private var refreshes = 0

    var body: some View {
        ScrollView {
            ServiceIntegrityList(load: load, retry: { Task { _ = await reload() } })
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle(IntegrityCopy.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable {
            if await reload() { refreshes += 1 }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
    }
}

/// Presentational: draws one integrity read (D10, D11, A5). Nothing on it writes.
struct ServiceIntegrityList: View {
    @Environment(AppModel.self) private var model
    let load: IntegrityLoad?
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("ADMIN")
                    .font(.bsLabel(11))
                    .tracking(11 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                Text(IntegrityCopy.title.uppercased())
                    .font(.bsDisplay(28))
                    .tracking(0.56)
                    .foregroundStyle(BS.ink)
                Text(IntegrityCopy.subtitle(load))
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(summaryTint)
                Text(IntegrityCopy.readOnly)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.top, 8)

            switch load {
            case .none:
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            case .forbidden:
                quiet(IntegrityCopy.forbidden)
            case .failed:
                VStack(spacing: 12) {
                    quiet(IntegrityCopy.failed)
                    Button(IntegrityCopy.retry, action: retry).buttonStyle(BrandButtonStyle()).padding(.horizontal, 40)
                }
            case .loaded(let answer):
                if answer.incomplete {
                    VStack(alignment: .leading, spacing: 10) {
                        Label(IntegrityCopy.incompleteNote, systemImage: "exclamationmark.triangle")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        Button(IntegrityCopy.retry, action: retry)
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.accent)
                    }
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.warning.opacity(0.10)))
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.warning.opacity(0.30), lineWidth: 1))
                }
                if !answer.inServices.isEmpty {
                    SheetTitle(text: IntegrityCopy.inServices, hairline: true, count: answer.inServices.count)
                    ForEach(answer.inServices) { block in
                        VStack(alignment: .leading, spacing: 10) {
                            HStack(alignment: .center, spacing: 12) {
                                DateLeaf(date: block.service.date, tone: ServiceTone(block.service.kind))
                                Text(block.service.title.uppercased())
                                    .font(.bsDisplay(18))
                                    .tracking(0.36)
                                    .foregroundStyle(BS.ink)
                                    .lineLimit(2)
                                Spacer(minLength: 0)
                            }
                            ForEach(block.entries) { entry in IntegrityEntryCard(entry: entry, copy: copy) }
                        }
                    }
                }
                if !answer.general.isEmpty {
                    SheetTitle(text: IntegrityCopy.general, hairline: true, count: answer.general.count)
                    ForEach(answer.general) { entry in IntegrityEntryCard(entry: entry, copy: copy) }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 32)
    }

    private var summaryTint: Color {
        switch load {
        case .loaded(let answer): answer.clean ? BS.positive : BS.warning
        case .failed, .forbidden: BS.warning
        case .none: BS.inkDim
        }
    }

    private func copy(_ ids: [String]) {
        UIPasteboard.general.string = ids.joined(separator: "\n")
        model.toast = .good(IntegrityCopy.copied)
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
    }
}

struct IntegrityEntryCard: View {
    let entry: IntegrityEntry
    let copy: ([String]) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: entry.blocking ? "exclamationmark.octagon" : "exclamationmark.circle")
                    .foregroundStyle(entry.blocking ? BS.negative : BS.warning)
                Text(entry.kind)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !entry.reasons.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(Array(entry.reasons.enumerated()), id: \.offset) { _, reason in
                        Text("· \(reason)")
                            .font(.bsBody(14))
                            .foregroundStyle(BS.inkMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            if let broken = entry.brokenRefs, broken > 0 {
                Text(IntegrityCopy.brokenRefs(broken))
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
            }
            Text(entry.action)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
            if !entry.ids.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    ForEach(entry.ids, id: \.self) { id in
                        Text(id)
                            .font(.system(size: 13, design: .monospaced))
                            .foregroundStyle(BS.inkMuted)
                            .textSelection(.enabled)
                    }
                }
                Button { copy(entry.ids) } label: {
                    Label(IntegrityCopy.copyIds, systemImage: "doc.on.doc")
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.accent)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.card))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
    }
}
