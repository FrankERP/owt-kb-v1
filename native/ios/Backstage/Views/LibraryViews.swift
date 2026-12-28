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
                searchFocus: searchFocus
            )
        }
        .scrollDismissesKeyboard(.immediately)
        .background(BS.base.ignoresSafeArea())
        .refreshable {
            await model.loadCatalogue(force: true)
        }
    }

    /// A phone: one stack, the list at its root.
    private var stackView: some View {
        NavigationStack(path: $path) {
            list
                .tabTop(me: me, profile: profile)
                .navigationDestination(for: Route.self) { route in
                    RouteDestination(route: route, today: model.lastToday, zoom: zoom)
                }
        }
        // On the stack itself, so a page pushed onto it inherits both.
        .environment(\.openSong) { path.append(.song($0)) }
        .environment(\.songZoom, zoom)
    }

    /// An iPad: the list on the left, the chosen song on the right with its own stack (a song it links opens
    /// on top of it there). Each side has its own bar under the system's tabs, and the song's paint goes up past them.
    private var splitView: some View { twoSides.background(BS.base.ignoresSafeArea()) }

    private var twoSides: some View {
        NavigationSplitView(columnVisibility: $columns) {
            list
                .tabTop(me: me, profile: profile)
                .toolbar(removing: .sidebarToggle)
                .navigationSplitViewColumnWidth(min: 320, ideal: 380, max: 460)
        } detail: {
            NavigationStack(path: $detailPath) {
                Group {
                    if let chosen {
                        // Only the chosen song closes by clearing the choice; what it opens pops as usual.
                        SongView(seed: chosen)
                            .environment(\.closePage) { self.chosen = nil }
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
    /// What a service's page grew from when it was not its card (Inicio's poster).
    var serviceOrigin: String?

    // Each page keeps a page's width on a wide screen (`readableColumn`, a no-op on a phone), inside its zoom so the
    // transition still lands on the page itself. A service and a song centre their own words: their paint is as wide as
    // the screen.
    var body: some View {
        switch route {
        case .service(let service):
            ServiceDetailView(service: service, today: today)
                .zoomDestination(id: serviceOrigin ?? service.id, in: zoom)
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
                SongView(seed: seed).zoomDestination(id: origin, in: zoom)
            } else {
                SongView(seed: seed)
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
                            .font(.system(size: 19, weight: .bold))
                            .foregroundStyle(BS.onBrand)
                            .frame(width: 44, height: 44)
                            .brandFill(Circle())
                            .frame(width: 44, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(CardPressStyle())
                    .accessibilityLabel("Nueva canción")
                }
            }
            .padding(.top, 12)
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
        HStack(alignment: .center, spacing: 12) {
            SearchLine(query: $query, focusRequest: searchFocus)
            if let editFilters {
                LibraryFiltersPill(count: filters.count, action: editFilters)
            }
        }
        .padding(.top, 20)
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
                .padding(.top, 30)
                .padding(.bottom, 14)
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 12) {
                    ForEach(recent) { song in
                        let origin = "shelf-\(song.slug)"
                        Button { open(SongSeed(song, origin: origin)) } label: { ShelfTile(song: song) }
                            .buttonStyle(CardPressStyle())
                            .zoomSource(id: origin, in: zoom)
                    }
                }
                .scrollTargetLayout()
            }
            // A flick always leaves a sleeve whole at the margin.
            .scrollTargetBehavior(.viewAligned)
            .contentMargins(.horizontal, 20, for: .scrollContent)
            .padding(.horizontal, -20)
        }
        ForEach(Library.byLetter(songs)) { group in
            LetterTitle(letter: group.letter, count: group.songs.count)
                .padding(.top, 26)
                .padding(.bottom, 4)
            rows(group.songs)
        }
    }

    /// The songs that stay slide to their new place and the others are gone at once: whoever filters or searches does not
    /// lose the one they were looking at. Lazy, so only what is on screen moves.
    private func rows(_ songs: [LibrarySong]) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(songs) { song in
                row(song)
                    .transition(Motion.row)
            }
        }
        .animation(Motion.move, value: songs.map(\.id))
    }

    private func row(_ song: LibrarySong) -> some View {
        let origin = "row-\(song.slug)"
        return Button { open(SongSeed(song, origin: origin)) } label: { LibraryRow(song: song) }
            .buttonStyle(CardPressStyle())
            .zoomSource(id: origin, in: zoom)
    }
}

