import SwiftUI
import WidgetKit
#if WIDGET_TESTS
@testable import Backstage
#endif

// «Tus fechas»: each of the person's dates is a fader of the desk. The nearer the day, the higher it stands.

struct DatesWidgetView: View {
    let face: NextServiceFace
    let large: Bool

    var body: some View {
        WidgetSheet(drawn: large ? WidgetDrawn.large : WidgetDrawn.medium) { pen, box in
            let desk = FaderDesk(face: face, large: large, pen: pen, width: box.width - pen.poster(28))
            VStack(spacing: 0) {
                FaderRow(desk: desk)
                FootRow(desk: desk)
            }
            .overlay { nothingElse(desk) }
            .padding(.horizontal, pen.poster(14))
            .padding(.top, pen.poster(large ? 16 : 12))
            .padding(.bottom, pen.poster(large ? 14 : 10))
        }
    }

    /// One or two dates and no more anywhere: the rest of the desk says so.
    @ViewBuilder
    private func nothingElse(_ desk: FaderDesk) -> some View {
        if desk.saysNoMore {
            Text(WidgetWords.noMore)
                .face(.regular, desk.pen.words(13), desk.pen.paint.dim)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
                .frame(width: desk.width - desk.lane - desk.x(desk.dates.count), alignment: .center)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                .offset(x: desk.x(desk.dates.count))
                .allowsHitTesting(false)
        }
    }
}

/// Where everything of the desk stands, for its room and its dates.
struct FaderDesk {
    let pen: WidgetPen
    let large: Bool
    let width: CGFloat
    let dates: [NextServicePlan.Service]
    let days: [Int]
    let scale: FaderScale
    /// How many columns it is cut in: three at least, so one date is as wide as one of three.
    let columns: Int
    let saysNoMore: Bool

    init(face: NextServiceFace, large: Bool, pen: WidgetPen, width: CGFloat) {
        self.pen = pen
        self.large = large
        self.width = width
        let most = large ? Self.fits(face.services, pen: pen, width: width) : 3
        dates = Array(face.services.prefix(most))
        days = dates.map { face.days(to: $0) }
        scale = FaderScale(days)
        columns = max(3, dates.count)
        saysNoMore = dates.count < 3 && !face.more
    }

    private static let most = 6
    private static func gap(_ large: Bool, _ pen: WidgetPen) -> CGFloat { large ? 5 : pen.poster(10) }
    /// At the right, where the large one names its weeks: «12 SEM» at 11 points.
    private static func lane(_ large: Bool, _ pen: WidgetPen) -> CGFloat { large ? max(pen.poster(44), 46) : 0 }

    /// As many as stand side by side with their seat and hour whole: six, and one less on the narrowest iPads when a seat
    /// is long.
    private static func fits(_ services: [NextServicePlan.Service], pen: WidgetPen, width: CGFloat) -> Int {
        for count in stride(from: min(most, services.count), to: 3, by: -1) {
            let step = (width - lane(true, pen) + gap(true, pen)) / CGFloat(count)
            let widest = services.prefix(count).flatMap(WidgetWords.seatLines).map { WidgetType.semibold.width($0, pen.still(12)) }.max() ?? 0
            if widest <= step { return count }
        }
        return 3
    }

    var gap: CGFloat { Self.gap(large, pen) }
    var lane: CGFloat { Self.lane(large, pen) }
    /// With three or fewer there is room for the day beside its number and for «Tú · EG».
    var roomy: Bool { columns == 3 }
    var column: CGFloat { (width - lane - gap * CGFloat(columns - 1)) / CGFloat(columns) }
    func x(_ index: Int) -> CGFloat { CGFloat(index) * (column + gap) }

    /// «6 días» over the block, and the block.
    var label: CGFloat { max(pen.poster(17), 15) }
    var block: CGFloat { pen.poster(large ? 78 : 42) }
    /// How far down the top of a block stands on a track this tall.
    func top(_ index: Int, track: CGFloat) -> CGFloat { label + place(scale.place(days[index]), track: track) }
    func line(_ place: Double, track: CGFloat) -> CGFloat { label + self.place(place, track: track) }
    private func place(_ place: Double, track: CGFloat) -> CGFloat { max(0, track - label - block) * place }
}

