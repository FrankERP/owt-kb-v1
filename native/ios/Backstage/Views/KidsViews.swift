import SwiftUI

// The Kids tab on the iPhone (ADR-0091 K1, spec D0, D6): the web's `/kids` for a volunteer, the next published
// Sundays with «Te toca»; «Planear Kids» for a manager, and the tab's root IS the planner for a manager who is not a
// Kids member (the web's `sectionHome`). Drawn in the app's day-card language: the Sunday's leaf and rail, the seat
// labels in small caps, «tú» in green.

enum KidsRoute: Hashable {
    case planner
    case myAvailability
}

struct KidsTab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    let me: Me
    let controller: KidsController
    /// «Mi disponibilidad» from the profile is pushed here when the person has neither Inicio nor Jóvenes (D6).
    let opensAvailability: Bool
    let profile: () -> Void
    @State private var path: [KidsRoute] = []
    @State private var refreshes = 0

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if MainDestinations.kidsOpensPlanner(me) {
                    // A Kids manager who is not a volunteer: the planner is the tab (D0, A1).
                    KidsPlannerScreen(root: true, me: me, profile: profile) { Task { await model.refreshMe() } }
                } else {
                    ScrollView {
                        if me.invitesPush(on: .kids) {
                            PushInviteRow()
                                .padding(.horizontal, 20)
                                .padding(.top, 12)
                        }
                        KidsHomeScreen(
                            phase: controller.phase,
                            reloadFailed: controller.reloadFailed,
                            availability: { openAvailability() },
                            plan: { if !path.contains(.planner) { path.append(.planner) } },
                            retry: { Task { await controller.retry() } }
                        )
                    }
                    .background(BS.base.ignoresSafeArea())
                    .safeAreaInset(edge: .top, spacing: 0) { TopBar(me: me, profile: profile) }
                    .refreshable {
                        await controller.reload()
                        refreshes += 1
                    }
                    .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
                    .toolbar(.hidden, for: .navigationBar)
                    .task {
                        controller.attach(.live(model))
                        await controller.loadIfNeeded()
                    }
                    .onChange(of: scenePhase) { _, phase in
                        if phase == .active { Task { await controller.refreshIfStale() } }
                    }
                }
            }
            .navigationDestination(for: KidsRoute.self) { route in
                switch route {
                case .planner:
                    KidsPlannerScreen(root: false, me: me, profile: profile) {
                        Task {
                            await controller.reload()
                            await model.refreshMe()
                        }
                    }
                case .myAvailability:
                    MyAvailabilityScreen()
                }
            }
        }
        .sensoryFeedback(trigger: path) { old, new in new.count > old.count ? .impact(weight: .light) : nil }
        .task { await model.myAvailability.loadIfNeeded() }
        // On first appearance too: a request made before this tab existed is still taken.
        .task(id: model.myAvailabilityRequests) {
            if opensAvailability, model.consumeMyAvailabilityRequest() { openAvailability() }
        }
    }

    private func openAvailability() {
        guard path.last != .myAvailability else { return }
        path.append(.myAvailability)
    }
}

