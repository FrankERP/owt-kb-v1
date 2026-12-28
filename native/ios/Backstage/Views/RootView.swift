import AuthenticationServices
import SwiftUI
import UIKit

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ZStack {
            phaseContent
                // Under «Actualiza Backstage», nothing is read aloud or touched (Fable review 2026-12-23).
                .accessibilityHidden(model.upgradeRequired != nil)
            if let words = model.upgradeRequired {
                UpgradeRequiredView(message: words)
                    .transition(.opacity)
                    .zIndex(1)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .tint(BS.accent)
        .animation(Motion.fade, value: model.phase)
        .animation(Motion.fade, value: model.upgradeRequired)
        // The person's theme and text size (N-PF1 D7). One modifier each, whatever the choice, so a
        // change never rebuilds the screen; the windows follow too, for what UIKit presents.
        .preferredColorScheme(model.profile.theme.colorScheme)
        .dynamicTypeSize(model.profile.textSize.range)
        .onChange(of: model.profile.theme, initial: true) { _, theme in WindowAppearance.apply(theme) }
    }

    /// The screen for the phase. Kept built under «Actualiza Backstage», so nothing on it is thrown away.
    @ViewBuilder
    private var phaseContent: some View {
        Group {
            switch model.phase {
            case .starting:
                LaunchView()
            case .signedOut(let notice):
                SignInView(notice: notice, busy: false)
            case .signingIn:
                SignInView(notice: nil, busy: true)
            case .signedIn(let me):
                // Another person never inherits this one's tabs or Jóvenes answer (J1 A3).
                MainTabs(me: me).id(me.id)
            case .offline:
                OfflineView()
            }
        }
    }
}

// MARK: Opening

/// While the phone opens its session: the launch screen's own picture, so nothing blinks between the two. With a kept
/// copy it is gone at once (`AppModel.start`); without one the first read is on the network, and the shape of the page
/// takes its place instead of a spinner.
struct LaunchView: View {
    @State private var waited = false

    var body: some View {
        ZStack {
            if waited {
                VStack(alignment: .leading, spacing: 10) {
                    SkeletonBlock(width: 130, height: 16)
                    SkeletonBlock(width: 240, height: 34)
                    ServicesSkeleton(title: "Cargando")
                }
                .padding(.horizontal, 20)
                .padding(.top, 76)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .transition(.opacity)
            } else {
                // Centred on the whole screen, as the system draws the launch image.
                Image("LaunchMark")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .ignoresSafeArea()
                    .transition(.opacity)
            }
        }
        .animation(Motion.fade, value: waited)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Cargando Backstage")
        .task {
            try? await Task.sleep(for: .milliseconds(300))
            if !Task.isCancelled { waited = true }
        }
    }
}

// MARK: Update required (Fable review 2026-12-23)

/// The words of «Actualiza Backstage», apart from the view so a test can read them.
enum UpgradeRequiredCopy {
    static let title = "Actualiza Backstage"
    static let button = "Abrir App Store"
}

/// The server refused this build (426 `upgrade_required`): the whole screen says so, in the server's words, with the
/// way to the App Store. The session is kept, so the updated app opens signed in.
struct UpgradeRequiredView: View {
    @Environment(\.openURL) private var openURL
    let message: String

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            Image("BackstageMark")
                .resizable()
                .scaledToFit()
                .frame(width: 88, height: 88)
                .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                .accessibilityHidden(true)
            VStack(spacing: 12) {
                Text(UpgradeRequiredCopy.title)
                    .font(.bsDisplay(32))
                    .foregroundStyle(BS.ink)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                Text(message)
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(.center)
            }
            Spacer()
            Button {
                openURL(UpgradeRequired.appStoreURL)
            } label: {
                Text(UpgradeRequiredCopy.button)
            }
            .buttonStyle(BrandButtonStyle())
        }
        .padding(24)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: Sign-in

struct SignInView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    let notice: String?
    let busy: Bool

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            VStack(spacing: 14) {
                Image("BackstageMark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 88, height: 88)
                    .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
                    .accessibilityHidden(true)
                Text("BACKSTAGE")
                    .font(.bsDisplay(44))
                    .tracking(2)
                    .bigTitle()
                    .foregroundStyle(BS.ink)
                Text("OASIS")
                    .font(.bsLabel(13))
                    .tracking(13 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
            }
            Spacer()
            if let notice {
                Text(notice)
                    .font(.bsBody(15))
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BS.warning)
            }
            Button {
                Task { await model.signIn(using: webAuthenticationSession) }
            } label: {
                if busy { ProgressView().tint(BS.onBrand) } else { Text("Entrar") }
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(busy)
            .staysBright(busy)
            Text("Se abrirá la página de Backstage para que entres con tu cuenta y confirmes.")
                .font(.bsBody(14))
                .multilineTextAlignment(.center)
                .foregroundStyle(BS.inkDim)
        }
        .padding(24)
        .frame(maxWidth: 480)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BS.base.ignoresSafeArea())
    }
}

// MARK: The tabs

/// Inicio, the Biblioteca and «Admin», each with its own stack, so going back in one never moves
/// another. The Biblioteca is Alabanza's: someone outside it would only meet a refusal there.
/// «Admin» is for admins and super-admins (A-W1), Alabanza or not, as `/admin`'s «Propuestas» is.
/// The profile sheet lives here because every tab's top bar opens the same one.
/// The tabs, named so the profile's «Mi disponibilidad» row can bring its tab forward (the Calendario, else Inicio).
enum MainTab: Hashable {
    case home, calendar, jovenes, kids, library, admin
}

struct MainTabs: View {
    @Environment(AppModel.self) private var model
    /// The keyboard's commands; nil in a test.
    @Environment(AppShortcuts.self) private var shortcuts: AppShortcuts?
    @Environment(\.horizontalSizeClass) private var sizeClass
    let me: Me
    @State private var showingProfile = false
    /// «Avisos» (N-N1 D8), from the bell on every tab's top bar.
    @State private var showingNotices = false
    /// The tab showing in each ministry: a ministry comes back where the person left it.
    @State private var tabs: [AppMinistry: MainTab] = [:]
    /// The ministries opened since launch. Each keeps its screens alive while another shows, so a switch never
    /// throws away what is open in the other one (a setlist draft, the Kids planner's unsaved Sundays).
    @State private var opened: Set<AppMinistry> = []
    /// Jóvenes' answer (J1 D8): this view's own, so it goes with the person (sign-out, another person, A3).
    @State private var jovenes = JovenesController()
    /// Kids' answer (K1): this view's own, like Jóvenes'.
    @State private var kids = KidsController()
    /// The Calendario's windows (N-C1): this view's own, like Jóvenes'.
    @State private var calendar = CalendarController()

    /// The ministry showing, per person and remembered across launches (Frank 2026-12-11).
    @AppStorage private var ministryRaw: String

    init(me: Me) {
        self.me = me
        _ministryRaw = AppStorage(wrappedValue: "", "main.ministry.\(me.id)")
    }

