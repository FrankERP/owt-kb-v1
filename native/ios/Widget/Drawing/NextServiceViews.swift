import SwiftUI
import WidgetKit
#if WIDGET_TESTS
@testable import Backstage
#endif

// «Tu próximo servicio»: the day is a poster that reaches the edge. Small, medium, and the three of the Lock Screen.

struct NextServiceSmall: View {
    let face: NextServiceFace
    let service: NextServicePlan.Service

    var body: some View {
        WidgetSheet(drawn: WidgetDrawn.small) { pen, size in
            let room = size.width - pen.poster(32)
            VStack(spacing: 0) {
                day(pen, room: room)
                    .frame(width: size.width, height: pen.poster(94), alignment: .bottomLeading)
                    .dayBlock(service.kind, pen, from: UnitPoint(x: 0, y: 0.4), to: UnitPoint(x: 1, y: 0.6))
                    .posterCorners(pen)
                low(service.title == nil ? pen : pen.growing(atMost: 1.1), room: room)
                    .frame(width: size.width, alignment: .leading)
                    .frame(maxHeight: .infinity)
                    .lit(service.kind, pen)
            }
        }
        .said { WidgetWords.spokenNext(service, words: face.words, seat: $0) }
    }

    private func day(_ pen: WidgetPen, room: CGFloat) -> some View {
        let figure = pen.poster(74)
        let left = room + pen.poster(6) - pen.poster(9) - WidgetType.display.width(service.day, figure)
        let name = service.weekdayName.uppercased()
        let size = WidgetType.display.fitting(name, pen.poster(22), in: left)
        return HStack(alignment: .bottom, spacing: pen.poster(9)) {
            Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
            VStack(alignment: .leading, spacing: pen.poster(9)) {
                Text(service.month.uppercased()).face(.label, pen.still(11), pen.paint.onDay, tracking: 0.16).capHigh(.label, pen.still(11))
                Text(name).face(.display, size, pen.paint.onDay, tracking: 0.02).capHigh(.display, size)
            }
        }
        .padding(.horizontal, pen.poster(16))
        .padding(.bottom, pen.poster(16))
    }

    private func low(_ pen: WidgetPen, room: CGFloat) -> some View {
        let hour = WidgetWords.leavesRoomForTheHour(face.words) ? service.time : nil
        let hourSize = pen.words(19)
        let left = room - (hour.map { WidgetType.display.width($0, hourSize) + pen.poster(6) } ?? 0)
        return VStack(alignment: .leading, spacing: pen.poster(3)) {
            if let title = service.title {
                Text(title).face(.semibold, pen.words(12), pen.paint.muted).lineLimit(1)
            }
            HStack(alignment: .firstTextBaseline, spacing: 0) {
                Text(face.words)
                    .face(.extrabold, WidgetType.extrabold.fitting(face.words, pen.words(17), in: left), pen.paint.ink)
                    .lineLimit(1)
                if let hour {
                    Spacer(minLength: pen.poster(6))
                    Text(hour).face(.display, hourSize, pen.paint.muted).fixedSize()
                }
            }
            Text(WidgetWords.seat(service))
                .face(.semibold, pen.words(13), pen.paint.mine)
                .lineLimit(1)
                .privacySensitive()
        }
        .padding(.horizontal, pen.poster(16))
        .padding(.bottom, pen.poster(3))
    }
}

struct NextServiceMedium: View {
    let face: NextServiceFace
    let service: NextServicePlan.Service

    var body: some View {
        WidgetSheet(drawn: WidgetDrawn.medium) { pen, size in
            let side = pen.poster(150)
            HStack(spacing: 0) {
                day(pen, room: side - pen.poster(32))
                    .frame(width: side, height: size.height)
                    .dayBlock(service.kind, pen, from: UnitPoint(x: 0.4, y: 0), to: UnitPoint(x: 0.6, y: 1))
                    .posterCorners(pen)
                right(pen, room: size.width - side - pen.poster(34))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                    .lit(service.kind, pen)
            }
        }
    }

