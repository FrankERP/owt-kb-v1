import SwiftUI
import UniformTypeIdentifiers

// «Editar setlist» (A-W5): an admin edits ONE service's live setlist, as `/admin`'s editor does, and
// saves it through the same writer. Every answer goes through `SetlistEditState` (API/SetlistEdit.swift).

/// The way in, on a service's page (published or draft), for admins, today or later (D9).
struct SetlistEditEntry: View {
    let roleId: String
    /// After a save landed: the page reads its service again.
    var onSaved: () async -> Void = {}

    @State private var open = false

    var body: some View {
        Button { open = true } label: {
            HStack(spacing: 12) {
                Image(systemName: "music.note.list")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(SetlistEditCopy.title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(SetlistEditCopy.subtitle)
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
        .sheet(isPresented: $open) {
            SetlistEditSheet(roleId: roleId, onSaved: onSaved)
        }
    }
}

// MARK: The sheet

@MainActor
struct SetlistEditSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let roleId: String
    let onSaved: () async -> Void

    private enum Phase: Equatable {
        case loading
        case ready
        case forbidden
        case missing
        case failed(String)
    }

    @State private var phase: Phase = .loading
    @State private var state: SetlistEditState?
    @State private var picking = false
    @State private var confirming = false
    @State private var confirmLeave = false
    @State private var reloading = false

    var body: some View {
        NavigationStack {
            content
                .background(BS.base.ignoresSafeArea())
                .navigationTitle(SetlistEditCopy.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cerrar") {
                            if state?.isDirty == true || state?.pending != nil { confirmLeave = true } else { dismiss() }
                        }
                        .disabled(state?.saving == true)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(state?.saving == true ? "Guardando…" : "Guardar") { confirming = true }
                            .disabled(state?.canSave != true)
                    }
                }
        }
        // Unsaved work, or a save on its way: leaving goes through «Cerrar» and its question.
        .interactiveDismissDisabled(state?.isDirty == true || state?.pending != nil || state?.saving == true)
        .task {
            if phase == .loading { await load() }
            await model.loadCatalogue()
        }
        .haptic(.done, trigger: state?.saves ?? 0)
        .haptic(.warn, trigger: state?.notice) { _, now in now != nil }
        .onChange(of: state?.saves ?? 0) { _, saves in
            guard saves > 0 else { return }
            Task { await landed() }
        }
        .sheet(isPresented: $picking) {
            SongPicker(chosen: Set(state?.rows.map(\.song.songId) ?? [])) { song in add(song) }
        }
        .alert(SetlistEditCopy.confirmTitle, isPresented: $confirming) {
            Button("Guardar") { Task { await save() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(confirmation)
        }
        .confirmationDialog("¿Salir sin guardar?", isPresented: $confirmLeave, titleVisibility: .visible) {
            Button("Salir sin guardar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        } message: {
            if state?.pending != nil {
                Text(SetlistEditCopy.unknown)
            }
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .loading:
            ProgressView().tint(BS.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
        case .forbidden:
            quiet(SetlistEditCopy.line(for: .forbidden))
        case .missing:
            quiet(SetlistEditCopy.line(for: .notFound))
        case .failed(let text):
            VStack(spacing: 16) {
                quiet(text)
                Button("Intentar de nuevo") { Task { phase = .loading; await load() } }
                    .buttonStyle(BrandButtonStyle())
                    .padding(.horizontal, 40)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .ready:
            if let bound = Binding($state) {
                ScrollView {
                    SetlistEditContent(
                        state: bound,
                        covers: covers,
                        reloading: reloading,
                        addSongs: { picking = true },
                        reload: { Task { await reload() } },
                        resend: { Task { await resend() } },
                        recheck: { Task { await recheck() } }
                    )
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 32)
                }
            }
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(16))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .padding(32)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// Song id → its album cover, from the Biblioteca (empty until it loads: the rows show notes).
    private var covers: [String: String] {
        guard case .loaded(let songs) = model.catalogue else { return [:] }
        var map: [String: String] = [:]
        for song in songs { if let cover = song.cover { map[song.id] = cover } }
        return map
    }

    private var confirmation: String {
        guard let state else { return "" }
        let changes = state.changes
        var lines = changes.lines
        if changes.clears { lines.append(SetlistEditCopy.clears) }
        lines.append(state.published ? SetlistEditCopy.noticePublished : SetlistEditCopy.noticeDraft)
        return lines.joined(separator: "\n")
    }

    // MARK: Work

    private func load() async {
        switch await model.loadSetlistEditor(roleId: roleId) {
        case .loaded(let read):
            state = SetlistEditState(loaded: read)
            phase = .ready
        case .forbidden:
            phase = .forbidden
        case .missing:
            phase = .missing
        case .failed(let text):
            phase = .failed(text.isEmpty ? "No se pudo abrir el setlist." : text)
        }
    }

    /// «Volver a cargar»: the one place the sheet adopts what the server holds.
    private func reload() async {
        guard state?.saving != true else { return }
        reloading = true
        defer { reloading = false }
        switch await model.loadSetlistEditor(roleId: roleId) {
        case .loaded(let read): state?.reload(from: read)
        case .forbidden: phase = .forbidden
        case .missing: phase = .missing
        case .failed: break // the notice stays; the admin can try again
        }
    }

    private func save() async {
        guard let body = state?.beginSave() else { return }
        await send(body)
    }

    /// «Guardar de nuevo» / «Intentar de nuevo»: the SAME body the first attempt sent.
    private func resend() async {
        guard let body = state?.beginResend() else { return }
        await send(body)
    }

    private func send(_ body: SetlistSaveBody) async {
        let outcome = await model.saveSetlist(roleId: roleId, body: body)
        if state?.finishSave(outcome) == true { await settle() }
    }

    /// «Revisar de nuevo».
    private func recheck() async {
        guard state?.beginCheck() == true else { return }
        await settle()
    }

    /// One read decides what an unknown answer was (D8).
    private func settle() async {
        switch await model.loadSetlistEditor(roleId: roleId) {
        case .loaded(let read): state?.settle(with: read)
        default: state?.settleFailed()
        }
    }

    /// A save known stored: the toast, the page reads again, the sheet closes.
    private func landed() async {
        await model.setlistSaved()
        await onSaved()
        dismiss()
    }

    private func add(_ song: LibrarySong) {
        state?.add(songId: song.id, title: song.title, author: song.artist, key: song.key, previousKeys: [])
        Task {
            let keys = await model.previousKeys(songIds: [song.id])
            state?.setPreviousKeys(keys)
        }
    }
}

// MARK: The page

/// The editor's body: the service, the notice, the songs (covers, keys, medleys, leaders, reorder by
/// dragging). What the snapshot test draws with made-up data.
struct SetlistEditContent: View {
    @Binding var state: SetlistEditState
    let covers: [String: String]
    var reloading = false
    var addSongs: () -> Void = {}
    var reload: () -> Void = {}
    var resend: () -> Void = {}
    var recheck: () -> Void = {}

    @State private var dragging: UUID?
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            head
            if !state.editable {
                readOnly
            } else {
                if let notice = state.notice { noticeView(notice) }
                if let blocker = state.blocker { banner(blocker, symbol: "exclamationmark.triangle", tone: BS.warning) }
                songs
            }
        }
        .onDrop(of: [UTType.setlistRow], isTargeted: nil) { _ in
            dragging = nil
            return true
        }
        .simultaneousGesture(TapGesture().onEnded { if dragging != nil { dragging = nil } })
        .onChange(of: scenePhase) { dragging = nil }
    }

    // MARK: The service

    private var head: some View {
        let role = state.landed.role
        return HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: role.date, tone: ServiceTone(role.kind))
            VStack(alignment: .leading, spacing: 6) {
                Text("SETLIST")
                    .font(.bsLabel(11))
                    .tracking(11 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                Text(role.title.uppercased())
                    .font(.bsDisplay(22))
                    .tracking(0.44)
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Label(role.published ? "Publicado: guardar avisa al equipo" : "Borrador: guardar no avisa a nadie",
                      systemImage: role.published ? "bell" : "eye.slash")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                if role.worshipNight {
                    Label("Noche de alabanza: cada canción puede tener quién la dirige", systemImage: "music.mic")
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .cardSurface(tone: ServiceTone(role.kind))
        .accessibilityElement(children: .combine)
    }

    private var readOnly: some View {
        banner(SetlistEditCopy.issue(state.landed.issue), symbol: "lock", tone: BS.inkMuted)
    }

    // MARK: Notices

    @ViewBuilder
    private func noticeView(_ notice: SetlistEditState.Notice) -> some View {
        let line = SetlistEditCopy.line(for: notice)
        switch notice {
        case .checking:
            HStack(spacing: 10) {
                ProgressView()
                Text(line).font(.bsBody(14))
                Spacer(minLength: 0)
            }
            .foregroundStyle(BS.inkMuted)
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.ink.opacity(0.05)))
        case .notYet:
            actionBanner(line, symbol: "clock", actions: [("Revisar de nuevo", recheck), ("Guardar de nuevo", resend)])
        case .unknownUnread:
            actionBanner(line, symbol: "wifi.exclamationmark", actions: [("Revisar de nuevo", recheck), ("Descartar y volver a cargar", reload)])
        case .retry:
            actionBanner(line, symbol: "arrow.clockwise", actions: [("Intentar de nuevo", resend)])
        case .unknownSong:
            banner(line, symbol: "exclamationmark.triangle", tone: BS.warning)
        case .forbidden, .notFound:
            banner(line, symbol: "lock", tone: BS.warning)
        case .stale, .dateChanged, .leadChanged, .needsWeb, .invalid, .notSaved:
            actionBanner(line, symbol: "arrow.triangle.2.circlepath", actions: [(reloading ? "Cargando…" : "Volver a cargar", reload)])
        }
    }

    private func banner(_ text: String, symbol: String, tone: Color) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol)
            Text(text).font(.bsBody(14))
            Spacer(minLength: 0)
        }
        .foregroundStyle(tone)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(tone.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(tone.opacity(0.30), lineWidth: 1))
    }