    private var ministries: [AppMinistry] { MainDestinations.ministries(me) }
    private var ministry: AppMinistry { MainDestinations.showing(ministryRaw, in: ministries) }

    /// Who sees which tab: one pure function (J1 D5, `MainDestinations`), for the ministry showing.
    private var destinations: [MainTab] { MainDestinations.of(me, showing: ministry) }

    /// The top bar's switch; none for someone with one ministry or none (their bar still reads «BACKSTAGE»).
    private var ministrySwitch: MinistrySwitch? {
        guard ministries.count > 1 else { return nil }
        return MinistrySwitch(current: ministry, options: ministries, avisos: model.notices.unread.counts, proposals: proposalsWaiting) { picked in
            guard picked != ministry else { return }
            // The ministry comes back as it was left; the first time, on its first tab.
            ministryRaw = picked.rawValue
        }
    }

    /// The ministries with a page built: the one showing, plus every one opened before, in the switch's order.
    /// Someone with one ministry or none has the one page.
    private var pages: [AppMinistry] {
        guard ministries.count > 1 else { return [ministry] }
        return ministries.filter { $0 == ministry || opened.contains($0) }
    }

    /// One ministry's selected tab, its first until the person picks another.
    private func tab(_ page: AppMinistry) -> Binding<MainTab> {
        Binding(
            get: { tabs[page] ?? MainDestinations.of(me, showing: page).first ?? .home },
            set: { tabs[page] = $0 }
        )
    }

    /// The proposals still to review in each ministry: Alabanza's, for an admin (the Admin tab's badge). The unread
    /// avisos are the switch's other source (N-N1 D8).
    private var proposalsWaiting: [AppMinistry: Int] {
        let proposals = me.reviewsProposals ? model.pendingProposalCount : 0
        return proposals > 0 ? [.worship: proposals] : [:]
    }

