import SwiftUI
import UIKit

// The Biblioteca and a song's page, as the web draws them (app/components/LibraryIndex.tsx,
// app/(client)/posts/[slug]/page.tsx, ADR-0070, ADR-0088): the catalogue filed by letter with
// its covers and «Recién agregadas» on a shelf; a song as its cover, its title, its key in the
// brand's rose, then the chart (or the lyric), its mixes and its links. The words come first and as
// high as they can (ADR-0102): on a stand, the first chord is what the page was opened for.

// MARK: Where a tap goes

/// What a song's page can draw before its own read lands: whatever the row that was tapped
/// already showed.
struct SongSeed: Hashable {
    let slug: String
    let title: String
    let byline: String?
    let cover: String?
    let coverLarge: String?
    /// The catalogue's key.
    let key: String?
    /// The key the team plays it in, when it was opened from a setlist; nil from the Biblioteca.
    let playKey: String?
    let bpm: Int?
    let timeSig: String?
    /// The zoom source this page grew from and returns to. Every place that lists a song names
    /// its own («shelf-…», «row-…», «setlist-…»): the same song can sit in two of them on one
    /// screen, and a shared id sent the page back to whichever SwiftUI found first.
    let origin: String?
    /// The set it was opened from (ADR-0102): what «Sigue» and Atril read. Nil from the Biblioteca.
    var set: SetRun?
    /// Its place in that set, which the song and its key do not settle when it is sung twice.
    var spot: Int?

    init(_ song: LibrarySong, origin: String? = nil) {
        self.origin = origin
        slug = song.slug
        title = song.title
        byline = song.byline
        cover = song.cover
        coverLarge = song.coverLarge
        key = song.key
        playKey = nil
        bpm = song.bpm
        timeSig = song.timeSig
    }

    /// The same song with no zoom source: the Biblioteca's right side on an iPad shows it in place, grown from
    /// nothing.
    var rooted: SongSeed { SongSeed(copy: self, origin: nil) }

    private init(copy seed: SongSeed, origin: String?) {
        self.origin = origin
        slug = seed.slug
        title = seed.title
        byline = seed.byline
        cover = seed.cover
        coverLarge = seed.coverLarge
        key = seed.key
        playKey = seed.playKey
        bpm = seed.bpm
        timeSig = seed.timeSig
        set = seed.set
        spot = seed.spot
    }

    /// A song just created (N-S1): only what the editor knew; the page reads the rest.
    init(slug: String, title: String) {
        self.slug = slug
        self.title = title
        byline = nil
        cover = nil
        coverLarge = nil
        key = nil
        playKey = nil
        bpm = nil
        timeSig = nil
        origin = nil
    }

    /// A setlist's song, when it still points at a song of the catalogue.
    init?(_ song: AppSong, origin: String? = nil, set: SetRun? = nil, spot: Int? = nil) {
        guard let slug = song.slug, !slug.isEmpty else { return nil }
        self.origin = origin
        self.set = set
        self.spot = set == nil ? nil : spot
        self.slug = slug
        title = song.title
        byline = song.author
        cover = song.cover
        coverLarge = song.coverLarge
        key = song.songKey
        playKey = song.key
        bpm = song.bpm
        timeSig = song.timeSig
    }
}

enum Route: Hashable {
    case service(AppService)
    case song(SongSeed)
    /// «Proponer setlist» for a service the caller leads (ADR-0091 W1).
    case proposal(AppService)
    /// «Mi disponibilidad» (M-D1), pushed on the Calendario (on Inicio for someone without one).
    case myAvailability
    /// An admin's review of one setlist proposal, by its id, opened from Inicio's next service
    /// (2026-12-16): the same screen the Admin tab pushes.
    case adminProposal(String)
}

private struct OpenSongKey: EnvironmentKey {
    static let defaultValue: ((SongSeed) -> Void)? = nil
}

private struct SongZoomKey: EnvironmentKey {
    static let defaultValue: Namespace.ID? = nil
}

extension EnvironmentValues {
    /// The stack's zoom namespace, for a song row drawn deep inside it (a setlist).
    var songZoom: Namespace.ID? {
        get { self[SongZoomKey.self] }
        set { self[SongZoomKey.self] = newValue }
    }

    /// The song whose page a set was opened from: its row in that set is marked and opens nothing.
    @Entry var currentSongSlug: String? = nil

    /// Opens a song's page from wherever a song is listed; nil where nothing navigates.
    var openSong: ((SongSeed) -> Void)? {
        get { self[OpenSongKey.self] }
        set { self[OpenSongKey.self] = newValue }
    }
}

/// The Biblioteca keeps one navigation per width: a phone stack (`path`), or an iPad's choice plus what it
/// opened (`chosen` + `detail`). When the width changes with the app open (Split View, Slide Over, Stage
/// Manager), what the person was reading moves across, so nothing is lost one way and stale the other.
enum LibraryNavigation {
    struct Split: Equatable {
        var chosen: SongSeed?
        var detail: [Route]
    }

    /// Narrow to wide: the stack's first song becomes the choice, the rest stays on top of it.
    static func toSplit(_ path: [Route]) -> Split {
        guard case .song(let seed)? = path.first else { return Split(chosen: nil, detail: path) }
        return Split(chosen: seed.rooted, detail: Array(path.dropFirst()))
    }

    /// Wide to narrow: the choice and what it opened become the phone stack.
    static func toStack(_ split: Split) -> [Route] {
        (split.chosen.map { [Route.song($0)] } ?? []) + split.detail
    }
}

// MARK: Biblioteca

