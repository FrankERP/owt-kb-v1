import SwiftUI

/// The words of «Sin conexión» (Frank 2026-12-13), apart from the views so a test can read them.
enum OfflineCopy {
    static let title = "Sin conexión"
    static let retry = "Reintentar"
    static let nothingShown = "Revisa tu internet. Lo intentamos de nuevo solos cuando vuelva."

    /// «Mostrando lo guardado hace 2 h»; with nothing read yet, the hint alone.
    static func detail(shownSince: Date?, now: Date) -> String {
        guard let shownSince else { return nothingShown }
        return "Mostrando lo guardado \(ago(shownSince, now: now))"
    }

    /// «hace un momento», «hace 5 min», «hace 2 h», «hace 1 día», «hace 3 días».
    static func ago(_ date: Date, now: Date) -> String {
        let seconds = max(0, now.timeIntervalSince(date))
        let minutes = Int(seconds / 60)
        let hours = minutes / 60
        let days = hours / 24
        if minutes < 1 { return "hace un momento" }
        if hours < 1 { return "hace \(minutes) min" }
        if days < 1 { return "hace \(hours) h" }
        return days == 1 ? "hace 1 día" : "hace \(days) días"
    }
}

/// The strip over every tab while the app shows what it last read (Frank 2026-12-13): what is on screen may be
/// old, and a tap tries again. It also tries again by itself when the connection comes back.
struct OfflineStrip: View {
    let shownSince: Date?
    var trying = false
    let retry: () -> Void

    var body: some View {
        let _ = Fluidez.hit("OfflineStrip")
        TimelineView(.periodic(from: .now, by: 60)) { context in
            HStack(spacing: 10) {
                Image(systemName: "wifi.slash")
                    .font(.system(size: 15, weight: .semibold))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text(OfflineCopy.title)
                        .font(.bsBody(14, .semibold))
                    Text(OfflineCopy.detail(shownSince: shownSince, now: context.date))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(2)
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 8)
                Button(action: retry) {
                    if trying {
                        ProgressView().tint(BS.warning)
                    } else {
                        Text(OfflineCopy.retry).font(.bsBody(14, .semibold))
                    }
                }
                .buttonStyle(WordButtonStyle())
                .disabled(trying)
                .frame(minWidth: 44, minHeight: 44)
                .accessibilityLabel(trying ? "Intentando conectar" : OfflineCopy.retry)
            }
            .foregroundStyle(BS.warning)
            .padding(.leading, 16)
            .padding(.trailing, 10)
            .padding(.vertical, 4)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(alignment: .bottom) {
                Rectangle().fill(BS.warning.opacity(0.35)).frame(height: 1)
            }
            .background(BS.card.ignoresSafeArea(edges: .top))
        }
    }
}