/// A letter of the catalogue, as large as it is worth to someone passing by fast.
private struct LetterTitle: View {
    let letter: String
    let count: Int

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(letter).foregroundStyle(BS.ink)
            Text("\(count)").monospacedDigit().foregroundStyle(BS.inkDim).font(.bsBody(16))
        }
        .font(.bsDisplay(40, relativeTo: .title))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// The search: the shape of the system's own field, with the app's face. 17 pt, so iOS never zooms. The Biblioteca's, and
/// «Editar equipo»'s picker.
struct SearchLine: View {
    @Binding var query: String
    let prompt: String
    /// Each bump puts the cursor here.
    let focusRequest: Int
    @FocusState private var focused: Bool

    init(query: Binding<String>, prompt: String = "Título, artista o tono", focusRequest: Int = 0) {
        _query = query
        self.prompt = prompt
        self.focusRequest = focusRequest
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .font(.system(size: 16, weight: .semibold))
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
                        .font(.system(size: 17))
                        .foregroundStyle(BS.inkDim)
                        .reach(14)
                }
                .buttonStyle(PressStyle())
                .accessibilityLabel("Borrar la búsqueda")
            }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 46)
        .background(Capsule().fill(BS.ink.opacity(0.08)))
        .overlay(Capsule().strokeBorder(BS.accent, lineWidth: 2).opacity(focused ? 1 : 0))
        .contentShape(Capsule())
        .onTapGesture { focused = true }
        .animation(Motion.fadeFast, value: focused)
        .onChange(of: focusRequest) { _, _ in focused = true }
    }
}

/// A song in the list: its cover, its title, who it is by, its tempo and its key in rose.
struct LibraryRow: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let song: LibrarySong

    var body: some View {
        HStack(spacing: 14) {
            CoverView(url: song.cover, size: 58)
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                if let byline = song.byline {
                    Text(byline)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            if let bpm = song.bpm {
                Text("\(bpm)")
                    .font(.bsBody(14))
                    .monospacedDigit()
                    .foregroundStyle(BS.inkDim)
            }
            if let key = song.key {
                KeyPill(key: key)
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([song.title, song.byline, song.key.map { "tono \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }
}

/// A key's letters in the display face. It has no ♭ nor ♯, and the system's stand wide apart and as tall as a letter: here
/// they are smaller and close to it, as in a score.
struct KeyName: View {
    let text: String
    @ScaledMetric private var size: CGFloat

    init(text: String, size: CGFloat) {
        self.text = text
        _size = ScaledMetric(wrappedValue: size, relativeTo: .title2)
    }

    var body: some View {
        text.reduce(Text("")) { name, letter in
            let sign = letter == "♭" || letter == "♯"
            return name + Text(String(letter))
                .font(sign ? .system(size: size * 0.66, weight: .medium) : .custom("AdventPro-SemiBold", fixedSize: size))
                .baselineOffset(sign ? size * 0.16 : 0)
        }
        .lineLimit(1)
    }
}

/// The musical key, the one thing rose means (ADR-0071): a letter large enough to read from a stand, with no pill around it.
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
                    .font(.system(size: 12, weight: .bold))
                    .accessibilityHidden(true)
            }
            KeyName(text: typed ? Transpose.typed(key) : Transpose.shown(key), size: large ? 32 : 26)
        }
        .foregroundStyle(BS.key)
        .frame(minWidth: large ? 44 : 30, alignment: large ? .center : .trailing)
    }
}

/// The key that sounds, first in the row under a song's name: a block of rose, with the song's own key beside it when it is
/// another («G  orig. A», the setlist row's own words).
struct HeadKeyPill: View {
    let key: String
    let songKey: String?

    private var original: String? {
        guard let songKey, !Transpose.same(songKey, key) else { return nil }
        return songKey
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            KeyName(text: Transpose.shown(key), size: 34)
            if let original {
                Text("orig. \(Transpose.shown(original))").font(.bsBody(14, .semibold))
            }
        }
        .foregroundStyle(BS.onPaint)
        .padding(.horizontal, 18)
        .frame(minWidth: 64, minHeight: 56)
        .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.paintKey))
        .fixedSize()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(original.map { "Tono \(Transpose.spoken(key)), original \(Transpose.spoken($0))" } ?? "Tono \(Transpose.spoken(key))")
    }
}