/// The tab's content (the web's `/kids`), apart from the controller so a test can draw it.
struct KidsHomeScreen: View {
    let phase: KidsController.Phase
    var reloadFailed = false
    let availability: () -> Void
    let plan: () -> Void
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if reloadFailed {
                HStack(spacing: 10) {
                    Image(systemName: "wifi.exclamationmark")
                    Text("No pudimos actualizar los domingos.").font(.bsBody(14))
                }
                .foregroundStyle(BS.warning)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(alignment: .leading) { Rectangle().fill(BS.warning).frame(width: 2) }
                .padding(.top, 16)
            }
            Text(KidsCopy.title)
                .font(.bsDisplay(52, relativeTo: .largeTitle))
                .bigTitle()
                .foregroundStyle(BS.ink)
                .padding(.top, 28)
                .accessibilityAddTraits(.isHeader)
            if case .loaded(let body) = phase, let lede = Self.lede(body) {
                lede.font(.bsBody(17)).fixedSize(horizontal: false, vertical: true).padding(.top, 8)
            }
            HStack(spacing: 8) {
                Button(action: availability) { Label("Mi disponibilidad", systemImage: "calendar.badge.minus") }
                    .buttonStyle(JovenesQuietStyle())
                if case .loaded(let body) = phase, body.canPlan {
                    Button(action: plan) { Label("Planear Kids", systemImage: "calendar") }
                        .buttonStyle(JovenesQuietStyle())
                }
            }
            .padding(.top, 18)
            switch phase {
            case .loading:
                ServicesSkeleton(title: "Próximos domingos").accessibilityLabel("Cargando domingos")
            case .unavailable:
                quiet(KidsCopy.unavailable)
            case .failed:
                VStack(alignment: .leading, spacing: 16) {
                    quiet(KidsCopy.failed)
                    Button("Intentar de nuevo", action: retry).buttonStyle(BrandButtonStyle())
                }
            case .loaded(let body):
                loaded(body)
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 48)
    }

    /// «4 domingos publicados · Te toca el 14».
    static func lede(_ body: KidsMemberBody) -> Text? {
        guard !body.sundays.isEmpty else { return nil }
        let count = body.sundays.count
        var text = Text(count == 1 ? "1 domingo publicado" : "\(count) domingos publicados").foregroundColor(BS.inkMuted)
        if let next = body.sundays.first(where: { !$0.mine.isEmpty }) {
            let day = Int(next.date.suffix(2)) ?? 0
            text = text + Text(" · ").foregroundColor(BS.inkMuted) + Text("Te toca el \(day)").foregroundColor(BS.positive)
        }
        return text
    }

    @ViewBuilder
    private func loaded(_ body: KidsMemberBody) -> some View {
        SheetTitle(text: "Próximos domingos", hairline: true, count: body.sundays.isEmpty ? nil : body.sundays.count)
            .padding(.top, 28)
            .padding(.bottom, 12)
        if body.sundays.isEmpty {
            VStack(spacing: 12) {
                Image(systemName: "calendar.badge.exclamationmark").font(.system(size: 26)).foregroundStyle(BS.inkDim)
                Text(KidsCopy.noSundays)
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(.center)
            }
            .padding(.vertical, 44)
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.16), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            )
        } else {
            VStack(spacing: 12) {
                ForEach(body.sundays) { sunday in
                    KidsMemberSundayCard(sunday: sunday, today: body.today)
                }
            }
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .padding(.vertical, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// One published Sunday for a volunteer (the web's `/kids` card): the leaf, «Te toca», the four seats.
struct KidsMemberSundayCard: View {
    let sunday: KidsMemberSunday
    let today: String

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: sunday.date, tone: .sunday)
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(KidsCopy.sunday(sunday.date))
                        .font(.bsDisplay(22))
                        .foregroundStyle(BS.ink)
                    if let countdown = ServiceDay.countdown(from: today, to: sunday.date) {
                        Text(countdown).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    }
                }
                if !sunday.mine.isEmpty {
                    Text(KidsCopy.turn(sunday.mine))
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.positive)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 5)
                        .background(Capsule().fill(BS.positive.opacity(0.10)))
                        .overlay(Capsule().strokeBorder(BS.positive.opacity(0.35), lineWidth: 1))
                }
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(sunday.seats) { seat in
                        HStack(alignment: .firstTextBaseline, spacing: 10) {
                            Text(seat.label.uppercased())
                                .font(.bsLabel(11))
                                .tracking(1.4)
                                .foregroundStyle(seat.mine ? BS.positive : BS.inkDim)
                                .frame(width: 112, alignment: .leading)
                            if let pair = seat.pair {
                                Text(pair)
                                    .font(.bsBody(16, seat.mine ? .semibold : .regular))
                                    .foregroundStyle(seat.mine ? BS.positive : BS.ink)
                            } else {
                                Text("Sin asignar").font(.bsBody(16)).italic().foregroundStyle(BS.inkDim)
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            .padding(.vertical, 4)
        }
        .padding(14)
        .cardSurface(tone: .sunday)
    }
}
