import SwiftUI

// «Admin» → «Servicios sin publicar» (A-W2 amendment A11, Frank 2026-11-28 «No, también borradores
// ya»): the services that are still drafts, today to +95 days, each opening its own page, where it
// is published and its «Mensajes del servicio» open (A-W3 D1, `PublicationViews.swift`). The «Servicios» list shows only published services (every member read hides drafts),
// so this is the one way a phone reaches a draft's pastor's message, team note and conversation.
// Named «sin publicar», not «Borradores»: the proposals queue right under it already has a
// «Borradores» filter, for the leads' unsent proposals, which is another thing.

// MARK: The entry on the Admin tab

struct DraftServicesEntry: View {
    /// nil while the first read is in flight.
    let drafts: AppModel.DraftServicesLoad?
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("DraftServicesEntry")
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "eye.slash")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.warning)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.warning.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text("Servicios sin publicar")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    Text(subtitle)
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
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.warning.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.warning.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
    }

    private var subtitle: String {
        switch drafts {
        case .loaded(let list):
            switch list.count {
            case 0: return "Ninguno por ahora"
            case 1: return "1 borrador · revisar y publicar"
            default: return "\(list.count) borradores · revisar y publicar"
            }
        case .none, .failed, .forbidden:
            return "Revisar y publicar"
        }
    }
}

// MARK: The list

struct DraftServicesScreen: View {
    let drafts: AppModel.DraftServicesLoad?
    /// True when a read landed (the pull's "done" tap); a kept-stale failure shows the banner.
    let reload: () async -> Bool
    @State private var opened: DraftService?
    @State private var showRoles = false

    var body: some View {
        let _ = Fluidez.hit("DraftServicesScreen")
        ScrollView {
            DraftServicesList(
                drafts: drafts, open: { opened = $0 }, retry: { Task { _ = await reload() } }, openMonth: { showRoles = true }
            )
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Sin publicar")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable {
            _ = await reload()
        }
        // A-W3 D1: a draft opens its own page (publish, team, messages), not the messages sheet.
        .navigationDestination(item: $opened) { service in
            DraftServiceDetail(row: service)
        }
        .navigationDestination(isPresented: $showRoles) {
            MonthRolesScreen(month: MonthRolesController.start(drafts: list, today: CalendarController.cdmxToday(Date())))
        }
    }

    private var list: [DraftService]? {
        if case .loaded(let list) = drafts { return list }
        return nil
    }
}

/// Presentational: the snapshots draw it without a network.
struct DraftServicesList: View {
    let drafts: AppModel.DraftServicesLoad?
    let open: (DraftService) -> Void
    let retry: () -> Void
    var openMonth: () -> Void = {}

    var body: some View {
        let _ = Fluidez.hit("DraftServicesList")
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 6) {
                Text("ADMIN")
                    .font(.bsLabel(11))
                    .tracking(11 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                Text("SIN PUBLICAR")
                    .font(.bsDisplay(28))
                    .tracking(0.56)
                    .foregroundStyle(BS.ink)
                Text("Los líderes aún no ven estos servicios ni reciben avisos. Revisa cada uno, deja sus mensajes listos y publícalo cuando esté.")
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.top, 8)
            switch drafts {
            case .none:
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            case .forbidden:
                QuietState("Los servicios sin publicar son para los admins.", .closed)
            case .failed(let message):
                QuietState(message.isEmpty ? "No se pudo cargar." : message, .failed, run: retry)
            case .loaded(let list) where list.isEmpty:
                QuietState("Todos los servicios de los próximos meses ya están publicados.", .icon("calendar"))
            case .loaded(let list):
                MonthRolesEntry(open: openMonth)
                VStack(spacing: 12) {
                    ForEach(list) { service in
                        Button { open(service) } label: { DraftServiceRow(service: service) }
                            .buttonStyle(CardPressStyle())
                    }
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 32)
    }
}

struct DraftServiceRow: View {
    let service: DraftService

    var body: some View {
        let _ = Fluidez.hit("DraftServiceRow")
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: service.date, tone: ServiceTone(service.kind))
            VStack(alignment: .leading, spacing: 6) {
                Text(service.title.uppercased())
                    .font(.bsDisplay(18))
                    .tracking(0.36)
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                if let time = service.time {
                    Label(time, systemImage: "clock")
                        .font(.bsLabel(12))
                        .foregroundStyle(BS.inkDim)
                }
                // Every voice, so the list is read without opening each service (Frank, 2026-12-26).
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(service.voices) { line in
                        (Text("\(line.seat)  ").font(.bsLabel(12)).foregroundColor(BS.inkDim)
                            + Text(line.names).font(.bsBody(14, line.leads ? .semibold : .regular)).foregroundColor(line.leads ? BS.ink : BS.inkMuted))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.system(size: 13, weight: .semibold))
                .foregroundStyle(BS.inkDim)
                .padding(.top, 6)
        }
        .padding(.vertical, 14)
        .padding(.leading, 16)
        .padding(.trailing, 14)
        .cardSurface(tone: ServiceTone(service.kind))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Revisar y publicar")
    }
}