/// The tracks with their blocks; behind them, in the large one, the lines of today and of the weeks.
private struct FaderRow: View {
    let desk: FaderDesk

    var body: some View {
        GeometryReader { box in
            let track = box.size.height
            ZStack(alignment: .topLeading) {
                if desk.large { lines(track) }
                HStack(spacing: desk.gap) {
                    ForEach(Array(desk.dates.enumerated()), id: \.element.id) { index, service in
                        WidgetLink(NextServiceLink.url(service.id), says: { WidgetWords.spokenDate(service, days: desk.days[index], seat: $0) }) {
                            Fader(desk: desk, index: index, service: service, track: track)
                        }
                        .frame(width: desk.column, height: track)
                    }
                }
            }
        }
    }

    private func lines(_ track: CGFloat) -> some View {
        let pen = desk.pen
        return ForEach(Array(desk.scale.lines.enumerated()), id: \.offset) { index, line in
            let y = desk.line(line.place, track: track)
            ZStack(alignment: .topLeading) {
                Path { path in
                    for piece in FaderScale.pieces(width: desk.width, without: gaps(at: y, track)) {
                        path.move(to: CGPoint(x: piece.lowerBound, y: y))
                        path.addLine(to: CGPoint(x: piece.upperBound, y: y))
                    }
                }
                .stroke(index == 0 ? pen.paint.dim : pen.paint.hair, lineWidth: 1)
                Text(line.name.uppercased())
                    .face(.label, pen.still(11), index == 0 ? pen.paint.ink : pen.paint.dim, tracking: 0.06)
                    .fixedSize()
                    .frame(width: desk.width, alignment: .trailing)
                    .offset(y: y + 3)
            }
            .accessibilityHidden(true)
        }
    }

    /// What stands on a line at this height: the words over a block, a block (whose veil would let it through out of full
    /// colour), «No hay más fechas publicadas.».
    private func gaps(at y: CGFloat, _ track: CGFloat) -> [ClosedRange<CGFloat>] {
        var gaps = desk.dates.indices.compactMap { index -> ClosedRange<CGFloat>? in
            let top = desk.top(index, track: track)
            let x = desk.x(index)
            if y >= top, y <= top + desk.block { return desk.pen.paint.look == .full ? nil : x...(x + desk.column) }
            guard y >= top - desk.label - 2, y < top else { return nil }
            let words = WidgetType.semibold.width(WidgetWords.left(desk.days[index]), desk.pen.still(12)) + 8
            let middle = x + desk.column / 2
            return (middle - words / 2)...(middle + words / 2)
        }
        if desk.saysNoMore {
            // The words stand in the middle of the whole desk, feet included.
            let middle = (track + FootRow.height(desk)) / 2
            let (from, to) = (desk.x(desk.dates.count), desk.width - desk.lane)
            if from < to, abs(y - middle) < desk.pen.words(13) * 1.5 { gaps.append(from...to) }
        }
        return gaps
    }
}

private struct Fader: View {
    let desk: FaderDesk
    let index: Int
    let service: NextServicePlan.Service
    let track: CGFloat

