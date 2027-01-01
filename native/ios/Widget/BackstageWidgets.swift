import SwiftUI
import WidgetKit

// The three widgets (native/ios/WIDGET.md): your next service, its setlist, your dates. They draw what the app left in their
// App Group (`NextServicePlan`): no network, no session, no rule of their own. What they look like is in `Drawing`.

@main
struct BackstageWidgets: WidgetBundle {
    var body: some Widget {
        NextServiceWidget()
        SetlistWidget()
        DatesWidget()
    }
}

struct NextServiceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NextServiceStore.Kind.next, provider: PlanProvider(part: .next)) { entry in
            WidgetShell(entry: entry) { NextServiceContent(face: entry.face) }
        }
        .configurationDisplayName("Tu próximo servicio")
        .description("El día, cuánto falta y tu lugar.")
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryInline, .accessoryRectangular, .accessoryCircular])
        .contentMarginsDisabled()
    }
}

struct SetlistWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NextServiceStore.Kind.setlist, provider: PlanProvider(part: .setlist)) { entry in
            WidgetShell(entry: entry) { SetlistContent(entry: entry) }
        }
        .configurationDisplayName("Setlist")
        .description("Las canciones de tu próximo servicio, en orden y con su tono.")
        .supportedFamilies([.systemMedium, .systemLarge, .systemExtraLarge])
        .contentMarginsDisabled()
    }
}

struct DatesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: NextServiceStore.Kind.dates, provider: PlanProvider(part: .dates)) { entry in
            WidgetShell(entry: entry) { DatesContent(face: entry.face) }
        }
        .configurationDisplayName("Tus fechas")
        .description("Los días que te tocan. Más arriba, más cerca.")
        .supportedFamilies([.systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

// MARK: What each one draws

struct PlanEntry: TimelineEntry {
    let date: Date
    let face: NextServiceFace
    /// The day of the weekend the person chose on the Setlist.
    let chosen: Int?
}

/// It tells the drawing how the system wants it: in colour or in one tint, with its card or without.
private struct WidgetShell<Content: View>: View {
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.showsWidgetContainerBackground) private var hasCard
    @Environment(\.colorScheme) private var scheme
    let entry: PlanEntry
    @ViewBuilder let content: Content

    private var look: WidgetLook { mode == .accented ? .tinted : mode == .vibrant ? .vibrant : .full }
    /// In one tint the system takes the card away too, but lays its own glass, so the blocks still reach the edge.
    private var bare: Bool { !hasCard && look != .tinted }

    var body: some View {
        content
            .environment(\.widgetLook, look)
            .environment(\.widgetBare, bare)
            // With no card the words stand on black, in StandBy, whatever the appearance.
            .environment(\.colorScheme, bare ? .dark : scheme)
            // Whatever is not a link of its own opens the service that is showing.
            .widgetURL(entry.face.setlist(chosen: entry.chosen).flatMap { NextServiceLink.url($0.id) })
            .containerBackground(for: .widget) { WidgetPaint(dark: scheme == .dark).card }
    }
}

private struct NextServiceContent: View {
    @Environment(\.widgetFamily) private var family
    let face: NextServiceFace

    var body: some View {
        switch family {
        case .accessoryInline: NextServiceInline(face: face)
        case .accessoryRectangular: NextServiceRectangular(face: face)
        case .accessoryCircular: NextServiceCircular(face: face)
        default:
            if let service = face.next {
                if family == .systemMedium { NextServiceMedium(face: face, service: service) } else { NextServiceSmall(face: face, service: service) }
            } else {
                WidgetNothing(closed: face.isClosed, wide: family == .systemMedium)
            }
        }
    }
}

private struct SetlistContent: View {
    @Environment(\.widgetFamily) private var family
    let entry: PlanEntry

    var body: some View {
        if let service = entry.face.setlist(chosen: entry.chosen) {
            SetlistWidgetView(
                face: entry.face, service: service, size: family == .systemExtraLarge ? .extraLarge : family == .systemLarge ? .large : .medium
            )
        } else {
            WidgetNothing(closed: entry.face.isClosed, wide: true)
        }
    }
}

private struct DatesContent: View {
    @Environment(\.widgetFamily) private var family
    let face: NextServiceFace

    var body: some View {
        if face.next != nil {
            DatesWidgetView(face: face, large: family == .systemLarge)
        } else {
            WidgetNothing(closed: face.isClosed, wide: true)
        }
    }
}

// MARK: When

/// What the app left, cut into the moments at which this widget changes.
struct PlanProvider: TimelineProvider {
    enum Part { case next, setlist, dates }
    let part: Part

    /// As many as are drawn ahead. Two weeks of them are some two hundred on a full month, nearly all the last hours of
    /// services still far: those are drawn when they come near.
    private static let most = 48

    func placeholder(in context: Context) -> PlanEntry { sample }

    func getSnapshot(in context: Context, completion: @escaping (PlanEntry) -> Void) {
        completion(context.isPreview ? sample : entries(context.family).first ?? .init(date: Date(), face: .closed(Date()), chosen: nil))
    }

    /// Everything it will say until the app is opened again: the app asks for a new timeline each time it reads.
    func getTimeline(in context: Context, completion: @escaping (Timeline<PlanEntry>) -> Void) {
        let all = entries(context.family)
        // Asked for again with moments still in hand, since the system takes its time.
        // And soon when the plan is there but the phone, just turned on, does not let it be read yet.
        let policy: TimelineReloadPolicy = NextServiceStore.isLocked() ? .after(Date().addingTimeInterval(15 * 60))
            : all.count > Self.most ? .after(all[Self.most - 12].date) : .never
        completion(Timeline(entries: Array(all.prefix(Self.most)), policy: policy))
    }

    private var sample: PlanEntry { PlanEntry(date: Date(), face: WidgetSample.face(Date()), chosen: nil) }

    private func entries(_ family: WidgetFamily) -> [PlanEntry] {
        let now = Date()
        let faces = NextServiceStore.read()?.faces(from: now) ?? [.closed(now)]
        let pick = part == .setlist && !NextServiceStore.isLocked()
            ? SetlistDay.current(today: faces.first.flatMap { $0.isClosed ? nil : $0.today }) : nil
        return changes(faces, family, pick).map { PlanEntry(date: $0.from, face: $0, chosen: pick?.day(on: $0.today)) }
    }

    private func changes(_ faces: [NextServiceFace], _ family: WidgetFamily, _ pick: SetlistDay.Pick?) -> [NextServiceFace] {
        /// The songs that show, and the tabs beside them: a choice lasts the day it was made, so midnight may change them.
        func songs(_ face: NextServiceFace) -> [String?] { [face.next?.id, face.setlist(chosen: pick?.day(on: face.today))?.id, face.words.isEmpty ? "" : nil] }
        return switch part {
        case .next: faces
        // Only the iPad's widest says how long until it.
        case .setlist where family != .systemExtraLarge: faces.changing(songs)
        case .setlist: faces.changing { songs($0) + [$0.words] }
        case .dates: faces.changing { [$0.next?.id ?? $0.words, String($0.today)] }
        }
    }
}
