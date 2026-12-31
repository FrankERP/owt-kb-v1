import SwiftUI

// The Biblioteca's «Filtros» (N-S1 D11), as the web's `LibraryFilters` drawer: Tipo, Temas, Artista,
// Tonalidad, and for managers «Sin letra». Filters and search combine (filters first). The rules are
// `LibraryFilters` (API/SongEdit.swift).

/// «Filtros» beside the search line, armed with a count when any filter is on.
struct LibraryFiltersPill: View {
    let count: Int
    let action: () -> Void

    var body: some View {
        let _ = Fluidez.hit("LibraryFiltersPill")
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: "line.3.horizontal.decrease")
                    .font(.system(size: 13, weight: .semibold))
                Text("Filtros")
                    .font(.bsBody(14, .semibold))
                if count > 0 {
                    Text("\(count)")
                        .font(.bsBody(12, .semibold))
                        .monospacedDigit()
                        .contentTransition(.numericText())
                        .foregroundStyle(BS.onBrand)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 1)
                        .brandFill(Capsule())
                        .transition(Motion.counted)
                }
            }
            .foregroundStyle(count > 0 ? BS.accent : BS.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: 36)
            .background(Capsule().fill(count > 0 ? BS.accent.opacity(0.12) : BS.ink.opacity(0.06)))
            .overlay(Capsule().strokeBorder(count > 0 ? BS.accent.opacity(0.4) : BS.ink.opacity(0.12), lineWidth: 1))
            // The whole pill, which makes room for the count as it pops.
            .animation(Motion.pop, value: count)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(count > 0 ? "Filtros, \(count) activos" : "Filtros")
    }
}

struct LibraryFiltersSheet: View {
    @Environment(\.dismiss) private var dismiss
    let songs: [LibrarySong]
    @Binding var filters: LibraryFilters
    /// A manager's songs with no lyric; nil hides «Sin letra».
    let withoutLyrics: Set<String>?
    @State private var themeQuery = ""
    @State private var artistQuery = ""

    var body: some View {
        let _ = Fluidez.hit("LibraryFiltersSheet")
        let shown = filters.apply(songs, withoutLyricsIds: withoutLyrics ?? [])
        return NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 30) {
                    tipo
                    themes
                    artists
                    key
                    if withoutLyrics != nil {
                        Toggle(isOn: $filters.withoutLyrics) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Sin letra")
                                    .font(.bsBody(16, .semibold))
                                    .foregroundStyle(BS.ink)
                                Text("Canciones sin letra ni acordes, para completarlas.")
                                    .font(.bsBody(13))
                                    .foregroundStyle(BS.inkDim)
                            }
                        }
                        .toggleStyle(BrandToggleStyle())
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.immediately)
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .bottom, spacing: 0) {
                VStack(spacing: 10) {
                    Button(shown.count == 1 ? "Ver 1 canción" : "Ver \(shown.count) canciones") { dismiss() }
                        .buttonStyle(BrandButtonStyle())
                    if !filters.isEmpty {
                        Button("Limpiar filtros") { filters = LibraryFilters() }
                            .buttonStyle(WordButtonStyle())
                            .font(.bsBody(15, .semibold))
                            .foregroundStyle(BS.accent)
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .background(.bar)
            }
            .navigationTitle("Filtros")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cerrar") { dismiss() } }
            }
        }
        .presentationDetents([.large])
        .haptic(.pick, trigger: filters)
    }

    private var tipo: some View {
        VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Tipo", hairline: true)
            BrandSegments(segments: tipoSegments, selection: $filters.tipo)
        }
    }

    private var tipoSegments: [BrandSegments<String?>.Segment] {
        var out = [BrandSegments<String?>.Segment(value: nil, label: "Todas")]
        for tipo in LibraryFilters.tipos {
            out.append(BrandSegments<String?>.Segment(value: tipo.slug, label: tipo.label))
        }
        return out
    }

    private var themes: some View {
        let all = LibraryFilters.themes(songs)
        let q = Library.fold(themeQuery.trimmingCharacters(in: .whitespaces))
        let shown = all.filter { filters.themes.contains($0.tag.slug) || q.isEmpty || Library.fold($0.tag.name).contains(q) }
        return VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Temas", hairline: true, count: all.count)
            SearchLine(query: $themeQuery, prompt: "Buscar un tema")
            FlowLayout(lineSpacing: 8) {
                ForEach(shown, id: \.tag.slug) { item in
                    let on = filters.themes.contains(item.tag.slug)
                    SongChip(text: item.tag.name, count: item.count, selected: on) {
                        if on { filters.themes.remove(item.tag.slug) } else { filters.themes.insert(item.tag.slug) }
                    }
                    .padding(.trailing, 6)
                }
            }
        }
    }

    private var artists: some View {
        let all = LibraryFilters.artists(songs)
        let q = Library.fold(artistQuery.trimmingCharacters(in: .whitespaces))
        // The busiest twelve before typing; every match after.
        let shown = q.isEmpty
            ? Array(all.prefix(12))
            : all.filter { Library.fold($0.name).contains(q) }
        // The chosen artist stays on screen even when the search hides it.
        var listed = shown
        if let chosen = filters.artist, !shown.contains(where: { $0.name == chosen }), let item = all.first(where: { $0.name == chosen }) {
            listed.insert(item, at: 0)
        }
        return VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Artista", hairline: true, count: all.count)
            SearchLine(query: $artistQuery, prompt: "Buscar un artista")
            FlowLayout(lineSpacing: 8) {
                ForEach(listed, id: \.name) { item in
                    let on = filters.artist == item.name
                    SongChip(text: item.name, count: item.count, selected: on) {
                        filters.artist = on ? nil : item.name
                    }
                    .padding(.trailing, 6)
                }
            }
        }
    }

    private var key: some View {
        let keys = LibraryFilters.keys(songs)
        return VStack(alignment: .leading, spacing: 12) {
            SheetTitle(text: "Tonalidad", hairline: true)
            Menu {
                Button("Cualquiera") { filters.key = nil }
                ForEach(keys, id: \.self) { k in Button(Transpose.shown(k)) { filters.key = k } }
            } label: {
                HStack {
                    Text(filters.key.map { Transpose.shown($0) } ?? "Cualquiera")
                        .font(.bsLabel(16))
                        .foregroundStyle(filters.key == nil ? BS.inkMuted : BS.key)
                    Spacer()
                    Image(systemName: "chevron.up.chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
            }
        }
    }
}