struct LibraryView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass
    let me: Me
    let profile: () -> Void
    @State private var query = ""
    @State private var path: [Route] = []
    @State private var filters = LibraryFilters()
    @State private var editingFilters = false
    @State private var creating = false
    @State private var created: SongSeed?
    /// A regular width (iPad): the song chosen in the list, shown on the right, and what it opened on top.
    @State private var chosen: SongSeed?
    @State private var detailPath: [Route] = []
    /// Both sides stay shown: the list is the way to the next song, and its bar has no button to bring it back. Only
    /// the song's own button puts the list away (`songAlone`), and it stays on the page to bring it back.
    @State private var columns: NavigationSplitViewVisibility = .all
    /// The chosen song has the whole screen.
    @State private var songAlone = false
    /// The way it is drawn, which waits for a sheet to close before it follows the width (`followsWidth`).
    @State private var drawnWide: Bool?
    @Environment(AppShortcuts.self) private var shortcuts: AppShortcuts?
    /// Bumped to put the cursor in the search (⌘F).
    @State private var searchFocus = 0
    @Namespace private var zoom

    private var split: Bool { drawnWide ?? (sizeClass == .regular) }

    var body: some View {
        Group {
            if split { splitView } else { stackView }
        }
        .miniPlayer()
        .followsWidth($drawnWide, move: { carry(toRegular: $0) })
        // On first appearance too: the search may be what brought this tab forward.
        .task(id: shortcuts?.searches) { await openSearch() }
        .task {
            await model.loadCatalogue()
            // A manager's lede counts the songs with no lyric, and «Sin letra» finds them (D1).
            if me.managesSongs { await model.loadSongCatalog() }
        }
        .sheet(isPresented: $editingFilters) {
            if case .loaded(let songs) = model.catalogue {
                LibraryFiltersSheet(
                    songs: songs,
                    filters: $filters,
                    withoutLyrics: me.managesSongs ? Set(model.songCatalog?.withoutLyrics ?? []) : nil
                )
            }
        }
        .fullScreenCover(isPresented: $creating, onDismiss: {
            // The new song's page opens once the editor has closed.
            if let seed = created {
                created = nil
                show(seed)
            }
        }) {
            SongEditorSheet(songId: nil) { finish in
                if case .created(let slug, let title) = finish, !slug.isEmpty {
                    created = SongSeed(slug: slug, title: title)
                }
            }
        }
    }

    /// ⌘F: the list comes back if a song covered it, with the cursor in its search.
    private func openSearch() async {
        guard shortcuts?.consumeSearch() == true else { return }
        if split { setAlone(false) } else { path = [] }
        // The field takes the cursor only once the list is on screen.
        try? await Task.sleep(for: .milliseconds(350))
        if !Task.isCancelled { searchFocus += 1 }
    }

    /// A phone pushes the song's page; an iPad shows it on the right, in place of the one shown.
    private func show(_ seed: SongSeed) {
        if split {
            chosen = seed.rooted
            detailPath = []
        } else {
            path.append(.song(seed))
        }
    }

    private var list: some View {
        ScrollView {
            LibraryScreen(
                catalogue: model.catalogue,
                query: $query,
                // A page that opens beside the list grows from nothing.
                zoom: split ? nil : zoom,
                open: { show($0) },
                retry: { Task { await model.loadCatalogue(force: true) } },
                filters: filters,
                withoutLyrics: me.managesSongs ? model.songCatalog.map { Set($0.withoutLyrics) } : nil,
                editFilters: { editingFilters = true },
                newSong: me.managesSongs ? { creating = true } : nil,
                searchFocus: searchFocus,
                searchInPage: split
            )
        }
        .scrollDismissesKeyboard(.immediately)
        .background(BS.base.ignoresSafeArea())
        .fadesUnderBars()
        // Finding a song is what this tab is for: on a phone its search stays under the thumb, however far the list goes.
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if !split, case .loaded = model.catalogue {
                LibrarySearchBar(query: $query, focusRequest: searchFocus, filters: filters.count) { editingFilters = true }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                    .liftsToast()
            }
        }
        .floatingTop {
            TopBar(me: me, profile: profile)
        }
        .refreshable {
            await model.loadCatalogue(force: true)
        }
        .toolbar(.hidden, for: .navigationBar)
    }

    /// A phone: one stack, the list at its root.
    private var stackView: some View {
        NavigationStack(path: $path) {
            list
                .navigationDestination(for: Route.self) { route in
                    RouteDestination(route: route, today: model.lastToday, zoom: zoom)
                }
        }
        // On the stack itself, so a page pushed onto it inherits both.
        .environment(\.openSong) { path.append(.song($0)) }
        .environment(\.songZoom, zoom)
    }

    /// An iPad: the list on the left, the chosen song on the right with its own stack (a song it links opens
    /// on top of it there), and the page's tools over both.
    private var splitView: some View {
        VStack(spacing: 0) {
            // A song alone has the whole screen.
            if !songAlone { PageToolsRow() }
            twoSides
        }
        .background(BS.base.ignoresSafeArea())
    }

    private var twoSides: some View {
        NavigationSplitView(columnVisibility: $columns) {
            list
                .toolbar(removing: .sidebarToggle)
                .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 460)
        } detail: {
            NavigationStack(path: $detailPath) {
                Group {
                    if let chosen {
                        // Only the chosen song closes by clearing the choice; what it opens pops as usual.
                        SongView(seed: chosen)
                            .environment(\.closePage) { self.chosen = nil }
                            .readableColumn(AdaptiveLayout.wide)
                            .id(chosen.slug)
                    } else {
                        LibraryEmptyDetail()
                    }
                }
                .navigationDestination(for: Route.self) { route in
                    RouteDestination(route: route, today: model.lastToday, zoom: zoom)
                }
            }
            .environment(\.openSong) { detailPath.append(.song($0)) }
            .environment(\.songZoom, zoom)
            .environment(\.songAlone, SongAlone(on: songAlone) { setAlone(!songAlone) })
        }
        .navigationSplitViewStyle(.balanced)
        .onChange(of: columns) { _, now in
            let wanted: NavigationSplitViewVisibility = songAlone ? .detailOnly : .all
            // The list swiped in from the edge while the song was alone is the person bringing it back.
            if now != wanted { setAlone(false) }
        }
        // With no song on the right, the list is all there is.
        .onChange(of: chosen == nil) { _, none in if none { setAlone(false) } }
    }

    private func setAlone(_ on: Bool) {
        withAnimation(Motion.slide) {
            songAlone = on
            columns = on ? .detailOnly : .all
        }
    }

    /// The width changed with the Biblioteca open: carry what was shown to the other navigation.
    private func carry(toRegular: Bool) {
        if toRegular {
            let next = LibraryNavigation.toSplit(path)
            chosen = next.chosen
            detailPath = next.detail
            path = []
        } else {
            path = LibraryNavigation.toStack(.init(chosen: chosen, detail: detailPath))
            chosen = nil
            detailPath = []
            // `twoSides` leaves with this change and hears nothing: a song left alone would come back as no list at all.
            songAlone = false
            columns = .all
        }
    }
}

/// One place decides what a route shows, so Inicio's stack and the Biblioteca's agree.
struct RouteDestination: View {
    let route: Route
    let today: String
    let zoom: Namespace.ID

    // Each page keeps a page's width on Inicio's wider screen (`readableColumn`, a no-op on a phone), inside its
    // zoom so the transition still lands on the page itself.
    var body: some View {
        switch route {
        case .service(let service):
            ServiceDetailView(service: service, today: today)
                .readableColumn()
                .zoomDestination(id: service.id, in: zoom)
        case .proposal(let service):
            ProposalEditorView(service: service)
                .readableColumn()
        case .myAvailability:
            MyAvailabilityScreen()
                .readableColumn()
        case .adminProposal(let id):
            AdminProposalDetail(proposalId: id)
                .readableColumn()
        case .song(let seed):
            // The page grows from the very row or tile that was tapped and returns to it;
            // opened from somewhere that names no origin, it slides in like any page.
            if let origin = seed.origin {
                SongView(seed: seed).readableColumn(AdaptiveLayout.wide).zoomDestination(id: origin, in: zoom)
            } else {
                SongView(seed: seed).readableColumn(AdaptiveLayout.wide)
            }
        }
    }
}