    var body: some View {
        ZStack {
            // Every opened ministry stays built; only the one showing is seen, touched and read aloud.
            ForEach(pages, id: \.self) { page in
                let showing = page == ministry
                ministryPage(page, showing: showing)
                    .environment(\.ministryShowing, showing)
                    .opacity(showing ? 1 : 0)
                    .allowsHitTesting(showing)
                    .accessibilityHidden(!showing)
                    .zIndex(showing ? 1 : 0)
            }
        }
        .onAppear {
            opened.insert(ministry)
            // A notice tapped before these tabs existed still brings its ministry forward.
            if model.pushTarget != nil { routePush() }
        }
        .modifier(TabShortcuts(tabs: destinations, answer: answerShortcut))
        .onChange(of: ministry) { _, now in
            opened.insert(now)
            // The whole screen changed: VoiceOver starts again from the new page.
            UIAccessibility.post(notification: .screenChanged, argument: nil)
        }
        // The profile's «Mi disponibilidad» row: the Calendario, else Inicio, else Jóvenes (M-D1 D6, J1 D5), in
        // the ministry showing.
        .onChange(of: model.myAvailabilityRequests) { _, _ in
            tabs[ministry] = MainDestinations.availabilityTab(in: destinations)
        }
        .environment(\.ministrySwitch, ministrySwitch)
        // The bell counts every unread aviso the doors return, whatever ministry shows (N-N1 D8).
        .environment(\.noticesBell, NoticesBell(unread: model.notices.totalUnread) { showingNotices = true })
        // Only here, in the app itself: a screen drawn anywhere else is drawn arrived.
        .environment(\.entrancesPlay, true)
        // «Sin conexión» over every tab while the screens show what was last read (Frank 2026-12-13).
        .safeAreaInset(edge: .top, spacing: 0) {
            if case .offline(let since) = model.connection {
                OfflineStrip(shownSince: since, trying: model.reconnecting) {
                    Task { await model.reconnect() }
                }
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(Motion.move, value: model.connection)
        .sheet(isPresented: $showingProfile) {
            ProfileSheet(me: me)
        }
        .sheet(isPresented: $showingNotices) {
            NoticesSheet(wide: sizeClass == .regular) { openNotice($0) }
        }
        .onChange(of: model.pushTargetTick) { _, _ in routePush() }
        // «Despublicado», «Setlist guardado»… (A-W3 D7): each tab draws it over its own bar (`toastLine`), this keeps
        // its time.
        .task(id: model.toast) {
            guard let toast = model.toast else { return }
            // It leaves by itself, so VoiceOver has to be told.
            AccessibilityNotification.Announcement(toast.text).post()
            try? await Task.sleep(for: .seconds(AppToast.seconds))
            if !Task.isCancelled { model.toast = nil }
        }
    }
}

/// Tells the menu which tabs show, and hands the tabs what the menu asks for.
private struct TabShortcuts: ViewModifier {
    @Environment(AppShortcuts.self) private var shortcuts: AppShortcuts?
    let tabs: [MainTab]
    let answer: (AppShortcuts.Request) -> Void

    func body(content: Content) -> some View {
        content
            .onChange(of: tabs, initial: true) { _, now in shortcuts?.tabs = now }
            .onChange(of: shortcuts?.requests) { _, _ in
                if let wanted = shortcuts?.request { answer(wanted) }
            }
            // Signed out: the menu goes back to «Pestaña 1».
            .onDisappear { shortcuts?.tabs = [] }
    }
}

extension MainTabs {
    /// The keyboard's commands on the tabs: a tab by its place, the Biblioteca's search, and the reload that pulling
    /// down does on the tab showing.
    fileprivate func answerShortcut(_ request: AppShortcuts.Request) {
        switch request {
        case .tab(let place):
            if destinations.indices.contains(place) { tabs[ministry] = destinations[place] }
        case .search:
            if destinations.contains(.library) {
                tabs[ministry] = .library
            } else if ministries.contains(.worship), MainDestinations.of(me, showing: .worship).contains(.library) {
                ministryRaw = AppMinistry.worship.rawValue
                tabs[.worship] = .library
            } else {
                return
            }
            shortcuts?.openSearch()
        case .reload:
            let showing = tab(ministry).wrappedValue
            Task {
                switch showing {
                case .home, .admin: await model.reload()
                case .library: await model.loadCatalogue(force: true)
                case .calendar: await calendar.reload()
                case .jovenes: _ = await jovenes.reload()
                case .kids: await kids.reload()
                }
            }
        }
    }

    /// A tapped notice (N-P1) or aviso (N-N1 D8): its ministry comes forward first, then the tab that opens the
    /// target, which takes it (on its first appearance too).
    fileprivate func routePush() {
        showingProfile = false
        showingNotices = false
        let shown = openPushMinistry()
        tabs[shown] = MainDestinations.resolve(model.pushOpensAdmin ? .admin : .home, in: MainDestinations.of(me, showing: shown))
    }

    /// A tapped notice's ministry (every push today is Alabanza's, N-P1; an aviso says its own, N-N1 D8): switch there
    /// when the person has it in their switch, else stay in the ministry showing. Answers the ministry that shows after.
    @discardableResult
    fileprivate func openPushMinistry() -> AppMinistry {
        guard let wanted = model.pushMinistry, ministries.contains(wanted), ministry != wanted else { return ministry }
        ministryRaw = wanted.rawValue
        return wanted
    }

    /// A row tapped in «Avisos»: read at once (back if the mark fails), the sheet closes, and its path opens as a
    /// tapped push does, in its ministry.
    fileprivate func openNotice(_ notice: MemberNotice) {
        showingNotices = false
        Task { await model.notices.markRead(notice.id) }
        model.pushTapped(path: notice.path, ministry: notice.ministry, kind: notice.kind, title: notice.title)
    }

    /// One ministry's screens: its tabs, or its one screen with no tab bar. Only the page showing takes the profile's
    /// «Mi disponibilidad» request or a tapped notice (`ministryShowing`); where the row lives does not change.
    @ViewBuilder
    fileprivate func ministryPage(_ page: AppMinistry, showing: Bool) -> some View {
        let set = MainDestinations.of(me, showing: page)
        if set.count > 1 {
            ministryTabs(page, set: set, showing: showing)
                .miniPlayerAccessory()
                // A tab the set no longer has (Jóvenes taken away, J1 D5) is never left selected.
                .onChange(of: set) { _, now in tabs[page] = MainDestinations.resolve(tab(page).wrappedValue, in: now) }
                .onAppear { tabs[page] = MainDestinations.resolve(tab(page).wrappedValue, in: set) }
        } else if set.first == .jovenes {
            // One destination needs no tab bar. The mix bar rides on the page, so a song playing in Alabanza
            // can still be stopped from here.
            JovenesTab(me: me, controller: jovenes, opensAvailability: showing) { showingProfile = true }
                .miniPlayer()
                .toastLine()
                .inHiddenTabs()
        } else if set.first == .kids {
            KidsTab(me: me, controller: kids, opensAvailability: showing) { showingProfile = true }
                .miniPlayer()
                .readableColumn()
                .toastLine()
        } else {
            HomeView(me: me) { showingProfile = true }
                .toastLine()
        }
    }

    /// One ministry's tab view. From iOS 18 a regular width (iPad, and the Mac) can turn the tab bar into a sidebar;
    /// a phone draws the same tab bar either way.
    @ViewBuilder
    fileprivate func ministryTabs(_ page: AppMinistry, set: [MainTab], showing: Bool) -> some View {
        if #available(iOS 18.0, *) {
            TabView(selection: tab(page)) {
                ForEach(set, id: \.self) { destination in
                    Tab(value: destination) {
                        tabContent(destination, in: set, showing: showing).toastLine()
                    } label: {
                        Label(destination.title, systemImage: destination.systemImage)
                    }
                    .badge(destination == .admin ? model.pendingProposalCount : 0)
                }
            }
            .tabViewStyle(.sidebarAdaptable)
            // On a regular width these tabs are a bar at the top: the pages draw no other.
            .environment(\.pageTools, sizeClass == .regular ? PageTools(me: me) { showingProfile = true } : nil)
        } else {
            TabView(selection: tab(page)) {
                ForEach(set, id: \.self) { destination in
                    tabContent(destination, in: set, showing: showing).toastLine()
                        .tabItem { Label(destination.title, systemImage: destination.systemImage) }
                        .badge(destination == .admin ? model.pendingProposalCount : 0)
                        .tag(destination)
                }
            }
        }
    }

    /// A tab's screens. On a regular width each takes it whole, so its bar and its paint go from edge to edge, and centres its
    /// own words (`pageWide`); Kids keeps a centred column (`readableColumn`).
    @ViewBuilder
    fileprivate func tabContent(_ destination: MainTab, in set: [MainTab], showing: Bool) -> some View {
        let owner = MainDestinations.availabilityTab(in: set)
        switch destination {
        case .home:
            HomeView(me: me, ownsAvailability: owner == .home) { showingProfile = true }
        case .calendar:
            CalendarTab(me: me, controller: calendar, ownsAvailability: owner == .calendar) {
                showingProfile = true
            }
        case .jovenes:
            JovenesTab(me: me, controller: jovenes, opensAvailability: showing && owner == .jovenes) {
                showingProfile = true
            }
        case .kids:
            KidsTab(me: me, controller: kids, opensAvailability: showing && owner == .kids) { showingProfile = true }
                .readableColumn()
        case .library:
            LibraryView(me: me) { showingProfile = true }
        case .admin:
            AdminTab(me: me) { showingProfile = true }
        }
    }
}

extension View {
    /// For the one ministry with a single screen: inside a tab view whose bar never shows. The clock takes its ink from the
    /// page's bar only through the system's tabs, and that screen opens on a bone poster where a white clock is lost.
    fileprivate func inHiddenTabs() -> some View {
        TabView { toolbar(.hidden, for: .tabBar) }
    }
}

extension MainTab {
    /// The tab's name, in the tab bar and the sidebar.
    var title: String {
        switch self {
        case .home: "Inicio"
        case .calendar: "Calendario"
        case .jovenes: "Jóvenes"
        case .kids: "Kids"
        case .library: "Biblioteca"
        case .admin: "Admin"
        }
    }