    private func day(_ pen: WidgetPen, room: CGFloat) -> some View {
        let figure = pen.poster(96)
        let name = service.weekdayName.uppercased()
        let size = WidgetType.display.fitting(name, pen.poster(25), in: room)
        return VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                Text(service.month.uppercased()).face(.label, pen.still(11), pen.paint.onDay, tracking: 0.16)
                Spacer(minLength: 4)
                if let time = service.time { Text(time).face(.display, pen.poster(21), pen.paint.onDay).fixedSize() }
            }
            .frame(height: pen.poster(16))
            Spacer(minLength: 0)
            Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
            Text(name)
                .face(.display, size, pen.paint.onDay, tracking: 0.02)
                .capHigh(.display, size)
                .padding(.top, pen.poster(14))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, pen.poster(16))
        .padding(.top, pen.poster(16))
        .padding(.bottom, pen.poster(18))
        .accessibilityHidden(true)
    }

    private func right(_ pen: WidgetPen, room: CGFloat) -> some View {
        let size = WidgetType.display.fitting(face.words, pen.poster(44), in: room)
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                if let title = service.title {
                    Text(title).face(.semibold, pen.words(13), pen.paint.muted).lineLimit(1).padding(.bottom, pen.poster(3))
                }
                Text(face.words)
                    .face(.display, size, pen.paint.ink)
                    .lineLimit(1)
                    .padding(.vertical, -size * 0.1)
                Text(WidgetWords.seat(service))
                    .face(.semibold, pen.words(14), pen.paint.mine)
                    .lineLimit(1)
                    .padding(.top, pen.poster(8))
                    .privacySensitive()
            }
            .said { WidgetWords.spokenNext(service, words: face.words, seat: $0) }
            Spacer(minLength: 0)
            if face.services.count > 1 { after(face.services[1], pen) }
        }
        .padding(EdgeInsets(top: pen.poster(15), leading: pen.poster(18), bottom: pen.poster(13), trailing: pen.poster(16)))
    }

    /// What comes after: its day whole, then its hour and the seat; without room for both, the seat; and when the seat alone
    /// is too long, the hour.
    private func after(_ next: NextServicePlan.Service, _ pen: WidgetPen) -> some View {
        WidgetLink(NextServiceLink.url(next.id), says: { WidgetWords.spokenAfter(next, seat: $0) }) {
            VStack(alignment: .leading, spacing: pen.poster(8)) {
                Rectangle().fill(pen.paint.hair).frame(height: 1)
                ViewThatFits(in: .horizontal) {
                    afterLine(next, pen, hour: true, seat: true).fixedSize()
                    afterLine(next, pen, hour: false, seat: true).fixedSize()
                    afterLine(next, pen, hour: true, seat: false).fixedSize()
                }
            }
        }
    }

    private func afterLine(_ next: NextServicePlan.Service, _ pen: WidgetPen, hour: Bool, seat: Bool) -> some View {
        let size = pen.words(13)
        return HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text("DESPUÉS").face(.label, pen.still(11), pen.paint.muted, tracking: 0.16).padding(.trailing, pen.poster(8))
            Text("\(next.weekday) \(next.day)").face(.semibold, size, pen.paint.word(next.kind))
            if hour, let time = next.time { Text(" · \(time)").face(.semibold, size, pen.paint.muted) }
            if seat {
                Text(" · " + (next.seats.isEmpty ? "Te toca" : next.seats.joined(separator: ", ")))
                    .face(.semibold, size, pen.paint.muted)
                    .privacySensitive()
            }
        }
    }
}

/// A part of a widget that opens its own thing and says itself whole.
struct WidgetLink<Content: View>: View {
    private let url: URL?
    private let says: (Bool) -> String
    private let content: Content

    init(_ url: URL?, says: @escaping (Bool) -> String, @ViewBuilder content: () -> Content) {
        self.url = url
        self.says = says
        self.content = content()
    }

    var body: some View {
        if let url { Link(destination: url) { one } } else { one }
    }

    private var one: some View {
        content.contentShape(Rectangle()).said(says)
    }
}

extension View {
    /// One thing out loud. The sentence is told whether it may say what is private: on a locked phone that hides it from the
    /// screen (`privacySensitive`), VoiceOver does not read it out either.
    func said(_ says: @escaping (Bool) -> String) -> some View { modifier(SaidWhole(says: says)) }
}

private struct SaidWhole: ViewModifier {
    @Environment(\.redactionReasons) private var hidden
    let says: (Bool) -> String

    func body(content: Content) -> some View {
        content.accessibilityElement(children: .ignore).accessibilityLabel(says(!hidden.contains(.privacy)))
    }
}

// MARK: The Lock Screen, one colour: the number stays

/// The line over the clock: «Dom 3 · 11:00 · EG». It is one text, so a locked phone that hides what is private gets it
/// without the seat.
struct NextServiceInline: View {
    @Environment(\.redactionReasons) private var hidden
    let face: NextServiceFace

    var body: some View {
        if let service = face.next {
            let seat = hidden.contains(.privacy) || service.seats.isEmpty ? nil : service.seats.joined(separator: ", ")
            Text(["\(service.weekday) \(service.day)", service.time, seat].compactMap { $0 }.joined(separator: " · "))
        } else {
            Text(face.isClosed ? "Abre Backstage" : face.words)
        }
    }
}

struct NextServiceRectangular: View {
    let face: NextServiceFace

    var body: some View {
        if let service = face.next {
            GeometryReader { box in
                let scale = min(box.size.height / 76, 1)
                let figure = 54 * scale
                HStack(spacing: 10) {
                    Text(service.day).face(.display, figure, .white).capHigh(.display, figure).widgetAccentable()
                    VStack(alignment: .leading, spacing: 1) {
                        ViewThatFits(in: .horizontal) {
                            line(service.weekdayName, service).fixedSize()
                            line(service.weekday, service).fixedSize()
                        }
                        Text(face.words).face(.display, 24 * scale, .white).lineLimit(1).minimumScaleFactor(0.5)
                        Text(WidgetWords.seat(service)).face(.semibold, 13, .white).lineLimit(1).privacySensitive()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(width: box.size.width, height: box.size.height, alignment: .leading)
            }
            .said { WidgetWords.spokenNext(service, words: face.words, seat: $0) }
        } else {
            Text(face.isClosed ? WidgetWords.open : face.words)
                .face(.semibold, 15, .white)
                .minimumScaleFactor(0.8)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
    }

    private func line(_ day: String, _ service: NextServicePlan.Service) -> some View {
        Text([day.uppercased(), service.time].compactMap { $0 }.joined(separator: " · ")).face(.label, 11, .white, tracking: 0.08)
    }
}

struct NextServiceCircular: View {
    let face: NextServiceFace

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            if let service = face.next {
                VStack(spacing: 6) {
                    Text(service.weekday.uppercased()).face(.label, 11, .white, tracking: 0.06).capHigh(.label, 11)
                    Text(service.day).face(.display, 36, .white).capHigh(.display, 36).widgetAccentable()
                }
                .said { WidgetWords.spokenNext(service, words: face.words, seat: $0) }
            } else {
                Image(systemName: face.isClosed ? "arrow.up.forward.app" : "calendar")
                    .font(.system(size: 22))
                    .foregroundStyle(.white)
                    .accessibilityLabel(face.isClosed ? WidgetWords.open : face.words)
            }
        }
    }
}
