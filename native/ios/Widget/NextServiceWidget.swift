import SwiftUI
import WidgetKit

// Your next service on the Home Screen and the Lock Screen (native/ios/WIDGET.md). It draws what the app left in their
// App Group (`NextServicePlan`): no network, no session, no rule of its own.

@main
struct BackstageWidgets: WidgetBundle {
    var body: some Widget {
        NextServiceWidget()
    }
}

struct NextServiceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NextServiceStore.kind, provider: NextServiceProvider()) { entry in
            NextServiceView(entry: entry)
                .widgetURL(entry.service.flatMap { NextServiceLink.url($0.id) })
                .containerBackground(WidgetInk.base, for: .widget)
        }
        .configurationDisplayName("Tu próximo servicio")
        .description("El día, cuánto falta y tu lugar.")
        .supportedFamilies([.systemSmall, .accessoryRectangular, .accessoryInline])
    }
}

struct NextServiceEntry: TimelineEntry {
    let date: Date
    let service: NextServicePlan.Service?
    /// With no service: that they serve in none, or empty when signed out or too long without opening the app.
    let words: String

    static let nothing = NextServiceEntry(date: Date(), service: nil, words: "")

    /// The gallery's, where there may be nothing of theirs yet: an invented one.
    static let sample = NextServiceEntry(
        date: Date(),
        service: .init(id: "", weekday: "Dom", day: "10", month: "ene", spokenDay: "domingo 10 de enero", title: "Domingo", time: "11:00", seat: "Keys"),
        words: "En 3 días"
    )
}

struct NextServiceProvider: TimelineProvider {
    func placeholder(in context: Context) -> NextServiceEntry { .sample }

    func getSnapshot(in context: Context, completion: @escaping (NextServiceEntry) -> Void) {
        completion(context.isPreview ? .sample : entries().first ?? .nothing)
    }

    /// Everything it will say until the app is opened again: the app asks for a new timeline each time it reads.
    func getTimeline(in context: Context, completion: @escaping (Timeline<NextServiceEntry>) -> Void) {
        let ahead = entries()
        completion(Timeline(entries: ahead.isEmpty ? [.nothing] : ahead, policy: .never))
    }

    private func entries() -> [NextServiceEntry] {
        let now = Date()
        guard let plan = NextServiceStore.read() else { return [] }
        return plan.ahead(of: now).map { moment in
            NextServiceEntry(
                date: max(moment.from, now),
                service: moment.service.flatMap { plan.services.indices.contains($0) ? plan.services[$0] : nil },
                words: moment.words
            )
        }
    }
}

/// The few colours it needs, `BS`'s own (`Theme.swift`, which draws the whole app and is not compiled here).
private enum WidgetInk {
    static let base = role(dark: (9, 11, 15), light: (245, 246, 248))
    static let ink = role(dark: (236, 240, 245), light: (17, 21, 28))
    /// «Hoy», «Mañana»: words, not something to touch, so never the cyan.
    static let muted = role(dark: (204, 211, 221), light: (45, 54, 68))
    static let dim = role(dark: (160, 169, 183), light: (82, 92, 108))
    static let mine = role(dark: (55, 245, 138), light: (10, 98, 60))

    private static func role(dark: (Double, Double, Double), light: (Double, Double, Double)) -> Color {
        Color(uiColor: UIColor { traits in
            let c = traits.userInterfaceStyle == .light ? light : dark
            return UIColor(red: c.0 / 255, green: c.1 / 255, blue: c.2 / 255, alpha: 1)
        })
    }
}

private struct NextServiceView: View {
    @Environment(\.widgetFamily) private var family
    let entry: NextServiceEntry

    var body: some View {
        if let service = entry.service {
            switch family {
            case .accessoryInline:
                Text([NextServicePlan.inline(entry.words), service.time].compactMap { $0 }.joined(separator: " · "))
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 1) {
                    Text(entry.words).font(.headline).widgetAccentable()
                    Text(when(service)).font(.subheadline)
                    Text(place(service)).font(.subheadline).foregroundStyle(.secondary).privacySensitive()
                }
                .lineLimit(1)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken(service))
            default:
                home(service)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(spoken(service))
            }
        } else {
            nothing
        }
    }

    private func home(_ service: NextServicePlan.Service) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(entry.words)
                .font(.custom("Urbanist-SemiBold", size: 14, relativeTo: .subheadline))
                .foregroundStyle(WidgetInk.muted)
            Spacer(minLength: 4)
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(service.day)
                    .font(.custom("AdventPro-SemiBold", size: 44, relativeTo: .largeTitle))
                    .foregroundStyle(WidgetInk.ink)
                VStack(alignment: .leading, spacing: 0) {
                    Text(service.weekday)
                    Text(service.month)
                }
                .font(.custom("Urbanist-SemiBold", size: 13, relativeTo: .footnote))
                .foregroundStyle(WidgetInk.dim)
            }
            if service.ownTitle != nil || service.time != nil {
                // The hour first: one line, and it is the name that can go without its end.
                Text([service.time, service.ownTitle].compactMap { $0 }.joined(separator: " · "))
                    .font(.custom("Urbanist-SemiBold", size: 15, relativeTo: .subheadline))
                    .foregroundStyle(WidgetInk.ink)
            }
            Text(seat(service))
                .font(.custom("Urbanist-SemiBold", size: 13, relativeTo: .footnote))
                .foregroundStyle(WidgetInk.mine)
                .privacySensitive()
        }
        .lineLimit(1)
        .minimumScaleFactor(0.7)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var nothing: some View {
        let none = !entry.words.isEmpty
        if family == .accessoryInline {
            Text(none ? entry.words : "Abre Backstage")
        } else {
            Text(none ? entry.words : "Abre Backstage para ver tu próximo servicio")
                .font(.custom("Urbanist-SemiBold", size: 14, relativeTo: .subheadline))
                .foregroundStyle(family == .systemSmall ? WidgetInk.dim : .primary)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    private func when(_ service: NextServicePlan.Service) -> String {
        ["\(service.weekday) \(service.day) \(service.month)", service.time].compactMap { $0 }.joined(separator: " · ")
    }

    private func seat(_ service: NextServicePlan.Service) -> String { service.seat.isEmpty ? "Te toca" : "Tú · \(service.seat)" }

    private func place(_ service: NextServicePlan.Service) -> String {
        [service.ownTitle, seat(service)].compactMap { $0 }.joined(separator: " · ")
    }

    private func spoken(_ service: NextServicePlan.Service) -> String {
        [entry.words, service.ownTitle, service.spokenDay, service.time, seat(service)].compactMap { $0 }.joined(separator: ", ")
    }
}