    var systemImage: String {
        switch self {
        case .home: "house"
        case .calendar: "calendar"
        case .jovenes: "person.3"
        case .kids: "figure.and.child.holdinghands"
        case .library: "music.note.list"
        case .admin: "checkmark.seal"
        }
    }
}

// MARK: Inicio

/// One trip to the calendar sheet: a fresh identity each time, so the same service can be
/// offered twice.
struct CalendarDraft: Identifiable {
    let id = UUID()
    let event: ServiceEvent
}

struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.ministryShowing) private var ministryShowing
    let me: Me
    /// «Mi disponibilidad» lives here only when there is no Calendario tab (`MainDestinations.availabilityTab`):
    /// with one, its row is there and Inicio opens on the services (Frank 2026-12-10).
    var ownsAvailability = true
    let profile: () -> Void
    @State private var onlyMine = false
    @State private var path: [Route] = []
    @State private var calendarEvent: CalendarDraft?
    /// The page on the stack was opened from the poster and shrinks back into it, not into the same service's card.
    @State private var fromPoster = false
    @Namespace private var zoom

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                HomeScreen(
                    me: me,
                    banner: model.banner,
                    services: model.services,
                    onlyMine: $onlyMine,
                    zoom: zoom,
                    open: { service in
                        fromPoster = false
                        path.append(.service(service))
                    },
                    openPoster: { service in
                        fromPoster = true
                        path.append(.service(service))
                    },
                    addToCalendar: { calendarEvent = ServiceEvent.make($0).map(CalendarDraft.init) },
                    adminActions: true,
                    openProposal: { openAdminProposal($0) },
                    myAvailability: ownsAvailability ? { openMyAvailability() } : nil,
                    invitesPush: true,
                    retry: { Task { await model.retryServices() } }
                )
            }
            .background(BS.base.ignoresSafeArea())
            .refreshable {
                await model.reload()
            }
            .tabTop(me: me, profile: profile)
            .navigationDestination(for: Route.self) { route in
                RouteDestination(route: route, today: today, zoom: zoom, serviceOrigin: fromPoster ? HomePoster.origin : nil)
            }
        }
        // On the stack itself, so a service's page pushed onto it inherits both.
        .environment(\.openSong) { path.append(.song($0)) }
        .environment(\.songZoom, zoom)
        .miniPlayer()
        .sheet(item: $calendarEvent) { draft in
            ServiceEventEditor(event: draft.event)
                .ignoresSafeArea()
        }
        // The person's days are read once, when Inicio first appears (M-D1 D6), wherever the row lives: the
        // profile's row and the Calendario's find them ready.
        .task { await model.myAvailability.loadIfNeeded() }
        // On first appearance too: a request made before this tab existed is still taken.
        .task(id: model.myAvailabilityRequests) {
            if ownsAvailability, ministryShowing, model.consumeMyAvailabilityRequest() { openMyAvailability() }
        }
        // A tapped notice that opens on Inicio (N-P1 D7 «Tap»); on appear too, for a cold start; and when
        // Alabanza comes forward for it.
        .task(id: model.pushTargetTick) { openPushTarget() }
        .onChange(of: ministryShowing) { _, now in if now { openPushTarget() } }
    }

    /// An open «Proponer setlist» may hold an unsaved draft: it stays, and the tap only brings
    /// Inicio forward. Anything else on the stack is replaced by the notice's screen.
    private func openPushTarget() {
        // A Jóvenes meeting is the Jóvenes screen's to take, even while Inicio still reads as showing (Fable review
        // 2026-12-23).
        guard ministryShowing, let target = model.pushTarget, !target.isAdmin, !target.isJovenes,
              let taken = model.consumePushTarget() else { return }
        if path.contains(where: { if case .proposal = $0 { return true } else { return false } }) {
            model.forgetArrival()
            return
        }
        switch taken {
        case .service(let service):
            // Already on that page: it stays, and only marks what changed.
            if path.count == 1, case .service(let open)? = path.first, open.id == service.id { return }
            path = [.service(service)]
        case .proposal(let service): path = [.service(service), .proposal(service)]
        case .home, .admin, .adminAvailability, .jovenesMeeting: path = []
        }
    }

    /// One review of a proposal on the stack: a second tap while it shows changes nothing.
    private func openAdminProposal(_ id: String) {
        guard path.last != .adminProposal(id) else { return }
        path.append(.adminProposal(id))
    }

    /// One «Mi disponibilidad» on the stack: a second request while it shows changes nothing.
    private func openMyAvailability() {
        guard path.last != .myAvailability else { return }
        path.append(.myAvailability)
    }

    /// The server's CDMX today, once the list has loaded.
    private var today: String {
        if case .loaded(let today, _) = model.services { return today }
        return model.lastToday
    }
}

/// The top bar's ministry switch (Frank 2026-12-11), handed down by `MainTabs` to every tab's `TopBar`.
struct MinistrySwitch {
    let current: AppMinistry
    let options: [AppMinistry]
    /// Unread avisos per ministry (N-N1 D8); a ministry with none is absent.
    let avisos: [AppMinistry: Int]
    /// Proposals still to review per ministry (Alabanza's, for an admin); a ministry with none is absent.
    let proposals: [AppMinistry: Int]
    let select: (AppMinistry) -> Void

    init(
        current: AppMinistry,
        options: [AppMinistry],
        avisos: [AppMinistry: Int] = [:],
        proposals: [AppMinistry: Int] = [:],
        select: @escaping (AppMinistry) -> Void
    ) {
        self.current = current
        self.options = options
        self.avisos = avisos
        self.proposals = proposals
        self.select = select
    }

    /// Something waits in a ministry: an unread aviso, or a proposal to review. A yes or no; the counts stay apart.
    func waits(_ ministry: AppMinistry) -> Bool {
        (avisos[ministry] ?? 0) > 0 || (proposals[ministry] ?? 0) > 0
    }

    /// Something waits in a ministry other than the one showing: the dot on the switch.
    var othersPending: Bool {
        options.contains { $0 != current && waits($0) }
    }
}

/// The top bar's bell (N-N1 D8), handed down by `MainTabs` like the switch: none outside it (a test draws the bar
/// without one).
struct NoticesBell {
    let unread: Int
    let open: () -> Void
}

extension EnvironmentValues {
    /// None outside `MainTabs`, and for someone with one ministry: the bar reads «BACKSTAGE».
    @Entry var ministrySwitch: MinistrySwitch? = nil
    /// False on a ministry's page while another ministry shows: it stays built but takes no tapped notice.
    @Entry var ministryShowing: Bool = true
    /// None outside `MainTabs`: the bar shows no bell.
    @Entry var noticesBell: NoticesBell? = nil
}

// MARK: The bar of a tab

extension View {
    /// The top of every tab: the system's own bar with the mark, the ministry showing (a menu), the bell (N-N1 D8) and the
    /// face that opens the profile. The system floats them on its glass, lets the page pass under them, and turns the mark
    /// into the back arrow when a page is pushed. Every page of the stack shows a bar, so none is brought in or taken out
    /// with a push. On an iPad the same tools stand at both sides of the system's tabs.
    func tabTop(me: Me, profile: @escaping () -> Void) -> some View { modifier(TabTop(me: me, profile: profile)) }
}

private struct TabTop: ViewModifier {
    @Environment(\.ministrySwitch) private var ministrySwitch
    @Environment(\.noticesBell) private var noticesBell
    @Environment(\.pageTools) private var pageTools
    let me: Me
    let profile: () -> Void

    func body(content: Content) -> some View {
        content
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .toolbar {
                TabTools(
                    // The system's tabs have the middle of the bar on an iPad.
                    beside: pageTools != nil, ministrySwitch: ministrySwitch, bell: noticesBell, me: me, profile: profile
                )
            }
            .posterBar()
    }
}

private struct TabTools: ToolbarContent {
    let beside: Bool
    let ministrySwitch: MinistrySwitch?
    let bell: NoticesBell?
    let me: Me
    let profile: () -> Void

    var body: some ToolbarContent {
        if beside {
            if let ministrySwitch {
                ToolbarItem(placement: .topBarLeading) { MinistryMenu(control: ministrySwitch) }
            }
        } else {
            bare(.topBarLeading) {
                Image("BackstageMark")
                    .resizable()
                    .scaledToFit()
                    .frame(width: 36, height: 36)
                    .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .accessibilityHidden(true)
            }
            ToolbarItem(placement: .principal) {
                if let ministrySwitch {
                    // The bar gives its title no glass, and this one is pressed.
                    MinistryMenu(control: ministrySwitch)
                        .padding(.horizontal, 6)
                        .floatingGlass(in: Capsule())
                } else {
                    Text("BACKSTAGE")
                        .font(.bsLabel(15))
                        .tracking(3)
                        .foregroundStyle(BS.ink)
                        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
                        .accessibilityAddTraits(.isHeader)
                }
            }
        }
        if let bell {
            ToolbarItem(placement: .topBarTrailing) { NoticesBellButton(bell: bell, inBar: true) }
        }
        bare(.topBarTrailing) { ProfileButton(me: me, action: profile) }
    }