    var body: some View {
        let pen = desk.pen
        let top = desk.top(index, track: track)
        let bottom = top + desk.block
        ZStack(alignment: .top) {
            Color.clear
            // The track, without the piece the words over the block stand on.
            rail(from: 0, to: top - desk.label - 1)
            rail(from: bottom, to: track)
            LinearGradient(colors: [pen.paint.glow(service.kind), pen.paint.glow(service.kind).opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: max(0, track - bottom + 14))
                .offset(y: bottom - 14)
            Text(WidgetWords.left(desk.days[index]))
                .face(.semibold, pen.still(12), pen.paint.muted)
                .fixedSize()
                .frame(height: desk.label - 2)
                .offset(y: top - desk.label)
            cap
                .frame(width: desk.column, height: desk.block)
                .background {
                    RoundedRectangle(cornerRadius: pen.poster(13), style: .continuous)
                        .fill(pen.paint.block(service.kind, from: UnitPoint(x: 0.3, y: 0), to: UnitPoint(x: 0.7, y: 1)))
                        .widgetAccentable()
                }
                .offset(y: top)
        }
        .frame(width: desk.column, height: track, alignment: .top)
    }

    private func rail(from: CGFloat, to: CGFloat) -> some View {
        Capsule().fill(desk.pen.paint.hair).frame(width: 2, height: max(0, to - from)).offset(y: from)
    }

    @ViewBuilder
    private var cap: some View {
        let pen = desk.pen
        if desk.roomy {
            let figure = pen.poster(desk.large ? 44 : 36)
            HStack(spacing: pen.poster(9)) {
                Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
                VStack(alignment: .leading, spacing: pen.poster(9)) {
                    label(service.weekday, 0.12)
                    label(service.month, 0.12)
                }
            }
        } else {
            let figure = WidgetType.display.fitting(service.day, pen.poster(34), in: desk.column - 4)
            VStack(spacing: pen.poster(9)) {
                label(service.weekday, 0.1)
                Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
                label(service.month, 0.1)
            }
        }
    }

    private func label(_ words: String, _ tracking: CGFloat) -> some View {
        Text(words.uppercased()).face(.label, desk.pen.still(11), desk.pen.paint.onDay, tracking: tracking).capHigh(.label, desk.pen.still(11))
    }
}

/// Under each track, its hour and the person's seat.
private struct FootRow: View {
    let desk: FaderDesk

    /// The words grow with the person's text size only where there is room for them.
    private static func words(_ desk: FaderDesk, _ size: CGFloat) -> CGFloat { desk.roomy ? desk.pen.words(size) : desk.pen.still(size) }
    private static func hour(_ desk: FaderDesk) -> CGFloat { words(desk, 20) }
    private static func seat(_ desk: FaderDesk) -> CGFloat { words(desk, desk.large ? 12 : 13) }

    /// The same for every date, so all the tracks end on one line: the large one always keeps two lines for the seat, the
    /// medium one only when somebody needs them.
    static func height(_ desk: FaderDesk) -> CGFloat {
        let line = seat(desk) * 1.2
        let title = desk.large && desk.roomy && desk.dates.contains { $0.title != nil } ? line + 1 : 0
        let lines = desk.large || desk.dates.contains { WidgetType.semibold.width(WidgetWords.seat($0), seat(desk)) > desk.column } ? 2 : 1
        return desk.pen.poster(8) + hour(desk) + title + line * CGFloat(lines) + (desk.large ? desk.pen.poster(6) : 0)
    }

    var body: some View {
        HStack(alignment: .top, spacing: desk.gap) {
            ForEach(desk.dates) { service in
                // Said already by its fader above.
                WidgetLink(NextServiceLink.url(service.id), says: { _ in "" }) { foot(service) }
                    .accessibilityHidden(true)
            }
            Spacer(minLength: 0)
        }
        .frame(height: Self.height(desk), alignment: .top)
    }

    private func foot(_ service: NextServicePlan.Service) -> some View {
        let pen = desk.pen
        let hour = Self.hour(desk)
        return VStack(spacing: 1) {
            Text(service.time ?? " ")
                .face(.display, WidgetType.display.fitting(service.time ?? " ", hour, in: desk.column + desk.gap), pen.paint.ink)
                .fixedSize()
                .frame(height: hour)
            if desk.large, desk.roomy, let title = service.title {
                Text(title).face(.semibold, Self.seat(desk), pen.paint.ink).lineLimit(1)
            }
            Group {
                if desk.roomy {
                    Text(WidgetWords.seat(service)).face(.semibold, Self.seat(desk), pen.paint.mine).lineLimit(2)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(WidgetWords.seatLines(service).prefix(2).enumerated()), id: \.offset) { _, line in
                            Text(line).face(.semibold, Self.seat(desk), pen.paint.mine).fixedSize()
                        }
                    }
                }
            }
            .multilineTextAlignment(.center)
            .privacySensitive()
        }
        .padding(.top, pen.poster(6))
        .frame(width: desk.column, alignment: .top)
        .frame(maxHeight: .infinity, alignment: .top)
    }
}
