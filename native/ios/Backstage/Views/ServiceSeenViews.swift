import SwiftUI

// «Actividad detallada» on the iPhone (MA1 spec D4, D6, D8, D10): «Quién ya lo vio» on a service's page for
// admins, «abrió el servicio» when a service is shown whole, and the one-time notice on Inicio. The rules and
// words live in `API/ServiceSeen.swift` and `API/MemberActivity.swift`; these views only draw them.

// MARK: «Quién ya lo vio» (admins)

/// Read once per page; any refusal or failure (403, 404, 503, offline) draws nothing.
struct ServiceSeenSection: View {
    @Environment(AppModel.self) private var model
    let roleId: String
    @State private var load: ServiceSeenLoad?

    var body: some View {
        let _ = Fluidez.hit("ServiceSeenSection")
        // A stack even when empty, so its `.task` runs (an empty `Group` may never appear).
        VStack(alignment: .leading, spacing: 0) {
            if ServiceAdminActions.shown(model), case .loaded(let read)? = load, !read.people.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: ServiceSeenCopy.title, hairline: true)
                    Text(ServiceSeenCopy.count(read))
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.ink)
                        .monospacedDigit()
                    VStack(spacing: 0) {
                        ForEach(Array(read.people.enumerated()), id: \.element.id) { index, person in
                            if index > 0 {
                                Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1).padding(.leading, 14)
                            }
                            row(person)
                        }
                    }
                    .cardSurface()
                }
                .padding(.top, 6)
            }
        }
        .task(id: roleId) {
            guard ServiceAdminActions.shown(model) else { return }
            load = await model.serviceViews(roleId: roleId)
        }
    }

    private func row(_ person: ServiceSeenPerson) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: person.seen ? "eye" : "eye.slash")
                .font(.system(size: 14))
                .foregroundStyle(person.seen ? BS.accent : BS.inkDim)
                .frame(width: 20)
            VStack(alignment: .leading, spacing: 2) {
                Text(person.name)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(1)
                Text(person.seat)
                    .font(.bsBody(13))
                    .foregroundStyle(BS.inkDim)
                    .lineLimit(1)
                Text(ServiceSeenCopy.mark(person))
                    .font(.bsBody(14))
                    .foregroundStyle(person.seen ? BS.inkMuted : BS.inkDim)
                    .monospacedDigit()
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }
}

// MARK: «Abrió el servicio» (D4)

extension EnvironmentValues {
    /// Off where a service shows only because the screen had to show something (another month beside the Calendario's
    /// list): nobody opened it.
    @Entry var countsAsOpened = true
}

extension View {
    /// Records that the person saw this service whole (its page, Inicio's next service, the Calendario's day, an
    /// aviso's on an iPad).
    /// Throttled per service in the model; never on a long-press preview, nor where `countsAsOpened` is off.
    /// `after`: only once it has been showing that many seconds (the other day of Inicio's weekend, `HomeHead`).
    func recordsServiceOpen(_ roleId: String, after: Double = 0) -> some View {
        modifier(RecordsServiceOpen(roleId: roleId, after: after))
    }
}

private struct RecordsServiceOpen: ViewModifier {
    /// Optional: a test draws Inicio's screen with no model (`SnapshotTests`), and then nothing is recorded.
    @Environment(AppModel.self) private var model: AppModel?
    @Environment(\.countsAsOpened) private var counts
    let roleId: String
    var after: Double = 0

    private var opened: String? { counts ? roleId : nil }

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("RecordsServiceOpen")
        content
            .onAppear { if after <= 0 { record(opened) } }
            // The same spot can show another service (Inicio's next one after a refresh), or the one it shows be chosen.
            .onChange(of: opened) { _, now in if after <= 0 { record(now) } }
            // The one that has to be stayed on: leaving it, or the screen, before then cancels the wait.
            .task(id: opened) {
                guard after > 0, let opened else { return }
                try? await Task.sleep(for: .seconds(after))
                guard !Task.isCancelled else { return }
                record(opened)
            }
    }

    private func record(_ id: String?) {
        if let id { model?.recordServiceOpened(roleId: id) }
    }
}

// The one-time notice (D8) was removed on 2026-12-15 at Frank's request: the profile's line below is the
// one place that says what admins see. The server's notice door answers `{ show: false }` for older builds.

// MARK: The profile's line (D8)

/// Under «Perfil», only for worship members.
struct ActivityProfileFooter: View {
    let me: Me

    var body: some View {
        let _ = Fluidez.hit("ActivityProfileFooter")
        if me.sharesActivity {
            Text(MemberActivityCopy.profileLine)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 4)
        }
    }
}
