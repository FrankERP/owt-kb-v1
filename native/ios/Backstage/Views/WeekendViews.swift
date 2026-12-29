import SwiftUI

// «Fin de semana» (muestra 2.0, never merged). The team lives by weekends: a Saturday and its Sunday. Everything that shows
// days puts the two side by side, Saturday on the left and Sunday on the right, each under a block of its colour. The
// place says which day it is as much as the colour does: the left column read down is every Saturday.

/// The half of a weekend a day falls in.
enum WeekendSide: Hashable, Sendable {
    case saturday, sunday
}

/// Calendar-day arithmetic for weekends, in UTC like `ServiceDay`.
enum WeekendMath {
    private static let calendar: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "UTC")!
        return c
    }()

    private static func text(_ date: Date) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func side(_ iso: String) -> WeekendSide? {
        guard let date = ServiceDay.parse(iso) else { return nil }
        switch calendar.component(.weekday, from: date) {
        case 7: return .saturday
        case 1: return .sunday
        default: return nil
        }
    }

    /// The Saturday of the week (Monday to Sunday) a day falls in: what names its weekend.
    static func saturday(of iso: String) -> String {
        guard let date = ServiceDay.parse(iso) else { return iso }
        let weekday = calendar.component(.weekday, from: date)
        let shift = weekday == 1 ? -1 : 7 - weekday
        guard let saturday = calendar.date(byAdding: .day, value: shift, to: date) else { return iso }
        return text(saturday)
    }

    static func day(after iso: String, by days: Int = 1) -> String {
        guard let date = ServiceDay.parse(iso), let moved = calendar.date(byAdding: .day, value: days, to: date) else { return iso }
        return text(moved)
    }

    /// «2 y 3 de enero», «30 de enero y 1 de febrero».
    static func title(saturday: String) -> String {
        let sunday = day(after: saturday)
        let a = ServiceDay.leaf(saturday)
        let b = ServiceDay.leaf(sunday)
        let monthA = CalendarMath.monthName(String(saturday.prefix(7))).lowercased()
        let monthB = CalendarMath.monthName(String(sunday.prefix(7))).lowercased()
        return monthA == monthB ? "\(a.day) y \(b.day) de \(monthA)" : "\(a.day) de \(monthA) y \(b.day) de \(monthB)"
    }
}

/// One weekend's things: Saturday's, Sunday's, and what falls on a weekday of that week (a special service).
struct Weekend<Item>: Identifiable {
    /// Its Saturday, `YYYY-MM-DD`.
    let id: String
    var saturday: [Item] = []
    var sunday: [Item] = []
    var others: [Item] = []

    var sundayDate: String { WeekendMath.day(after: id) }
    var title: String { WeekendMath.title(saturday: id) }
    var isEmpty: Bool { saturday.isEmpty && sunday.isEmpty && others.isEmpty }

    /// `items` come in date order.
    static func group(_ items: [Item], date: (Item) -> String) -> [Weekend<Item>] {
        var out: [Weekend<Item>] = []
        for item in items {
            let day = date(item)
            let key = WeekendMath.saturday(of: day)
            if out.last?.id != key { out.append(Weekend<Item>(id: key)) }
            let last = out.count - 1
            switch WeekendMath.side(day) {
            case .some(.saturday): out[last].saturday.append(item)
            case .some(.sunday): out[last].sunday.append(item)
            case .none: out[last].others.append(item)
            }
        }
        return out
    }
}

// MARK: Pieces

/// A weekend's section title with its days at the far end; when both do not fit on one line, one under the other. Neither
/// ever shrinks to make room for the other.
struct WeekendHeading: View {
    let text: String
    let days: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                SheetTitle(text: text).fixedSize()
                Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1).frame(minWidth: 12)
                dates.fixedSize()
            }
            VStack(alignment: .leading, spacing: 4) {
                SheetTitle(text: text)
                dates
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var dates: some View {
        Text(days)
            .font(.bsBody(14))
            .foregroundStyle(BS.inkDim)
            .lineLimit(1)
    }
}