    /// The mark and a face are pictures: they stand on the bar by themselves, not inside a drop of glass.
    @ToolbarContentBuilder
    private func bare<Item: View>(_ placement: ToolbarItemPlacement, @ViewBuilder item: @escaping () -> Item) -> some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: placement, content: item).sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: placement, content: item)
        }
    }
}

/// The app's own bar, only where a page still draws one: the Kids planner as a tab, whose way back asks about unsaved work.
struct TopBar: View {
    @Environment(\.ministrySwitch) private var ministrySwitch
    @Environment(\.noticesBell) private var noticesBell
    @Environment(\.pageTools) private var pageTools
    let me: Me
    let profile: () -> Void

    /// The title stays centred on the bar, clear of the widest side (the bell and the avatar).
    private static let titleInset: CGFloat = 92

    var body: some View {
        if pageTools == nil {
            bar.background(veil)
        } else {
            // Under the system's tabs: only the veil the page slides behind, from the edge of the screen to its own top.
            Color.clear.frame(height: 0).background(veil)
        }
    }

    /// The page shows through, blurred, as it slides under the bar; the navy veil keeps the
    /// material from turning the system's grey.
    private var veil: some View {
        BS.base.opacity(0.45).background(.ultraThinMaterial).ignoresSafeArea(edges: .top)
    }

    private var bar: some View {
        VStack(spacing: 0) {
            ZStack {
                HStack(spacing: 4) {
                    Image("BackstageMark")
                        .resizable()
                        .scaledToFit()
                        .frame(width: 36, height: 36)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .accessibilityHidden(true)
                    Spacer(minLength: 0)
                    if let noticesBell {
                        NoticesBellButton(bell: noticesBell)
                    }
                    ProfileButton(me: me, action: profile)
                }
                Group {
                    if let ministrySwitch {
                        MinistryMenu(control: ministrySwitch)
                    } else {
                        Text("BACKSTAGE")
                            .font(.bsLabel(15))
                            .tracking(3)
                            .bigTitle()
                            .foregroundStyle(BS.ink)
                            .accessibilityAddTraits(.isHeader)
                    }
                }
                .padding(.horizontal, Self.titleInset)
                // Read first, as when it sat between the mark and the avatar.
                .accessibilitySortPriority(1)
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 10)
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
        }
    }
}

/// The ministry showing as the bar's title, «Alabanza ⌄»; a tap lists the person's ministries, the one showing
/// ticked and each other with what waits there. A dot by the title when something waits in another one.
struct MinistryMenu: View {
    let control: MinistrySwitch

    var body: some View {
        Menu {
            Picker("Ministerio", selection: Binding(get: { control.current }, set: { control.select($0) })) {
                ForEach(control.options, id: \.self) { ministry in
                    Label(
                        Self.row(ministry, avisos: control.avisos[ministry] ?? 0, proposals: control.proposals[ministry] ?? 0),
                        systemImage: ministry.systemImage
                    )
                    .tag(ministry)
                }
            }
        } label: {
            MinistryMenuLabel(current: control.current, othersPending: control.othersPending)
        }
        .accessibilityLabel("Ministerio: \(control.current.label)")
        .accessibilityValue(control.othersPending ? "Avisos o pendientes en otro ministerio" : "")
        .accessibilityHint("Cambiar de ministerio")
        .accessibilityAddTraits(.isHeader)
    }

    /// «Alabanza · 2 avisos · 3 propuestas», «Alabanza · 3 propuestas», «Alabanza · 1 aviso», or «Alabanza» (N-N1 D8):
    /// each count with its own word, a part at zero left out, so a number never mixes the two.
    static func row(_ ministry: AppMinistry, avisos: Int, proposals: Int) -> String {
        var parts = [ministry.label]
        if avisos > 0 { parts.append(avisos == 1 ? "1 aviso" : "\(avisos) avisos") }
        if proposals > 0 { parts.append(proposals == 1 ? "1 propuesta" : "\(proposals) propuestas") }
        return parts.joined(separator: " · ")
    }
}

/// The switch's face, apart from the menu so a snapshot can draw it.
struct MinistryMenuLabel: View {
    let current: AppMinistry
    let othersPending: Bool

