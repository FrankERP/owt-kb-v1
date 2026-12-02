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
    @State private var refreshes = 0

    var body: some View {
        ScrollView {
            DraftServicesList(drafts: drafts, open: { opened = $0 }, retry: { Task { _ = await reload() } })
        }
        .background(BS.base.ignoresSafeArea())
        .navigationTitle("Sin publicar")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .refreshable {
            if await reload() { refreshes += 1 }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
        // A-W3 D1: a draft opens its own page (publish, team, messages), not the messages sheet.
        .navigationDestination(item: $opened) { service in
            DraftServiceDetail(row: service)
        }
    }
}

/// Presentational: the snapshots draw it without a network.
struct DraftServicesList: View {
    let drafts: AppModel.DraftServicesLoad?
    let open: (DraftService) -> Void
    let retry: () -> Void

    var body: some View {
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
                quiet("Los servicios sin publicar son para los admins.")
            case .failed(let message):
                VStack(spacing: 12) {
                    quiet(message.isEmpty ? "No se pudo cargar." : message)
                    Button("Intentar de nuevo", action: retry).buttonStyle(BrandButtonStyle()).padding(.horizontal, 40)
                }
            case .loaded(let list) where list.isEmpty:
                quiet("Todos los servicios de los próximos meses ya están publicados.")
            case .loaded(let list):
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

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 40)
    }
}

struct DraftServiceRow: View {
    let service: DraftService

    var body: some View {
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
                Text(service.leads.isEmpty ? "Sin líder" : joinNames(service.leads))
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                Label("Revisar y publicar", systemImage: "paperplane")
                    .font(.bsLabel(12))
                    .foregroundStyle(BS.accent)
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
    }
}
