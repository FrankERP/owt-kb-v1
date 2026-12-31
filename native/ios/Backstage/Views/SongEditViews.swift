import SwiftUI
import UIKit

// «Nueva canción» and «Editar canción» (N-S1 D9): a full-screen sheet over the Biblioteca or a song's
// page, in the web's order. Every answer goes through `SongEditorState` (API/SongEdit.swift).

/// How the editor ended, for whoever opened it.
enum SongEditFinish: Equatable {
    case saved(slug: String)
    case created(slug: String, title: String)
    case deleted
    /// The song is gone (deleted elsewhere).
    case missing
}

@MainActor
struct SongEditorSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    /// nil = «Nueva canción».
    let songId: String?
    let finish: (SongEditFinish) -> Void

    private enum Phase: Equatable {
        case loading
        case ready
        case forbidden
        case failed(String)
    }

    @State private var phase: Phase = .loading
    @State private var state = SongEditorState()
    @State private var catalog: SongCatalogRead?
    @State private var confirmLeave = false
    @State private var confirmDelete = false
    @State private var deleting = false
    @State private var editingLyrics = false
    @State private var editingChart: SongChartRow?
    @State private var pickingArtist = false
    @State private var saves = 0

    var body: some View {
        let _ = Fluidez.hit("SongEditorSheet")
        NavigationStack {
            content
                .background(BS.base.ignoresSafeArea())
                .navigationTitle(songId == nil ? SongEditCopy.newTitle : SongEditCopy.editTitle)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancelar") {
                            if state.isDirty { confirmLeave = true } else { dismiss() }
                        }
                        .disabled(state.saving || deleting)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(saveLabel) { Task { await save() } }
                            .fontWeight(.semibold)
                            .disabled(phase != .ready || !state.canSave || deleting)
                    }
                }
        }
        .interactiveDismissDisabled(state.isDirty || state.saving || deleting)
        .task { if phase == .loading { await load() } }
        .haptic(.done, trigger: saves)
        .confirmationDialog("¿Descartar los cambios?", isPresented: $confirmLeave, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
        .confirmationDialog(deleteQuestion, isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Eliminar canción", role: .destructive) { Task { await delete() } }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text(deleteMessage)
        }
        .sheet(isPresented: $editingLyrics) {
            SongLyricsEditor(text: $state.form.lyrics)
        }
        .sheet(item: $editingChart) { row in
            SongChartEditor(
                row: row,
                stored: state.base.charts.first { $0.chartKey != nil && $0.chartKey == row.chartKey }?.key ?? "",
                done: { edited in
                    if let index = state.form.charts.firstIndex(where: { $0.id == edited.id }) {
                        state.form.charts[index] = edited
                    } else {
                        state.form.charts.append(edited)
                    }
                },
                remove: { state.form.charts.removeAll { $0.id == row.id } }
            )
        }
        .sheet(isPresented: $pickingArtist) {
            SongArtistPicker(authors: catalog?.authors ?? [], chosen: state.form.artists) { choice in
                state.form.artists.append(choice)
            }
        }
    }

    private var saveLabel: String {
        if state.saving { return state.creating ? "Creando…" : "Guardando…" }
        return state.creating ? "Crear" : "Guardar"
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        switch phase {
        case .loading:
            ProgressView().tint(BS.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
        case .forbidden:
            QuietState("Solo quienes administran canciones pueden editarlas.", .closed)
                .frame(maxHeight: .infinity)
        case .failed(let text):
            QuietState(text, .failed) { Task { phase = .loading; await load() } }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .ready:
            ScrollView {
                form
                    .padding(.horizontal, 20)
                    .padding(.top, 12)
                    .padding(.bottom, 48)
            }
            .scrollDismissesKeyboard(.interactively)
            // What is typed during a save would be lost when the sheet closes on success.
            .disabled(state.saving || deleting)
        }
    }

    private var problems: [SongField: String] { state.problems }

    private var form: some View {
        VStack(alignment: .leading, spacing: 30) {
            // Two groups: a view builder takes ten pieces at most.
            Group {
                notices
                section("Título", field: .title) {
                    SongTextField(placeholder: "Nombre de la canción", text: $state.form.title)
                }
                artistsSection
                section("Tono · BPM · Compás", fields: [.key, .bpm, .timeSig]) {
                    HStack(alignment: .top, spacing: 10) {
                        SongKeyMenu(key: $state.form.key, stored: state.base.key)
                        SongTextField(placeholder: "BPM", text: $state.form.bpm, keyboard: .decimalPad)
                            .frame(maxWidth: 110)
                        SongTimeSigMenu(value: $state.form.timeSig, stored: state.base.timeSig)
                    }
                }
                lyricsSection
                chartsSection
            }
            Group {
                if !state.creating {
                    section("Tutoriales", field: .tutorials) {
                        SongLinkRows(rows: $state.form.tutorials, labelPrompt: "Título", add: "Agregar tutorial")
                    }
                }
                section("Links de referencia", field: .links) {
                    SongLinkRows(rows: $state.form.links, labelPrompt: "Etiqueta (Spotify, YouTube…)", add: "Agregar link")
                }
                section("Referencia musical (URL)", field: .musicalReferenceUrl) {
                    SongTextField(placeholder: "https://", text: $state.form.musicalReferenceUrl, keyboard: .URL)
                    httpsHint(state.form.musicalReferenceUrl)
                }
                section("Video con letra en español (URL)", field: .lyricsVideoUrl) {
                    SongTextField(placeholder: "https://", text: $state.form.lyricsVideoUrl, keyboard: .URL)
                    httpsHint(state.form.lyricsVideoUrl)
                }
                section("Etiquetas", field: .tags) {
                    SongTagPicker(
                        tags: catalog?.tags ?? [],
                        chosen: $state.form.tagIds,
                        create: { name in await createTag(name) }
                    )
                }
                if state.canDelete, !state.creating {
                    deleteSection
                }
            }
        }
    }

    @ViewBuilder
    private var notices: some View {
        let lines = [state.studioDraft ? SongEditCopy.studioDraft : nil, state.notice, state.error].compactMap { $0 }
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(lines, id: \.self) { line in
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: line == state.error ? "exclamationmark.circle" : "info.circle")
                            .foregroundStyle(line == state.error ? BS.negative : BS.warning)
                        Text(line)
                            .font(.bsBody(14))
                            .foregroundStyle(BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.warning.opacity(0.10)))
        }
    }

    private var artistsSection: some View {
        section("Artistas", field: .artists) {
            VStack(alignment: .leading, spacing: 10) {
                if !state.form.artists.isEmpty {
                    FlowLayout(lineSpacing: 8) {
                        ForEach(Array(state.form.artists.enumerated()), id: \.offset) { index, artist in
                            SongChip(text: artist.name, selected: true, trailing: "xmark") {
                                state.form.artists.remove(at: index)
                            }
                            .padding(.trailing, 6)
                        }
                    }
                } else if !state.legacyArtist.isEmpty {
                    Text("Artista (texto antiguo): \(state.legacyArtist)")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkDim)
                }
                Button { pickingArtist = true } label: {
                    Label("Agregar artista", systemImage: "plus")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                }
                .buttonStyle(PressStyle())
            }
        }
    }

    private var lyricsSection: some View {
        section("Letra", field: .lyrics) {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    if state.lyricsEditable { editingLyrics = true }
                } label: {
                    VStack(alignment: .leading, spacing: 6) {
                        let preview = state.form.lyrics.split(separator: "\n", omittingEmptySubsequences: true).prefix(4).joined(separator: "\n")
                        Text(preview.isEmpty ? "Sin letra. Toca para escribirla." : preview)
                            .font(.bsBody(15))
                            .foregroundStyle(preview.isEmpty ? BS.inkDim : BS.ink)
                            .lineLimit(4)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if state.lyricsEditable {
                            Text("Editar letra")
                                .font(.bsBody(14, .semibold))
                                .foregroundStyle(BS.accent)
                        }
                    }
                    .padding(14)
                    .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BS.card))
                    .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
                }
                .buttonStyle(CardPressStyle())
                .disabled(!state.lyricsEditable)
                if !state.lyricsEditable {
                    hint(SongEditCopy.lyricsLocked)
                } else {
                    hint(SongEditCopy.lyricsHint)
                }
            }
        }
    }

    private var chartsSection: some View {
        section("Acordes", field: .charts) {
            VStack(alignment: .leading, spacing: 8) {
                ForEach(state.form.charts) { row in
                    Button { editingChart = row } label: {
                        HStack(spacing: 12) {
                            KeyPill(key: row.key.isEmpty ? "—" : row.key, typed: true)
                            Text(row.content.split(separator: "\n").first.map(String.init) ?? "Sin contenido")
                                .font(.system(size: 14, design: .monospaced))
                                .foregroundStyle(BS.inkMuted)
                                .lineLimit(1)
                            Spacer(minLength: 4)
                            Image(systemName: "chevron.right")
                                .font(.system(size: 12, weight: .semibold))
                                .foregroundStyle(BS.inkDim)
                        }
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                    }
                    .buttonStyle(CardPressStyle())
                }
                Button { editingChart = SongChartRow(chartKey: nil, key: state.form.key, content: "") } label: {
                    Label("Agregar acorde", systemImage: "plus")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.accent)
                }
                .buttonStyle(PressStyle())
                if !state.form.charts.isEmpty, !state.form.lyrics.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    hint(SongEditCopy.chartsHideLyrics)
                }
            }
        }
    }

    private var deleteSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(role: .destructive) { confirmDelete = true } label: {
                HStack {
                    if deleting { ProgressView().tint(BS.negative) }
                    Text(deleting ? "Eliminando…" : "Eliminar canción")
                        .font(.bsBody(16, .semibold))
                }
                .foregroundStyle(state.usedBy > 0 ? BS.inkDim : BS.negative)
                .frame(maxWidth: .infinity, minHeight: 48)
                .overlay(Capsule().strokeBorder((state.usedBy > 0 ? BS.inkDim : BS.negative).opacity(0.5), lineWidth: 1))
            }
            .buttonStyle(PressStyle())
            .disabled(state.usedBy > 0 || deleting || state.saving || state.isDirty)
                    .staysBright(deleting)
            if state.usedBy > 0 {
                hint(SongEditCopy.usedBy(state.usedBy))
            } else if state.isDirty {
                hint("Guarda o descarta tus cambios antes de eliminarla.")
            }
        }
        .padding(.top, 12)
    }

    private var deleteQuestion: String { "¿Eliminar «\(state.base.title)»?" }

    private var deleteMessage: String {
        var lines = ["Esta acción no se puede deshacer."]
        if state.rehearsal { lines.append("También se borran sus pistas de ensayo.") }
        if state.studioDraft { lines.append("Queda un borrador en Studio que alguien podría volver a publicar.") }
        return lines.joined(separator: " ")
    }

    // MARK: Pieces

    private func section<Content: View>(_ title: String, field: SongField, @ViewBuilder content: () -> Content) -> some View {
        section(title, fields: [field], content: content)
    }

    private func section<Content: View>(_ title: String, fields: [SongField], @ViewBuilder content: () -> Content) -> some View {
        let marked = fields.contains { state.conflicts.contains($0) }
        let lines = fields.compactMap { problems[$0] }
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                SheetTitle(text: title, hairline: true)
                if marked {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(BS.warning)
                        .accessibilityLabel("También cambió en otro lado")
                }
            }
            content()
            ForEach(lines, id: \.self) { line in
                Text(line)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.negative)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func hint(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(13))
            .foregroundStyle(BS.inkDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private func httpsHint(_ value: String) -> some View {
        if value.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("http://") {
            hint(SongEditCopy.httpsOnly)
        }
    }

    // MARK: Work

    private func load() async {
        async let catalogRead = model.loadSongCatalog()
        guard let songId else {
            catalog = await catalogRead ?? model.songCatalog
            state = SongEditorState()
            phase = .ready
            return
        }
        let read = await model.loadSongEditor(songId: songId)
        catalog = await catalogRead ?? model.songCatalog
        switch read {
        case .loaded(let editor):
            state = SongEditorState(read: editor)
            phase = .ready
        case .forbidden:
            phase = .forbidden
        case .missing:
            finish(.missing)
            dismiss()
        case .failed(let text):
            phase = .failed(text.isEmpty ? "No se pudo abrir la canción." : text)
        }
    }

    private func createTag(_ name: String) async -> SongCatalogRead.Tag? {
        switch await model.createSongTag(name: name) {
        case .created(let tag):
            if let current = catalog, !current.tags.contains(where: { $0.id == tag.id }) {
                catalog = SongCatalogRead(tags: current.tags + [tag], authors: current.authors, withoutLyrics: current.withoutLyrics)
            }
            return tag
        case .refused(let message):
            state.error = message
            return nil
        case .unknown:
            state.error = "No se pudo crear la etiqueta. Intenta de nuevo."
            return nil
        }
    }

    private func save() async {
        guard state.canSave else { return }
        state.saving = true
        state.error = nil
        defer { state.saving = false }
        let ops = state.ops
        switch state.mode {
        case .create(let createKey):
            let outcome = await model.songWrite { try await $0.createSong(body: SongCreateBody(createKey: createKey, edits: ops)) }
            await landedCreate(outcome)
        case .edit(let songId):
            let outcome = await model.songWrite { try await $0.saveSong(songId: songId, body: SongPatchBody(rev: state.rev, edits: ops)) }
            await landedEdit(outcome, songId: songId)
        }
    }

    private func landedCreate(_ outcome: SongWriteOutcome) async {
        switch outcome {
        case .created(_, let slug):
            saves += 1
            await model.songChanged(oldSlug: nil, toast: .good(SongEditCopy.created))
            finish(.created(slug: slug, title: state.form.title))
            dismiss()
        case .already(_, let slug):
            saves += 1
            await model.songChanged(oldSlug: nil, toast: .info(SongEditCopy.already))
            finish(.created(slug: slug, title: state.form.title))
            dismiss()
        case .catalogChanged(let message):
            if let fresh = await model.loadSongCatalog() {
                catalog = fresh
                state.repairCreate(catalog: fresh)
            }
            state.error = message
        case .refused(let message), .inUse(let message):
            state.error = message
        case .forbidden:
            state.error = "Ya no tienes permiso para crear canciones."
        case .unknown:
            // The same key makes the same song: «Crear» again is safe (D5).
            state.error = SongEditCopy.unknown + " Toca «Crear» otra vez: no se duplica."
        case .saved, .unchanged, .deleted, .stale, .missing:
            state.error = SongEditCopy.failed
        }
    }

    private func landedEdit(_ outcome: SongWriteOutcome, songId: String) async {
        switch outcome {
        case .saved(_, let slug):
            saves += 1
            await model.songChanged(oldSlug: state.slug, toast: .good(SongEditCopy.saved))
            finish(.saved(slug: slug.isEmpty ? state.slug : slug))
            dismiss()
        case .unchanged(_, let slug):
            await model.songChanged(oldSlug: state.slug, toast: .info(SongEditCopy.nothingToSave))
            finish(.saved(slug: slug.isEmpty ? state.slug : slug))
            dismiss()
        case .stale:
            await rebase(songId: songId, lead: SongEditCopy.stale, unknown: false)
        case .catalogChanged(let message):
            await rebase(songId: songId, lead: message, unknown: false)
        case .unknown:
            await rebase(songId: songId, lead: SongEditCopy.unknown, unknown: true)
        case .missing:
            await model.songChanged(oldSlug: state.slug, toast: .bad(SongEditCopy.missing))
            finish(.missing)
            dismiss()
        case .refused(let message), .inUse(let message):
            state.error = message
        case .forbidden:
            state.error = "Ya no tienes permiso para editar canciones."
        case .created, .already, .deleted:
            state.error = SongEditCopy.failed
        }
    }

    /// Re-reads the song and the catalog and runs the three-way rebase (D4). After an unknown
    /// outcome, nothing left to send means the save had landed.
    private func rebase(songId: String, lead: String, unknown: Bool) async {
        // A failed catalog read repairs nothing: an older copy could «remove» a tag made meanwhile.
        let fresh = await model.loadSongCatalog()
        if let fresh { catalog = fresh }
        switch await model.loadSongEditor(songId: songId) {
        case .loaded(let read):
            let settled = state.rebase(onto: read, catalog: fresh, notice: lead)
            if settled, unknown {
                await model.songChanged(oldSlug: state.slug, toast: .good(SongEditCopy.alreadySaved))
                finish(.saved(slug: read.song.slug))
                dismiss()
            }
        case .missing:
            await model.songChanged(oldSlug: state.slug, toast: .bad(SongEditCopy.missing))
            finish(.missing)
            dismiss()
        case .forbidden:
            state.error = "Ya no tienes permiso para editar canciones."
        case .failed(let text):
            state.error = (text.isEmpty ? lead : text) + " Vuelve a abrir la canción."
        }
    }

    private func delete() async {
        guard let songId = state.songId else { return }
        deleting = true
        state.error = nil
        defer { deleting = false }
        let outcome = await model.songWrite { try await $0.deleteSong(songId: songId, rev: state.rev) }
        switch outcome {
        case .deleted:
            saves += 1
            await model.songChanged(oldSlug: state.slug, toast: .good(SongEditCopy.deleted))
            finish(.deleted)
            dismiss()
        case .inUse(let message), .refused(let message):
            state.error = message
        case .stale:
            // Re-read, then ask again on the new revision (D6).
            if case .loaded(let read) = await model.loadSongEditor(songId: songId) {
                state.rebase(onto: read, catalog: nil, notice: "Alguien cambió esta canción mientras tanto.")
                confirmDelete = true
            }
        case .missing:
            await model.songChanged(oldSlug: state.slug, toast: .good(SongEditCopy.deleted))
            finish(.deleted)
            dismiss()
        case .unknown:
            // Only a read settles it: gone means it was deleted.
            if case .missing = await model.loadSongEditor(songId: songId) {
                await model.songChanged(oldSlug: state.slug, toast: .good(SongEditCopy.deleted))
                finish(.deleted)
                dismiss()
            } else {
                state.error = "No se pudo confirmar si se eliminó. Intenta de nuevo."
            }
        case .forbidden:
            state.error = "Solo administradores pueden eliminar canciones."
        case .saved, .unchanged, .created, .already, .catalogChanged:
            state.error = SongEditCopy.failed
        }
    }
}