    var body: some View {
        HStack(spacing: 6) {
            Text(current.label)
                .font(.bsBody(18, .extrabold))
                .foregroundStyle(BS.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Image(systemName: "chevron.down")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(BS.inkMuted)
        }
        .overlay(alignment: .topTrailing) {
            if othersPending {
                Circle()
                    .fill(BS.accent)
                    .frame(width: 8, height: 8)
                    .offset(x: 8, y: -4)
            }
        }
        .padding(.vertical, 6)
        .padding(.horizontal, 10)
        .frame(minHeight: 44)
        .contentShape(Rectangle())
        // As the system does with its own bars: past this size a long press shows it large.
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityShowsLargeContentViewer()
    }
}

/// Inicio's content, apart from the model so a test can draw it: the greeting, «Próximo
/// servicio» as the full card, then the services after it as folded cards by month.
struct HomeScreen: View {
    let me: Me
    let banner: String?
    let services: AppModel.Services
    @Binding var onlyMine: Bool
    /// The namespace a card grows out of into its page; none where nothing navigates (a test).
    var zoom: Namespace.ID?
    let open: (AppService) -> Void
    /// Opens the service of the poster; nil draws a poster that only says it (a test).
    var openPoster: ((AppService) -> Void)?
    /// Hands a service to the calendar sheet; nil where there is none to show it (a test).
    var addToCalendar: ((AppService) -> Void)?
    /// The admin rows under «Próximo servicio» (they read the app model); off where there is none (a test).
    var adminActions = false
    /// Opens an admin's review of a proposal: «Propuesta de setlist por revisar» under «Próximo servicio»
    /// (it reads the app model, with `adminActions`); nil where nothing navigates (a test).
    var openProposal: ((String) -> Void)?
    /// «Mi disponibilidad» under the greeting, in every state (it reads the app model); nil in a test, and nil
    /// when the row lives on the Calendario tab instead.
    var myAvailability: (() -> Void)?
    /// «Activa las notificaciones» under the greeting (it reads the app model); off in a test.
    var invitesPush = false
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if case .loaded(let today, let list) = services, let mine = HomePoster.service(of: list) {
                HomePoster(
                    greeting: HomeGreeting.make(name: me.displayName, today: today, services: list), service: mine,
                    zoom: zoom, open: openPoster.map { open in { open(mine) } }
                )
                .contextMenu { calendarItem(mine) }
            }
            page
                .padding(.horizontal, 20)
                .pageWide(AdaptiveLayout.wide)
        }
        .padding(.bottom, 48)
    }

    @ViewBuilder
    private func calendarItem(_ service: AppService) -> some View {
        if let addToCalendar, ServiceEvent.make(service) != nil {
            Button { addToCalendar(service) } label: { Label("Agregar al calendario", systemImage: "calendar.badge.plus") }
        }
    }

    private var page: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let banner {
                Label { Text(banner).font(.bsBody(15, .semibold)) } icon: { Image(systemName: "wifi.exclamationmark") }
                    .foregroundStyle(BS.onPaint)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.paintWarning))
                    .padding(.top, 16)
            }
            switch services {
            case .loading:
                greetingBlock(HomeGreeting(hello: helloLine, lead: "Hola", day: "", sub: nil, serviceID: nil), hideLead: true)
                availabilityRow
                ServicesSkeleton()
            case .notInWorship:
                greetingBlock(HomeGreeting(hello: helloLine, lead: "Bienvenido", day: "", sub: nil, serviceID: nil), hideLead: false)
                availabilityRow
                QuietState("Los servicios de Alabanza aparecen aquí cuando formas parte del equipo.", .closed)
            case .failed(let message):
                greetingBlock(HomeGreeting(hello: helloLine, lead: "Hola", day: "", sub: nil, serviceID: nil), hideLead: true)
                availabilityRow
                QuietState(message, .failed, run: retry)
            case .loaded(let today, let list):
                loaded(today: today, list: list)
            }
        }
    }

    @ViewBuilder
    private var availabilityRow: some View {
        if let myAvailability {
            MyAvailabilityEntry(open: myAvailability)
                .padding(.top, 16)
        }
        // «Activa las notificaciones» (N-P1): never before sign-in, only for worship people.
        if invitesPush, me.asksForNotifications {
            PushInviteRow()
                .padding(.top, myAvailability == nil ? 16 : 10)
        }
    }

    private var helloLine: String? {
        me.displayName.split(whereSeparator: \.isWhitespace).first.map { "Hola, \($0)" }
    }

    @ViewBuilder
    private func loaded(today: String, list: [AppService]) -> some View {
        let mine = HomePoster.service(of: list)
        if mine == nil {
            greetingBlock(HomeGreeting.make(name: me.displayName, today: today, services: list), hideLead: false)
        }
        availabilityRow
        if let next = list.first {
            // One under another on a phone; on a wide screen what comes after sits beside the next one.
            PageColumns(gap: 40, lead: 28) {
                VStack(alignment: .leading, spacing: 0) {
                    if mine?.id == next.id {
                        // The poster is this service's own: what it holds goes straight under it, with no second head.
                        ServiceBody(service: next)
                            .padding(.top, 28)
                            .recordsServiceOpen(next.id)
                            .columnWide()
                            .arrives(0, key: next.id, on: "inicio")
                    } else {
                        SheetTitle(text: "Próximo servicio", hairline: true)
                            .padding(.top, 28)
                            .padding(.bottom, 14)
                        ServiceFullCard(service: next, today: today)
                            // MA1 D4: the next service shown whole counts as opened, as the web's hero card.
                            .recordsServiceOpen(next.id)
                            .contextMenu { calendarItem(next) }
                            .litOnce(key: next.id)
                            // Never wider than a page.
                            .columnWide()
                            .arrives(0, key: next.id, on: "inicio")
                    }
                    if adminActions, let openProposal {
                        // A lead's proposal for this service that waits on the admin (Frank, 2026-12-16).
                        NextServicePendingProposal(service: next, open: openProposal)
                            .columnWide()
                    }
                    if adminActions {
                        // This card opens no page, so its admin rows live here (the same as on its page),
                        // folded behind «Opciones del servicio»; keyed on the service so a new one starts closed.
                        NextServiceAdminFold(service: next, today: today)
                            .id(next.id)
                            .columnWide()
                    }
                }
                VStack(alignment: .leading, spacing: 0) {
                    let rest = Array(list.dropFirst()).filter { !onlyMine || $0.isMine }
                    // One line; at the biggest text the filter goes under the name, which stays whole.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) {
                            SheetTitle(text: "Después")
                            Spacer(minLength: 0)
                            MineFilter(onlyMine: $onlyMine)
                        }
                        VStack(alignment: .leading, spacing: 10) {
                            SheetTitle(text: "Después", hairline: true)
                            MineFilter(onlyMine: $onlyMine)
                        }
                    }
                    .padding(.bottom, 4)
                    if rest.isEmpty {
                        QuietState(
                            onlyMine
                                ? "No tienes más servicios asignados en los próximos tres meses."
                                : "No hay más servicios publicados en los próximos tres meses.",
                            .icon("calendar")
                        )
                    }
                    ForEach(ServiceMonth.group(rest)) { month in
                        MonthTitle(text: month.title, count: month.services.count)
                            .padding(.top, 18)
                            .padding(.bottom, 10)
                        // One under another on a phone; a grid of phone-width cards on a wide screen.
                        AdaptiveCardStack {
                            ForEach(month.services) { service in
                                let index = rest.firstIndex { $0.id == service.id } ?? 0
                                Button { open(service) } label: {
                                    ServiceFoldedCard(service: service, today: today)
                                }
                                .buttonStyle(CardPressStyle())
                                .serviceMenu(service, today: today, open: { open(service) }, addToCalendar: addToCalendar)
                                .zoomSource(id: service.id, in: zoom)
                                .arrives(index + 1, key: service.id, on: "inicio")
                            }
                        }
                    }
                }
            }
        } else {
            QuietState("Todavía no hay servicios publicados para los próximos tres meses.", .icon("calendar"))
        }
    }

    private func greetingBlock(_ greeting: HomeGreeting, hideLead: Bool, showSub: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if let hello = greeting.hello {
                Text(hello)
                    .font(.bsBody(17))
                    .foregroundStyle(BS.inkMuted)
            }
            if !hideLead {
                (Text(greeting.lead).foregroundColor(BS.ink) + Text(greeting.day).foregroundColor(BS.positive))
                    .font(.bsDisplay(52, relativeTo: .largeTitle))
                    .lineSpacing(-6)
                    .lineLimit(3)
                    .minimumScaleFactor(0.6)
                    .fixedSize(horizontal: false, vertical: true)
                    .leavesUnderBar()
            }
            if showSub, let sub = greeting.sub, !sub.isEmpty {
                Text(sub)
                    .font(.bsBody(17))
                    .foregroundStyle(BS.ink)
                    .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 16)
    }
}

/// «Enero 2027 · 6», under a section's own title.
struct MonthTitle: View {
    let text: String
    let count: Int