/// The Biblioteca's content, apart from the model so a test can draw it.
struct LibraryScreen: View {
    let catalogue: AppModel.Catalogue
    @Binding var query: String
    var zoom: Namespace.ID?
    let open: (SongSeed) -> Void
    let retry: () -> Void
    /// The Biblioteca's «Filtros» (D11); set in a sheet the caller owns.
    var filters = LibraryFilters()
    /// A manager's ids of the songs with no lyric (D1); nil for everyone else.
    var withoutLyrics: Set<String>?
    var editFilters: (() -> Void)?
    /// «Nueva canción», for managers (D1).
    var newSong: (() -> Void)?
    /// Each bump puts the cursor in the search.
    var searchFocus = 0
    /// Off on a phone, where it floats under the thumb (`LibrarySearchBar`).
    var searchInPage = true

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .lastTextBaseline) {
                Text("Biblioteca")
                    .font(.bsDisplay(52, relativeTo: .largeTitle))
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                    .accessibilityAddTraits(.isHeader)
                    .leavesUnderBar()
                Spacer()
                if let newSong {
                    Button(action: newSong) {
                        Image(systemName: "plus")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(BS.onBrand)
                            .frame(width: 40, height: 40)
                            .brandFill(Circle())
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(CardPressStyle())
                    .accessibilityLabel("Nueva canción")
                }
            }
            .padding(.top, 28)
            switch catalogue {
            case .idle, .loading:
                VStack(spacing: 10) {
                    ForEach(0..<8, id: \.self) { _ in
                        HStack(spacing: 14) {
                            SkeletonBlock(width: 48, height: 48, radius: 8)
                            VStack(alignment: .leading, spacing: 8) {
                                SkeletonBlock(width: 180, height: 14)
                                SkeletonBlock(width: 110, height: 10)
                            }
                            Spacer()
                        }
                    }
                }
                .padding(.top, 28)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Cargando canciones")
            case .notInWorship:
                QuietState("La Biblioteca aparece aquí cuando formas parte del equipo de Alabanza.", .closed)
            case .failed(let message):
                QuietState(message, .failed, run: retry)
            case .loaded(let songs):
                loaded(songs)
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 48)
    }

    /// «148 canciones», and for a manager «148 canciones · 96 artistas · 12 sin letra» (the web
    /// admin's lede).
    private func lede(_ songs: [LibrarySong]) -> String {
        var parts = [songs.count == 1 ? "1 canción" : "\(songs.count) canciones"]
        if let withoutLyrics {
            let artists = LibraryFilters.artists(songs).count
            parts.append(artists == 1 ? "1 artista" : "\(artists) artistas")
            let missing = songs.filter { withoutLyrics.contains($0.id) }.count
            parts.append("\(missing) sin letra")
        }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder
    private func loaded(_ all: [LibrarySong]) -> some View {
        Text(lede(all))
            .font(.bsBody(17))
            .foregroundStyle(BS.inkMuted)
            .padding(.top, 4)
        if searchInPage {
            HStack(alignment: .center, spacing: 12) {
                SearchLine(query: $query, focusRequest: searchFocus)
                if let editFilters {
                    LibraryFiltersPill(count: filters.count, action: editFilters)
                }
            }
            .padding(.top, 20)
        }
        // Filters first, then the search (the web's order).
        let songs = filters.apply(all, withoutLyricsIds: withoutLyrics ?? [])
        VStack(alignment: .leading, spacing: 0) {
            switch listing {
            case .filtered:
                matches("Filtradas", songs.sorted(by: Library.byTitle), none: "Ninguna canción tiene esos filtros.")
            case .found:
                matches(
                    "Resultados", Library.search(songs, query),
                    none: "Ninguna canción coincide con «\(query.trimmingCharacters(in: .whitespaces))»."
                )
            case .letters:
                byLetter(songs)
            }
        }
        // From one way of listing to another only a fade: a row does not travel from its letter to the results.
        .animation(Motion.fade, value: listing)
    }

    /// What the page is listing; each one is a view of its own.
    private enum Listing: Equatable { case letters, filtered, found }

    private var listing: Listing {
        if !query.trimmingCharacters(in: .whitespaces).isEmpty { return .found }
        return filters.isEmpty ? .letters : .filtered
    }

    private func matches(_ title: String, _ songs: [LibrarySong], none: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            SheetTitle(text: title, hairline: true, count: songs.count)
                .padding(.top, 28)
                .padding(.bottom, 6)
            if songs.isEmpty {
                QuietState(none, .noMatch)
            }
            rows(songs)
        }
        // The last row leaves and the sentence comes together.
        .animation(Motion.move, value: songs.isEmpty)
    }

    @ViewBuilder
    private func byLetter(_ songs: [LibrarySong]) -> some View {
        let recent = Library.recent(songs)
        if !recent.isEmpty {
            SheetTitle(text: "Recién agregadas", hairline: true)
                .padding(.top, 28)
                .padding(.bottom, 12)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 14) {
                    ForEach(recent) { song in
                        let origin = "shelf-\(song.slug)"
                        Button { open(SongSeed(song, origin: origin)) } label: { ShelfTile(song: song) }
                            .buttonStyle(CardPressStyle())
                            .zoomSource(id: origin, in: zoom)
                    }
                }
                .padding(.horizontal, 20)
            }
            .scrollClipDisabled()
            .padding(.horizontal, -20)
        }
        ForEach(Library.byLetter(songs)) { group in
            SheetTitle(text: group.letter, hairline: true, count: group.songs.count)
                .padding(.top, 28)
                .padding(.bottom, 6)
            rows(group.songs)
        }
    }

    /// The songs that stay slide to their new place and the others are gone at once: whoever filters or searches does not
    /// lose the one they were looking at. Lazy, so only what is on screen moves.
    private func rows(_ songs: [LibrarySong]) -> some View {
        let first = songs.first?.id
        return LazyVStack(spacing: 0) {
            ForEach(songs) { song in
                row(song, ruled: song.id != first)
                    .transition(Motion.row)
            }
        }
        .animation(Motion.move, value: songs.map(\.id))
    }

    /// The hairline over a row is the row's own and only hides on the first, so it does not blink when another is first.
    private func row(_ song: LibrarySong, ruled: Bool) -> some View {
        let origin = "row-\(song.slug)"
        return Button { open(SongSeed(song, origin: origin)) } label: { LibraryRow(song: song) }
            .buttonStyle(CardPressStyle())
            .zoomSource(id: origin, in: zoom)
            .overlay(alignment: .top) {
                Rectangle()
                    .fill(BS.ink.opacity(0.06))
                    .frame(height: 1)
                    .padding(.leading, 68)
                    .opacity(ruled ? 1 : 0)
                    .allowsHitTesting(false)
            }
    }
}

/// The web's hairline search: a glass, the words, a line under them. 17 pt, so iOS never zooms.
/// The Biblioteca's, and «Editar equipo»'s picker.
struct SearchLine: View {
    @Binding var query: String
    let prompt: String
    /// Each bump puts the cursor here.
    let focusRequest: Int
    @FocusState private var focused: Bool

    init(query: Binding<String>, prompt: String = "Buscar por título, artista o tono", focusRequest: Int = 0) {
        _query = query
        self.prompt = prompt
        self.focusRequest = focusRequest
    }

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 15))
                    .foregroundStyle(focused ? BS.accent : BS.inkDim)
                TextField("", text: $query, prompt: Text(prompt).foregroundStyle(BS.inkDim))
                    .font(.bsBody(17))
                    .foregroundStyle(BS.ink)
                    .tint(BS.accent)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .submitLabel(.search)
                    .focused($focused)
                if !query.isEmpty {
                    Button { query = "" } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: 16))
                            .foregroundStyle(BS.inkDim)
                            .reach(14)
                    }
                    .buttonStyle(PressStyle())
                    .accessibilityLabel("Borrar la búsqueda")
                }
            }
            Rectangle()
                .fill(BS.ink.opacity(0.16))
                .frame(height: 1)
                .overlay { SweptLine(on: focused) }
        }
        .animation(Motion.fadeFast, value: focused)
        .onChange(of: focusRequest) { _, _ in focused = true }
    }
}