// MARK: Fields

/// A one-line field in the house style: 17 pt, a soft card, the accent caret.
struct SongTextField: View {
    let placeholder: String
    @Binding var text: String
    var keyboard: UIKeyboardType = .default

    var body: some View {
        let _ = Fluidez.hit("SongTextField")
        TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(BS.inkDim))
            .font(.bsBody(17))
            .foregroundStyle(BS.ink)
            .tint(BS.accent)
            .keyboardType(keyboard)
            .autocorrectionDisabled(keyboard != .default)
            .textInputAutocapitalization(keyboard == .default ? .sentences : .never)
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
    }
}

/// A chip: a tag, an artist. Filled when chosen.
struct SongChip: View {
    let text: String
    var count: Int?
    let selected: Bool
    var trailing: String?
    let tap: () -> Void

    var body: some View {
        let _ = Fluidez.hit("SongChip")
        Button(action: tap) {
            HStack(spacing: 6) {
                Text(text)
                    .font(.bsBody(14, selected ? .semibold : .regular))
                if let count {
                    Text("\(count)")
                        .font(.bsBody(12))
                        .monospacedDigit()
                        .foregroundStyle(selected ? BS.onBrand.opacity(0.75) : BS.inkDim)
                }
                if let trailing {
                    Image(systemName: trailing).font(.system(size: 10, weight: .bold))
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .chosen(selected, in: Capsule())
            .reach(6)
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// The key picker (D9): every spelling in Mayor and Menor, the stored odd key, «Sin tono», «Otro…». Here the spelling is
/// what is being chosen, so each shows as typed.
struct SongKeyMenu: View {
    @Binding var key: String
    /// The key the song had: offered even when it is none of the menu's («E-A»).
    let stored: String
    var allowNone = true
    @State private var typing = false
    @State private var typed = ""

    var body: some View {
        let _ = Fluidez.hit("SongKeyMenu")
        Menu {
            Menu("Mayor") {
                ForEach(SongKeys.roots, id: \.self) { root in Button(Transpose.typed(root)) { key = root } }
            }
            Menu("Menor") {
                ForEach(SongKeys.roots, id: \.self) { root in Button(Transpose.typed(root + "m")) { key = root + "m" } }
            }
            if !stored.isEmpty, !SongKeys.menu.contains(stored) {
                Button(Transpose.typed(stored)) { key = stored }
            }
            if allowNone {
                Button("Sin tono") { key = "" }
            }
            Button("Otro…") {
                typed = key
                typing = true
            }
        } label: {
            HStack(spacing: 6) {
                Text(key.isEmpty ? "Tono" : Transpose.typed(key))
                    .font(.bsLabel(16))
                    .foregroundStyle(key.isEmpty ? BS.inkDim : BS.key)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .frame(minWidth: 84, minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
        }
        .accessibilityLabel(key.isEmpty ? "Tono: sin tono" : "Tono: \(Transpose.spoken(key))")
        .alert("Otro tono", isPresented: $typing) {
            TextField("Por ejemplo F#m7", text: $typed)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
            Button("Usar") { key = typed.trimmingCharacters(in: .whitespaces) }
            Button("Cancelar", role: .cancel) {}
        } message: {
            Text("En letras: Do = C, Re = D, Mi = E, Fa = F, Sol = G, La = A, Si = B.")
        }
    }
}

/// The compás menu, the stored value, «Sin compás» and «Otro…» (5/4, 7/8 stay reachable).
struct SongTimeSigMenu: View {
    @Binding var value: String
    let stored: String
    @State private var typing = false
    @State private var typed = ""

    var body: some View {
        let _ = Fluidez.hit("SongTimeSigMenu")
        Menu {
            ForEach(SongKeys.timeSigs, id: \.self) { sig in Button(sig) { value = sig } }
            if !stored.isEmpty, !SongKeys.timeSigs.contains(stored) {
                Button(stored) { value = stored }
            }
            Button("Sin compás") { value = "" }
            Button("Otro…") {
                typed = value
                typing = true
            }
        } label: {
            HStack(spacing: 6) {
                Text(value.isEmpty ? "Compás" : value)
                    .font(.bsLabel(16))
                    .monospacedDigit()
                    .foregroundStyle(value.isEmpty ? BS.inkDim : BS.ink)
                Image(systemName: "chevron.up.chevron.down")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
        }
        .accessibilityLabel(value.isEmpty ? "Compás: sin compás" : "Compás: \(value)")
        .alert("Otro compás", isPresented: $typing) {
            TextField("Por ejemplo 7/8", text: $typed)
                .keyboardType(.numbersAndPunctuation)
            Button("Usar") { value = typed.trimmingCharacters(in: .whitespaces) }
            Button("Cancelar", role: .cancel) {}
        }
    }
}

/// Tutorials or reference links: a title (or label) and a URL per row; add and remove.
struct SongLinkRows: View {
    @Binding var rows: [SongEditLinkRow]
    let labelPrompt: String
    let add: String

    var body: some View {
        let _ = Fluidez.hit("SongLinkRows")
        VStack(alignment: .leading, spacing: 12) {
            ForEach($rows) { $row in
                HStack(alignment: .top, spacing: 8) {
                    VStack(spacing: 6) {
                        SongTextField(placeholder: labelPrompt, text: $row.label)
                        SongTextField(placeholder: "https://", text: $row.url, keyboard: .URL)
                    }
                    Button {
                        rows.removeAll { $0.id == row.id }
                    } label: {
                        Image(systemName: "minus.circle.fill")
                            .font(.system(size: 20))
                            .foregroundStyle(BS.negative)
                            .frame(width: 44, height: 48)
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("Quitar")
                }
                if row.url.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("http://") {
                    Text(SongEditCopy.httpsOnly)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkDim)
                }
            }
            Button { rows.append(SongEditLinkRow(label: "", url: "")) } label: {
                Label(add, systemImage: "plus")
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.accent)
            }
            .buttonStyle(PressStyle())
        }
    }
}

// MARK: Tags (D8)

struct SongTagPicker: View {
    let tags: [SongCatalogRead.Tag]
    @Binding var chosen: [String]
    let create: (String) async -> SongCatalogRead.Tag?
    @State private var query = ""
    @State private var creating = false

    var body: some View {
        let _ = Fluidez.hit("SongTagPicker")
        let q = Library.fold(query.trimmingCharacters(in: .whitespaces))
        let byId = Dictionary(tags.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let selected = chosen.compactMap { byId[$0] }
        let others = tags.filter { !chosen.contains($0.id) && (q.isEmpty || Library.fold($0.name).contains(q)) }
        let exact = tags.contains { Library.fold($0.name) == q }
        return VStack(alignment: .leading, spacing: 12) {
            SearchLine(query: $query, prompt: "Buscar o crear una etiqueta")
            FlowLayout(lineSpacing: 8) {
                ForEach(selected) { tag in
                    SongChip(text: tag.name, selected: true, trailing: "xmark") { chosen.removeAll { $0 == tag.id } }
                        .padding(.trailing, 6)
                }
                ForEach(others) { tag in
                    SongChip(text: tag.name, selected: false) { chosen.append(tag.id) }
                        .padding(.trailing, 6)
                }
            }
            if !q.isEmpty, !exact {
                Button {
                    Task {
                        creating = true
                        let name = query.trimmingCharacters(in: .whitespaces)
                        if let tag = await create(name) {
                            if !chosen.contains(tag.id) { chosen.append(tag.id) }
                            query = ""
                        }
                        creating = false
                    }
                } label: {
                    HStack(spacing: 6) {
                        if creating { ProgressView().controlSize(.small) }
                        Text("+ Crear «\(query.trimmingCharacters(in: .whitespaces))»")
                            .font(.bsBody(15, .semibold))
                    }
                    .foregroundStyle(BS.accent)
                }
                .buttonStyle(PressStyle())
                .disabled(creating)
                .staysBright(creating)
            }
        }
    }
}

// MARK: Artists

struct SongArtistPicker: View {
    @Environment(\.dismiss) private var dismiss
    let authors: [SongCatalogRead.Author]
    let chosen: [SongArtistChoice]
    let pick: (SongArtistChoice) -> Void
    @State private var query = ""

    var body: some View {
        let _ = Fluidez.hit("SongArtistPicker")
        let q = Library.fold(query.trimmingCharacters(in: .whitespaces))
        let taken = Set(chosen.map { Library.fold($0.name) })
        let shown = authors.filter { !taken.contains(Library.fold($0.name)) && (q.isEmpty || Library.fold($0.name).contains(q)) }
        let exact = authors.contains { Library.fold($0.name) == q } || taken.contains(q)
        return NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    SearchLine(query: $query, prompt: "Buscar o crear un artista")
                        .padding(.bottom, 12)
                    if !q.isEmpty, !exact {
                        row(title: "+ Crear «\(query.trimmingCharacters(in: .whitespaces))»", accent: true) {
                            pick(.new(name: query.trimmingCharacters(in: .whitespaces)))
                            dismiss()
                        }
                    }
                    LazyVStack(spacing: 0) {
                        ForEach(shown) { author in
                            row(title: author.name, accent: false) {
                                pick(.existing(id: author.id, name: author.name))
                                dismiss()
                            }
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("Agregar artista")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
        .presentationDetents([.large])
    }

    private func row(title: String, accent: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            Text(title)
                .font(.bsBody(17, accent ? .semibold : .regular))
                .foregroundStyle(accent ? BS.accent : BS.ink)
                .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .overlay(alignment: .bottom) { Rectangle().fill(BS.ink.opacity(0.06)).frame(height: 1) }
    }
}

// MARK: Lyrics and charts (D9, A4)

/// The text view's way in, for the bar's buttons: they act on its selection.
@MainActor
final class SongTextHandle {
    weak var view: UITextView?

    /// `# Coro` on its own line at the cursor.
    func insertSection(_ name: String) {
        guard let view, let range = view.selectedTextRange else { return }
        // UTF-16 offsets, as the text view counts them.
        let text = (view.text ?? "") as NSString
        let offset = view.offset(from: view.beginningOfDocument, to: range.start)
        var line = "# \(name)\n"
        if offset > 0, offset <= text.length, text.character(at: offset - 1) != 10 { line = "\n" + line }
        view.replace(range, withText: line)
        view.delegate?.textViewDidChange?(view)
    }

    /// `**…**` or `*…*` around the selection; with none, the pair and the caret inside it.
    func wrap(_ marker: String) {
        guard let view, let range = view.selectedTextRange else { return }
        let selected = view.text(in: range) ?? ""
        view.replace(range, withText: marker + selected + marker)
        if selected.isEmpty, let caret = view.position(from: range.start, offset: marker.count) {
            view.selectedTextRange = view.textRange(from: caret, to: caret)
        }
        view.delegate?.textViewDidChange?(view)
    }
}

/// A `UITextView` (iOS 17's `TextEditor` has no selection): no autocorrection, no smart quotes or
/// dashes, no capitals, so «--», quotes and chord names reach the server as typed (A4).
struct SongTextView: UIViewRepresentable {
    @Binding var text: String
    var monospaced = false
    let handle: SongTextHandle

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.autocorrectionType = .no
        view.spellCheckingType = .no
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.autocapitalizationType = .none
        view.font = monospaced
            ? UIFontMetrics(forTextStyle: .body).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .regular))
            : UIFontMetrics(forTextStyle: .body).scaledFont(for: .systemFont(ofSize: 17))
        view.adjustsFontForContentSizeCategory = true
        view.backgroundColor = .clear
        view.textColor = UIColor(BS.ink)
        view.tintColor = UIColor(BS.accent)
        view.textContainerInset = UIEdgeInsets(top: 14, left: 12, bottom: 14, right: 12)
        view.keyboardDismissMode = .interactive
        view.alwaysBounceVertical = true
        view.text = text
        handle.view = view
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.text = $text
        if view.text != text { view.text = text }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var text: Binding<String>

        init(text: Binding<String>) { self.text = text }

        func textViewDidChange(_ textView: UITextView) {
            text.wrappedValue = textView.text ?? ""
        }
    }
}

struct SongLyricsEditor: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var text: String
    @State private var handle = SongTextHandle()
    @State private var preview = false

    private static let sections = ["Intro", "Verso", "Pre-Coro", "Coro", "Puente", "Outro"]

    var body: some View {
        let _ = Fluidez.hit("SongLyricsEditor")
        NavigationStack {
            VStack(spacing: 0) {
                BrandSegments(
                    segments: [.init(value: false, label: "Editar"), .init(value: true, label: "Vista previa")],
                    selection: $preview
                )
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                if preview {
                    ScrollView {
                        LyricsView(text: text)
                            .padding(20)
                    }
                } else {
                    SongTextView(text: $text, handle: handle)
                }
            }
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !preview { bar }
            }
            .navigationTitle("Letra")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Listo") { dismiss() }.fontWeight(.semibold) }
            }
        }
    }

    private var bar: some View {
        VStack(spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(Self.sections, id: \.self) { name in
                        Button(name) { handle.insertSection(name) }
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(BS.ink)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 8)
                            .background(Capsule().fill(BS.ink.opacity(0.08)))
                            .buttonStyle(PressStyle())
                    }
                    Button { handle.wrap("**") } label: { Text("B").bold().frame(width: 36, height: 34).reach(5) }
                        .foregroundStyle(BS.ink)
                        .background(Capsule().fill(BS.ink.opacity(0.08)))
                        .buttonStyle(PressStyle())
                        .accessibilityLabel("Negrita")
                    Button { handle.wrap("*") } label: { Text("I").italic().frame(width: 36, height: 34).reach(5) }
                        .foregroundStyle(BS.ink)
                        .background(Capsule().fill(BS.ink.opacity(0.08)))
                        .buttonStyle(PressStyle())
                        .accessibilityLabel("Cursiva")
                }
                .padding(.horizontal, 16)
            }
            Text(SongEditCopy.lyricsHint)
                .font(.bsBody(12))
                .foregroundStyle(BS.inkDim)
                .padding(.horizontal, 16)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 8)
        .background(.bar)
    }
}

struct SongChartEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State private var row: SongChartRow
    /// The chart as the editor opened.
    private let original: SongChartRow
    /// The tone the chart was stored in, offered in the menu when odd.
    let stored: String
    let done: (SongChartRow) -> Void
    let remove: () -> Void
    @State private var handle = SongTextHandle()
    @State private var confirmLeave = false
    @State private var confirmRemove = false