/// A recent song on the shelf: the record's sleeve with its key on a corner, then its name.
private struct ShelfTile: View {
    let song: LibrarySong
    private static let side: CGFloat = 164

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            CoverView(url: song.coverLarge ?? song.cover, size: Self.side)
                .overlay(alignment: .bottomLeading) {
                    if let key = song.key {
                        KeyName(text: Transpose.shown(key), size: 23)
                            .dynamicTypeSize(.large)
                            .foregroundStyle(BS.onPaint)
                            .padding(.horizontal, 10)
                            .frame(minWidth: 38, minHeight: 36)
                            .background(BS.paintKey)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)
                if let artist = song.artist {
                    Text(artist)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                }
            }
        }
        .frame(width: Self.side, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([song.title, song.artist, song.key.map { "tono \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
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
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if autoscroll.mode != .off {
                AutoscrollBar(autoscroll: autoscroll)
                    .padding(.bottom, 8)
                    .liftsToast()
                    .transition(.opacity)
            }
        }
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
                    .pageWide(AdaptiveLayout.wide)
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
                            stage: stage,
                            autoscroll: autoscroll,
                            named: named
                        ) { picked in
                            keys?.remember(picked, slug: seed.slug, playKey: seed.playKey)
                        }
                        .songSection(0, of: places)
                    } else if let lyrics = detail.lyrics {
                        LyricSection(lyrics: lyrics, bpm: detail.song.bpm, stage: stage, autoscroll: autoscroll, named: named)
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
            .pageWide(AdaptiveLayout.wide)
        }
        .songScroll(places)
    }

    private var compact: Bool { sizeClass != .regular }

    /// Where «Atril» opens: this song in its set, or alone.
    private var stage: SetPlace { seed.place ?? SetPlace(run: SetRun(alone: seed), index: 0) }

    private var hero: some View {
        let song = detail?.song
        // The key that sounds from the chart below: it moves with the chart's own − and +.
        let heard = detail.map {
            ChartOpening.head($0, playKey: seed.playKey, picked: keys?.choice(slug: seed.slug, playKey: seed.playKey))
        } ?? (key: seed.playKey ?? seed.key, original: seed.key)
        let bpm = song?.bpm ?? seed.bpm
        let timeSig = song?.timeSig ?? seed.timeSig
        return VStack(alignment: .leading, spacing: 0) {
            SongPoster(
                title: song?.title ?? seed.title, byline: song?.byline ?? seed.byline,
                cover: seed.coverLarge ?? seed.cover, paintedFrom: seed.cover, compact: compact
            )
            // What a player asks before the first note: in what key, how fast, and how it sounds.
            HStack(alignment: .top, spacing: 8) {
                // They wrap instead of squeezing one another.
                FlowLayout(spacing: 8, lineSpacing: 8) {
                    if let key = heard.key {
                        HeadKeyPill(key: key, songKey: heard.original)
                    }
                    if let bpm {
                        TempoPill(bpm: bpm, timeSig: timeSig)
                    } else if let timeSig {
                        FactPill(value: timeSig, unit: "compás")
                    }
                }
                // On a phone play keeps the trailing edge, wherever the blocks wrap; on a wide page it closes their row.
                .frame(maxWidth: compact ? .infinity : nil, alignment: .leading)
                if let detail {
                    SongPlayButton(detail: detail, playKey: seed.playKey, size: 56)
                        .fixedSize()
                        .layoutPriority(1)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .pageWide(AdaptiveLayout.wide)
        }
    }
}

/// The top of a song's page: its cover on its cover's own colour, up to the edge of the screen, with the title beside it. The
/// words of the song come first (ADR-0102), so it takes as little height as a cover worth looking at needs.
private struct SongPoster: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let title: String
    let byline: String?
    let cover: String?
    /// The small tile, which every list already has: the page opens painted.
    let paintedFrom: String?
    let compact: Bool
    @State private var paint: CoverPaint?

    init(title: String, byline: String?, cover: String?, paintedFrom: String?, compact: Bool) {
        self.title = title
        self.byline = byline
        self.cover = cover
        self.paintedFrom = paintedFrom
        self.compact = compact
        _paint = State(initialValue: CoverPaint.kept(paintedFrom))
    }

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 14)) : AnyLayout(HStackLayout(alignment: .center, spacing: compact ? 16 : 24))
        layout {
            CoverView(url: cover, size: compact ? 116 : 148, melts: paint?.flat ?? false)
            VStack(alignment: .leading, spacing: 5) {
                Text(title)
                    .font(.bsDisplay(compact ? 34 : 44, relativeTo: .largeTitle))
                    .tightLines()
                    .minimumScaleFactor(0.7)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if let byline {
                    Text(byline).font(.bsBody(17, .semibold))
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .foregroundStyle(paint?.ink ?? BS.ink)
        .padding(.horizontal, 20)
        .padding(.top, 6)
        .padding(.bottom, 18)
        .pageWide(AdaptiveLayout.wide)
        .modifier(Painted(paint: paint))
        .animation(Motion.fade, value: paint)
        .task(id: paintedFrom) {
            let read = await CoverPaint.read(paintedFrom)
            if !Task.isCancelled { paint = read }
        }
    }

    /// A song with no cover, or whose cover never came, opens on the card's own colour.
    private struct Painted: ViewModifier {
        @Environment(\.colorScheme) private var scheme
        let paint: CoverPaint?

        func body(content: Content) -> some View {
            content.poster(scheme: paint?.scheme ?? scheme, width: AdaptiveLayout.wide) { paint?.color ?? BS.raised }
        }
    }
}

/// A fact of the song as a block: its number in the display face and what it counts.
struct FactPill: View {
    let value: String
    let unit: String
    var symbol: String?
    /// Something it started is running (the tempo's click).
    var on = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
            Text(value).font(.bsDisplay(30, relativeTo: .title)).monospacedDigit()
            Text(unit).font(.bsBody(14, .semibold)).foregroundStyle(on ? BS.accent : BS.inkMuted)
            if let symbol {
                Image(systemName: symbol).font(.system(size: 15, weight: .semibold)).foregroundStyle(BS.accent)
            }
        }
        .foregroundStyle(on ? BS.accent : BS.ink)
        .lineLimit(1)
        .padding(.horizontal, 16)
        .frame(minHeight: 56)
        .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.ink.opacity(0.08)))
        .overlay(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).strokeBorder(BS.accent, lineWidth: 2).opacity(on ? 1 : 0))
    }
}