/// The Biblioteca's search on a phone: one glass bar over the list, with «Filtros» at its end.
private struct LibrarySearchBar: View {
    @Binding var query: String
    let focusRequest: Int
    let filters: Int
    let edit: () -> Void
    @FocusState private var focused: Bool

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(focused ? BS.accent : BS.inkMuted)
            TextField("", text: $query, prompt: Text("Título, artista o tono").foregroundStyle(BS.inkMuted))
                .font(.bsBody(17))
                .foregroundStyle(BS.ink)
                .tint(BS.accent)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .focused($focused)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 16))
                        .foregroundStyle(BS.inkDim)
                        .reach(14, sides: 8)
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel("Borrar la búsqueda")
            }
            Button(action: edit) {
                HStack(spacing: 5) {
                    Image(systemName: "line.3.horizontal.decrease")
                    if filters > 0 { Text("\(filters)").font(.bsBody(14, .semibold)).monospacedDigit() }
                }
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(filters > 0 ? BS.onBrand : BS.ink)
                .frame(minWidth: 44, minHeight: 36)
                .background { if filters > 0 { Capsule().fill(BS.brand) } }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel(filters > 0 ? "Filtros, \(filters)" : "Filtros")
        }
        .padding(.leading, 18)
        .padding(.trailing, 6)
        .frame(minHeight: 52)
        .floatingGlass(in: Capsule())
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .onChange(of: focusRequest) { _, _ in focused = true }
    }
}

/// The line under a field, drawn from left to right as it takes the cursor: «you are writing here». It goes with a fade,
/// never backwards, and is back at its start once nobody sees it. Under Reduce Motion it is there whole.
private struct SweptLine: View {
    let on: Bool

    var body: some View {
        Rectangle()
            .fill(BS.accent)
            .scaleEffect(x: on ? 1 : 0, anchor: .leading)
            .animation(on ? Motion.slide : Motion.unseen, value: on)
            .opacity(on ? 1 : 0)
            .animation(on ? Motion.fadeFast : Motion.leaving(Motion.fast), value: on)
    }
}

/// A song in the list: its cover, its title, who it is by, its tempo and its key in rose.
struct LibraryRow: View {
    let song: LibrarySong