    var body: some View {
        HStack(spacing: 6) {
            Text(text).foregroundStyle(BS.inkMuted)
            Text("\(count)").monospacedDigit().foregroundStyle(BS.inkDim)
        }
        .font(.bsBody(16, .semibold))
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// «Te toca el domingo»: the answer everyone opens the app for, as the poster of that service. It fills the top of the
/// phone in the day's paint and opens the service, which grows out of it.
struct HomePoster: View {
    static let origin = "poster"
    @Environment(\.horizontalSizeClass) private var sizeClass
    let greeting: HomeGreeting
    let service: AppService
    let zoom: Namespace.ID?
    let open: (() -> Void)?

    /// The one the greeting speaks of; nil when none of them is theirs.
    static func service(of list: [AppService]) -> AppService? { list.first(where: \.isMine) }

    var body: some View {
        Button { open?() } label: {
            VStack(alignment: .leading, spacing: 10) {
                PosterLayout(number: ServiceDay.leaf(service.date).day, size: sizeClass == .regular ? 220 : 196) {
                    VStack(alignment: .leading, spacing: 4) {
                        if let hello = greeting.hello {
                            Text(hello).font(.bsBody(18, .semibold))
                        }
                        // The face's own lines stand far apart: two of them, closer.
                        VStack(alignment: .leading, spacing: sizeClass == .regular ? -16 : -13) {
                            Text(greeting.lead.trimmingCharacters(in: .whitespaces))
                            Text(day)
                        }
                        .font(.bsDisplay(sizeClass == .regular ? 72 : 58, relativeTo: .largeTitle))
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                    }
                }
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if let sub = greeting.sub {
                        Text(sub).font(.bsBody(18, .semibold)).fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    if open != nil {
                        Image(systemName: "chevron.right").font(.system(size: 16, weight: .bold))
                    }
                }
            }
            .multilineTextAlignment(.leading)
            .foregroundStyle(BS.onPaint)
            .padding(.horizontal, 20)
            .padding(.top, 10)
            .padding(.bottom, 22)
            .pageWide(AdaptiveLayout.wide)
            .contentShape(Rectangle())
        }
        // It does not sink: it is the top of the page, not something laid on it.
        .buttonStyle(.plain)
        .disabled(open == nil)
        .poster(width: AdaptiveLayout.wide) { ServiceTone(service.kind).paint }
        .zoomSource(id: Self.origin, in: zoom)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityHint(open == nil ? "" : "Abre el servicio")
        .accessibilityAddTraits([.isHeader, .isButton])
    }

    /// The number beside it says which: «domingo», never «domingo 17» twice.
    private var day: String { ["hoy", "mañana"].contains(greeting.day) ? greeting.day : ServiceDay.weekday(service.date) }

    private var spoken: String {
        [greeting.hello, greeting.lead + greeting.day, ServiceDay.longLabel(service.date), greeting.sub]
            .compactMap { $0 }.joined(separator: ", ")
    }
}

/// «Todos / Los míos» as two small pills.
private struct MineFilter: View {
    @Binding var onlyMine: Bool

    var body: some View {
        HStack(spacing: 4) {
            pill("Todos", selected: !onlyMine) { onlyMine = false }
            pill("Los míos", selected: onlyMine) { onlyMine = true }
        }
        .fixedSize()
        .haptic(.pick, trigger: onlyMine)
    }

    private func pill(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button {
            withAnimation(Motion.slide) { action() }
        } label: {
            Text(title)
                .font(.bsBody(14, selected ? .semibold : .regular))
                .padding(.horizontal, 13)
                .frame(minHeight: 32)
                .chosen(selected, in: Capsule())
                // Drawn small beside the title, touched at 44: 8 above and below, and only half the gap to its neighbour.
                .reach(6, sides: 2)
        }
        .buttonStyle(PressStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// A card grows into its page and shrinks back into its place (iOS 18's zoom); on iOS 17 the
/// page slides in as before.
extension View {
    @ViewBuilder
    func zoomSource(id: String, in namespace: Namespace.ID?) -> some View {
        if #available(iOS 18.0, *), let namespace {
            matchedTransitionSource(id: id, in: namespace)
        } else {
            self
        }
    }

    @ViewBuilder
    func zoomDestination(id: String, in namespace: Namespace.ID) -> some View {
        if #available(iOS 18.0, *) {
            navigationTransition(.zoom(sourceID: id, in: namespace))
        } else {
            self
        }
    }
}

// MARK: A pushed page's way back

/// A round glyph over a page's top corner: back, close, or the Biblioteca's «whole screen».
struct PageCornerButton: View {
    let symbol: String
    let label: String
    let action: () -> Void

    init(_ symbol: String, label: String, action: @escaping () -> Void) {
        self.symbol = symbol
        self.label = label
        self.action = action
    }

    /// A page that was pushed goes back with the arrow; the ✕ is for what covers a screen (a sheet, Atril) and for a
    /// choice shown beside its list.
    static func back(_ action: @escaping () -> Void) -> PageCornerButton {
        PageCornerButton("chevron.left", label: "Atrás", action: action)
    }

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 14, weight: .bold))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .floatingGlass(in: Circle())
                .contentShape(Rectangle())
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel(label)
    }
}

extension View {
    /// What floats over a page and is touched: the system's glass where it has it, its material before.
    @ViewBuilder
    func floatingGlass<S: Shape>(in shape: S) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(.regular.interactive(), in: shape)
        } else {
            background(.regularMaterial, in: shape)
        }
    }
}

/// A pushed page (a service, a song): the system's bar, with its own arrow, floating over the page's paint. The arrow keeps
/// everything the system gives it: the swipe from the edge, the long press that lists the pages behind, the glass.
private struct ClosablePage: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    /// Set only on the Biblioteca's chosen song on an iPad, which sits on no stack to pop.
    @Environment(\.closePage) private var closePage
    @Environment(\.pageBesideList) private var besideList
    /// A word at the other end («Editar» on a song, for managers; N-S1 D1).
    var action: PageAction?
    /// The Biblioteca's song on an iPad: a button to put the list away, and the same one to bring it back.
    var songAlone: SongAlone?

    func body(content: Content) -> some View {
        if besideList {
            content
        } else {
            page(content)
        }
    }

    private func page(_ content: Content) -> some View {
        content
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .toolbar(removing: .sidebarToggle)
            .toolbar {
                if let songAlone {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(action: songAlone.toggle) {
                            Image(systemName: songAlone.on ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
                        }
                        .tint(BS.ink)
                        .accessibilityLabel(songAlone.on ? "Mostrar la lista" : "Ver la canción a pantalla completa")
                    }
                }
                if let action {
                    ToolbarItem(placement: .topBarTrailing) { Button(action.label, action: action.perform).tint(BS.ink) }
                }
                if let closePage {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(action: closePage) { Image(systemName: "xmark") }.tint(BS.ink).accessibilityLabel("Cerrar")
                    }
                }
            }
            .posterBar()
            .answersBack { if let closePage { closePage() } else { dismiss() } }
    }
}