/// Two halves of the same width and height, Saturday's first. With the biggest letters, one under the other.
struct WeekendPair<Left: View, Right: View>: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    var spacing: CGFloat = 10
    @ViewBuilder let saturday: Left
    @ViewBuilder let sunday: Right

    var body: some View {
        if typeSize.isAccessibilitySize {
            VStack(spacing: spacing) {
                saturday
                sunday
            }
        } else {
            HStack(alignment: .top, spacing: spacing) {
                saturday.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                sunday.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

/// A day as a block of its colour: «SÁB · 18:00» over the number. `large` is the head of a column; the other a strip.
struct DayBlock: View {
    let date: String
    let fill: Color
    var time: String?
    /// What stands at its trailing foot («En 5 días»).
    var note: String?
    var large = true
    /// A day not published yet: its outline in this colour and no fill.
    var outline: Color?

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(leaf.weekday.uppercased())
                    .font(.bsLabel(13))
                    .tracking(1.8)
                if !large {
                    Text(leaf.day)
                        .font(.bsDisplay(22))
                        .monospacedDigit()
                }
                Spacer(minLength: 4)
                if let time {
                    Text(time)
                        .font(.bsLabel(13))
                        .monospacedDigit()
                }
            }
            if large {
                HStack(alignment: .lastTextBaseline, spacing: 6) {
                    Text(leaf.day)
                        .font(.bsDisplay(46, relativeTo: .largeTitle))
                        .monospacedDigit()
                    Text(leaf.month.uppercased())
                        .font(.bsLabel(12))
                        .tracking(1.6)
                    Spacer(minLength: 4)
                    if let note {
                        Text(note)
                            .font(.bsBody(13, .semibold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                }
                .padding(.top, -4)
            }
        }
        .lineLimit(1)
        .foregroundStyle(outline ?? BS.onFill)
        .padding(.horizontal, 12)
        .padding(.top, large ? 10 : 6)
        .padding(.bottom, large ? 2 : 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(outline.map { $0.opacity(0.10) } ?? fill)
        .overlay(alignment: .bottom) {
            if let outline {
                Line().stroke(outline, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3])).frame(height: 1.5)
            }
        }
        .accessibilityHidden(true)
    }
}

/// A straight line across, to be dashed.
private struct Line: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: rect.minX, y: rect.midY))
        path.addLine(to: CGPoint(x: rect.maxX, y: rect.midY))
        return path
    }
}

/// The surface of a column or a cell: the card, with its day's light falling from the block and going out.
private struct WeekendSurface: ViewModifier {
    let fill: Color
    var radius: CGFloat = 18

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background {
                BS.card
                LinearGradient(colors: [fill.opacity(0.20), fill.opacity(0)], startPoint: .top, endPoint: .bottom)
                    .frame(height: 190)
                    .frame(maxHeight: .infinity, alignment: .top)
            }
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
            .shadow(color: .black.opacity(0.10), radius: 1, y: 1)
            .shadow(color: .black.opacity(0.14), radius: 12, y: 8)
    }
}

extension View {
    func weekendSurface(_ fill: Color, radius: CGFloat = 18) -> some View { modifier(WeekendSurface(fill: fill, radius: radius)) }
}

/// The half of a weekend with nothing in it: its place is kept, so Sunday never moves to the left.
struct WeekendGap: View {
    let date: String
    var words = "Sin servicio"

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(leaf.weekday.uppercased())
                    .font(.bsLabel(13))
                    .tracking(1.8)
                Text(leaf.day)
                    .font(.bsDisplay(22))
                    .monospacedDigit()
            }
            Text(words).font(.bsBody(13))
        }
        .foregroundStyle(BS.inkDim)
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .strokeBorder(BS.ink.opacity(0.16), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(ServiceDay.longLabel(date).capitalizedFirst): \(words.lowercased())")
    }
}

// MARK: Inicio's weekend

/// One day of this weekend, whole: its block, whether it is yours, its songs with their keys, who leads, and rehearsing it.
/// The block and the foot open the service; a song opens the song.
struct WeekendColumn: View {
    let service: AppService
    let today: String
    var zoom: Namespace.ID?
    let open: () -> Void

    private var tone: ServiceTone { ServiceTone(service.kind) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: open) {
                VStack(alignment: .leading, spacing: 0) {
                    CountdownReader(
                        today: today, date: service.date, time: service.time,
                        other: ServiceDay.countdown(from: today, to: service.date)
                    ) { words, _ in
                        DayBlock(date: service.date, fill: tone.fill, time: service.time, note: words)
                    }
                    status
                        .padding(.horizontal, 12)
                        .padding(.top, 10)
                        .padding(.bottom, 4)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
            .accessibilityHint("Abre el servicio")
            .accessibilityAddTraits(.isButton)
            songs
                .padding(.horizontal, 12)
            Spacer(minLength: 6)
            foot
                .padding(.horizontal, 12)
                .padding(.bottom, 12)
        }
        .weekendSurface(tone.fill, radius: 20)
        .zoomSource(id: service.id, in: zoom)
    }