    var body: some View {
        HStack(spacing: 14) {
            CoverView(url: song.cover, size: 54)
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                if let byline = song.byline {
                    Text(byline)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            if let bpm = song.bpm {
                HStack(spacing: 3) {
                    Image(systemName: "metronome").font(.system(size: 11)).foregroundStyle(BS.tempo)
                    Text("\(bpm)").font(.bsLabel(13)).monospacedDigit().foregroundStyle(BS.inkMuted)
                }
            }
            if let key = song.key {
                KeyMark(key: key)
            }
        }
        .padding(.vertical, 9)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([song.title, song.byline, song.key.map { "tono \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }
}

/// The key in a list of songs: a letter as large as the title, in one column down the side, so a whole set's keys are read
/// at a glance. Rose, like every key; with no pill, which made it look like something to press.
struct KeyMark: View {
    let key: String
    @ScaledMetric(relativeTo: .body) private var width: CGFloat = 42

    var body: some View {
        Text(Transpose.shown(key))
            .font(.bsLabel(21, relativeTo: .body))
            .foregroundStyle(BS.key)
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .frame(width: width, alignment: .trailing)
    }
}

/// The musical key, the one place rose appears (ADR-0071).
struct KeyPill: View {
    let key: String
    var large = false
    /// A tap on it goes back to another key.
    var back = false
    /// In the spelling it was typed in (the song's editor).
    var typed = false

    var body: some View {
        HStack(spacing: 4) {
            if back {
                Image(systemName: "arrow.counterclockwise")
                    .font(.system(size: 11, weight: .semibold))
                    .accessibilityHidden(true)
            }
            Text(typed ? Transpose.typed(key) : Transpose.shown(key))
                .font(.bsLabel(large ? 16 : 13))
        }
        .foregroundStyle(BS.key)
        .padding(.horizontal, large ? 14 : 9)
        .padding(.vertical, large ? 6 : 3)
        .frame(minWidth: large ? 44 : 34)
        .background(Capsule().fill(BS.key.opacity(0.10)))
        .overlay(Capsule().strokeBorder(BS.key.opacity(0.35), lineWidth: 1))
    }
}

/// The key that sounds, in the song's head, with the song's own beside it when it is another («G  orig. A», the setlist
/// row's own words).
struct HeadKeyPill: View {
    let key: String
    let songKey: String?

    private var original: String? {
        guard let songKey, !Transpose.same(songKey, key) else { return nil }
        return songKey
    }

    var body: some View {
        HStack(spacing: 8) {
            KeyPill(key: key, large: true)
            if let original {
                Text("orig. \(Transpose.shown(original))")
                    .font(.bsLabel(13))
                    .foregroundStyle(BS.inkDim)
            }
        }
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(original.map { "Tono \(Transpose.spoken(key)), original \(Transpose.spoken($0))" } ?? "Tono \(Transpose.spoken(key))")
    }
}

/// A recent song on the shelf: the record's sleeve, then its name.
private struct ShelfTile: View {
    let song: LibrarySong

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            // The record lights the page around it, in its own colours.
            CoverView(url: song.coverLarge ?? song.cover, size: 148)
                .background {
                    RemoteImage(song.cover) { Color.clear }
                        .frame(width: 148, height: 148)
                        .clipShape(RoundedRectangle(cornerRadius: 24))
                        .blur(radius: 22)
                        .opacity(0.55)
                        .offset(y: 12)
                        .accessibilityHidden(true)
                }
                .padding(.bottom, 12)
            Text(song.title)
                .font(.bsBody(15, .semibold))
                .foregroundStyle(BS.ink)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
            if let artist = song.artist {
                Text(artist)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkMuted)
                    .lineLimit(1)
            }
        }
        .frame(width: 148, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

// MARK: A song's page

/// Keeps the screen on while at least one song page is showing (Fable review 2026-12-23). A count, not a flag: a
/// song pushed over another (or the iPad's list and page) can appear before the other one disappears, and the
/// screen must stay on until the last one goes.
@MainActor
enum ScreenAwake {
    private(set) static var holders = 0

    static func hold() {
        holders += 1
        UIApplication.shared.isIdleTimerDisabled = true
    }

    static func release() {
        holders = max(0, holders - 1)
        if holders == 0 { UIApplication.shared.isIdleTimerDisabled = false }
    }
}

/// A song's page. «Sigue» puts the set's next song in this one's place, not on top of it: Back still returns to the
/// service, and the song's own state (its key, its scroll, its click) goes with it.
struct SongView: View {
    let seed: SongSeed
    /// The song that took this page's place.
    @State private var following: SongSeed?

    var body: some View {
        let shown = following ?? seed
        SongScreen(seed: shown) { next in
            following = next
            // The whole page changed: VoiceOver starts again from its top.
            UIAccessibility.post(notification: .screenChanged, argument: nil)
        }
        .id(shown)
    }
}

private struct SongScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    /// The Biblioteca's chosen song on an iPad sits on no stack: a deleted song clears the choice instead.
    @Environment(\.closePage) private var closePage
    @Environment(\.songAlone) private var songAlone
    let seed: SongSeed
    let openNext: (SongSeed) -> Void
    @State private var load: AppModel.SongLoad?
    @State private var autoscroll = Autoscroll()
    @State private var places = SongPlaces()
    /// The song's address after an edit renamed it (N-S1): the slug follows the title.
    @State private var slug: String?
    @State private var editing = false
    /// The song was deleted from its editor: the page closes once the editor has.
    @State private var gone = false

    private var currentSlug: String { slug ?? seed.slug }

    private var read: AppModel.SongLoad? { load ?? model.openedSong(slug: currentSlug).map { .loaded($0) } }

    /// What the menu over the page goes to.
    private var outline: SongOutline {
        guard case .loaded(let detail) = read else { return SongOutline() }
        return SongPage.outline(detail, seed: seed, keys: model.songKeys)
    }

    /// «Editar» for a manager, once the page knows which song it shows (D7: the page's own read).
    private var editAction: PageAction? {
        guard case .signedIn(let me) = model.phase, me.managesSongs, case .loaded = load else { return nil }
        return PageAction(label: "Editar") { editing = true }
    }

    var body: some View {
        ScrollView {
            SongPage(
                seed: seed,
                load: read,
                keys: model.songKeys,
                autoscroll: autoscroll,
                places: places,
                room: autoscroll.roomHeight,
                openNext: openNext
            ) {
                Task { await fetch() }
            }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { autoscroll.roomHeight = $0 }
        .fadesUnderBars()
        .overlay(alignment: .top) { PinnedSongMenu(outline: outline, places: places) }
        .console {
            VStack(spacing: 8) {
                if autoscroll.mode != .off {
                    AutoscrollBar(autoscroll: autoscroll)
                        .transition(.opacity)
                }
                if case .loaded(let detail) = read {
                    SongConsole(detail: detail, seed: seed, outline: outline, places: places, keys: model.songKeys)
                }
            }
        }
        .stageOwnsTheScreen()
        .animation(Motion.fade, value: autoscroll.mode == .off)
        .background(BS.base.ignoresSafeArea())
        .closablePage(action: editAction, songAlone: songAlone)
        // Chords and lyrics are read on a music stand: the screen must not dim mid-song (Fable review 2026-12-23).
        // Every way to a song (the Biblioteca, a service's setlist, Inicio) opens this page, so this covers them.
        .onAppear {
            ScreenAwake.hold()
            places.autoscroll = autoscroll
        }
        .onDisappear {
            ScreenAwake.release()
            autoscroll.stop()
        }
        .task {
            // The phone's copy at once (the only one with no signal), then what the server says now.
            if load == nil, let kept = model.keptSong(slug: currentSlug) { load = .loaded(kept) }
            await fetch()
        }
        .fullScreenCover(isPresented: $editing, onDismiss: { if gone { if let closePage { closePage() } else { dismiss() } } }) {
            if case .loaded(let detail) = load {
                SongEditorSheet(songId: detail.song.id) { finish in
                    switch finish {
                    case .saved(let newSlug):
                        if !newSlug.isEmpty { slug = newSlug }
                        Task { await fetch() }
                    case .deleted, .missing:
                        gone = true
                    case .created:
                        break
                    }
                }
            }
        }
    }

    private func fetch() async {
        let answer = await model.loadSong(slug: currentSlug)
        if Task.isCancelled { return }
        withAnimation(Motion.fade) { load = answer }
    }
}

/// The page itself, apart from the model so a test can draw it. `load` nil = still reading.
struct SongPage: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.colorScheme) private var scheme
    /// Set on the Biblioteca's song beside its list (iPad): there the page starts under the list's bar.
    @Environment(\.closePage) private var closesBesideList
    let seed: SongSeed
    let load: AppModel.SongLoad?
    /// Where the key picked on this song is kept while the app is open; nil in a test.
    var keys: SongKeyMemory?
    /// The page's own scroll, which only its screen has; nil in a test.
    var autoscroll: Autoscroll?
    /// What the page's menu knows of it; nil in a test, where the menu only stands there.
    var places: SongPlaces?
    /// The height the page is read in; 0 until it is measured.
    var room: CGFloat = 0
    /// Puts the set's next song in this one's place; nil where nothing navigates.
    var openNext: ((SongSeed) -> Void)?
    let retry: () -> Void

    private var detail: SongDetail? {
        if case .loaded(let detail) = load { return detail }
        return nil
    }

    /// The sections this song has, and the parts of the chart on screen.
    static func outline(_ detail: SongDetail, seed: SongSeed, keys: SongKeyMemory?) -> SongOutline {
        let chart = detail.charts.isEmpty ? 0 : ChartOpening.shown(
            charts: detail.charts,
            songKey: detail.song.key,
            playKey: seed.playKey,
            picked: keys?.choice(slug: seed.slug, playKey: seed.playKey)
        ).chart
        return SongOutline(detail, chart: chart)
    }

    var body: some View {
        let outline = detail.map { Self.outline($0, seed: seed, keys: keys) } ?? SongOutline()
        let named = outline.hasMenu
        VStack(alignment: .leading, spacing: 0) {
            hero
            if named {
                SongMenuInPage(outline: outline, places: places)
                    .padding(.top, 8)
            }
            VStack(alignment: .leading, spacing: 36) {
                switch load {
                case nil:
                    VStack(alignment: .leading, spacing: 12) {
                        ForEach(0..<7, id: \.self) { line in
                            SkeletonBlock(width: line.isMultiple(of: 3) ? 150 : 250, height: 13)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("Cargando la canción")
                case .missing:
                    QuietState("Esta canción ya no está en la Biblioteca.")
                case .failed(let message):
                    if !message.isEmpty {
                        QuietState(message, .failed, run: retry)
                    }
                case .loaded(let detail):
                    // The words first (ADR-0102); play stands in the head, a tap away.
                    // A filled chart replaces the lyric, as on the web (ADR-0018 keeps both stored).
                    if !detail.charts.isEmpty {
                        ChartSection(
                            charts: detail.charts,
                            songKey: detail.song.key,
                            playKey: seed.playKey,
                            remembered: keys?.choice(slug: seed.slug, playKey: seed.playKey),
                            bpm: detail.song.bpm,
                            timeSig: detail.song.timeSig,
                            stage: stage,
                            autoscroll: autoscroll,
                            named: named
                        ) { picked in
                            keys?.remember(picked, slug: seed.slug, playKey: seed.playKey)
                        }
                        .songSection(0, of: places)
                    } else if let lyrics = detail.lyrics {
                        LyricSection(lyrics: lyrics, bpm: detail.song.bpm, timeSig: detail.song.timeSig, stage: stage, autoscroll: autoscroll, named: named)
                            .songSection(0, of: places)
                    } else if detail.mixes.isEmpty {
                        QuietState("Esta canción todavía no tiene letra ni acordes.", .icon("music.note"))
                    }
                }
                // Whatever this song's own read said: on Sunday there is one right answer to «what now».
                if load != nil, let next = seed.next, let openNext {
                    NextInSet(song: next) { openNext(next) }
                        .columnWide()
                }
                if let detail {
                    if !detail.mixes.isEmpty {
                        MixSection(detail: detail, playKey: seed.playKey)
                            .columnWide()
                            .songSection(outline.sections.firstIndex(of: SongOutline.mixes), of: places)
                    }
                    if !detail.links.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            SongSectionTitle(text: "Para escuchar y aprender", symbol: "headphones")
                                .padding(.bottom, 6)
                            ForEach(Array(detail.links.enumerated()), id: \.offset) { _, link in
                                SongLinkRow(link: link)
                            }
                        }
                        .columnWide()
                        .songSection(outline.sections.firstIndex(of: SongOutline.links), of: places)
                    }
                    if !detail.history.isEmpty {
                        SongHistorySection(plays: detail.history, slug: detail.song.slug)
                            .songSection(outline.sections.firstIndex(of: SongOutline.history), of: places)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, named ? SongPlaces.air : compact ? 18 : 28)
            .padding(.bottom, 56)
        }
        .songScroll(places)
    }

    /// The head takes as little as the screen asks for, so the first chord shows without scrolling.
    private enum Head {
        /// A phone's width.
        case compact
        /// An iPad on its side: wide, and too short for a cover over the title.
        case beside
        case tall

        var cover: CGFloat {
            switch self {
            case .compact: 76
            case .beside: 120
            case .tall: 168
            }
        }

        var title: CGFloat {
            switch self {
            case .compact: 28
            case .beside: 36
            case .tall: 44
            }
        }
    }

    private var head: Head {
        if sizeClass != .regular { return .compact }
        return room > 0 && room < 900 ? .beside : .tall
    }

    private var compact: Bool { head == .compact }

    /// Where «Atril» opens: this song in its set, or alone.
    private var stage: SetPlace { seed.place ?? SetPlace(run: SetRun(alone: seed), index: 0) }

    private var hero: some View {
        let song = detail?.song
        // How far above the head the record's light starts: past the glass buttons and the status bar.
        let rise: CGFloat = closesBesideList == nil ? 170 : 0
        let lights = detail.map { Self.outline($0, seed: seed, keys: keys).hasMenu } ?? false
        return VStack(alignment: .leading, spacing: head == .tall ? 18 : 10) {
            if head == .tall {
                CoverView(url: seed.coverLarge ?? seed.cover, size: head.cover)
                    .shadow(color: .black.opacity(0.28), radius: 18, y: 10)
                titles
            } else {
                HStack(spacing: compact ? 14 : 20) {
                    CoverView(url: seed.coverLarge ?? seed.cover, size: head.cover)
                        .shadow(color: .black.opacity(0.22), radius: 8, y: 4)
                    titles
                }
            }
            // The tempo stands beside «Atril», over the words; with no words, here.
            if let detail, detail.charts.isEmpty, detail.lyrics == nil {
                SongFacts(bpm: song?.bpm ?? seed.bpm, timeSig: song?.timeSig ?? seed.timeSig)
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, head == .tall ? 20 : compact ? 4 : 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.bottom, 14)
        .background(alignment: .top) {
            // The record is this page's light: its own colours, blurred past recognition, falling from the top of the screen
            // onto the title and ending in the same curve as a service's stage.
            // The picture never asks for room of its own: the light is as tall as the head and the menu under it.
            Color.clear
                .overlay { RemoteImage(seed.cover) { BS.ink.opacity(0.12) } }
                .clipped()
                .blur(radius: 46)
                .opacity(scheme == .dark ? 0.55 : 0.42)
                .mask {
                    LinearGradient(colors: [.black, .black.opacity(0.42)], startPoint: .top, endPoint: .bottom)
                        .mask(EscenaFloor(curve: 16))
                        // Beside the list it starts under the page's buttons: round corners, a sheet like the iPad's stage.
                        .mask(UnevenRoundedRectangle(topLeadingRadius: rise == 0 ? 28 : 0, topTrailingRadius: rise == 0 ? 28 : 0, style: .continuous))
                }
                .padding(.top, -rise)
                .padding(.bottom, lights ? -66 : 0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// The song's own key when it sounds in another.
    private var original: String? {
        guard let detail else { return nil }
        let heard = ChartOpening.head(detail, playKey: seed.playKey, picked: keys?.choice(slug: seed.slug, playKey: seed.playKey))
        guard let key = heard.key, let own = heard.original, !Transpose.same(own, key) else { return nil }
        return own
    }

    private var titles: some View {
        VStack(alignment: .leading, spacing: compact ? 3 : 8) {
            Text(detail?.song.title ?? seed.title)
                .font(.bsDisplay(head.title, relativeTo: .largeTitle))
                .foregroundStyle(BS.ink)
                .lineSpacing(compact ? -2 : -4)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            // «Coro Ladera · orig. G»: the console shows the key that sounds.
            let byline = [detail?.song.byline ?? seed.byline, original.map { "orig. \(Transpose.shown($0))" }].compactMap { $0 }
            if !byline.isEmpty {
                Text(byline.joined(separator: " · "))
                    .font(.bsBody(compact ? 15 : 17))
                    .foregroundStyle(BS.inkMuted)
            }
        }
    }
}

/// The tempo, whose tap starts the click, and the time signature.
struct SongFacts: View {
    let bpm: Int?
    let timeSig: String?

    var body: some View {
        HStack(spacing: 8) {
            if let bpm { TempoPill(bpm: bpm, timeSig: timeSig) }
            if let timeSig { FactPill(symbol: nil, text: timeSig) }
        }
        .fixedSize()
    }
}

struct FactPill: View {
    let symbol: String?
    let text: String
    /// Something it started is running (the tempo's click).
    var on = false
    var tint: Color?

    var body: some View {
        HStack(spacing: 5) {
            if let symbol {
                Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(on ? BS.accent : tint ?? BS.inkMuted)
            }
            Text(text)
                .font(.bsLabel(13))
                .monospacedDigit()
        }
        .foregroundStyle(on ? BS.accent : BS.inkMuted)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(Capsule().fill((tint ?? .clear).opacity(0.12)))
        .overlay(Capsule().strokeBorder(on ? BS.accent.opacity(0.6) : tint?.opacity(0.40) ?? BS.ink.opacity(0.16), lineWidth: 1))
    }
}

/// A section's title on the song page: an accent icon tile, the small caps, a hairline.
struct SongSectionTitle: View {
    let text: String
    let symbol: String

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(BS.accent)
                .frame(width: 28, height: 28)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.12)))
                .accessibilityHidden(true)
            SheetTitle(text: text, hairline: true)
        }
    }
}

// MARK: Lyrics

/// «Letra» on a song's page, in the size the person reads.
struct LyricSection: View {
    let lyrics: String
    let bpm: Int?
    let timeSig: String?
    /// Where «Atril» opens.
    let stage: SetPlace
    let autoscroll: Autoscroll?
    /// The page's menu already says «Letra».
    let named: Bool
    @AppStorage(SongTextSize.storageKey) private var textScale = SongTextSize.standard

    init(lyrics: String, bpm: Int?, timeSig: String? = nil, stage: SetPlace, autoscroll: Autoscroll?, named: Bool = false) {
        self.lyrics = lyrics
        self.timeSig = timeSig
        self.bpm = bpm
        self.stage = stage
        self.autoscroll = autoscroll
        self.named = named
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SongReadingHeader(title: "Letra", symbol: "text.alignleft", named: named) {
                StageButton(place: stage) { autoscroll?.stop() }
                SongFacts(bpm: bpm, timeSig: timeSig)
            } folded: {
                if let autoscroll {
                    AutoscrollRow(autoscroll: autoscroll, lines: Practice.lyricLines(LyricsView.lines(lyrics)), bpm: bpm)
                }
            }
            .columnWide()
            LyricsView(text: lyrics, scale: SongTextSize.scale(textScale))
        }
        .scrolled(by: autoscroll)
    }
}

/// The lyric in the editor's plain format: `# Coro` an eyebrow, a blank line a breath.
struct LyricsView: View {
    let text: String
    /// The person's «A−»/«A+» step; the editor's preview draws at 1.
    var scale: Double = 1

    var body: some View {
        SongColumns(lines: Self.lines(text), scale: scale) { LyricLines(lines: $0, scale: scale, partsBefore: $1) }
            .textSelection(.enabled)
    }

    /// The lyric's lines. Never `.chords`: a bracket in a lyric is a bracket.
    static func lines(_ text: String) -> [ChartLine] {
        text.components(separatedBy: "\n").map { line in
            if line.hasPrefix("# ") { return .heading(String(line.dropFirst(2))) }
            return line.trimmingCharacters(in: .whitespaces).isEmpty ? .blank : .text(line)
        }
    }

    /// `**fuerte**` and `*énfasis*`, as the editor writes them; anything else as typed.
    static func marked(_ line: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return (try? AttributedString(markdown: line, options: options)) ?? AttributedString(line)
    }
}

/// A lyric's lines one under another: a column of the page, or all of Atril.
struct LyricLines: View {
    let lines: [ChartLine]
    let scale: Double
    /// The words' parts in an earlier column.
    var partsBefore = 0

    var body: some View {
        let parts = SongPartIndex.all(lines, before: partsBefore)
        VStack(alignment: .leading, spacing: 5) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                Group {
                switch line {
                case .heading(let heading):
                    LyricEyebrow(text: heading, scale: scale, part: SongPartIndex.at(index, in: lines, before: partsBefore))
                        .stageLine(heading: true)
                        .padding(.top, index == 0 ? 0 : 16)
                case .text(let words):
                    Text(LyricsView.marked(words))
                        .font(.bsBody(17 * CGFloat(scale)))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .stageLine()
                case .blank, .chords:
                    Color.clear.frame(height: 8)
                }
                }
                .partLight(parts[index], gap: 5)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct LyricEyebrow: View {
    let text: String
    var scale: Double = 1
    /// Which of the words' parts it opens, where the page's menu jumps to.
    var part: Int?

    var body: some View {
        Text(text.uppercased())
            .font(.bsLabel(12 * CGFloat(scale)))
            .tracking(12 * 0.22)
            .modifier(SongPartHeading(part: part))
            .accessibilityAddTraits(.isHeader)
    }
}

// MARK: Chords

/// The chart under one row of controls: its key and the two half steps (`KeyStepper`). Opened from a setlist it starts in
/// the service's key (`ChartOpening`). «Atril», and «Aa» with what a person sets once (the letter, whether the chords
/// show), stand in the head.
struct ChartSection: View {
    let charts: [SongChart]
    let songKey: String?
    let playKey: String?
    let bpm: Int?
    let timeSig: String?
    /// Where «Atril» opens; nil in a drawing of the chart alone.
    let stage: SetPlace?
    let autoscroll: Autoscroll?
    /// The page's menu already says «Acordes».
    let named: Bool
    /// What was picked on an earlier opening, or in Atril; nil opens on `ChartOpening.choice`.
    let remembered: ChartChoice?
    let remember: (ChartChoice) -> Void
    /// What the person picked here, for a page with nowhere to remember it (a test).
    @State private var picked: ChartChoice?
    /// The way the last key change was heard: the chords step in from there.
    @State private var rising = true
    /// Off for someone who only sings: the chart's words alone, as the web's «Acordes» switch. Remembered on the device.
    @AppStorage(SongChordsSwitch.storageKey) private var showChords = true
    @AppStorage(SongTextSize.storageKey) private var textScale = SongTextSize.standard
    @Environment(\.songPlaces) private var places
    @ScaledMetric(relativeTo: .body) private var plainSize: CGFloat = 14
    @Environment(AppShortcuts.self) private var shortcuts: AppShortcuts?
    @Environment(\.pageID) private var pageID

    init(
        charts: [SongChart],
        songKey: String?,
        playKey: String? = nil,
        remembered: ChartChoice? = nil,
        bpm: Int? = nil,
        timeSig: String? = nil,
        stage: SetPlace? = nil,
        autoscroll: Autoscroll? = nil,
        named: Bool = false,
        remember: @escaping (ChartChoice) -> Void = { _ in }
    ) {
        self.charts = charts
        self.songKey = songKey
        self.playKey = playKey
        self.remembered = remembered
        self.bpm = bpm
        self.timeSig = timeSig
        self.stage = stage
        self.autoscroll = autoscroll
        self.named = named
        self.remember = remember
    }

    /// Worked out again on every read of the song, until the person picks: a fresher chart may be written in the key.
    private var shown: ChartChoice {
        ChartOpening.shown(charts: charts, songKey: songKey, playKey: playKey, picked: remembered ?? picked)
    }

    private func pick(chart: Int, semitones: Int) {
        rising = Transpose.rises(from: shown.semitones, to: semitones)
        let choice = ChartChoice(chart: chart, written: ChartOpening.written(charts[chart], songKey: songKey), semitones: semitones)
        picked = choice
        remember(choice)
    }

    var body: some View {
        let shown = self.shown
        let selected = shown.chart
        let semitones = shown.semitones
        let chart = charts[selected]
        let written = shown.written
        let scale = SongTextSize.scale(textScale)
        // Only a key the transposer can read gets the stepper: «Do» would move the chords and leave the key still.
        let movable = chart.chordPro && showChords ? written.flatMap { Transpose.rootIndex($0) == nil ? nil : $0 } : nil
        let hidden = !showChords && chart.chordPro && ChordPro.hasChords(chart.content)
        VStack(alignment: .leading, spacing: 14) {
            SongReadingHeader(title: "Acordes", symbol: "guitars", chords: chart.chordPro, named: named) {
                if let stage { StageButton(place: stage) { autoscroll?.stop() } }
                SongFacts(bpm: bpm, timeSig: timeSig)
            } folded: {
                if let autoscroll {
                    AutoscrollRow(autoscroll: autoscroll, lines: Practice.lyricLines(ChordPro.lines(chart.content)), bpm: bpm)
                }
            }
            .columnWide()
            if charts.count > 1 {
                BrandSegments<Int>(
                    segments: charts.indices.map { index in
                        .init(value: index, label: charts[index].key.map { "Tono \(Transpose.shown($0))" } ?? "Versión \(index + 1)")
                    },
                    selection: Binding(get: { selected }, set: { pick(chart: $0, semitones: 0) })
                )
            }
            // The key and its half steps are in the console, under the thumb (`SongConsole`).
            if hidden {
                HiddenChords()
                    .frame(minHeight: 44)
            }
            if chart.chordPro {
                ChordProView(
                    content: chart.content,
                    semitones: semitones,
                    sounding: written.map { Transpose.key($0, by: semitones) },
                    showChords: showChords,
                    scale: scale,
                    rising: places?.rising ?? rising
                )
                // Another version is another chart: its chords are simply there, they did not move.
                .id(selected)
            } else {
                // Plain text places its chords with spaces: one fixed-width block, scrolled sideways.
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(chart.content)
                        .font(.system(size: plainSize * CGFloat(scale), design: .monospaced))
                        .foregroundStyle(BS.ink)
                        .lineSpacing(4)
                        .textSelection(.enabled)
                        .padding(16)
                }
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.accent.opacity(0.05)))
                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.accent.opacity(0.18), lineWidth: 1))
            }
        }
        .scrolled(by: autoscroll)
        // The keyboard's half steps are the stepper's: nothing moves where it does not show.
        .onChange(of: shortcuts?.keyMoves) { _, _ in
            guard movable != nil, let shortcuts, let pageID, shortcuts.topPage == pageID else { return }
            pick(chart: selected, semitones: semitones + shortcuts.keyMove)
        }
    }
}