/// The keyboard's commands about the page on screen, on every page that draws its own way back: the one on top answers
/// «Volver» (⌘[), no other, and what it holds knows by `pageID` whether it is the one asked.
private struct BackCommand: ViewModifier {
    @Environment(AppShortcuts.self) private var shortcuts: AppShortcuts?
    @Environment(\.ministryShowing) private var ministryShowing
    let back: () -> Void
    /// This page among the ones ⌘[ may leave.
    @State private var page = UUID()
    @State private var onScreen = false

    func body(content: Content) -> some View {
        content
            .environment(\.pageID, page)
            .onAppear { onScreen = true }
            .onDisappear { onScreen = false }
            // Another ministry's page stays built behind the one showing: it is not on screen.
            .onChange(of: onScreen && ministryShowing, initial: true) { _, showing in
                if showing { shortcuts?.pageShown(page) } else { shortcuts?.pageGone(page) }
            }
            .onChange(of: shortcuts?.closes) { _, _ in
                if shortcuts?.topPage == page { back() }
            }
    }
}

/// A pushed page's one action.
struct PageAction {
    let label: String
    let perform: () -> Void
}

extension View {
    func closablePage(action: PageAction? = nil, songAlone: SongAlone? = nil) -> some View {
        modifier(ClosablePage(action: action, songAlone: songAlone))
    }

    /// `back` is what the page's own arrow does, its question about unsaved work included.
    func answersBack(_ back: @escaping () -> Void) -> some View { modifier(BackCommand(back: back)) }
}

// MARK: Leaving a sheet with changes

extension View {
    /// The question every editor asks before it throws away what was typed («Cancelar» with changes).
    func discardDialog(isPresented: Binding<Bool>, discard: @escaping () -> Void) -> some View {
        confirmationDialog("¿Descartar los cambios?", isPresented: isPresented, titleVisibility: .visible) {
            Button("Descartar", role: .destructive, action: discard)
            Button("Seguir editando", role: .cancel) {}
        }
    }
}

extension EnvironmentValues {
    /// A part of a sheet telling it that it holds text nobody saved or sent (its name, and whether it does), so the
    /// sheet asks before it closes. Nil where the screen keeps no such count.
    @Entry var reportUnsaved: ((String, Bool) -> Void)? = nil
}

// MARK: Loading

/// The list's shape while it loads: the next service's card and two folded ones as quiet blocks (the web's `Skeleton`),
/// so the page doesn't jump when the data lands.
struct ServicesSkeleton: View {
    /// The first section's title («Próxima reunión» on Jóvenes).
    var title = "Próximo servicio"
    /// The first card comes whole, with its songs, as on Inicio; a list of days starts folded.
    var whole = true

    var body: some View {
        Group {
            if whole {
                // In Inicio's own two blocks, so the page stays put when it lands.
                PageColumns(gap: 40, lead: 28) {
                    VStack(alignment: .leading, spacing: 0) {
                        heading
                        full
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        SkeletonBlock(width: 120, height: 12)
                            .padding(.bottom, 14)
                        cards(2)
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    heading
                    cards(4)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Cargando servicios")
    }

    private var heading: some View {
        SheetTitle(text: title, hairline: true)
            .padding(.top, 28)
            .padding(.bottom, 12)
    }

    private func cards(_ count: Int) -> some View {
        VStack(spacing: 12) {
            ForEach(0..<count, id: \.self) { _ in folded }
        }
    }

    /// `ServiceHead`'s: the leaf, the day, the hour and the chips.
    private var head: some View {
        HStack(alignment: .top, spacing: 14) {
            SkeletonBlock(width: 58, height: 88, radius: BS.blockRadius)
            VStack(alignment: .leading, spacing: 10) {
                SkeletonBlock(width: 140, height: 22)
                SkeletonBlock(width: 70, height: 14)
                SkeletonBlock(width: 110, height: 20, radius: 10)
            }
            .padding(.top, 2)
            Spacer(minLength: 0)
        }
    }

    /// `ServiceFullCard`'s first screen: the head, a line, and the setlist's rows.
    private var full: some View {
        VStack(alignment: .leading, spacing: 0) {
            head.padding(16)
            VStack(alignment: .leading, spacing: 16) {
                SkeletonBlock(width: 80, height: 12)
                ForEach(0..<4, id: \.self) { row in
                    HStack(spacing: 14) {
                        SkeletonBlock(width: 52, height: 52, radius: 10)
                        VStack(alignment: .leading, spacing: 8) {
                            SkeletonBlock(width: row.isMultiple(of: 2) ? 170 : 130, height: 15)
                            SkeletonBlock(width: 100, height: 12)
                        }
                        Spacer(minLength: 0)
                        SkeletonBlock(width: 38, height: 24, radius: 12)
                    }
                }
            }
            .padding(16)
        }
        .cardSurface()
    }

    /// `ServiceFoldedCard`'s: the head, then who leads and the covers under the day.
    private var folded: some View {
        VStack(alignment: .leading, spacing: 12) {
            head
            VStack(alignment: .leading, spacing: 8) {
                SkeletonBlock(width: 150, height: 22, radius: 11)
                SkeletonBlock(width: 180, height: 28)
            }
            .padding(.leading, 72)
        }
        .padding(16)
        .cardSurface()
    }
}

/// A grey block where something will be, with the web's light passing over it (`.brand-skeleton`). Every block reads the
/// same clock, so the light crosses a whole screen of them at once. Under Reduce Motion it stays still.
struct SkeletonBlock: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var width: CGFloat?
    var height: CGFloat
    var radius: CGFloat = 6

    var body: some View {
        RoundedRectangle(cornerRadius: radius, style: .continuous)
            .fill(BS.skeleton)
            .frame(width: width, height: height)
            .overlay { if !reduceMotion { SkeletonLight() } }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

private struct SkeletonLight: View {
    var body: some View {
        // Half the screen's own rate is plenty for something this soft.
        TimelineView(.animation(minimumInterval: 1 / 30)) { context in
            let turn = context.date.timeIntervalSinceReferenceDate / Motion.shimmer
            let along = CGFloat(turn - turn.rounded(.down))
            GeometryReader { geo in
                LinearGradient(
                    stops: [
                        .init(color: BS.skeletonLight.opacity(0), location: 0.2),
                        .init(color: BS.skeletonLight, location: 0.5),
                        .init(color: BS.skeletonLight.opacity(0), location: 0.8),
                    ],
                    startPoint: UnitPoint(x: 0, y: 0.4), endPoint: UnitPoint(x: 1, y: 0.6)
                )
                .offset(x: geo.size.width * (along * 2 - 1))
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

// The profile sheet («Tu perfil», N-PF1) lives in ProfileViews.swift.

// MARK: Offline

struct OfflineView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        QuietState(model.banner ?? "No pudimos conectar con Backstage.", .offline) { Task { await model.reconnect() } }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(BS.base.ignoresSafeArea())
    }
}