    @ViewBuilder
    private var status: some View {
        VStack(alignment: .leading, spacing: 6) {
            if service.kind == .special || service.worshipNight {
                Text(service.kind == .special ? service.title : "Noche de alabanza")
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if service.isMine {
                MineChip(seats: service.mySeats)
            } else {
                Text("No te toca")
                    .font(.bsLabel(12))
                    .foregroundStyle(BS.inkDim)
                    .padding(.vertical, 3)
            }
        }
    }

    @ViewBuilder
    private var songs: some View {
        if service.songs.isEmpty {
            HStack(spacing: 6) {
                Image(systemName: "music.note").font(.system(size: 12))
                Text("Setlist pendiente").font(.bsBody(14))
            }
            .foregroundStyle(BS.inkDim)
            .frame(minHeight: 44)
        } else {
            let set = SetRun(service.songs)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(service.songs.enumerated()), id: \.offset) { index, song in
                    WeekendSongRow(
                        number: index + 1, song: song, set: set, spot: SetRun.spot(ofRow: index, in: service.songs),
                        origin: "finde-\(service.id)-\(index)"
                    )
                }
            }
        }
    }

    private var foot: some View {
        let leads = FaceStack.unique(service.leads)
        return VStack(alignment: .leading, spacing: 10) {
            if !leads.isEmpty {
                Button(action: open) {
                    HStack(spacing: 6) {
                        FaceStack(people: leads, max: 2, size: 22)
                        Text(joinNames(leads.map(\.name)))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkMuted)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                        Spacer(minLength: 0)
                    }
                    .frame(minHeight: 32)
                    .contentShape(Rectangle())
                }
                .buttonStyle(PressStyle())
                .accessibilityHidden(true)
            }
            if !service.songs.isEmpty {
                RehearseButton(service: service, title: "Ensayar", quiet: !service.isMine, compact: true)
                    .accessibilityLabel("Ensayar el setlist del \(ServiceDay.weekday(service.date))")
            }
        }
    }

    private var spoken: String {
        var parts = [ServiceDay.longLabel(service.date).capitalizedFirst]
        if service.kind == .special { parts.append(service.title) }
        if let time = service.time { parts.append(time) }
        parts.append(service.isMine ? (service.mySeats.isEmpty ? "te toca" : "te toca: \(service.mySeats.joined(separator: ", "))") : "no te toca")
        parts.append(service.songs.isEmpty ? "setlist pendiente" : service.songs.count == 1 ? "1 canción" : "\(service.songs.count) canciones")
        return parts.joined(separator: ", ")
    }
}

/// A song in a column: its cover with its place, its name, its key as a block.
struct WeekendSongRow: View {
    @Environment(\.openSong) private var openSong
    @Environment(\.songZoom) private var songZoom
    let number: Int
    let song: AppSong
    let set: SetRun
    let spot: Int
    let origin: String
    /// Where the page has its own way of opening a song (the Biblioteca); else the stack's.
    var open: ((SongSeed) -> Void)?
    var zoomIn: Namespace.ID?

    private var zoom: Namespace.ID? { zoomIn ?? songZoom }

    var body: some View {
        if let openSong = open ?? openSong, let seed = SongSeed(song, origin: zoom == nil ? nil : origin, set: set, spot: spot) {
            Button { openSong(seed) } label: { row.contentShape(Rectangle()) }
                .buttonStyle(PressStyle())
                .zoomSource(id: origin, in: zoom)
                .accessibilityHint("Abre la canción")
        } else {
            row
        }
    }

    private var row: some View {
        HStack(spacing: 8) {
            CoverView(url: song.cover, size: 30, number: number)
            Text(song.title)
                .font(.bsBody(14, .semibold))
                .foregroundStyle(BS.ink)
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 2)
            if let key = song.key ?? song.songKey {
                KeyPill(key: key)
            }
        }
        .padding(.vertical, 5)
        .frame(minHeight: 46)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([
            "\(number). \(song.title)", (song.key ?? song.songKey).map { "tono \(Transpose.spoken($0))" },
        ].compactMap { $0 }.joined(separator: ", "))
    }
}

/// A day of a later weekend, small: its strip, whether it is yours, who leads and its songs as covers.
struct WeekendCell: View {
    let service: AppService
    let today: String

    private var tone: ServiceTone { ServiceTone(service.kind) }