/// A section's title on the song page: its glyph and its name.
struct SongSectionTitle: View {
    let text: String
    let symbol: String

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(BS.ink)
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
    /// Where «Atril» opens.
    let stage: SetPlace
    let autoscroll: Autoscroll?
    /// The page's menu already says «Letra».
    let named: Bool
    @AppStorage(SongTextSize.storageKey) private var textScale = 1.0

    init(lyrics: String, bpm: Int?, stage: SetPlace, autoscroll: Autoscroll?, named: Bool = false) {
        self.lyrics = lyrics
        self.bpm = bpm
        self.stage = stage
        self.autoscroll = autoscroll
        self.named = named
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            SongReadingHeader(title: "Letra", symbol: "text.alignleft", named: named) {
                EmptyView()
            } tools: {
                StageButton(place: stage) { autoscroll?.stop() }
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
        VStack(alignment: .leading, spacing: 5) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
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
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// «Coro»: a solid tag of the page's own ink, found from the corner of the eye while the hands are busy. It has no colour
/// of its own: chords and the key already have theirs.
private struct LyricEyebrow: View {
    let text: String
    var scale: Double = 1
    /// Which of the words' parts it opens, where the page's menu jumps to.
    var part: Int?

    var body: some View {
        Text(text)
            .font(.bsBody(14 * CGFloat(scale), .extrabold))
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .modifier(SongPartHeading(part: part))
            .padding(.bottom, 3)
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
    @AppStorage(SongTextSize.storageKey) private var textScale = 1.0
    @ScaledMetric(relativeTo: .body) private var plainSize: CGFloat = 14
    @Environment(AppShortcuts.self) private var shortcuts: AppShortcuts?
    @Environment(\.pageID) private var pageID

    init(
        charts: [SongChart],
        songKey: String?,
        playKey: String? = nil,
        remembered: ChartChoice? = nil,
        bpm: Int? = nil,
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
                if let movable {
                    KeyStepper(
                        written: movable,
                        semitones: semitones,
                        playKey: playKey,
                        step: { pick(chart: selected, semitones: semitones + $0) },
                        reset: { pick(chart: selected, semitones: $0) }
                    )
                } else if hidden {
                    HiddenChords()
                }
            } tools: {
                if let stage { StageButton(place: stage) { autoscroll?.stop() } }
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
            if chart.chordPro {
                ChordProView(
                    content: chart.content,
                    semitones: semitones,
                    sounding: written.map { Transpose.key($0, by: semitones) },
                    showChords: showChords,
                    scale: scale,
                    rising: rising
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
                .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.ink.opacity(0.08)))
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
        VStack(alignment: .leading, spacing: 6) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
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
                    .font(.system(size: 19))
                    .foregroundStyle(BS.accent)
                    .frame(width: 30, height: 40)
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