/// A ChordPro chart: every chord sits over the word it falls on, and a long line wraps between
/// words with its chords still over them.
struct ChordProView: View {
    let content: String
    let semitones: Int
    /// The key it is heard in, which names every moved chord (ADR-0101).
    let sounding: String?
    var showChords = true
    /// The person's «A−»/«A+» step.
    var scale: Double = 1
    /// The way the last key change was heard.
    var rising = true

    var body: some View {
        SongColumns(lines: ChordPro.lines(content, chords: showChords), scale: scale) {
            ChartLines(lines: $0, semitones: semitones, sounding: sounding, scale: scale, rising: rising, partsBefore: $1)
        }
    }
}

/// A chart's lines one under another: a column of the page, or all of Atril. When the key changes only the chords move,
/// each with a short step in the direction of the change; the words stay where the eye left them.
struct ChartLines: View {
    let lines: [ChartLine]
    let semitones: Int
    let sounding: String?
    let scale: Double
    let rising: Bool
    /// The words' parts in an earlier column.
    var partsBefore = 0

    /// The brand's own face: a fixed-width one is only for charts that place their chords with spaces.
    private var chordFont: Font { .bsBody(16 * CGFloat(scale), .semibold) }

    var body: some View {
        let parts = SongPartIndex.all(lines, before: partsBefore)
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                Group {
                switch line {
                case .heading(let text):
                    LyricEyebrow(text: text, scale: scale, part: SongPartIndex.at(index, in: lines, before: partsBefore))
                        .stageLine(heading: true)
                        .padding(.top, index == 0 ? 0 : 14)
                case .blank:
                    Color.clear.frame(height: 6)
                case .text(let text):
                    Text(text)
                        .font(.bsBody(16 * CGFloat(scale)))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .stageLine()
                case .chords(let segments):
                    let units = Self.units(segments)
                    let wordless = units.allSatisfy { $0.words.trimmingCharacters(in: .whitespaces).isEmpty }
                    FlowLayout(lineSpacing: 4) {
                        ForEach(Array(units.enumerated()), id: \.offset) { _, unit in
                            VStack(alignment: .leading, spacing: 1) {
                                // A word with no chord keeps the row's height and takes no
                                // width of its own, or a short word («a», «y») would be pushed
                                // away from the next one.
                                if let chord = unit.chord {
                                    ChordName(
                                        name: Transpose.shownChord(Transpose.chord(chord, by: semitones, sounding: sounding)),
                                        rising: rising
                                    )
                                    .font(chordFont)
                                    .padding(.trailing, 6)
                                } else {
                                    Text(" ")
                                        .font(chordFont)
                                        .frame(width: 0)
                                }
                                if !wordless {
                                    // A plain space at a segment's edge would be trimmed away and
                                    // close the gap between two words.
                                    Text(unit.words.replacingOccurrences(of: " ", with: "\u{00A0}"))
                                        .font(.bsBody(16 * CGFloat(scale)))
                                        .foregroundStyle(BS.ink)
                                }
                            }
                            .fixedSize()
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(segments.map(\.lyric).joined())
                    .stageLine()
                }
                }
                .partLight(parts[index], gap: 6)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    struct Unit: Equatable {
        let chord: String?
        let words: String
    }

    /// A segment's words one by one, each keeping the spaces after it, so a line can wrap
    /// between words; the chord stays with the first.
    static func units(_ segments: [ChordSegment]) -> [Unit] {
        var out: [Unit] = []
        for segment in segments {
            var pieces: [String] = []
            var current = ""
            var inSpaces = false
            for ch in segment.lyric {
                if ch == " " {
                    inSpaces = true
                    current.append(ch)
                } else {
                    if inSpaces, !current.trimmingCharacters(in: .whitespaces).isEmpty {
                        pieces.append(current)
                        current = ""
                    }
                    inSpaces = false
                    current.append(ch)
                }
            }
            if !current.isEmpty || pieces.isEmpty { pieces.append(current) }
            for (i, piece) in pieces.enumerated() {
                out.append(Unit(chord: i == 0 ? segment.chord : nil, words: piece))
            }
        }
        return out
    }
}

/// One chord. A new name steps in from below when the key went up, from above when it went down; still on the first
/// drawing and under reduced motion.
private struct ChordName: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let name: String
    let rising: Bool

    private struct Pose {
        var lift: Double = 0
        var ink: Double = 1
    }

    var body: some View {
        if reduceMotion {
            words
        } else {
            words.keyframeAnimator(initialValue: Pose(), trigger: name) { chord, pose in
                chord
                    .offset(y: pose.lift)
                    .opacity(pose.ink)
            } keyframes: { _ in
                KeyframeTrack(\.lift) {
                    MoveKeyframe(rising ? 6.0 : -6.0)
                    CubicKeyframe(0.0, duration: Motion.base)
                }
                KeyframeTrack(\.ink) {
                    MoveKeyframe(0.0)
                    LinearKeyframe(1.0, duration: Motion.base)
                }
            }
        }
    }

    private var words: some View {
        Text(name).foregroundStyle(BS.chord)
    }
}

/// Lays its pieces left to right and starts a new row when the next does not fit.
struct FlowLayout: Layout {
    /// Space between two pieces on one row.
    var spacing: CGFloat = 0
    var lineSpacing: CGFloat = 4

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        arrange(width: proposal.width ?? .infinity, subviews: subviews).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let spots = arrange(width: bounds.width, subviews: subviews).spots
        for (subview, spot) in zip(subviews, spots) {
            subview.place(at: CGPoint(x: bounds.minX + spot.at.x, y: bounds.minY + spot.at.y), proposal: spot.proposal)
        }
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> (size: CGSize, spots: [(at: CGPoint, proposal: ProposedViewSize)]) {
        var spots: [(at: CGPoint, proposal: ProposedViewSize)] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        var widest: CGFloat = 0
        for subview in subviews {
            var proposal = ProposedViewSize.unspecified
            var size = subview.sizeThatFits(proposal)
            // A piece wider than the whole row (a pill at the biggest text) wraps inside it.
            if size.width > width {
                proposal = ProposedViewSize(width: width, height: nil)
                size = subview.sizeThatFits(proposal)
            }
            if x > 0, x + size.width > width {
                x = 0
                y += rowHeight + lineSpacing
                rowHeight = 0
            }
            spots.append((at: CGPoint(x: x, y: y), proposal: proposal))
            widest = max(widest, x + size.width)
            x += size.width + spacing
            rowHeight = max(rowHeight, size.height)
        }
        return (CGSize(width: widest, height: y + rowHeight), spots)
    }
}

// MARK: Links

private struct SongLinkRow: View {
    @Environment(\.openURL) private var openURL
    let link: SongLink

    var body: some View {
        Button {
            if let url = URL(string: link.url), url.scheme == "https" { openURL(url) }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 14))
                    .foregroundStyle(BS.inkMuted)
                    .frame(width: 36, height: 36)
                    .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BS.ink.opacity(0.07)))
                VStack(alignment: .leading, spacing: 1) {
                    Text(link.label)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                        .lineLimit(1)
                    if let host = URL(string: link.url)?.host {
                        Text(host.replacingOccurrences(of: "www.", with: ""))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 8)
                Image(systemName: "arrow.up.right")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityHint("Se abre fuera de Backstage")
    }

    private var symbol: String {
        switch link.kind {
        case "video": "play.rectangle"
        case "tutorial": "graduationcap"
        default: "headphones"
        }
    }
}