    var body: some View {
        let leads = FaceStack.unique(service.leads)
        VStack(alignment: .leading, spacing: 0) {
            DayBlock(date: service.date, fill: tone.fill, time: service.time, large: false)
            VStack(alignment: .leading, spacing: 8) {
                if service.kind == .special || service.worshipNight {
                    Text(service.kind == .special ? service.title : "Noche de alabanza")
                        .font(.bsBody(15, .semibold))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if service.isMine {
                    MineChip(seats: service.mySeats)
                }
                if !leads.isEmpty {
                    HStack(spacing: 6) {
                        FaceStack(people: leads, max: 2, size: 22)
                        Text(joinNames(leads.map(\.name)))
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkMuted)
                            .lineLimit(2)
                            .multilineTextAlignment(.leading)
                    }
                }
                if service.songs.isEmpty {
                    HStack(spacing: 5) {
                        Image(systemName: "music.note").font(.system(size: 11))
                        Text("Setlist pendiente").font(.bsBody(13))
                    }
                    .foregroundStyle(BS.inkDim)
                } else {
                    HStack(spacing: 4) {
                        ForEach(Array(service.songs.prefix(4).enumerated()), id: \.offset) { _, song in
                            CoverView(url: song.cover, size: 24)
                        }
                        Text(service.songs.count > 4 ? "+\(service.songs.count - 4)" : "")
                            .font(.bsLabel(12))
                            .foregroundStyle(BS.inkDim)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, 12)
        }
        .weekendSurface(tone.fill, radius: 16)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityHint("Abre el servicio")
        .accessibilityAddTraits(.isButton)
    }

    private var spoken: String {
        var parts = [ServiceDay.longLabel(service.date).capitalizedFirst]
        if service.kind == .special { parts.append(service.title) }
        if let time = service.time { parts.append(time) }
        if service.isMine { parts.append(service.mySeats.isEmpty ? "te toca" : "te toca: \(service.mySeats.joined(separator: ", "))") }
        let leads = FaceStack.unique(service.leads)
        if !leads.isEmpty { parts.append("dirige \(joinNames(leads.map(\.name)))") }
        parts.append(service.songs.isEmpty ? "setlist pendiente" : service.songs.count == 1 ? "1 canción" : "\(service.songs.count) canciones")
        return parts.joined(separator: ", ")
    }
}

/// A weekend of services: what falls on a weekday across the whole width, then Saturday and Sunday side by side.
struct ServicesWeekend: View {
    let weekend: Weekend<AppService>
    let today: String
    /// Inicio's first one: each day whole, with its songs.
    var large = false
    var zoom: Namespace.ID?
    /// Said in a half with nothing.
    var gap = "Sin servicio"
    let open: (AppService) -> Void
    var addToCalendar: ((AppService) -> Void)?

    var body: some View {
        let days = weekend.saturday + weekend.sunday
        VStack(spacing: 10) {
            ForEach(weekend.others) { service in
                cell(service)
            }
            if large, days.count == 1, let only = days.first {
                column(only)
            } else if !days.isEmpty {
                WeekendPair {
                    side(weekend.saturday, date: weekend.id)
                } sunday: {
                    side(weekend.sunday, date: weekend.sundayDate)
                }
            }
        }
    }

    @ViewBuilder
    private func side(_ services: [AppService], date: String) -> some View {
        if services.isEmpty {
            WeekendGap(date: date, words: gap)
        } else {
            VStack(spacing: 10) {
                ForEach(services) { service in
                    if large {
                        column(service)
                    } else {
                        cell(service)
                    }
                }
            }
        }
    }

    private func column(_ service: AppService) -> some View {
        WeekendColumn(service: service, today: today, zoom: zoom) { open(service) }
            .serviceMenu(service, today: today, open: { open(service) }, addToCalendar: addToCalendar)
    }

    private func cell(_ service: AppService) -> some View {
        Button { open(service) } label: {
            WeekendCell(service: service, today: today)
        }
        .buttonStyle(CardPressStyle())
        .serviceMenu(service, today: today, open: { open(service) }, addToCalendar: addToCalendar)
        .zoomSource(id: service.id, in: zoom)
    }
}

// MARK: A weekend's sets (the Biblioteca)

/// One day's set as a column: its strip, then each song with its key. A song opens with the rest of the set behind it.
struct SetColumn: View {
    let service: AppService
    var zoom: Namespace.ID?
    let open: (SongSeed) -> Void

    var body: some View {
        let tone = ServiceTone(service.kind)
        VStack(alignment: .leading, spacing: 0) {
            DayBlock(date: service.date, fill: tone.fill, time: service.time, large: false)
            if service.songs.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "music.note").font(.system(size: 12))
                    Text("Setlist pendiente").font(.bsBody(14))
                }
                .foregroundStyle(BS.inkDim)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
            } else {
                let set = SetRun(service.songs)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(service.songs.enumerated()), id: \.offset) { index, song in
                        WeekendSongRow(
                            number: index + 1, song: song, set: set, spot: SetRun.spot(ofRow: index, in: service.songs),
                            origin: "set-\(service.id)-\(index)", open: open, zoomIn: zoom
                        )
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 6)
                .padding(.bottom, 8)
            }
        }
        .weekendSurface(tone.fill, radius: 16)
    }
}