    init(row: SongChartRow, stored: String, done: @escaping (SongChartRow) -> Void, remove: @escaping () -> Void) {
        _row = State(initialValue: row)
        original = row
        self.stored = stored
        self.done = done
        self.remove = remove
    }

    var body: some View {
        let _ = Fluidez.hit("SongChartEditor")
        NavigationStack {
            VStack(alignment: .leading, spacing: 10) {
                HStack {
                    Text("Tono")
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                    SongKeyMenu(key: $row.key, stored: stored, allowNone: false)
                    Spacer()
                }
                .padding(.horizontal, 16)
                Text("Escribe los acordes entre corchetes: [G]Santo [D]santo")
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .padding(.horizontal, 16)
                SongTextView(text: $row.content, monospaced: true, handle: handle)
                    .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                    .padding(.horizontal, 12)
                Button(role: .destructive) {
                    confirmRemove = true
                } label: {
                    Text("Quitar acorde")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.negative)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(PressStyle())
                .confirmationDialog("¿Quitar este acorde?", isPresented: $confirmRemove, titleVisibility: .visible) {
                    Button("Quitar acorde", role: .destructive) {
                        remove()
                        dismiss()
                    }
                    Button("Cancelar", role: .cancel) {}
                }
            }
            .padding(.top, 8)
            .background(BS.base.ignoresSafeArea())
            .navigationTitle("Acorde")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancelar") { if row != original { confirmLeave = true } else { dismiss() } }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Listo") {
                        done(row)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
            }
        }
        .interactiveDismissDisabled(row != original)
        .discardDialog(isPresented: $confirmLeave) { dismiss() }
    }
}