    private func actionBanner(_ text: String, symbol: String, actions: [(String, () -> Void)]) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: symbol)
                Text(text).font(.bsBody(14))
                Spacer(minLength: 0)
            }
            HStack(spacing: 16) {
                ForEach(actions.indices, id: \.self) { i in
                    Button(actions[i].0, action: actions[i].1)
                        .buttonStyle(WordButtonStyle())
                        .font(.bsBody(15, .semibold))
                        .disabled(reloading || state.saving)
                }
            }
        }
        .foregroundStyle(BS.warning)
        .padding(14)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.10)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.30), lineWidth: 1))
    }

    // MARK: Songs

    private var markedRow: Int? {
        if case .unknownSong(let row) = state.notice { return row }
        return nil
    }

    private var songs: some View {
        let enabled = state.canEdit
        let tags = state.rows.map(\.song.medleyTag)
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                SheetTitle(text: "Canciones", count: state.rows.isEmpty ? nil : state.rows.count)
                Spacer()
                if enabled && state.rows.count > 1 {
                    Text("Mantén presionada para mover o quitar")
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                }
            }
            if state.rows.isEmpty {
                Text("Este setlist no tiene canciones.")
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 20)
            }
            VStack(spacing: 0) {
                ForEach(Array(state.rows.enumerated()), id: \.element.id) { index, row in
                    if index > 0 {
                        MedleyLink(
                            linked: MedleyTags.linked(tags, at: index - 1),
                            editable: enabled,
                            toggle: { withAnimation(Motion.move) { state.toggleMedley(at: index - 1) } }
                        )
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        ProposalSongRow(
                            number: index + 1,
                            song: row.song,
                            cover: covers[row.song.songId],
                            approved: !enabled,
                            setKey: { key in setKey(key, for: row.id) }
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                                .strokeBorder(BS.warning, lineWidth: markedRow == index ? 2 : 0)
                        )
                        rowNotes(row, index: index, enabled: enabled)
                    }
                    .opacity(dragging == row.id ? 0.35 : 1)
                    .modifier(SongReorder(
                        enabled: enabled,
                        id: row.id,
                        dragging: $dragging,
                        preview: ProposalSongRow(number: index + 1, song: row.song, cover: covers[row.song.songId], approved: true, setKey: { _ in }),
                        move: move
                    ))
                    .contextMenu {
                        if enabled {
                            if index > 0 {
                                Button { step(row.id, by: -1) } label: { Label("Subir", systemImage: "arrow.up") }
                            }
                            if index + 1 < state.rows.count {
                                Button { step(row.id, by: 1) } label: { Label("Bajar", systemImage: "arrow.down") }
                            }
                            Button(role: .destructive) { removeSong(row.id) } label: {
                                Label("Quitar del setlist", systemImage: "trash")
                            }
                        }
                    }
                }
            }
            .onDrop(of: [UTType.setlistRow], isTargeted: nil) { _ in
                dragging = nil
                return true
            }
            // One tick for each place it crosses, as in the proposal.
            .haptic(.pick, trigger: state.rows.map(\.id)) { before, now in before.count == now.count }
            if enabled {
                Button(action: addSongs) {
                    HStack(spacing: 8) {
                        Image(systemName: "plus.circle.fill").font(.system(size: 18))
                        Text("Agregar canciones").font(.bsBody(16, .semibold))
                    }
                    .foregroundStyle(BS.accent)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.accent.opacity(0.05)))
                    .overlay(
                        RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                            .strokeBorder(BS.accent.opacity(0.35), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
                    )
                    .contentShape(Rectangle())
                }
                .buttonStyle(CardPressStyle())
                .disabled(state.rows.count >= ProposalLimits.songsMax)
            }
        }
    }

    /// Under a row: a recent play, a key too long, and a worship night's leaders.
    @ViewBuilder
    private func rowNotes(_ row: SetlistRow, index: Int, enabled: Bool) -> some View {
        let recent = state.landed.recentSongs[row.song.songId]
        if recent != nil || row.keyTooLong || state.worshipNight {
            VStack(alignment: .leading, spacing: 4) {
                if let recent {
                    Label("Se tocó el \(SetlistDay.label(recent))", systemImage: "clock.arrow.circlepath")
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                }
                if row.keyTooLong {
                    Label(SetlistEditCopy.longKey, systemImage: "exclamationmark.triangle")
                        .font(.bsBody(12, .semibold))
                        .foregroundStyle(BS.warning)
                }
                if state.worshipNight {
                    leaders(row, index: index, enabled: enabled)
                }
            }
            .padding(.leading, 12)
            .padding(.bottom, 2)
        }
    }

    @ViewBuilder
    private func leaders(_ row: SetlistRow, index: Int, enabled: Bool) -> some View {
        let names = row.leads.map { $0.name ?? SetlistEditCopy.unnamedLeader }
        let label = HStack(spacing: 4) {
            Image(systemName: "music.mic")
            Text(names.isEmpty ? "Sin quién dirige" : "Dirige: \(names.joined(separator: ", "))")
            if enabled { Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .semibold)) }
        }
        .font(.bsBody(12, .semibold))
        .foregroundStyle(BS.inkMuted)
        VStack(alignment: .leading, spacing: 2) {
            if enabled {
                Menu {
                    ForEach(state.landed.leadRoster, id: \.id) { member in
                        let chosen = row.leads.contains { $0.id == member.id }
                        Button {
                            toggleLeader(member.id, for: row.id)
                        } label: {
                            if chosen { Label(member.name, systemImage: "checkmark") } else { Text(member.name) }
                        }
                        .disabled(!chosen && row.leads.count >= 2)
                    }
                    ForEach(row.leads.filter { !$0.inLead }, id: \.id) { stale in
                        Button(role: .destructive) {
                            toggleLeader(stale.id, for: row.id)
                        } label: {
                            Label("Quitar a \(stale.name ?? SetlistEditCopy.unnamedLeader)", systemImage: "minus.circle")
                        }
                    }
                } label: { label }
                    .accessibilityLabel(names.isEmpty ? "Elegir quién dirige" : "Dirige: \(names.joined(separator: ", "))")
            } else {
                label
            }
            if row.hasStaleLeader {
                Label(SetlistEditCopy.staleLeader, systemImage: "person.fill.xmark")
                    .font(.bsBody(12, .semibold))
                    .foregroundStyle(BS.warning)
            }
        }
    }

    // MARK: Edits, found by the row's identity when tapped (the list may have changed under a menu)

    private func index(of id: UUID) -> Int? { state.rows.firstIndex { $0.id == id } }

    private func move(_ moving: UUID, over target: UUID) {
        guard moving != target, let from = index(of: moving), let to = index(of: target) else { return }
        withAnimation(Motion.move) {
            state.move(from: IndexSet(integer: from), to: to > from ? to + 1 : to)
        }
    }

    private func step(_ id: UUID, by delta: Int) {
        dragging = nil
        guard let i = index(of: id) else { return }
        let to = i + delta
        guard state.rows.indices.contains(to) else { return }
        withAnimation(Motion.move) {
            state.move(from: IndexSet(integer: i), to: delta > 0 ? to + 1 : to)
        }
    }

    private func removeSong(_ id: UUID) {
        dragging = nil
        guard let i = index(of: id) else { return }
        withAnimation(Motion.move) { state.remove(at: IndexSet(integer: i)) }
    }

    private func setKey(_ key: String, for id: UUID) {
        guard let i = index(of: id) else { return }
        state.setPlayKey(key, at: i)
    }

    private func toggleLeader(_ leader: String, for id: UUID) {
        guard let i = index(of: id) else { return }
        var ids = state.rows[i].leads.map(\.id)
        if let at = ids.firstIndex(of: leader) { ids.remove(at: at) } else { ids.append(leader) }
        state.setLeads(ids, at: i)
    }
}

/// A `YYYY-MM-DD` day as «20 dic», read as a calendar day in Mexico City (never an instant).
enum SetlistDay {
    static func label(_ day: String) -> String {
        let parse = DateFormatter()
        parse.calendar = Calendar(identifier: .gregorian)
        parse.locale = Locale(identifier: "en_US_POSIX")
        parse.timeZone = ServiceEvent.zone
        parse.dateFormat = "yyyy-MM-dd"
        guard let date = parse.date(from: String(day.prefix(10))) else { return day }
        let show = DateFormatter()
        show.calendar = Calendar(identifier: .gregorian)
        show.locale = Locale(identifier: "es_MX")
        show.timeZone = ServiceEvent.zone
        show.dateFormat = "d MMM"
        return show.string(from: date)
    }
}