/// What is sung this weekend, Saturday's set beside Sunday's.
struct SetsWeekend: View {
    let weekend: Weekend<AppService>
    var zoom: Namespace.ID?
    let open: (SongSeed) -> Void

    var body: some View {
        VStack(spacing: 10) {
            ForEach(weekend.others) { service in
                SetColumn(service: service, zoom: zoom, open: open)
            }
            if !weekend.saturday.isEmpty || !weekend.sunday.isEmpty {
                WeekendPair {
                    half(weekend.saturday, date: weekend.id)
                } sunday: {
                    half(weekend.sunday, date: weekend.sundayDate)
                }
            }
        }
    }

    @ViewBuilder
    private func half(_ services: [AppService], date: String) -> some View {
        if services.isEmpty {
            WeekendGap(date: date)
        } else {
            VStack(spacing: 10) {
                ForEach(services) { service in
                    SetColumn(service: service, zoom: zoom, open: open)
                }
            }
        }
    }
}

// MARK: The other ministries in a weekend (the Calendario)

/// Whose it is, in that ministry's colour, with its sign.
private struct MinistryWord: View {
    let text: String
    let symbol: String
    let color: Color

    var body: some View {
        HStack(spacing: 5) {
            Image(systemName: symbol).font(.system(size: 11, weight: .semibold))
            Text(text.uppercased())
                .font(.bsLabel(12))
                .tracking(1.4)
        }
        .foregroundStyle(color)
    }
}

/// «Tú · Encargado», in the one green of «tú».
private struct TurnChip: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.bsLabel(12))
            .foregroundStyle(BS.positive)
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .background(Capsule().fill(BS.positive.opacity(0.10)))
            .overlay(Capsule().strokeBorder(BS.positive.opacity(0.35), lineWidth: 1))
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// A Jóvenes meeting in its half of a weekend.
struct MeetingWeekendCell: View {
    let meeting: JovenesMeeting

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DayBlock(date: meeting.date, fill: BS.ministryJovenesFill, time: meeting.time, large: false)
            VStack(alignment: .leading, spacing: 7) {
                MinistryWord(text: "Jóvenes", symbol: "person.3.fill", color: BS.ministryJovenes)
                Text(meeting.heading)
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(BS.ink)
                    .lineLimit(3)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                if !meeting.audience.isEmpty {
                    Text(meeting.audience.map(\.label).joined(separator: " · "))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                if meeting.isMine {
                    TurnChip(text: "Tú · \(meeting.mine.joined(separator: " · "))")
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, 12)
        }
        .weekendSurface(BS.ministryJovenesFill, radius: 16)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
        .accessibilityAddTraits(.isButton)
    }

    private var spoken: String {
        var parts = ["Jóvenes", meeting.heading, ServiceDay.longLabel(meeting.date)]
        if let time = meeting.time { parts.append(time) }
        if meeting.isMine { parts.append("te toca: \(meeting.mine.joined(separator: ", "))") }
        return parts.joined(separator: ", ")
    }
}

/// A Sunday of Oasis Kids in its half of a weekend: each seat and its pair.
struct KidsWeekendCell: View {
    let sunday: KidsMemberSunday

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            DayBlock(date: sunday.date, fill: BS.ministryKidsFill, large: false)
            VStack(alignment: .leading, spacing: 7) {
                MinistryWord(text: KidsCopy.title, symbol: "figure.and.child.holdinghands", color: BS.ministryKids)
                if !sunday.mine.isEmpty {
                    TurnChip(text: KidsCopy.turn(sunday.mine))
                }
                ForEach(sunday.seats) { seat in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(seat.label.uppercased())
                            .font(.bsLabel(11))
                            .tracking(1.2)
                            .foregroundStyle(seat.mine ? BS.positive : BS.inkDim)
                        Text(seat.pair ?? "Sin asignar")
                            .font(.bsBody(14, seat.mine ? .semibold : .regular))
                            .foregroundStyle(seat.pair == nil ? BS.inkDim : seat.mine ? BS.positive : BS.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 10)
            .padding(.bottom, 12)
        }
        .weekendSurface(BS.ministryKidsFill, radius: 16)
        .accessibilityElement(children: .combine)
    }
}
