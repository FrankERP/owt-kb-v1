import AuthenticationServices
import Foundation
import Observation
import SwiftUI

/// The app's one piece of state: who is signed in, and what the screen should say.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable {
        case starting
        case signedOut(notice: String?)
        case signingIn
        case signedIn(Me)
        /// Could not reach the server at launch while holding a session: offer a retry, keep it.
        case offline
    }

    /// The «Próximos servicios» list on the home screen.
    enum Services: Equatable {
        case loading
        case loaded(today: String, services: [AppService])
        /// `403`: the person is not in Alabanza (a Jóvenes or Kids member): no list, no error.
        case notInWorship
        /// The first load failed; a later failure keeps the last list and shows the banner.
        case failed(String)

        /// The services read, empty while there are none to look at.
        var list: [AppService] {
            guard case .loaded(_, let services) = self else { return [] }
            return services
        }
    }

    /// The Biblioteca's catalogue.
    enum Catalogue: Equatable {
        case idle
        case loading
        case loaded([LibrarySong])
        case notInWorship
        case failed(String)
    }

    /// One song's page.
    enum SongLoad: Equatable {
        case loaded(SongDetail)
        case missing
        case failed(String)
    }

    /// The admin's «Propuestas» (A-W1).
    enum AdminProposals: Equatable {
        case idle
        case loading
        case loaded([AdminProposal])
        /// `403`: not an admin (any more).
        case forbidden
        /// The first load failed; a later failure keeps the last list.
        case failed(String)
    }

    private(set) var phase: Phase = .starting
    /// The server's words when it refused this build as too old (426 `upgrade_required`, Fable review 2026-12-23).
    /// While set, the root shows «Actualiza Backstage» over everything. Never cleared in this run: the fix is a new
    /// build, which is a new process. The session and everything kept stay untouched, so the update opens signed in.
    private(set) var upgradeRequired: String?
    private(set) var adminProposals: AdminProposals = .idle
    /// Bumped by every list read: only the newest read's answer lands, so a slow read started
    /// before a decision can never replace the list read after it.
    private var adminProposalsRead = 0
    /// The number of the read that produced the current `.loaded` list. An open proposal applies a
    /// list only when this is newer than the one it applied last: a read that failed, or was
    /// superseded, leaves the old list in place and must not land on the detail again (spec D4).
    private(set) var adminProposalsLanded = 0
    /// When that list was read.
    private(set) var adminProposalsReadAt: Date?
    private(set) var catalogue: Catalogue = .idle
    /// Songs already opened in this run: a song reopens at once, and offline.
    private var openedSongs: [String: SongDetail] = [:]
    /// The song editor's catalogue (N-S1): tags, authors and the songs with no lyric. Read for
    /// managers only, by the editor and the Biblioteca's «Sin letra».
    private(set) var songCatalog: SongCatalogRead?
    private(set) var services: Services = .loading
    /// When the list last loaded, so coming back to the app refreshes a list left from another day.
    private(set) var servicesLoadedAt: Date?
    private var catalogueLoadedAt: Date?
    /// The last `today` the server sent, so a service page left open keeps its countdown while
    /// the list reloads or fails.
    private(set) var lastToday = ""
    /// A passing problem shown over the signed-in screen («Backstage no responde»…). No connection is
    /// `connection`, not this.
    var banner: String?

    /// Whether the last read reached the server (Frank 2026-12-13). Offline, the screens show what was last read
    /// (this run's, or the phone's copy from an earlier launch) and the tabs carry the «Sin conexión» strip.
    enum Connection: Equatable {
        case online
        /// `shownSince`: when the services on screen were read; nil when none are.
        case offline(shownSince: Date?)
    }

    private(set) var connection: Connection = .online
    /// When the services on screen were read: this run's read, or the phone's copy at launch.
    private var servicesShownSince: Date?
    /// The phone's copy of the last `me` and services, for a launch with no signal.
    private let launchCache: LaunchCaching
    /// The phone's copy of the next services' songs; nil keeps none (a test that does not ask for one).
    private let songCache: SongCaching?
    /// What the Home Screen's widget draws; nothing in a test.
    private let nextService: NextServiceShare
    /// The songs being read ahead, one at a time (`keepSongs`).
    @ObservationIgnored private(set) var songKeeping: Task<Void, Never>?
    /// Bumped by every round and every sign-out: an older round stops after the song it is on.
    @ObservationIgnored private var songKeepingRound = 0
    private let connectivity: ConnectivityWatching
    private var watchingConnectivity = false
    /// An automatic read (a path came back, the app came forward, the strip's «Reintentar»): one at a time.
    private(set) var reconnecting = false
    /// Bumped by every sign-out: a read that started before it lands for nobody, so it neither shows nor is kept
    /// on the phone as the next person's.
    private var sessionGeneration = 0

    let config: AppConfig
    /// «Mi disponibilidad» (M-D1): one store for Inicio's row, the profile's and the screen.
    let myAvailability: MyAvailabilityStore
    /// Bumped by the profile's «Mi disponibilidad» row: its tab (`MainDestinations.availabilityTab`) is selected and
    /// the screen pushed on it.
    private(set) var myAvailabilityRequests = 0
    /// A request not taken yet: the owning tab may not exist until it is first shown (the Calendario is not the
    /// first tab), so it takes the request on its first appearance too (`consumeMyAvailabilityRequest`).
    private(set) var myAvailabilityPending = false
    /// The one audio player, app-wide: a mix outlives the page that started it.
    let player: MixPlayer
    /// The chart and key picked on each song, while the app stays open.
    let songKeys: SongKeyMemory
    /// This install's notification registration (N-P1); the app delegate hands it its live calls.
    let push: PushRegistrar
    /// «Tu perfil» (N-PF1): the sheet's settings, and the theme and text size the root applies.
    let profile: ProfileStore
    /// «Avisos» (N-N1 D8): the bell's list and the unread per ministry.
    let notices: NoticesStore
    /// A tapped notice not opened yet: held until the phase is signed in and the services settled
    /// (a tap that cold-starts the app, or arrives offline). The latest tap wins (N-P1 D7 «Tap»).
    private(set) var pendingPushRoute: PushRoute?
    /// The resolved tap the tabs open; taken once by `consumePushTarget()`.
    private(set) var pushTarget: PushTarget?
    /// Bumped with each resolved tap: the tabs watch it.
    private(set) var pushTargetTick = 0
    /// The last resolved tap opens on the Admin tab (kept after the target is taken).
    private(set) var pushOpensAdmin = false
    /// The ministry the held tap belongs to: every push today is Alabanza's; an aviso says its own (N-N1 D8). nil: an
    /// aviso of a ministry this build does not know, which opens in the ministry showing.
    private var pendingPushMinistry: AppMinistry? = .worship
    /// The held tap's push category, when it came with one.
    private var pendingPushKind: String?
    /// The held tap's title: an aviso's, or a push's own.
    private var pendingPushTitle: String?
    /// The part of the service just opened that the notice is about, until its screen takes it (`takeArrival`).
    @ObservationIgnored private var arrival: (part: ArrivalPart, serviceId: String, at: Date)?
    /// The ministry of the last resolved tap, which the tabs bring forward when the person has it.
    private(set) var pushMinistry: AppMinistry? = .worship
    private let authority: SessionAuthority
    /// «Eliminar mi cuenta»'s «delete sent» mark (AD1 D5 step 4), the same store the authority sets; read here to
    /// pick the signed-out line.
    private let deleteMark: DeleteMarkStoring
    /// `fileprivate`: `ProfileCalls.live`, below, calls the profile doors through it.
    fileprivate let api: APIClient
    /// A «Volver a entrar» on its way (N-PF1 D3): one at a time.
    private var reauthenticating = false
    /// What activity this launch has sent (MA1 D4), in memory only; a new person starts with none.
    private var activityThrottle = MemberActivityThrottle()

    init(
        config: AppConfig,
        store: TokenStoring,
        transport: HTTPTransport,
        launchCache: LaunchCaching = MemoryLaunchCache(),
        songCache: SongCaching? = nil,
        connectivity: ConnectivityWatching = SilentConnectivity(),
        deleteMark: DeleteMarkStoring = MemoryDeleteMark(),
        backgroundGrace: BackgroundGrace = .inert,
        nextService: NextServiceShare = .none,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.config = config
        self.launchCache = launchCache
        self.songCache = songCache
        self.nextService = nextService
        self.connectivity = connectivity
        self.deleteMark = deleteMark
        authority = SessionAuthority(
            config: config, store: store, transport: transport, now: now, deleteMark: deleteMark, backgroundGrace: backgroundGrace
        )
        let upgradeGate = UpgradeGate()
        api = APIClient(config: config, authority: authority, transport: transport, upgradeGate: upgradeGate)
        myAvailability = MyAvailabilityStore()
        player = MixPlayer()
        songKeys = SongKeyMemory()
        push = PushRegistrar()
        profile = ProfileStore()
        notices = NoticesStore()
        player.resolve = { [weak self] slug, key in
            await self?.mixSource(slug: slug, key: key) ?? .failed("")
        }
        myAvailability.calls = .live(self)
        profile.calls = .live(self)
        notices.calls = .live(self)
        // Any call, from any screen, that meets a 426 brings up «Actualiza Backstage» (Fable review 2026-12-23).
        upgradeGate.onRequired { [weak self] words in
            Task { @MainActor [weak self] in self?.requireUpgrade(words) }
        }
    }

    static func live() -> AppModel {
        // Muestra only, never merged: an invented person against the invented server, with the same copies on disk.
        if ProcessInfo.processInfo.environment["MUESTRA"] == "1" {
            Fluidez.shared.start()
            return AppModel(
                config: AppConfig(origin: AppConfig.localOrigin),
                store: MemoryTokenStore(TokenSet(accessToken: "muestra", refreshToken: "muestra", accessExpiresAt: .distantFuture)),
                transport: URLSessionTransport(), launchCache: FileLaunchCache(), songCache: FileSongCache(), connectivity: NetworkConnectivity(), nextService: .live
            )
        }
        return AppModel(
            config: .current,
            store: KeychainTokenStore(),
            transport: URLSessionTransport(),
            launchCache: FileLaunchCache(),
            songCache: FileSongCache(),
            connectivity: NetworkConnectivity(),
            deleteMark: KeychainDeleteMark(),
            backgroundGrace: .live,
            nextService: .live
        )
    }

    /// The server refused this build (Fable review 2026-12-23). Nothing else changes: no sign-out, no cleared copy.
    func requireUpgrade(_ words: String) {
        guard upgradeRequired == nil else { return }
        upgradeRequired = words
    }

    // MARK: Launch

    func start() async {
        let hasSession: Bool
        do {
            hasSession = try await authority.restore()
        } catch {
            // The Keychain could not answer (e.g. the phone was not unlocked yet): not signed out.
            phase = .offline
            banner = "No se pudo abrir tu sesión todavía. Intenta de nuevo."
            return
        }
        guard hasSession else {
            // A session that ended with the «delete sent» mark set, before its line could be shown (AD1 D5).
            enterSignedOut(notice: deleteMark.isSet() ? AccountDeletionCopy.signedOut : nil)
            return
        }
        // Open at once with what the phone kept (Frank 2026-12-13): the launch never waits on the network when
        // there is something to show. The reads below replace it, or leave it with «Sin conexión».
        if let kept = launchCache.load() {
            showKept(kept)
        }
        await reload()
    }

    /// The phone's copy on screen, before any read.
    private func showKept(_ kept: LaunchSnapshot, now: Date = Date()) {
        phase = .signedIn(kept.me)
        if let shown = kept.shownServices(today: JovenesController.cdmxDay(now)) {
            services = .loaded(today: shown.today, services: shown.services)
            lastToday = shown.today
            servicesShownSince = kept.servicesSavedAt
        } else if kept.notInWorship {
            services = .notInWorship
        }
    }

    /// Reads again when a path comes back, and says «Sin conexión» at once when there is none. Started once.
    private func watchConnectivity() {
        guard !watchingConnectivity else { return }
        watchingConnectivity = true
        let updates = connectivity.updates()
        Task { [weak self] in
            for await connected in updates {
                guard let self else { return }
                // Not awaited: a «no path» right after must not wait behind a read that may take a minute.
                Task { await self.connectivityChanged(connected) }
            }
        }
    }

    func connectivityChanged(_ connected: Bool) async {
        if connected {
            switch (phase, connection) {
            case (.offline, _), (.signedIn, .offline): await reconnect()
            default: break
            }
        } else if case .signedIn = phase {
            connection = .offline(shownSince: servicesShownSince)
        }
    }

    /// An automatic read (a path came back, the app came forward while offline): one at a time.
    func reconnect() async {
        guard !reconnecting else { return }
        reconnecting = true
        defer { reconnecting = false }
        await reload()
    }

    /// A read failed for want of a connection while something is on screen: the strip, never the banner.
    private func wentOffline() {
        connection = .offline(shownSince: servicesShownSince)
    }

    /// `freshSignIn`: the reload right after a code exchange, which always sends this phone's
    /// token (the server's claim is what binds the phone to whoever signed in, N-P1 D3.1).
    func reload(freshSignIn: Bool = false) async {
        // From the first read with a session (a launch, or right after signing in).
        watchConnectivity()
        let generation = sessionGeneration
        do {
            let (me, bytes) = try await api.meForLaunch()
            guard generation == sessionGeneration else { return }
            launchCache.saveMe(bytes, memberId: me.id)
            banner = nil
            connection = .online
            phase = .signedIn(me)
            // The launch's first foreground: `scenePhase` reports no change for the phase it starts in (MA1 D4).
            recordActiveDay()
            Task { await push.sessionStarted(memberId: me.id, freshSignIn: freshSignIn) }
            // The bell and the switch's dot (N-N1 D6): on launch, after signing in, and on every reload (pull to refresh).
            Task { await notices.refreshCount() }
            // The theme chosen on the web reaches the phone at launch (N-PF1 D7), once a session.
            switch profile.phase {
            case .idle, .failed: Task { await profile.load() }
            case .loading, .ready: break
            }
        } catch {
            guard generation == sessionGeneration else { return }
            show(error)
            return
        }
        await loadServices()
        await loadAdminProposals()
    }

    /// Loads the upcoming services. A session that ended goes to the sign-in screen as anywhere
    /// else; a passing failure keeps the list already on screen and says so in the banner.
    func loadServices() async {
        let generation = sessionGeneration
        let readFor = signedInMemberId
        do {
            let (answer, bytes) = try await api.servicesForLaunch()
            guard generation == sessionGeneration else { return }
            let now = Date()
            services = .loaded(today: answer.today, services: answer.services)
            lastToday = answer.today
            servicesLoadedAt = now
            servicesShownSince = now
            connection = .online
            if let readFor, readFor == signedInMemberId {
                launchCache.saveServices(bytes, memberId: readFor, at: now)
                keepSongs(of: answer.services, memberId: readFor)
                nextService.show(NextServicePlan.make(answer.services, now: now))
            }
        } catch APIError.forbidden {
            guard generation == sessionGeneration else { return }
            services = .notInWorship
            connection = .online
            if let readFor, readFor == signedInMemberId { launchCache.saveNotInWorship(memberId: readFor, at: Date()) }
            // Someone who left Alabanza keeps none of its songs.
            songCache?.clear()
            nextService.show(NextServicePlan.make([], now: Date()))
        } catch {
            guard generation == sessionGeneration else { return }
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network:
                if case .loaded = services {
                    wentOffline()
                } else {
                    services = .failed(Self.message(for: cause))
                    if case .signedIn = phase { wentOffline() }
                }
            case .unavailable, .server:
                connection = .online
                if case .loaded = services {
                    banner = Self.message(for: cause)
                } else {
                    services = .failed(Self.message(for: cause))
                }
            }
        }
        resolvePendingPushRoute()
    }

    // MARK: Notificaciones (N-P1)

    /// A tapped notice. Signed out (or signing in), it is dropped: after a session end the phone
    /// shows no notices, so such a tap can only be stale. Otherwise it is held and the services
    /// read again, so a service published since the list loaded can open.
    /// `ministry`: the aviso's, for a row tapped in «Avisos» (N-N1 D8); a tapped push is Alabanza's.
    /// `kind` and `title`: its push category and its words, which say what part of the screen changed (`ArrivalPart`).
    func pushTapped(path: String?, ministry: AppMinistry? = .worship, kind: String? = nil, title: String? = nil) {
        switch phase {
        case .signedOut, .signingIn:
            return
        case .starting, .offline:
            pendingPushRoute = PushRoute.from(path)
            pendingPushMinistry = ministry
            pendingPushKind = kind
            pendingPushTitle = title
        case .signedIn:
            let route = PushRoute.from(path)
            pendingPushRoute = route
            pendingPushMinistry = ministry
            pendingPushKind = kind
            pendingPushTitle = title
            // Fable review 2026-12-23: a tap opened at once when the list already answers it (Inicio, Admin, a
            // Jóvenes meeting, a service already listed); the services are read again only for a service id the
            // list does not hold yet (one published since it loaded).
            if route.needsServicesRead(loaded: loadedServices) {
                Task { await loadServices() }
            } else {
                resolvePendingPushRoute()
                // The screen opens at once and goes to what changed, so the list behind it is read again: the one in
                // hand may be from before the change.
                if let part = arrival?.part, part != .review { Task { await loadServices() } }
            }
        }
    }

    /// The services list on screen, if one has loaded.
    private var loadedServices: [AppService]? {
        if case .loaded(_, let list) = services { return list }
        return nil
    }

    /// A push reached the phone (shown in the foreground, or tapped): the bell asks again (N-N1 D6).
    func pushArrived() {
        guard case .signedIn = phase else { return }
        notices.pushArrived()
    }

    /// Opens the held tap once the phase is signed in and the services have settled (loaded, failed
    /// or not in worship).
    func resolvePendingPushRoute() {
        guard let route = pendingPushRoute, case .signedIn(let me) = phase else { return }
        let list: [AppService]
        switch services {
        case .loading: return
        case .loaded(_, let loaded): list = loaded
        case .notInWorship, .failed: list = []
        }
        pendingPushRoute = nil
        let target = route.target(
            managesAdmin: me.reviewsProposals, services: list, hasJovenes: MainDestinations.of(me).contains(.jovenes)
        )
        // A Jóvenes meeting opens in Jóvenes whatever ministry the push named (an older payload names none).
        pushMinistry = target.isJovenes ? .jovenes : pendingPushMinistry
        pushTarget = target
        arrival = ArrivalPart.of(kind: pendingPushKind, title: pendingPushTitle, target: target).flatMap { part in
            target.serviceId.map { (part: part, serviceId: $0, at: Date()) }
        }
        pendingPushKind = nil
        pendingPushTitle = nil
        pushOpensAdmin = target.isAdmin
        pushTargetTick += 1
    }

    /// The tab that opens the target takes it, once.
    func consumePushTarget() -> PushTarget? {
        defer { pushTarget = nil }
        return pushTarget
    }

    /// The screen of the part that changed takes the arrival, once: coming back to it later marks nothing. `showing`: the
    /// parts it can go to now. A part that never came (a message deleted since) stops being waited for after a while.
    func takeArrival(among showing: [ArrivalPart], serviceId: String) -> ArrivalPart? {
        guard let arrival, showing.contains(arrival.part), arrival.serviceId == serviceId else { return nil }
        self.arrival = nil
        return Date().timeIntervalSince(arrival.at) < 60 ? arrival.part : nil
    }

    /// The tap opened nothing (an open proposal kept the screen): its part is not marked later.
    func forgetArrival() { arrival = nil }

    func registerPushDevice(token: String) async -> Bool {
        do {
            return try await api.registerPushDevice(token: token)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return false
        }
    }

    /// With the still-usable session, before «Cerrar sesión» revokes it; never signs out from here.
    func unregisterPushDevice(token: String) async {
        try? await api.unregisterPushDevice(token: token)
    }

    func pushTest() async -> PushTestOutcome {
        do {
            return try await api.pushTest()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    // MARK: Biblioteca

    /// Loads the catalogue once; `force` (pull to refresh, «Intentar de nuevo») reads it again.
    /// A failed refresh keeps the list on screen.
    func loadCatalogue(force: Bool = false) async {
        if case .loading = catalogue { return }
        // A list read a while ago is read again behind what is on screen, so a song added
        // today shows without a relaunch.
        let fresh = catalogueLoadedAt.map { Date().timeIntervalSince($0) < 600 } ?? false
        if case .loaded = catalogue, !force, fresh { return }
        let had = catalogue
        if case .loaded = had {} else { catalogue = .loading }
        // An answer that lands after the session ended is nobody's (Fable review 2026-12-23).
        let generation = sessionGeneration
        do {
            let songs = try await api.songs().songs
            guard generation == sessionGeneration else { return }
            catalogue = .loaded(songs)
            catalogueLoadedAt = Date()
        } catch APIError.forbidden {
            guard generation == sessionGeneration else { return }
            catalogue = .notInWorship
        } catch {
            guard generation == sessionGeneration else { return }
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                if case .loaded = had {
                    catalogue = had
                    banner = Self.message(for: cause)
                } else {
                    catalogue = .failed(Self.message(for: cause))
                }
            }
        }
    }

    /// The song already opened in this run, if any: its page draws without a wait.
    func openedSong(slug: String) -> SongDetail? { openedSongs[slug] }

    /// The song from this run or from the phone's copy, for a page that opens before (or without) a read.
    func keptSong(slug: String) -> SongDetail? {
        if let opened = openedSongs[slug] { return opened }
        guard let songCache, let memberId = signedInMemberId,
              let kept = songCache.load(slug: slug, memberId: memberId) else { return nil }
        songCache.markOpened(slug: slug, memberId: memberId, at: Date())
        openedSongs[slug] = kept
        return kept
    }

    /// The phone's copy of a song that may be asked for next, read away from the screen. Nobody opened it yet.
    func readAhead(slug: String) async {
        guard openedSongs[slug] == nil, let songCache, let memberId = signedInMemberId else { return }
        let generation = sessionGeneration
        let kept = await Task.detached(priority: .userInitiated) { songCache.load(slug: slug, memberId: memberId) }.value
        guard let kept, generation == sessionGeneration, openedSongs[slug] == nil else { return }
        openedSongs[slug] = kept
    }

    /// The person has it on screen: its copy is one of those the phone keeps. Written away from the screen.
    func songOpened(slug: String) {
        guard let songCache, let memberId = signedInMemberId else { return }
        Task.detached(priority: .utility) { songCache.markOpened(slug: slug, memberId: memberId, at: Date()) }
    }

    /// The song left the catalogue (or the person may no longer read it): no copy of it stays.
    private func forgetSong(slug: String) {
        openedSongs[slug] = nil
        if let memberId = signedInMemberId { songCache?.remove(slug: slug, memberId: memberId) }
    }

    /// Reads ahead the songs of the next services, so they open with no signal (`SongKeeping` says which). After the
    /// services are on screen and one at a time, so it never holds anything back.
    private func keepSongs(of list: [AppService], memberId: String) {
        guard let songCache else { return }
        let plan = SongKeeping.plan(list, kept: songCache.kept(memberId: memberId), now: Date())
        for slug in plan.remove { songCache.remove(slug: slug, memberId: memberId) }
        songKeepingRound += 1
        let round = songKeepingRound
        songKeeping = Task(priority: .utility) { [weak self] in
            for slug in plan.download {
                guard let self, round == self.songKeepingRound else { return }
                guard await self.keepSong(slug: slug, memberId: memberId) else { return }
            }
        }
    }

    /// One song of the round; false ends it. A lost connection or a server that does not answer leaves every copy as
    /// it is, and the next read of the services tries again.
    private func keepSong(slug: String, memberId: String) async -> Bool {
        let generation = sessionGeneration
        do {
            let (_, bytes) = try await api.song(slug: slug)
            guard generation == sessionGeneration else { return false }
            songCache?.save(bytes, slug: slug, memberId: memberId, at: Date(), opened: false)
            return true
        } catch {
            guard generation == sessionGeneration else { return false }
            switch error as? APIError {
            case .notFound?:
                forgetSong(slug: slug)
                return true
            case .decoding?:
                return true
            default:
                let cause = Self.sessionError(from: error)
                if cause == .signedOut || cause == .accountDisabled { show(cause) }
                return false
            }
        }
    }

    /// `opened` false: read ahead, nobody has it on screen yet.
    func loadSong(slug: String, opened: Bool = true) async -> SongLoad {
        // An answer that lands after the session ended is neither kept nor shown (Fable review 2026-12-23).
        let generation = sessionGeneration
        do {
            let (answer, bytes) = try await api.song(slug: slug)
            guard generation == sessionGeneration else { return .failed("") }
            if openedSongs[slug] != answer.song { openedSongs[slug] = answer.song }
            if let memberId = signedInMemberId {
                songCache?.save(bytes, slug: slug, memberId: memberId, at: Date(), opened: opened)
            }
            return .loaded(answer.song)
        } catch APIError.notFound {
            if generation == sessionGeneration { forgetSong(slug: slug) }
            return .missing
        } catch APIError.forbidden {
            // The server judged access: a copy never stands in for that answer.
            if generation == sessionGeneration { forgetSong(slug: slug) }
            return .failed("Las canciones son para el equipo de Alabanza.")
        } catch {
            guard generation == sessionGeneration else { return .failed("") }
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                if let kept = keptSong(slug: slug) { return .loaded(kept) }
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// Where a mix's audio lives, asked for every time one is played: the server answers only
    /// someone who is in Alabanza right now. Only Sanity's CDN over https is ever played.
    private func mixSource(slug: String, key: String) async -> MixPlayer.Source {
        do {
            let answer = try await api.mixAudio(slug: slug, key: key)
            guard let url = URL(string: answer.url), url.scheme == "https", url.host == "cdn.sanity.io" else {
                return .gone("Esta mezcla no está disponible.")
            }
            return .url(url)
        } catch APIError.notFound {
            return .gone("Esta mezcla ya no está disponible.")
        } catch APIError.forbidden {
            return .failed("Las mezclas de ensayo son para el equipo de Alabanza.")
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// «Ensayar el setlist»: read when the sheet opens. Nil when the session ended: the sign-in says so.
    func rehearsal(for service: AppService) async -> RehearsalLoad? {
        do {
            return .loaded(try await api.rehearsal(serviceId: service.id, date: service.date))
        } catch APIError.notFound {
            return .failed(RehearsalCopy.gone)
        } catch APIError.forbidden {
            return .failed("Las mezclas de ensayo son para el equipo de Alabanza.")
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return nil
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    // MARK: Proponer setlist (ADR-0091 W1)

    enum ProposalLoad: Equatable {
        case loaded(ProposalEditorResponse)
        /// `404` or `403`: the caller no longer leads this published service.
        case unavailable
        case failed(String)
    }

    /// The editor's read. A session that ended goes to sign-in, as anywhere else.
    func loadProposalEditor(roleId: String) async -> ProposalLoad {
        do {
            return .loaded(try await api.proposalEditor(roleId: roleId))
        } catch APIError.notFound {
            return .unavailable
        } catch APIError.forbidden {
            return .unavailable
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// «Tonos anteriores» for songs just added; an empty answer when it cannot be read (the
    /// picker then shows none, as the web shows none on a failed search).
    func previousKeys(songIds: [String]) async -> [String: [String]] {
        (try? await api.previousKeys(songIds: songIds)) ?? [:]
    }

    /// «Ver tonos» for a proposal's songs; an empty answer when it cannot be read (the rows then keep
    /// their plain previous keys, and the key's own menu works as always).
    func keyHistories(roleId: String, songIds: [String]) async -> [String: SongKeyHistory] {
        (try? await api.keyHistories(roleId: roleId, songIds: songIds)) ?? [:]
    }

    /// One save. A session that ended goes to sign-in (the in-memory draft is lost then, as when
    /// iOS ends the app mid-edit); every other answer goes back to the editor. After a save that
    /// landed, the list refreshes so its «Borrador»/«Enviada» chip follows.
    func saveProposal(_ body: ProposalSaveBody) async -> ProposalSaveOutcome {
        let outcome: ProposalSaveOutcome
        do {
            outcome = try await api.saveProposal(body)
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                break
            }
            return .failed
        }
        // The list's «Propuesta» state follows, without holding the editor's answer behind it.
        var refreshes = outcome == .forbidden
        if case .saved = outcome { refreshes = true }
        if refreshes { Task { await loadServices() } }
        return outcome
    }

    /// One message into a saved proposal's thread (W1b). A session that ended goes to sign-in, as
    /// a save's does; every other answer goes back to the composer.
    func postProposalMessage(proposalId: String, body: String) async -> ProposalMessageOutcome {
        do {
            return try await api.postProposalMessage(proposalId: proposalId, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                break
            }
            return .failed
        }
    }

    // MARK: Admin: revisar propuestas (A-W1)

    /// Reads the admin's proposals, for an admin only. Only the newest read's answer is kept.
    func loadAdminProposals() async {
        guard case .signedIn(let me) = phase, me.reviewsProposals else {
            adminProposals = .idle
            return
        }
        adminProposalsRead += 1
        let read = adminProposalsRead
        if case .idle = adminProposals { adminProposals = .loading }
        if case .failed = adminProposals { adminProposals = .loading }
        do {
            let answer = try await api.adminProposals()
            guard read == adminProposalsRead else { return }
            adminProposalsLanded = read
            adminProposalsReadAt = Date()
            adminProposals = .loaded(answer.proposals)
        } catch APIError.forbidden {
            guard read == adminProposalsRead else { return }
            adminProposals = .forbidden
        } catch {
            guard read == adminProposalsRead else { return }
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                if case .loaded = adminProposals {
                    banner = Self.message(for: cause)
                } else {
                    adminProposals = .failed(Self.message(for: cause))
                }
            }
        }
    }

    /// One month of «Anteriores», or why not.
    enum HistoryLoad: Equatable {
        case loaded([AdminProposal])
        case forbidden
        case failed(String)
    }

    /// One month of the «Aprobadas» history. A session that ended goes to sign-in.
    func loadApprovedHistory(month: String) async -> HistoryLoad {
        do {
            return .loaded(try await api.approvedHistory(month: month).proposals)
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// The next service's proposal that waits on this admin, for Inicio's card (2026-12-16). Nil for
    /// anyone else: the list is read for an admin only.
    func pendingProposal(forService id: String) -> AdminProposal? {
        guard case .loaded(let list) = adminProposals else { return nil }
        return AdminProposal.pendingReview(forService: id, in: list)
    }

    /// The «Pendientes» count on the tab.
    var pendingProposalCount: Int {
        guard case .loaded(let list) = adminProposals else { return 0 }
        return list.filter { $0.status == ProposalStatus.pending.rawValue }.count
    }

    /// One decision. A session that ended goes to sign-in; every other answer goes back to the
    /// detail. After one that landed, the list reads again.
    func decideProposal(proposalId: String, body: ProposalDecisionBody) async -> ProposalDecisionOutcome {
        let outcome: ProposalDecisionOutcome
        do {
            outcome = try await api.decideProposal(proposalId: proposalId, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                break
            }
            return .failed
        }
        return outcome
    }

    /// Whether the team already sees a service: every published one of the next three months is in the list. Nil when
    /// the list cannot say (not loaded, another ministry's admin, a day outside it, an older server's proposal).
    func isPublished(serviceId: String?, date: String) -> Bool? {
        guard let serviceId, case .loaded(let today, let list) = services else { return nil }
        if list.contains(where: { $0.id == serviceId }) { return true }
        guard let days = ServiceDay.daysBetween(today, date), (0...90).contains(days) else { return nil }
        return false
    }

    /// One admin message into a proposal's thread.
    func postAdminProposalMessage(proposalId: String, body: String) async -> ProposalMessageOutcome {
        do {
            return try await api.postAdminProposalMessage(proposalId: proposalId, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                break
            }
            return .failed
        }
    }

    // MARK: Admin: «Mensajes del servicio» (A-W2)

    enum ServiceMessagesLoad: Equatable {
        case loaded(ServiceMessages)
        /// `404`: the service is gone.
        case missing
        /// `403`: not an admin (any more).
        case forbidden
        case failed(String)
    }

    enum DraftServicesLoad: Equatable {
        case loaded([DraftService])
        /// `403`: not an admin (any more).
        case forbidden
        case failed(String)
    }

    /// The Admin tab's «Servicios sin publicar» (amendment A11). A session that ended goes to sign-in.
    func loadDraftServices() async -> DraftServicesLoad {
        do {
            return .loaded(try await api.draftServices().services)
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// «Roles del mes». A session that ended goes to sign-in.
    func loadMonthRoles(month: String) async -> MonthRolesLoad {
        do {
            return .loaded(try await api.monthRoles(month: month))
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// The sheet's read. A session that ended goes to sign-in, as anywhere else.
    func loadServiceMessages(roleId: String) async -> ServiceMessagesLoad {
        do {
            return .loaded(try await api.serviceMessages(roleId: roleId))
        } catch APIError.notFound {
            return .missing
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    func postServiceMessage(roleId: String, body: String) async -> ServiceWriteOutcome<ServiceThreadAnswer> {
        await serviceWrite { try await self.api.postServiceMessage(roleId: roleId, body: body) }
    }

    func editServiceMessage(roleId: String, key: String, body: String) async -> ServiceWriteOutcome<ServiceThreadAnswer> {
        await serviceWrite { try await self.api.editServiceMessage(roleId: roleId, key: key, body: body) }
    }

    func deleteServiceMessage(roleId: String, key: String) async -> ServiceWriteOutcome<ServiceThreadAnswer> {
        await serviceWrite { try await self.api.deleteServiceMessage(roleId: roleId, key: key) }
    }

    func setPastorMessage(roleId: String, body: PastorMessageBody) async -> ServiceWriteOutcome<PastorAnswer> {
        await serviceWrite { try await self.api.setPastorMessage(roleId: roleId, body: body) }
    }

    func saveTeamNotes(roleId: String, body: TeamNotesBody) async -> ServiceWriteOutcome<TeamNotesAnswer> {
        await serviceWrite { try await self.api.saveTeamNotes(roleId: roleId, body: body) }
    }

    /// A session that ended goes to sign-in; every other failure goes back to the sheet as `.failed`.
    private func serviceWrite<Answer: Decodable & Equatable & Sendable>(
        _ call: () async throws -> ServiceWriteOutcome<Answer>
    ) async -> ServiceWriteOutcome<Answer> {
        do {
            return try await call()
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                break
            }
            return .failed
        }
    }

    // MARK: Admin: «Publicar / despublicar» (A-W3)

    enum PublicationLoad: Equatable {
        case loaded(Publication)
        /// `404`: the service is gone.
        case missing
        /// `403`: not an admin (any more).
        case forbidden
        /// `503`, a lost answer or any other status: neither state (spec D2 step 6).
        case failed(String)
    }

    /// Bumped after a publish or unpublish landed: the Admin tab's «Servicios sin publicar» reads
    /// again when it changes (spec D7).
    private(set) var publicationChanges = 0
    /// The toast: a short line just over the tab bar («Publicado», «Ya no puedes planear Jóvenes.»), with its tone; it clears itself.
    var toast: AppToast?
    /// «Copiar la banda» pairs (ids + revisions) the server refused as `stuck` or `blocked` (N-SV1 A3): kept
    /// for the session so reopening the sheet does not offer them again until a read shows new revisions.
    var bandCopyRefused: Set<String> = []

    /// The publication read. A session that ended goes to sign-in, as anywhere else.
    func loadPublication(roleId: String) async -> PublicationLoad {
        do {
            return .loaded(try await api.publication(roleId: roleId))
        } catch APIError.notFound {
            return .missing
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    func publish(roleId: String, body: PublishBody) async -> PublicationWriteOutcome {
        await publicationWrite { try await self.api.publish(roleId: roleId, body: body) }
    }

    func unpublish(roleId: String, body: UnpublishBody) async -> PublicationWriteOutcome {
        await publicationWrite { try await self.api.unpublish(roleId: roleId, body: body) }
    }

    /// After a landed publish or unpublish: both lists read again, and the toast says so (D7) unless the sheet that
    /// asked is already saying it (`PublishedEndView`).
    func publicationLanded(_ write: PublicationWrite, toasts: Bool = true) async {
        if toasts { toast = .good(write == .unpublish ? "Despublicado" : "Publicado") }
        await publicationChanged()
    }

    /// A read found a service's publication other than the lists show (already a draft, or gone):
    /// both lists read again, with no toast.
    func publicationChanged() async {
        publicationChanges += 1
        await loadServices()
    }

    /// A session that ended goes to sign-in; anything else is «maybe», for one read to settle.
    private func publicationWrite(_ call: () async throws -> PublicationWriteOutcome) async -> PublicationWriteOutcome {
        do {
            return try await call()
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
            case .network, .unavailable, .server:
                break
            }
            return .unknown
        }
    }

    // MARK: Admin: «Editar equipo» (A-W4)

    /// One check. A session that ended goes to sign-in; anything else lost is `.failed` (a check
    /// writes nothing, so the screen only keeps its last board).
    func teamEditCheck(roleId: String, body: Data) async -> TeamCheckOutcome {
        do {
            return try await api.teamEditCheck(roleId: roleId, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One save. Anything lost is `.unknown`: only the same body again settles it (spec D8).
    func teamEditSave(roleId: String, body: Data) async -> TeamSaveOutcome {
        do {
            return try await api.teamEditSave(roleId: roleId, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// The sheet's check, at its target's door.
    func teamEditCheck(target: TeamEditTarget, body: Data) async -> TeamCheckOutcome {
        switch target {
        case .service(_, let roleId): return await teamEditCheck(roleId: roleId, body: body)
        case .proposal: return await proposalEditCheck(body: body)
        }
    }

    // MARK: Admin: «Editar la propuesta» (A-M2)

    /// One check of a proposal's service. Lost: `.failed` (a check stores nothing).
    func proposalEditCheck(body: Data) async -> TeamCheckOutcome {
        do {
            return try await api.proposalEditCheck(body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One save of the proposal sent for `handle`. A landed version replaces the plan's cards at
    /// once (only if `handle` is still the plan's, D6). Lost: `.unknown`, the same body again.
    func proposalEditSave(handle: String, body: Data) async -> MonthProposalSaveOutcome {
        let outcome: MonthProposalSaveOutcome
        do {
            outcome = try await api.proposalEditSave(body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            outcome = .unknown
        }
        if case .saved(let answer) = outcome, monthPlan?.proposalEdited(answer, sentFor: handle) == true {
            toast = .good(ProposalEditCopy.saved)
        }
        return outcome
    }

    /// The sheet said the version is over: the plan shows the line and «Generar de nuevo».
    func proposalEditEnded(_ line: String, handle: String) {
        monthPlan?.editEnded(line, handle: handle)
    }

    /// The sheet closed over a save whose answer never came: the plan keeps the body.
    func keepUnsettledProposalEdit(handle: String, service: String, body: Data) {
        monthPlan?.keepUnsettled(handle: handle, service: service, body: body)
    }

    /// «Confirmar cambio»: the unsettled body again.
    func confirmUnsettledProposalEdit() async {
        guard let sent = monthPlan?.beginConfirmEdit() else { return }
        let before = monthPlan?.edited
        let outcome: MonthProposalSaveOutcome
        do {
            outcome = try await api.proposalEditSave(body: sent.body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            outcome = .unknown
        }
        monthPlan?.confirmEditLanded(outcome, for: sent)
        if case .saved = outcome, let now = monthPlan?.edited, now != before { toast = .good(ProposalEditCopy.saved) }
    }

    /// After a save landed: the services read again (the team changed), with a toast.
    func teamSaved(noticesUnconfirmed: Bool) async {
        toast = noticesUnconfirmed ? .info(TeamEditCopy.savedNoticesUnconfirmed) : .good(TeamEditCopy.saved)
        await publicationChanged()
    }

    // MARK: Admin: «Editar mes» (A-M3)

    /// A session that ended goes to sign-in, as anywhere else; the caller's `lost` stands for the rest.
    private func monthCall<T>(_ lost: T, _ call: () async throws -> T) async -> T {
        do {
            return try await call()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return lost
        }
    }

    func monthEditCheck(body: Data) async -> MonthCheckOutcome {
        await monthCall(.failed) { try await self.api.monthEditCheck(body: body) }
    }

    func monthEditSave(body: Data) async -> MonthSaveOutcome {
        await monthCall(.unknown(statuses: [])) { try await self.api.monthEditSave(body: body) }
    }

    func monthCreate(body: Data) async -> MonthCreateOutcome {
        await monthCall(.unknown) { try await self.api.monthCreate(body: body) }
    }

    func monthSwap(body: Data) async -> MonthSwapOutcome {
        await monthCall(.unknown) { try await self.api.monthSwap(body: body) }
    }

    func monthDeletesCheck(body: Data) async -> MonthDeletesCheckOutcome {
        await monthCall(.failed) { try await self.api.monthDeletesCheck(body: body) }
    }

    func monthDelete(body: Data) async -> MonthDeleteOutcome {
        await monthCall(.repeatSame) { try await self.api.monthDelete(body: body) }
    }

    func monthFairness(month: String) async -> MonthFairnessOutcome {
        await monthCall(.failed) { try await self.api.monthFairness(month: month) }
    }

    func monthRegister(body: Data) async -> MonthRegisterOutcome {
        await monthCall(.unknown) { try await self.api.monthRegister(body: body) }
    }

    /// Today in Mexico City: the server's last `today`, else the phone's clock read there.
    var todayIso: String {
        if lastToday.count >= 10 { return String(lastToday.prefix(10)) }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }

    /// After a write to a month landed (a save, a create, a swap, a delete): the app's lists read
    /// again, with the toast the screen chose.
    func monthChanged(toast line: AppToast?) async {
        if let line { toast = line }
        await publicationChanged()
    }

    // MARK: Admin: «Reglas del planeador» (A-M4)

    func rulesRead() async -> RulesReadOutcome {
        await monthCall(.failed) { try await self.api.rulesRead() }
    }

    func rulesCheck(_ ops: [RuleOp]) async -> RulesCheckOutcome {
        await monthCall(.failed) { try await self.api.rulesCheck(body: RulesBody.check(ops)) }
    }

    func rulesSave(_ ops: [RuleOp], token: String) async -> RulesSaveOutcome {
        await monthCall(.unknown) { try await self.api.rulesSave(body: RulesBody.save(ops, token: token)) }
    }

    // MARK: Admin: «Disponibilidad» (A-M5)

    func availabilityRead() async -> AvailabilityReadOutcome {
        await monthCall(.failed) { try await self.api.availabilityRead() }
    }

    func availabilityApply(_ body: AvailabilityApplyBody) async -> AvailabilityWriteOutcome {
        await monthCall(.unknown) { try await self.api.availabilityApply(body: AvailabilityBody.encode(body)) }
    }

    func availabilityKeep(_ body: AvailabilityKeepBody) async -> AvailabilityWriteOutcome {
        await monthCall(.unknown) { try await self.api.availabilityKeep(body: AvailabilityBody.encode(body)) }
    }

    func availabilitySweep() async -> AvailabilitySweepOutcome {
        await monthCall(.failed(AvailabilityCopy.sweepFailed)) { try await self.api.availabilitySweep() }
    }

    // MARK: «Mi disponibilidad» (M-D1)

    /// The signed-in member's id: the store's owner check.
    var signedInId: String? {
        if case .signedIn(let me) = phase { return me.id }
        return nil
    }

    func myAvailabilityRead() async -> MyAvailabilityReadOutcome {
        await monthCall(.failed) { try await self.api.myAvailabilityRead() }
    }

    func myAvailabilitySave(_ body: MyAvailabilityBody) async -> MyAvailabilitySaveOutcome {
        await monthCall(.notSent) { try await self.api.myAvailabilitySave(body: body.encoded()) }
    }

    /// The profile's row: its tab, then the screen.
    func openMyAvailability() {
        myAvailabilityPending = true
        myAvailabilityRequests += 1
    }

    /// The owning tab takes the request once: true when there was one to take.
    func consumeMyAvailabilityRequest() -> Bool {
        guard myAvailabilityPending else { return false }
        myAvailabilityPending = false
        return true
    }

    // MARK: Admin: «Generar mes» (A-M1)

    /// The month plan in progress: kept here, not on the screen, so leaving and coming back shows
    /// a create on its way or one that may continue (spec D5).
    var monthPlan: MonthPlanState?

    /// The current CDMX month: the server's last `today`, else the phone's clock read in CDMX.
    var currentMonth: String {
        if lastToday.count >= 7 { return String(lastToday.prefix(7)) }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "America/Mexico_City")
        f.dateFormat = "yyyy-MM"
        return f.string(from: Date())
    }

    /// The plan, started on first use (or when the month it was made in has passed).
    func openMonthPlan() {
        let current = currentMonth
        if let plan = monthPlan, plan.form.current == current || plan.pending != nil || !plan.canEdit { return }
        monthPlan = MonthPlanState(current: current)
    }

    /// «Generar» (and «Intentar de nuevo»).
    func generateMonth() async {
        guard let started = monthPlan?.beginSolve() else { return }
        await solve(started)
    }

    /// «Generar de nuevo» after a create: the same form, a new solve.
    func regenerateMonth() async {
        guard let started = monthPlan?.regenerate() else { return }
        await solve(started)
    }

    private func solve(_ started: (ticket: Int, request: MonthPlanRequest)) async {
        let outcome: MonthSolveOutcome
        do {
            outcome = try await api.solveMonth(started.request)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            outcome = .failed
        }
        monthPlan?.solveLanded(outcome, ticket: started.ticket)
    }

    /// «Crear N borradores».
    func createMonthDrafts() async {
        guard let handle = monthPlan?.beginCreate() else { return }
        await apply(handle)
    }

    /// «Continuar»: the same proposal again.
    func continueMonthDrafts() async {
        guard let handle = monthPlan?.continueCreate() else { return }
        await apply(handle)
    }

    /// «Crear de todos modos» after the forced seats' names changed (A-M2 D5).
    func acceptMonthWaivers() async {
        guard let handle = monthPlan?.acceptWaivers() else { return }
        await apply(handle)
    }

    /// One call, then the automatic continue (at most three in a row, spec D5). The drafts lists
    /// are read again once a create settles.
    private func apply(_ first: String) async {
        var handle: String? = first
        while let next = handle {
            let outcome: MonthApplyOutcome
            do {
                // Every call of the version carries its waivers (A-M2 D5).
                outcome = try await api.applyMonth(proposal: next, waivers: monthPlan?.create?.waivers ?? [])
            } catch {
                let cause = Self.sessionError(from: error)
                if cause == .signedOut || cause == .accountDisabled { show(cause) }
                outcome = .unknown
            }
            handle = monthPlan?.createLanded(outcome)
        }
        if monthPlan?.create?.end == .done { toast = .good(MonthPlanCopy.done(monthPlan?.create?.createdCount ?? 0)) }
        await publicationChanged()
    }

    // MARK: Admin: «Editar setlist» (A-W5)

    enum SetlistLoad: Equatable {
        case loaded(SetlistEditorRead)
        /// `403`: not an admin (any more).
        case forbidden
        /// `404`: the service is gone.
        case missing
        case failed(String)
    }

    /// The editor's read. A session that ended goes to sign-in, as anywhere else.
    func loadSetlistEditor(roleId: String) async -> SetlistLoad {
        do {
            return .loaded(try await api.setlistEditor(roleId: roleId))
        } catch APIError.notFound {
            return .missing
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// One save. A session that ended goes to sign-in; anything else lost is `.unknown`: only a
    /// read settles it (spec D8).
    func saveSetlist(roleId: String, body: SetlistSaveBody) async -> SetlistSaveOutcome {
        do {
            return try await api.saveSetlist(roleId: roleId, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// After a save known stored: the services read again (the songs changed), with a toast.
    func setlistSaved() async {
        toast = .good(SetlistEditCopy.saved)
        await publicationChanged()
    }

    // MARK: Sign-in

    /// One sign-in: a fresh verifier and state, the server's page in an ephemeral browser session
    /// (the person signs in and taps «Entrar a la app»), then the code exchange.
    func signIn(using session: WebAuthenticationSession) async {
        guard phase != .signingIn else { return }
        phase = .signingIn
        let verifier = PKCE.makeVerifier()
        let state = PKCE.makeState()
        do {
            let callbackURL = try await session.authenticate(
                using: authorizeURL(challenge: PKCE.challenge(for: verifier), state: state),
                callback: callback,
                preferredBrowserSession: .ephemeral,
                additionalHeaderFields: [:]
            )
            switch AuthCallback.parse(callbackURL, expectedState: state, expectedIssuer: config.issuer) {
            case .code(let code):
                try await authority.exchange(code: code, verifier: verifier)
                // Signed in from here on: a failure loading the profile is «try again», never the
                // sign-in screen (a second sign-in would leave this grant behind).
                phase = .starting
                await reload(freshSignIn: true)
            case .denied:
                enterSignedOut(notice: nil)
            case .invalid:
                enterSignedOut(notice: "No se pudo terminar de entrar. Intenta de nuevo.")
            }
        } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
            enterSignedOut(notice: nil)
        } catch SessionError.signedOut {
            // The code was refused (it lives 60 s, and is good once).
            enterSignedOut(notice: "No se pudo terminar de entrar. Intenta de nuevo.")
        } catch {
            show(error)
        }
    }

    /// The app came back to the foreground: reload a list older than ten minutes, so «Hoy» and
    /// the setlist never stay from the day the app was last opened.
    func refreshIfStale() async {
        // The admin's proposals are read on every return: a lead may have saved meanwhile, and an
        // open detail must see it before a decision (A-W1 spec D4).
        if case .signedIn = phase { Task { await loadAdminProposals() } }
        if case .signedIn = phase { Task { await myAvailability.refreshIfStale() } }
        // «Días activos» on the iPhone (MA1 D4): once per CDMX day per launch.
        recordActiveDay()
        // The unread avisos on every return: a push may have arrived while the app was away (N-N1 D6).
        if case .signedIn = phase { Task { await notices.refreshCount() } }
        // Signed in or not: a pending token delete is retried, and a signed-in phone registers.
        Task { await push.becameActive() }
        // Offline (or the launch could not reach the server): every return to the app tries again.
        switch (phase, connection) {
        case (.offline, _), (.signedIn, .offline):
            await reconnect()
            return
        default: break
        }
        guard case .signedIn = phase,
              let loadedAt = servicesLoadedAt,
              Date().timeIntervalSince(loadedAt) > 600
        else { return }
        await reload()
    }

    /// «Intentar de nuevo» after a failed first load: show the spinner while it tries.
    func retryServices() async {
        services = .loading
        await loadServices()
    }

    /// «Cerrar sesión», and the end of «Eliminar mi cuenta» (`notice`: «Tu cuenta se eliminó.», AD1 D5). The line
    /// asked for here is the one shown: the forget below may meet a 401 that must not replace it.
    func signOut(notice: String? = nil) async {
        player.stop()
        // While the session still works: the server forgets this phone's token (N-P1 D7 step 1).
        // Steps 2–4 (APNs, Firebase, forget) run from `enterSignedOut`, after the revoke, so a slow
        // Firebase never holds the sign-out.
        await push.forgetOnServer()
        // With the «delete sent» mark set, a session the server ended during that forget is the deletion (AD1 D5).
        var endedAsDeleted = false
        if notice == nil, deleteMark.isSet() {
            let holdsSession = try? await authority.restore()
            endedAsDeleted = holdsSession == false
        }
        await authority.signOut()
        enterSignedOut(notice: notice ?? (endedAsDeleted ? AccountDeletionCopy.signedOut : nil))
    }

    // MARK: Helpers

    /// Everything of the person who was signed in, forgotten in ONE place (Fable review 2026-12-23): «Cerrar sesión»
    /// used to clear more than a session the server ended (pictures, the admin's proposals), and the lists drifted.
    /// Called only from `enterSignedOut`, which every way out of a session goes through.
    private func forgetPerson() {
        player.stop()
        // Signing out leaves nobody's face on the phone.
        ImageStore.shared.clear()
        banner = nil
        toast = nil
        services = .loading
        servicesLoadedAt = nil
        adminProposalsReadAt = nil
        catalogueLoadedAt = nil
        lastToday = ""
        adminProposals = .idle
        // A read still in flight at sign-out must not land for the next person.
        adminProposalsRead += 1
        catalogue = .idle
        openedSongs = [:]
        songKeys.clear()
        songCatalog = nil
        bandCopyRefused = []
        // The month plan is this admin's: the next person starts with none.
        monthPlan = nil
        // So are the days being marked: nothing pending, sent or locked reaches the next person (M-D1 D5).
        myAvailability.reset()
        myAvailabilityPending = false
    }

    /// Every way the phase becomes signed out: the person's things forgotten (`forgetPerson`), the push
    /// registration's session end (steps 2–4, idempotent; N-P1 D7) and no held tap for the next person.
    private func enterSignedOut(notice: String?) {
        sessionGeneration += 1
        forgetPerson()
        phase = .signedOut(notice: notice)
        // Whatever the «delete sent» mark was for has now been told, or no longer applies (AD1 D5).
        deleteMark.clear()
        // Nothing of this person's is kept for the next launch, nor shown as offline.
        launchCache.clear()
        songCache?.clear()
        nextService.show(nil)
        songKeepingRound += 1
        connection = .online
        servicesShownSince = nil
        // The next person starts from Dispositivo / Automático, with nothing of this one's (N-PF1 A10).
        profile.reset()
        // The avisos were this person's (N-N1 D8).
        notices.reset()
        pendingPushRoute = nil
        pendingPushMinistry = .worship
        pendingPushKind = nil
        pendingPushTitle = nil
        arrival = nil
        pushTarget = nil
        // The next person's activity is their own (MA1 D4, D8).
        activityThrottle = MemberActivityThrottle()
        Task { await push.signedOut() }
    }

    private var callback: ASWebAuthenticationSession.Callback {
        if let host = config.callbackHost {
            return .https(host: host, path: "/app/callback/ios")
        }
        return .customScheme(AppConfig.localScheme)
    }

    func authorizeURL(challenge: String, state: String) -> URL {
        var components = URLComponents(url: config.url(config.authorizePath), resolvingAgainstBaseURL: false)!
        components.queryItems = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: AppConfig.clientID),
            URLQueryItem(name: "redirect_uri", value: config.redirectURI),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
        ]
        return components.url!
    }

    private static func sessionError(from error: Error) -> SessionError {
        if let e = error as? SessionError { return e }
        if let api = error as? APIError {
            switch api {
            case .session(let e): return e
            case .forbidden: return .server(status: 403)
            case .notFound: return .server(status: 404)
            case .decoding: return .server(status: 0)
            // Read as a server answer everywhere a screen folds errors; the gate shows the update screen.
            case .upgradeRequired: return .server(status: UpgradeRequired.status)
            }
        }
        return .server(status: 0)
    }

    /// The line of a session the server ended (AD1 D5): with the «delete sent» mark set (`account_deleted` sets it
    /// too), any end is the deletion; and a call that lands after «Tu cuenta se eliminó.» is showing keeps it.
    private func sessionEndLine(otherwise usual: String?) -> String? {
        if deleteMark.isSet() || phase == .signedOut(notice: AccountDeletionCopy.signedOut) {
            return AccountDeletionCopy.signedOut
        }
        return usual
    }

    private static func message(for error: SessionError) -> String {
        error == .network
            ? "No hay conexión. Revisa tu internet e intenta de nuevo."
            : "Backstage no responde en este momento. Intenta de nuevo en un rato."
    }

    private var signedInMemberId: String? {
        if case .signedIn(let me) = phase { return me.id }
        return nil
    }

    /// A launch whose `me` read failed never reads the services: a list still loading (none kept) ends on its
    /// failure line, and a held notice tap opens on what is shown.
    private func failFirstServicesLoad(_ message: String) {
        if case .loading = services { services = .failed(message) }
        resolvePendingPushRoute()
    }

    private func show(_ error: Error) {
        // At once, not only through the gate's hop to the main actor, so the launch's own read shows it in the same
        // turn (Fable review 2026-12-23). What follows treats it as a server answer: nothing is cleared.
        if case .upgradeRequired(let words)? = error as? APIError { requireUpgrade(words) }
        let sessionError = Self.sessionError(from: error)
        switch sessionError {
        case .signedOut:
            enterSignedOut(notice: sessionEndLine(otherwise: nil))
        case .accountDisabled:
            enterSignedOut(notice: sessionEndLine(otherwise: "Tu acceso está desactivado. Habla con un administrador."))
        case .network, .unavailable, .server:
            let message = Self.message(for: sessionError)
            switch phase {
            case .signedIn where sessionError == .network:
                wentOffline()
                failFirstServicesLoad(message)
            case .signedIn:
                // The server answered: the connection is there, Backstage is not.
                connection = .online
                banner = message
                failFirstServicesLoad(message)
            case .signingIn:
                enterSignedOut(notice: message)
            default:
                phase = .offline
                banner = message
            }
        }
    }
}

// MARK: «Tu perfil» (N-PF1)

/// What «Volver a entrar» ended in (D3). Never a phase change: the sheet and its form stay.
enum ReauthOutcome: Equatable, Sendable {
    /// The same person signed in again: the session now holds the new grant.
    case renewed
    /// Someone else signed in: nothing stored, the old session stays.
    case otherAccount
    /// Cancelled, refused, offline: nothing changed.
    case notCompleted
}

// MARK: Avisos (N-N1)

extension AppModel {
    /// A session that ended goes to sign-in, as anywhere else; anything else is a failed read (the list stays).
    func noticesList() async -> NoticesListOutcome {
        do {
            return .loaded(try await api.notices())
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    func noticesCount() async -> NoticeUnread? {
        do {
            return try await api.noticesCount()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return nil
        }
    }

    func markNoticesRead(_ body: NoticesReadBody) async -> NoticeUnread? {
        do {
            return try await api.markNoticesRead(body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return nil
        }
    }
}

extension AppModel {
    func profileSettings() async -> ProfileLoad {
        do {
            return .loaded(try await api.profileSettings())
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed(cause == .network ? Self.message(for: cause) : ProfileCopy.loadFailed)
        }
    }

    /// A profile write: a session that ended goes to sign-in, as anywhere else; the rest is `.failed`.
    func profileCall<Answer: Equatable & Sendable>(_ call: () async throws -> ProfileWrite<Answer>) async -> ProfileWrite<Answer> {
        do {
            return try await call()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    func calendarICS() async -> Data? {
        do {
            return try await api.calendarICS()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return nil
        }
    }

    /// «Eliminar mi cuenta» (AD1 D5 step 4): the mark beside the tokens, then the one POST. A 2xx signs out with
    /// «Tu cuenta se eliminó.»; a definite refusal clears the mark; a lost answer keeps it, so the end of the
    /// session that follows, if the delete landed, still says so.
    func deleteAccount() async -> AccountDeletion {
        await authority.markDeleteSent()
        let outcome: AccountDeletion
        do {
            outcome = try await api.deleteAccount()
        } catch {
            await authority.deleteAnswered(refused: false)
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
        await authority.deleteAnswered(refused: outcome.refusedForSure)
        if outcome == .deleted { await signOut(notice: AccountDeletionCopy.signedOut) }
        return outcome
    }

    /// A new alias or photo landed: the signed-in `Me` follows, so the face and name everywhere do.
    func profileLanded(alias: String??, photoUrl: String?) {
        guard case .signedIn(let me) = phase else { return }
        phase = .signedIn(Me(
            id: me.id,
            name: me.name,
            alias: alias ?? me.alias,
            photoUrl: photoUrl ?? me.photoUrl,
            role: me.role,
            ministries: me.ministries,
            managesMinistries: me.managesMinistries
        ))
    }

    /// «Volver a entrar» (D3): the visible-tap sign-in in an ephemeral browser session, for the two
    /// changes that hand over the account. Never changes `phase`.
    func reauthenticate(using session: WebAuthenticationSession) async -> ReauthOutcome {
        let callback = self.callback
        return await reauthenticate { url in
            try await session.authenticate(
                using: url,
                callback: callback,
                preferredBrowserSession: .ephemeral,
                additionalHeaderFields: [:]
            )
        }
    }

    /// The re-entry's steps (D3 1–6, A3), the browser handed in so the tests can play it.
    func reauthenticate(authenticate: (URL) async throws -> URL) async -> ReauthOutcome {
        guard case .signedIn(let me) = phase, !reauthenticating else { return .notCompleted }
        reauthenticating = true
        defer { reauthenticating = false }
        // Read before anything changes: the grant this phone uses now, to close by hand if its revoke fails (A3).
        let oldGrant = profile.settings?.currentDeviceId

        // 1. A new verifier and state; the same visible-tap page, ephemeral.
        let verifier = PKCE.makeVerifier()
        let state = PKCE.makeState()
        let code: String
        do {
            let callbackURL = try await authenticate(authorizeURL(challenge: PKCE.challenge(for: verifier), state: state))
            guard case .code(let redeemed) = AuthCallback.parse(callbackURL, expectedState: state, expectedIssuer: config.issuer) else {
                return .notCompleted
            }
            code = redeemed
        } catch {
            return .notCompleted
        }

        // 2. Redeemed WITHOUT storing: the session in use is untouched.
        let candidate: SessionAuthority.Candidate
        do {
            candidate = try await authority.exchangeCandidate(code: code, verifier: verifier)
        } catch {
            return .notCompleted
        }

        // 3. Who signed in? Any exit that does not adopt revokes the candidate (no phantom device).
        let who: Me
        do {
            who = try await api.me(bearer: candidate.tokens.accessToken)
        } catch {
            _ = await authority.revoke(refreshToken: candidate.tokens.refreshToken)
            return .notCompleted
        }
        guard who.id == me.id else {
            // 5. Another person: never stored.
            _ = await authority.revoke(refreshToken: candidate.tokens.refreshToken)
            return .otherAccount
        }

        // 4. The same person: one step into the Keychain, then push BEFORE the old grant's revoke, so
        // the device is never bound to a revoked grant.
        let replaced: String
        do {
            replaced = try await authority.adoptCandidate(candidate)
        } catch {
            _ = await authority.revoke(refreshToken: candidate.tokens.refreshToken)
            return .notCompleted
        }
        await push.sessionStarted(memberId: who.id, freshSignIn: true)
        if !(await authority.revoke(refreshToken: replaced)), let oldGrant {
            // A3: once more through the devices door, with the new session. Still failing, it stays
            // in «Dispositivos» to close by hand.
            _ = try? await api.revokeDevice(id: oldGrant)
        }
        await profile.load()
        return .renewed
    }
}

extension ProfileCalls {
    @MainActor
    static func live(_ model: AppModel) -> ProfileCalls {
        ProfileCalls(
            settings: { [weak model] in await model?.profileSettings() ?? .failed(ProfileCopy.loadFailed) },
            saveProfile: { [weak model] alias, email in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.saveProfile(alias: alias, email: email) }
            },
            changePassword: { [weak model] current, next in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.changePassword(current: current, next: next) }
            },
            uploadPhoto: { [weak model] jpeg in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.uploadPhoto(jpeg: jpeg) }
            },
            saveEmailPrefs: { [weak model] changes in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.saveEmailPrefs(changes) }
            },
            savePushPrefs: { [weak model] changes in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.savePushPrefs(changes) }
            },
            saveTheme: { [weak model] theme in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.saveTheme(theme) }
            },
            rotateFeed: { [weak model] in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.rotateCalendarFeed() }
            },
            calendarICS: { [weak model] in await model?.calendarICS() },
            revokeDevice: { [weak model] id in
                guard let model else { return .failed }
                return await model.profileCall { try await model.api.revokeDevice(id: id) }
            },
            landed: { [weak model] alias, photoUrl in model?.profileLanded(alias: alias, photoUrl: photoUrl) },
            deleteAccount: { [weak model] in await model?.deleteAccount() ?? .failed }
        )
    }
}

// MARK: Songs (N-S1)

extension AppModel {
    enum SongEditorLoad: Equatable {
        case loaded(SongEditorRead)
        case missing
        case forbidden
        case failed(String)
    }

    /// The editor's read of one song. A session that ended goes to sign-in, as anywhere else.
    func loadSongEditor(songId: String) async -> SongEditorLoad {
        do {
            return .loaded(try await api.songEditor(songId: songId))
        } catch APIError.notFound {
            return .missing
        } catch APIError.forbidden {
            return .forbidden
        } catch {
            let cause = Self.sessionError(from: error)
            switch cause {
            case .signedOut, .accountDisabled:
                show(cause)
                return .failed("")
            case .network, .unavailable, .server:
                return .failed(Self.message(for: cause))
            }
        }
    }

    /// Tags, authors and the songs with no lyric, read again (they change with every save). nil when
    /// this read failed: a caller that judges the form against the catalog (the rebase) must not use an
    /// older copy; `songCatalog` keeps the last one for display.
    @discardableResult
    func loadSongCatalog() async -> SongCatalogRead? {
        do {
            let read = try await api.songCatalog()
            songCatalog = read
            return read
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return nil
        }
    }

    /// One song write. A session that ended goes to sign-in; anything else lost is `.unknown`.
    func songWrite(_ call: (APIClient) async throws -> SongWriteOutcome) async -> SongWriteOutcome {
        do {
            return try await call(api)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    func createSongTag(name: String) async -> SongTagOutcome {
        do {
            return try await api.createSongTag(name: name)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// After a save, a create or a delete landed: the song's page and the Biblioteca read again.
    func songChanged(oldSlug: String?, toast line: AppToast) async {
        if let oldSlug { forgetSong(slug: oldSlug) }
        toast = line
        await loadCatalogue(force: true)
        if songCatalog != nil { await loadSongCatalog() }
    }
}

// MARK: Servicios: «Copiar la banda» and «Datos de servicios» (N-SV1)

extension AppModel {
    /// The sheet's read. A session that ended goes to sign-in; anything else lost is `.failed`.
    func bandCopyRead(roleId: String) async -> BandCopyReadOutcome {
        do {
            return try await api.bandCopyRead(roleId: roleId)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One copy. Anything lost is `.unknown`: only ONE read settles it, never a re-send (D7).
    func bandCopy(_ body: BandCopyBody) async -> BandCopyOutcome {
        do {
            return try await api.bandCopy(body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// After a copy known stored: the services read again (a band changed), with a toast.
    func bandCopied() async {
        toast = .good(BandCopyCopy.copied)
        await publicationChanged()
    }

    func serviceIntegrity() async -> IntegrityLoad {
        do {
            return try await api.serviceIntegrity()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// «Actividad» (N-A1): one read of who has come in. A signed-out or disabled account is shown as
    /// everywhere else; anything else is the screen's own failed state.
    func activity() async -> ActivityLoad {
        do {
            return try await api.activity()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// «Resumen del año» (2026-12-15): the team's year, for admins.
    func yearSummary() async -> YearSummaryLoad {
        do {
            return try await api.yearSummary()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    // MARK: «Actividad detallada» (MA1 D4, D6, D8)

    /// The day ping at the CDMX day's first foreground, at most once per launch per day. Fire and forget: a failure
    /// is silent, and gives the day back so the next foreground tries again.
    func recordActiveDay() {
        guard case .signedIn(let me) = phase, me.sharesActivity else { return }
        let day = MemberActivityThrottle.day(Date())
        guard activityThrottle.takeDay(day) else { return }
        Task {
            if await recordActivity(opened: nil) == .failed { activityThrottle.giveBackDay(day) }
        }
    }

    /// A service's page appeared: «abrió el servicio», at most once per service every 30 minutes this launch.
    func recordServiceOpened(roleId: String) {
        guard case .signedIn(let me) = phase, me.sharesActivity else { return }
        guard activityThrottle.takeOpened(roleId, now: Date()) else { return }
        Task { _ = await recordActivity(opened: roleId) }
    }

    /// One activity POST. A `403` stops sending for this launch; a session that ended is shown as everywhere else;
    /// nothing else ever reaches the screen.
    private func recordActivity(opened: String?) async -> MemberActivityOutcome {
        let outcome: MemberActivityOutcome
        do {
            outcome = try await api.recordActivity(opened: opened)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
        if outcome == .notInWorship { activityThrottle.stop() }
        return outcome
    }

    /// «Quién ya lo vio» (admins): any refusal or failure hides the section.
    func serviceViews(roleId: String) async -> ServiceSeenLoad {
        do {
            return try await api.serviceViews(roleId: roleId)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .hidden
        }
    }

    /// «Personas» (N-PE1): the list and the form's options. A signed-out or disabled account is shown as
    /// everywhere else; anything else is the screen's own failed state. Held in memory only (A8).
    func people() async -> PeopleLoad {
        do {
            return try await api.people()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One «Personas» write. A session that ended mid-call is shown as everywhere else and reads as
    /// unknown (it may have landed); the sheet re-reads the list.
    private func peopleCall<Answer: Equatable & Sendable>(_ call: () async throws -> PeopleWrite<Answer>) async -> PeopleWrite<Answer> {
        do {
            return try await call()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    func createPerson(_ body: PeopleBody) async -> PeopleWrite<PersonAnswer> {
        await peopleCall { try await api.createPerson(body) }
    }

    func editPerson(_ token: String, _ body: PeopleBody) async -> PeopleWrite<PersonEditAnswer> {
        await peopleCall { try await api.editPerson(token, body) }
    }

    func deletePerson(_ token: String) async -> PeopleWrite<Done> {
        await peopleCall { try await api.deletePerson(token) }
    }

    func setPersonAccess(_ token: String, disabled: Bool) async -> PeopleWrite<PersonAnswer> {
        await peopleCall { try await api.setPersonAccess(token, disabled: disabled) }
    }

    func setPersonPassword(_ token: String, password: String) async -> PeopleWrite<Done> {
        await peopleCall { try await api.setPersonPassword(token, password: password) }
    }

    func uploadPersonPhoto(_ token: String, jpeg: Data) async -> PeopleWrite<PersonPhotoAnswer> {
        await peopleCall { try await api.uploadPersonPhoto(token, jpeg: jpeg) }
    }

    func revokePersonSessions(_ token: String) async -> PeopleWrite<RevokeAnswer> {
        await peopleCall { try await api.revokePersonSessions(token) }
    }

    // MARK: Jóvenes (J1)

    /// The pastors' meetings (`GET /api/app/v1/jovenes`). A signed-out or disabled account is shown as everywhere
    /// else; anything else is the screen's own failed state. The answer lives on the tab's controller, in memory only.
    func jovenes() async -> JovenesLoad {
        do {
            return try await api.jovenes()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One «Mi parte» save. A session that ended mid-call is shown as everywhere else and reads as unknown (it may
    /// have landed, D4).
    func saveJovenesPart(token: String, part: String, body: JovenesPartBody) async -> JovenesPartSave {
        do {
            return try await api.saveJovenesPart(token: token, part: part, body: body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// One meeting by token (J2a D3b), in J1's terms for J1's page.
    func jovenesMeeting(token: String, date: String) async -> JovenesLoad {
        do {
            return JovenesLoad.from(try await api.jovenesMeeting(token: token, date: date))
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// «Planear Jóvenes»'s month (J2a D1).
    func jovenesPlanner(month: String?) async -> PlannerRead<PlannerBody> {
        do {
            return try await api.jovenesPlanner(month: month)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// A meeting's program for the editor (J2a D3).
    func jovenesProgram(token: String, date: String) async -> PlannerRead<PlannerProgram> {
        do {
            return try await api.jovenesProgram(token: token, date: date)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One planner write (J2a D4, D5). A session that ended mid-call is shown as everywhere else and reads as
    /// unknown (it may have landed).
    func jovenesPlannerWrite(_ write: PlannerWriteRequest) async -> PlannerWrite {
        do {
            switch write {
            case .create(let body): return try await api.createJovenesMeeting(body)
            case .update(let token, let body): return try await api.updateJovenesMeeting(token: token, body: body)
            case .delete(let token, let body): return try await api.deleteJovenesMeeting(token: token, body: body)
            case .program(let token, let body): return try await api.saveJovenesProgram(token: token, body: body)
            }
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// «Clases del grupo»: one group's rosters (J2b D1).
    func jovenesClasses(group: String?) async -> PlannerRead<ClassesBody> {
        do {
            return try await api.jovenesClasses(group: group)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// «Recorrer»'s preview (J2b D3).
    func jovenesShiftPreview(token: String) async -> PlannerRead<ShiftPreview> {
        do {
            return try await api.jovenesShiftPreview(token: token)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    /// One class write (J2b D4). A session that ended mid-call reads as unknown (it may have landed).
    func jovenesClassWrite(_ request: ClassWriteRequest) async -> PlannerWrite {
        do {
            return try await api.jovenesClassWrite(request)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// One «Nuevo libro» chunk (J2b D4d).
    func jovenesBookChunk(_ body: BookChunkBody) async -> BookAnswer {
        do {
            return try await api.jovenesBookChunk(body)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .unknown
        }
    }

    /// `me` again, alone (J1 D5): a Jóvenes door said this account is no longer in Jóvenes, so the tabs follow.
    /// A passing failure changes nothing; the screen already says Jóvenes is not available.
    func refreshMe() async {
        do {
            let me = try await api.me()
            if case .signedIn = phase { phase = .signedIn(me) }
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
        }
    }
}

// MARK: Oasis Kids (K1, K2)

extension AppModel {
    /// A session that ended mid-call goes to sign-in, as anywhere else; anything else is the door's answer.
    private func kidsCall<T>(_ fallback: T, _ call: () async throws -> T) async -> T {
        do {
            return try await call()
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return fallback
        }
    }

    /// The volunteer's next published Sundays (K1, D1).
    func kids() async -> KidsRead<KidsMemberBody> { await kidsCall(.failed) { try await api.kids() } }

    /// «Planear Kids»'s month (D2).
    func kidsPlanner(month: String) async -> KidsRead<KidsPlannerBody> {
        await kidsCall(.failed) { try await api.kidsPlanner(month: month) }
    }

    /// «Generar mes» / «Otra opción» (D3): read-only.
    func kidsGenerate(_ body: KidsGenerateBody) async -> KidsRead<KidsProposal> {
        await kidsCall(.failed) { try await api.kidsGenerate(body) }
    }

    /// The writes (D4): a session that ended mid-call reads as unknown (it may have landed).
    func kidsSaveSunday(date: String, body: KidsSundayBody) async -> KidsWrite<KidsSavedState> {
        await kidsCall(.unknown) { try await api.kidsSaveSunday(date: date, body: body) }
    }

    func kidsCreatePair(_ body: KidsPairCreateBody) async -> KidsWrite<String> {
        await kidsCall(.unknown) { try await api.kidsCreatePair(body) }
    }

    func kidsEditPair(id: String, body: KidsPairPatchBody) async -> KidsWrite<Bool> {
        await kidsCall(.unknown) { try await api.kidsEditPair(id: id, body: body) }
    }

    func kidsSaveAway(token: String, body: KidsAbsencesBody) async -> KidsWrite<[String]> {
        await kidsCall(.unknown) { try await api.kidsSaveAway(token: token, body: body) }
    }
}

// MARK: Calendario (N-C1)

/// One read of the Calendario's window.
enum CalendarRead<Body: Equatable & Sendable>: Equatable, Sendable {
    case loaded(Body)
    /// 403: not in that ministry any more (`me` is read again).
    case noAccess
    /// Offline, 503, or an answer the app cannot read.
    case failed
}

extension AppModel {
    /// The worship services of the three months from `month`. A signed-out or disabled account is shown as
    /// everywhere else; anything else is the screen's own state.
    func calendarServices(month: String) async -> CalendarRead<ServicesResponse> {
        do {
            return .loaded(try await api.services(month: month))
        } catch APIError.forbidden {
            return .noAccess
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    func calendarKids(month: String) async -> KidsRead<KidsMemberBody> {
        do {
            return try await api.kids(month: month)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }

    func calendarJovenes(month: String) async -> JovenesLoad {
        do {
            return try await api.jovenes(month: month)
        } catch {
            let cause = Self.sessionError(from: error)
            if cause == .signedOut || cause == .accountDisabled { show(cause) }
            return .failed
        }
    }
}
