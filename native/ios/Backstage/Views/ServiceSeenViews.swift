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

extension View {
    /// Records that the person saw this service whole (its page, Inicio's next service, the Calendario's day).
    /// Throttled per service in the model; never on a long-press preview.
    func recordsServiceOpen(_ roleId: String) -> some View {
        modifier(RecordsServiceOpen(roleId: roleId))
    }
}

private struct RecordsServiceOpen: ViewModifier {
    /// Optional: a test draws Inicio's screen with no model (`SnapshotTests`), and then nothing is recorded.
    @Environment(AppModel.self) private var model: AppModel?
    let roleId: String

    func body(content: Content) -> some View {
        content
            .onAppear { model?.recordServiceOpened(roleId: roleId) }
            // The same spot can show another service (Inicio's next one after a refresh).
            .onChange(of: roleId) { _, now in model?.recordServiceOpened(roleId: now) }
    }
}

// MARK: The one-time notice (D8)

extension View {
    /// Inicio's sheet «Tu actividad en Backstage», asked once per launch; only for worship members.
    func activityNotice(for me: Me) -> some View {
        modifier(ActivityNoticeHost(me: me))
    }
}

private struct ActivityNoticeHost: ViewModifier {
    @Environment(AppModel.self) private var model
    let me: Me
    @State private var showing = false

    func body(content: Content) -> some View {
        content
            .task {
                guard me.sharesActivity else { return }
                if await model.activityNoticeShows() { showing = true }
            }
            .sheet(isPresented: $showing) {
                ActivityNoticeSheet { showing = false }
            }
    }
}

/// «Entendido» keeps the sheet until the server answers ok; a failure says so in place (the client mutation
/// invariant). It cannot be swiped away: the server keeps showing it until it is dismissed.
struct ActivityNoticeSheet: View {
    @Environment(AppModel.self) private var model
    let done: () -> Void
    @State private var saving = false
    @State private var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Image(systemName: "eye")
                .font(.system(size: 18))
                .foregroundStyle(BS.accent)
                .frame(width: 40, height: 40)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BS.accent.opacity(0.14)))
            Text(MemberActivityCopy.noticeTitle)
                .font(.bsBody(22, .semibold))
                .foregroundStyle(BS.ink)
            Text(MemberActivityCopy.noticeBody)
                .font(.bsBody(16))
                .foregroundStyle(BS.inkMuted)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            if failed {
                Text(MemberActivityCopy.noticeFailed)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.negative)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button {
                Task { await dismissNotice() }
            } label: {
                if saving { ProgressView().tint(BS.base) } else { Text(MemberActivityCopy.noticeAction) }
            }
            .buttonStyle(BrandButtonStyle())
            .disabled(saving)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(BS.base.ignoresSafeArea())
        .presentationDetents([.medium])
        .presentationDragIndicator(.hidden)
        .interactiveDismissDisabled(true)
    }

    private func dismissNotice() async {
        guard !saving else { return }
        saving = true
        failed = false
        defer { saving = false }
        if await model.dismissActivityNotice() {
            done()
        } else {
            failed = true
        }
    }
}

// MARK: The profile's line (D8)

/// Under «Perfil», only for worship members.
struct ActivityProfileFooter: View {
    let me: Me

    var body: some View {
        if me.sharesActivity {
            Text(MemberActivityCopy.profileLine)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 4)
        }
    }
}
