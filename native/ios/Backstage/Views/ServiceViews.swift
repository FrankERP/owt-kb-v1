import SwiftUI

// A worship service as the web draws it (ADR-0088): one card with an edge — the date as a calendar
// leaf, the day as its title, the clock, «En 4 días» and «Tú · EG» as chips, the day's colour on
// the rail and the leaf's band — then the songs with their covers and the team as faces. The
// pieces mirror the web's `DateTile`, `Face`/`FaceStack`, `SongCover`/`CoverRow`, `ServiceFacts`,
// `SeatIcon`, `DayCard` and `DayCardDisclosure`, class for class where SwiftUI allows.

// MARK: Pieces

/// The date as a calendar leaf: the weekday on a band in the day's colour, the number in the
/// display face, the month under it (`DateTile`).
struct DateLeaf: View {
    let date: String
    let tone: ServiceTone

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        VStack(spacing: 0) {
            Text(leaf.weekday.uppercased())
                .font(.bsLabel(10))
                .tracking(10 * 0.16)
                .foregroundStyle(BS.onFill)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 3)
                .background(tone.fill)
            Text(leaf.day)
                .font(.bsDisplay(28))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .padding(.top, 6)
            Text(leaf.month.uppercased())
                .font(.bsLabel(10))
                .tracking(10 * 0.16)
                .foregroundStyle(BS.inkDim)
                .padding(.top, 2)
                .padding(.bottom, 6)
        }
        .frame(width: 58)
        .background(BS.base.opacity(0.7))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ServiceDay.longLabel(date))
    }
}

/// A seat's glyph (`SeatIcon`): the web's own line icons (app/components/ui/icons.tsx), bundled
/// as template SVGs — the microphone of a voice, the keys, the drum, the guitar of the string
/// seats, the sliders of the booth; an unknown seat in Voces or Cabina takes its section's glyph,
/// anything else the note (`seatIconKind`).
enum SeatGlyph {
    static func asset(for seat: String, section: String? = nil) -> String {
        let key = seat.lowercased().trimmingCharacters(in: .whitespaces)
        if key.hasPrefix("foh") { return "SeatSliders" }
        switch key {
        case "lead", "bgv", "bgvs", "coro": return "SeatMic"
        case "keys": return "SeatKeys"
        case "drums": return "SeatDrum"
        case "eg", "ag", "bass": return "SeatGuitar"
        case "console": return "SeatSliders"
        default:
            switch section {
            case "voces": return "SeatMic"
            case "cabina": return "SeatSliders"
            default: return "SeatNote"
            }
        }
    }

    static func section(_ id: String) -> String {
        switch id {
        case "voces": return "SeatMic"
        case "banda": return "SeatGuitar"
        default: return "SeatSliders"
        }
    }
}

/// One of the web's line icons, tinted by the foreground style.
struct LineIcon: View {
    let name: String
    var size: CGFloat = 14

    var body: some View {
        Image(name)
            .renderingMode(.template)
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// «En 4 días»: a quiet outlined chip (`COUNTDOWN_CHIP`). The last hour before it starts is in the accent, and «En
/// curso» in the green of «tú» with its dot. Nothing moves: the words already say it.
struct CountdownChip: View {
    let text: String
    var look: ServiceCountdown.Look = .quiet

    var body: some View {
        HStack(spacing: 5) {
            if look == .running {
                Circle().fill(BS.positive).frame(width: 6, height: 6)
            }
            Text(text).font(.bsBody(14, .semibold))
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 11)
        .padding(.vertical, 4)
        .background(Capsule().fill(look == .quiet ? BS.ink.opacity(0.12) : ink.opacity(0.18)))
    }

    private var ink: Color {
        switch look {
        case .quiet: BS.ink
        case .soon: BS.accent
        case .running: BS.positive
        }
    }
}

/// How soon a day is, handed to whatever draws it. On its own day, with a known hour, the words move by the minute, only
/// while they show; VoiceOver reads the new ones when it comes back to them and is never interrupted.
struct CountdownReader<Content: View>: View {
    let today: String
    let date: String
    let time: String?
    /// The words of any other day, nil for none.
    let other: String?
    @ViewBuilder let content: (String?, ServiceCountdown.Look) -> Content

    var body: some View {
        if ServiceCountdown.ticks(today: today, date: date, time: time, now: Date()) {
            TimelineView(.everyMinute) { context in
                content(
                    ServiceCountdown.words(today: today, date: date, time: time, now: context.date),
                    ServiceCountdown.look(today: today, date: date, time: time, now: context.date)
                )
            }
        } else {
            content(other, .quiet)
        }
    }
}

/// «Tú · EG» with the seat's glyph, on the app's one green. A seat with no name
/// says «Te toca».
struct MineChip: View {
    let seats: [String]

    var body: some View {
        HStack(spacing: 5) {
            LineIcon(name: SeatGlyph.asset(for: seats.first ?? ""), size: 12)
            Text(seats.isEmpty ? "Te toca" : "Tú · \(seats.joined(separator: ", "))")
                .font(.bsBody(13, .extrabold))
        }
        .foregroundStyle(BS.onPositive)
        .padding(.horizontal, 10)
        .padding(.vertical, 4)
        .background(Capsule().fill(BS.positive))
    }
}

/// The clock line: the icon, then the hour in the body face.
struct ClockLine: View {
    let time: String

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "clock")
                .font(.system(size: 13))
                .foregroundStyle(BS.inkDim)
            Text(time)
                .font(.bsBody(15, .semibold))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
        }
    }
}

/// A member as a face: the photo, or two initials. «Tú» takes the green ring (`Face`).
struct FaceView: View {
    let name: String
    let photo: String?
    var mine = false
    var size: CGFloat = 36
    var badge: String?

    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            RemoteImage(photo) {
                Text(String(name.trimmingCharacters(in: .whitespaces).prefix(2)).uppercased())
                    .font(.bsLabel(size * 0.3))
                    .foregroundStyle(mine ? BS.positive : BS.ink)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(BS.raised)
            }
            .frame(width: size, height: size)
            .clipShape(Circle())
            .overlay(Circle().strokeBorder(mine ? BS.positive : BS.ink.opacity(0.10), lineWidth: mine ? 2 : 1))
            if let badge {
                LineIcon(name: badge, size: 10)
                    .foregroundStyle(mine ? BS.positive : BS.inkMuted)
                    .frame(width: 18, height: 18)
                    .background(Circle().fill(BS.base))
                    .overlay(Circle().strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                    .offset(x: 4, y: 4)
            }
        }
        .accessibilityHidden(true)
    }
}

/// Several faces overlapped, then «+N» (`FaceStack`). One face per person.
struct FaceStack: View {
    let people: [AppPerson]
    var max = 5
    var size: CGFloat = 28

    var body: some View {
        let unique = Self.unique(people)
        HStack(spacing: -8) {
            ForEach(Array(unique.prefix(max).enumerated()), id: \.offset) { _, person in
                FaceView(name: person.name, photo: person.photo, mine: person.mine, size: size)
                    .padding(2)
                    .background(Circle().fill(BS.card))
            }
            if unique.count > max {
                Text("+\(unique.count - max)")
                    .font(.bsLabel(size * 0.36))
                    .foregroundStyle(BS.inkMuted)
                    .frame(width: size, height: size)
                    .background(Circle().fill(BS.raised))
                    .overlay(Circle().strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
                    .padding(2)
                    .background(Circle().fill(BS.card))
            }
        }
        .accessibilityHidden(true)
    }

    /// Someone who sings and plays is one face.
    static func unique(_ people: [AppPerson]) -> [AppPerson] {
        var seen = Set<String>()
        return people.filter { seen.insert($0.name.lowercased()).inserted }
    }
}

/// A song's album cover, or a neutral tile with a note; `n` is its place in the set
/// (`SongCover`).
struct CoverView: View {
    let url: String?
    var size: CGFloat = 52
    var number: Int?

    var body: some View {
        let radius = size >= 52 ? 10.0 : (size >= 40 ? 8.0 : 6.0)
        ZStack(alignment: .topLeading) {
            RemoteImage(url) {
                Image(systemName: "music.note")
                    .font(.system(size: size * 0.34))
                    .foregroundStyle(BS.inkDim)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(
                        LinearGradient(colors: [BS.ink.opacity(0.10), BS.ink.opacity(0.03)], startPoint: .topLeading, endPoint: .bottomTrailing)
                    )
            }
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
            if let number {
                Text("\(number)")
                    .font(.bsLabel(10))
                    .monospacedDigit()
                    .foregroundStyle(BS.inkMuted)
                    .frame(minWidth: 19, minHeight: 19)
                    .background(Circle().fill(BS.base))
                    .overlay(Circle().strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
                    .offset(x: -6, y: -6)
            }
        }
        .accessibilityHidden(true)
    }
}

/// What a folded service says without a sentence: who leads as faces beside their names, and
/// the set as covers beside the count, or «Setlist pendiente» (`ServiceFacts`).
struct ServiceFacts: View {
    let service: AppService

    var body: some View {
        let leads = FaceStack.unique(service.leads)
        VStack(alignment: .leading, spacing: 8) {
            if !leads.isEmpty {
                HStack(spacing: 8) {
                    FaceStack(people: leads, max: 3, size: 24)
                    Text("Lead \(joinNames(leads.map(\.name)))")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(2)
                }
            }
            if service.songs.isEmpty {
                HStack(spacing: 6) {
                    Image(systemName: "music.note").font(.system(size: 11))
                    Text("Setlist pendiente").font(.bsBody(14))
                }
                .foregroundStyle(BS.inkDim)
            } else {
                HStack(spacing: 8) {
                    HStack(spacing: 4) {
                        ForEach(Array(service.songs.prefix(5).enumerated()), id: \.offset) { _, song in
                            CoverView(url: song.cover, size: 28)
                        }
                    }
                    Text(service.songs.count == 1 ? "1 canción" : "\(service.songs.count) canciones")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                }
            }
        }
    }
}

// MARK: The card's head

/// The leaf, the day in the display face, the clock and the chips (`DayCard`'s framed header).
struct ServiceHead: View {
    let service: AppService
    let today: String
    var trailing: AnyView?

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: service.date, tone: ServiceTone(service.kind))
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top) {
                    Text(service.title)
                        .font(.bsDisplay(26))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                    Spacer(minLength: 8)
                    if let trailing { trailing }
                }
                if let time = service.time {
                    ClockLine(time: time)
                }
                // Only when the title doesn't already say it («Noche de alabanza» twice reads as a stutter).
                if service.worshipNight, service.title.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) != "noche de alabanza" {
                    HStack(spacing: 6) {
                        Image(systemName: "sparkles").font(.system(size: 12))
                        Text("Noche de alabanza").font(.bsBody(15))
                    }
                    .foregroundStyle(BS.inkMuted)
                }
                CountdownReader(
                    today: today, date: service.date, time: service.time,
                    other: ServiceDay.countdown(from: today, to: service.date)
                ) { words, look in
                    chips(words, look)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func chips(_ countdown: String?, _ look: ServiceCountdown.Look) -> some View {
        if countdown != nil || service.isMine {
            ChipRow {
                if let countdown { CountdownChip(text: countdown, look: look) }
                if service.isMine { MineChip(seats: service.mySeats) }
            }
        }
    }
}

/// Chips that wrap to a second line rather than push anything off the card.
struct ChipRow<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) { content }
            VStack(alignment: .leading, spacing: 6) { content }
        }
    }
}

// MARK: The folded card (a list row)

/// A service in the list: an object with an edge — its date, who leads as faces, its songs as
/// pictures (`DayCardDisclosure`, folded). Tapping it opens the service's page.
struct ServiceFoldedCard: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let service: AppService
    let today: String

    var body: some View {
        let layout = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12)) : AnyLayout(HStackLayout(alignment: .top, spacing: 14))
        layout {
            DateLeaf(date: service.date, tone: ServiceTone(service.kind))
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(service.title)
                        .font(.bsDisplay(23, relativeTo: .title3))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    CountdownReader(
                        today: today, date: service.date, time: service.time, other: ServiceDay.countdown(from: today, to: service.date)
                    ) { words, _ in
                        Text([service.time, words.map { service.time == nil ? $0 : ServiceCountdown.inline($0) }].compactMap { $0 }.joined(separator: " · "))
                            .font(.bsBody(15))
                            .monospacedDigit()
                            .foregroundStyle(BS.inkMuted)
                    }
                }
                if service.isMine { MineChip(seats: service.mySeats) }
                ServiceFacts(service: service)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(16)
        .cardSurface(tone: ServiceTone(service.kind))
        .contentShape(Rectangle())
    }
}

// MARK: The full card (the next service, and a service's page)

/// The service as a card: the head, then the setlist, the pastor's message, the team notes and
/// the team by section (`DayCard`, framed).
struct ServiceFullCard: View {
    /// Optional so the snapshots draw the card without a model: a member's card.
    @Environment(AppModel.self) private var model: AppModel?
    let service: AppService
    let today: String
    /// «Proponer setlist» (W1); off where no navigation stack can take the link (the Calendario's day sheet).
    var proposes = true

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ServiceHead(service: service, today: today)
                .arrivalPart(.head)
                .padding(.vertical, 16)
                .padding(.leading, 20)
                .padding(.trailing, 16)
            VStack(alignment: .leading, spacing: 24) {
                if service.hasNotes {
                    ServiceNotes(service: service).arrivalPart(.notes)
                }
                // A Lead proposes the setlist from here (W1); nothing shows for anyone else.
                if proposes { ProposeEntry(service: service) }
                // Not in a sheet either: the player's bar would sound behind it, out of reach.
                SetlistSection(songs: service.songs, rehearse: proposes ? service : nil)
                    .arrivalPart(.setlist)
                ServiceTeam(service: service, admin: model.map { ServiceAdminActions.shown($0) } ?? false)
            }
            .padding(.top, 8)
            .padding(.bottom, 20)
            .padding(.horizontal, 16)
        }
        .cardSurface(tone: ServiceTone(service.kind))
    }
}

/// Who serves, by sections: the reader's own open, the rest folded to their faces; an admin sees everyone.
struct ServiceTeam: View {
    let service: AppService
    let admin: Bool

    var body: some View {
        if !service.sections.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                SheetTitle(text: "Equipo", count: FaceStack.unique(service.people).count)
                ForEach(service.sections) { section in
                    TeamSectionView(section: section, startsOpen: TeamOpening.startsOpen(section, admin: admin))
                }
            }
            // Another service under this spot starts from its own sections.
            .id(service.id)
        }
    }
}

/// The pastor's message and the team notes: an icon tile, a small-caps title, the text.
struct NoteBox: View {
    let title: String
    let text: String
    let symbol: String
    let pastor: Bool
    @State private var expanded = false

    init(title: String, text: String, symbol: String, pastor: Bool) {
        self.title = title
        self.text = text
        self.symbol = symbol
        self.pastor = pastor
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(pastor ? BS.accent : BS.inkMuted)
                .frame(width: 22)
            VStack(alignment: .leading, spacing: 4) {
                Text(title)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(pastor ? BS.accent : BS.inkMuted)
                Text(text)
                    .font(.bsBody(17))
                    .foregroundStyle(BS.ink)
                    .lineLimit(expanded ? nil : 3)
                    .textSelection(.enabled)
                    .frame(maxWidth: AdaptiveLayout.reading, alignment: .leading)
                    .onTapGesture { withAnimation(Motion.move) { expanded.toggle() } }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BS.ink.opacity(0.07)))
    }
}

// MARK: Setlist

/// Consecutive songs that share a medley tag, played as one run.
struct SongRun: Identifiable {
    let id: Int
    let medley: String?
    let songs: [(number: Int, song: AppSong)]

    static func runs(_ songs: [AppSong]) -> [SongRun] {
        var runs: [SongRun] = []
        for (index, song) in songs.enumerated() {
            let entry = (number: index + 1, song: song)
            if let tag = song.medley, let last = runs.last, last.medley == tag {
                runs[runs.count - 1] = SongRun(id: last.id, medley: tag, songs: last.songs + [entry])
            } else {
                runs.append(SongRun(id: index, medley: song.medley, songs: [entry]))
            }
        }
        return runs
    }
}

struct SetlistSection: View {
    @Environment(\.openSong) private var openSong
    @Environment(\.dynamicTypeSize) private var typeSize
    let songs: [AppSong]
    /// A service's own set, whose songs open with the rest behind them («Sigue», «Atril»). A past day's is only looked
    /// at: a song picked in it opens in that day's key, alone, and «Sigue» never leads through a set nobody is playing.
    let live: Bool
    /// The service whose set can be rehearsed from here («Ensayar el setlist»); nil draws no button.
    let rehearse: AppService?

    init(songs: [AppSong], live: Bool = true, rehearse: AppService? = nil) {
        self.songs = songs
        self.live = live
        self.rehearse = rehearse
    }

    var body: some View {
        let set = live ? SetRun(songs) : nil
        VStack(alignment: .leading, spacing: 10) {
            // What the set is for comes before its list: rehearse it, or put it on the stand from its first song. Not
            // where it is only looked at (a preview, the Calendario's day).
            if !songs.isEmpty, rehearse != nil || openSong != nil {
                let line = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
                line {
                    if let rehearse { RehearseButton(service: rehearse) }
                    if openSong != nil, let set, !set.songs.isEmpty {
                        StageButton(place: SetPlace(run: set, index: 0), tall: rehearse != nil)
                    }
                    if rehearse == nil { Spacer(minLength: 0) }
                }
                .padding(.bottom, 14)
            }
            SheetTitle(text: "Setlist", count: songs.isEmpty ? nil : songs.count)
            if songs.isEmpty {
                HStack(spacing: 12) {
                    Image(systemName: "music.note.list")
                        .font(.system(size: 16))
                        .foregroundStyle(BS.inkMuted)
                        .frame(width: 40, height: 40)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.07)))
                    Text("Setlist pendiente")
                        .font(.bsBody(15))
                        .foregroundStyle(BS.inkMuted)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .strokeBorder(BS.ink.opacity(0.14), style: StrokeStyle(lineWidth: 1, dash: [4, 4]))
                )
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(SongRun.runs(songs)) { run in
                        if run.songs.count > 1 {
                            VStack(alignment: .leading, spacing: 0) {
                                HStack(spacing: 6) {
                                    Image(systemName: "link").font(.system(size: 11, weight: .semibold))
                                    Text("Medley · \(run.songs.count) canciones seguidas")
                                        .font(.bsBody(14, .semibold))
                                }
                                .foregroundStyle(BS.inkMuted)
                                .padding(.leading, SongRowView.lead)
                                .padding(.top, 10)
                                ForEach(run.songs, id: \.number) { entry in
                                    row(entry, in: set)
                                }
                            }
                            // One line behind the covers ties the ones played without stopping.
                            .background(alignment: .leading) {
                                // With the biggest letters the rows have no fixed height to tie: the words say it.
                                if !typeSize.isAccessibilitySize { Rectangle()
                                    .fill(BS.ink.opacity(0.28))
                                    .frame(width: 4)
                                    .padding(.top, 62)
                                    .padding(.bottom, 40)
                                    .padding(.leading, SongRowView.lead + 26) }
                            }
                            .padding(.bottom, 4)
                        } else if let entry = run.songs.first {
                            row(entry, in: set)
                        }
                    }
                }
            }
        }
    }

    private func row(_ entry: (number: Int, song: AppSong), in set: SetRun?) -> some View {
        SongRowView(number: entry.number, song: entry.song, set: set, spot: SetRun.spot(ofRow: entry.number - 1, in: songs))
    }
}

/// A song on the setlist: its cover with its place, the title, the author and tempo, who leads it
/// on a worship night, and the key as an INK pill (inside a day card the key stays ink, ADR-0071).
struct SongRowView: View {
    /// Where the covers start, after the numbers.
    static let lead: CGFloat = 30

    @Environment(\.openSong) private var openSong
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.songZoom) private var zoom
    @Environment(\.currentSongSlug) private var currentSlug
    let number: Int
    let song: AppSong
    /// The set it is in, which its page keeps for «Sigue» and Atril; nil in a past day's.
    let set: SetRun?
    /// Its place there: a set may sing one song twice.
    let spot: Int

    /// The song whose page this set was opened from: marked, and not a way to itself.
    private var isCurrent: Bool { currentSlug != nil && song.slug == currentSlug }

    /// A row opens its song where something navigates and the setlist still points at one.
    var body: some View {
        let origin = "setlist-\(number)-\(song.slug ?? "")"
        if !isCurrent, let openSong, let seed = SongSeed(song, origin: zoom == nil ? nil : origin, set: set, spot: spot) {
            Button { openSong(seed) } label: { row.contentShape(Rectangle()) }
                .buttonStyle(PressStyle())
                .zoomSource(id: origin, in: zoom)
                .accessibilityHint("Abre la canción")
        } else {
            row
        }
    }

    private var row: some View {
        HStack(spacing: 0) {
            Text("\(number)")
                .font(.bsDisplay(20, relativeTo: .body))
                .monospacedDigit()
                .foregroundStyle(BS.inkMuted)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .frame(width: Self.lead, alignment: .leading)
            CoverView(url: song.cover, size: 56)
                .shadow(color: .black.opacity(0.24), radius: 7, y: 4)
                .padding(.trailing, 14)
            VStack(alignment: .leading, spacing: 3) {
                Text(song.title)
                    .font(.bsBody(18, .semibold))
                    .foregroundStyle(isCurrent ? BS.accent : BS.ink)
                    .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                let line = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2)) : AnyLayout(HStackLayout(spacing: 8))
                line {
                    if let author = song.author {
                        Text(author).lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                    }
                    if let bpm = song.bpm {
                        HStack(spacing: 3) {
                            Image(systemName: "metronome").font(.system(size: 11)).foregroundStyle(BS.tempo)
                            Text("\(bpm)").monospacedDigit()
                        }
                        .foregroundStyle(BS.inkDim)
                    }
                    // Here and not beside the key: on a phone it cut a title as short as «Fuego nuevo».
                    if let original = song.songKey, let key = song.key, !Transpose.same(original, key) {
                        Text("orig. \(Transpose.shown(original))").lineLimit(1).fixedSize().foregroundStyle(BS.inkDim)
                    }
                }
                .font(.bsBody(14))
                .foregroundStyle(BS.inkMuted)
                if isCurrent {
                    Text("Esta canción")
                        .font(.bsBody(13, .semibold))
                        .foregroundStyle(BS.accent)
                }
                if !song.leads.isEmpty {
                    Text("Dirige: \(joinNames(song.leads))")
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            if let key = song.key ?? song.songKey {
                KeyLetter(key: key)
            }
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .combine)
    }
}

/// A key's name in the display face. The face has no ♭ or ♯: the system's own go close to the letter, a little smaller.
struct KeyText: View {
    let key: String
    @ScaledMetric private var size: CGFloat

    init(key: String, size: CGFloat) {
        self.key = key
        _size = ScaledMetric(wrappedValue: size, relativeTo: .title2)
    }

    var body: some View {
        Transpose.shown(key).reduce(Text("")) { text, letter in
            if letter == "♭" || letter == "♯" {
                return text + Text(String(letter)).font(.system(size: size * 0.74, weight: .medium)).baselineOffset(size * 0.10)
            }
            return text + Text(String(letter)).font(.custom("AdventPro-SemiBold", fixedSize: size))
        }
    }
}

/// A key where it is read from across a room: the letter alone, in rose, big. The colour is its name.
struct KeyLetter: View {
    let key: String
    var size: CGFloat = 26

    var body: some View {
        KeyText(key: key, size: size)
            .foregroundStyle(BS.key)
            .lineLimit(1)
            .fixedSize()
            .frame(minWidth: size * 1.3, alignment: .trailing)
            .accessibilityLabel("Tono \(Transpose.spoken(key))")
    }
}

// MARK: Team

/// A section (Voces, Banda, Cabina): an icon tile, «Voces · 8», then each seat as a group of
/// faces with names (`TeamSections`). Folds on a tap.
private struct TeamSectionView: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let section: AppSection
    /// `TeamOpening`'s answer, followed until the reader chooses: a list read again never folds what they opened.
    let startsOpen: Bool
    @State private var choice: Bool?

    private var isOpen: Bool { choice ?? startsOpen }

    /// The section's people grouped by seat, in the order the seats first appear.
    private var groups: [(seat: String, people: [AppPerson])] {
        var order: [String] = []
        var bySeat: [String: [AppPerson]] = [:]
        for person in section.people {
            let seat = person.seat.isEmpty ? "Sin nombre" : person.seat
            if bySeat[seat] == nil { order.append(seat) }
            bySeat[seat, default: []].append(person)
        }
        return order.map { ($0, bySeat[$0] ?? []) }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button {
                withAnimation(Motion.slide) { choice = !isOpen }
            } label: {
                HStack(spacing: 12) {
                    LineIcon(name: SeatGlyph.section(section.id), size: 16)
                        .foregroundStyle(BS.inkMuted)
                        .frame(width: 24)
                    HStack(spacing: 0) {
                        Text(section.label)
                            .font(.bsBody(17, .semibold))
                            .foregroundStyle(BS.ink)
                        Text(" · \(FaceStack.unique(section.people).count)")
                            .font(.bsBody(17))
                            .foregroundStyle(BS.inkDim)
                    }
                    Spacer()
                    // With the largest letters the faces broke the section's own name in two.
                    if !isOpen, !typeSize.isAccessibilitySize {
                        FaceStack(people: section.people, max: 4, size: 24)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                        .rotationEffect(.degrees(isOpen ? 180 : 0))
                        .frame(width: 24, height: 28)
                }
                .padding(.vertical, 8)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .accessibilityLabel({
                let n = FaceStack.unique(section.people).count
                return "\(section.label), \(n) \(n == 1 ? "persona" : "personas")"
            }())
            .accessibilityHint(isOpen ? "Toca para cerrar" : "Toca para abrir")

            if isOpen {
                VStack(alignment: .leading, spacing: 8) {
                    if section.id == "voces" {
                        ForEach(groups, id: \.seat) { group in
                            TeamBox(title: group.people.count > 1 ? "\(group.seat) · \(group.people.count)" : group.seat) {
                                PeopleGrid(people: group.people, section: section.id, showSeat: false)
                            }
                        }
                    } else {
                        TeamBox(title: nil) {
                            PeopleGrid(people: section.people, section: section.id, showSeat: true)
                        }
                    }
                }
                .padding(.bottom, 8)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }
}

/// A rounded group inside a section, with an optional caption («Lead · 2»).
private struct TeamBox<Content: View>: View {
    let title: String?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let title {
                Text(title)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
            }
            content
        }
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct PeopleGrid: View {
    let people: [AppPerson]
    let section: String
    let showSeat: Bool

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 130), spacing: 12, alignment: .leading)], alignment: .leading, spacing: 14) {
            ForEach(Array(people.enumerated()), id: \.offset) { _, person in
                PersonCell(person: person, section: section, showSeat: showSeat)
            }
        }
    }
}

private struct PersonCell: View {
    let person: AppPerson
    let section: String
    let showSeat: Bool

    var body: some View {
        HStack(spacing: 10) {
            FaceView(
                name: person.name,
                photo: person.photo,
                mine: person.mine,
                size: 40,
                badge: section == "voces" ? nil : SeatGlyph.asset(for: person.seat, section: section)
            )
            VStack(alignment: .leading, spacing: 1) {
                Text(person.name)
                    .font(.bsBody(15, .semibold))
                    .foregroundStyle(person.mine ? BS.positive : BS.ink)
                    .lineLimit(2)
                let seat = showSeat && !person.seat.isEmpty ? person.seat : nil
                if person.mine || seat != nil {
                    Text([person.mine ? "Tú" : nil, seat].compactMap { $0 }.joined(separator: " · "))
                        .font(.bsBody(12))
                        .foregroundStyle(person.mine ? BS.positive : BS.inkDim)
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(person.mine ? "\(person.name), tú, \(person.seat)" : "\(person.name), \(person.seat)")
    }
}

// MARK: The service's page

/// What an admin can do with one published service: on its page, and under «Próximo servicio» on
/// Inicio (folded there, `NextServiceAdminFold`), which shows that service unfolded and opens no
/// page of its own. Nothing for anyone else.
struct ServiceAdminActions: View {
    @Environment(AppModel.self) private var model
    let service: AppService
    let today: String

    /// An admin or super-admin (the Admin tab's rule): the server decides again on every call.
    static func shown(_ model: AppModel) -> Bool {
        if case .signedIn(let me) = model.phase { return me.reviewsProposals }
        return false
    }

    var body: some View {
        if Self.shown(model) {
            VStack(spacing: 14) {
                // A-W4 D9: only for today or later; a save reloads the list this page reads.
                if TeamEditState.offered(date: service.date, today: today) {
                    TeamEditEntry(roleId: service.id, date: service.date, service: service)
                    // A-W5 D9: the same admins, the same days; a save reloads the list this page reads.
                    SetlistEditEntry(roleId: service.id)
                    // N-SV1 D1: the band to or from another day; a copy reloads the list this page reads.
                    BandCopyEntry(roleId: service.id)
                }
                ServiceMessagesEntry(roleId: service.id)
                // A-W3 D6: the tap reads the door first, then confirms from that read.
                UnpublishRow(roleId: service.id)
            }
            // Each row seeds its state (and an open sheet its body) from ONE service. On Inicio the
            // next service can change under this spot (an unpublish, a new day, a refresh): a new
            // identity starts the rows over and closes any sheet, so nothing of the old service is
            // ever checked or saved under the new one's card.
            .id(service.id)
        }
    }
}

/// Inicio's «Próximo servicio»: the admin rows fold behind one «Opciones del servicio» button,
/// closed until it is tapped (Frank, 2026-12-11: «que no estén todo el tiempo desplegadas»). The
/// caller keys this view on the service's id, so a new next service starts closed again. The
/// service's own page keeps its rows open: there they are what the page is for.
struct NextServiceAdminFold: View {
    @Environment(AppModel.self) private var model
    let service: AppService
    let today: String
    @State private var open = false

    var body: some View {
        if ServiceAdminActions.shown(model) {
            VStack(spacing: 14) {
                ServiceOptionsToggle(open: $open)
                if open {
                    ServiceAdminActions(service: service, today: today)
                        .transition(.opacity.combined(with: .move(edge: .top)))
                }
            }
            .padding(.top, 14)
        }
    }
}

/// Inicio's «Próximo servicio» for an admin: a lead's setlist proposal for this service that waits on
/// a review (`pending`), one tap from it (Frank, 2026-12-16: «algún indicador si ese servicio ya tiene
/// una propuesta de setlist pendiente»). It reads the list the Admin tab already loads on launch, so it
/// costs no new request, and draws nothing for anyone else or when no proposal waits.
struct NextServicePendingProposal: View {
    @Environment(AppModel.self) private var model
    let service: AppService
    let open: (String) -> Void

    var body: some View {
        if ServiceAdminActions.shown(model), let proposal = model.pendingProposal(forService: service.id) {
            PendingProposalRow(proposal: proposal) { open(proposal.id) }
                .padding(.top, 14)
        }
    }
}

/// «Propuesta de setlist por revisar»: who sent it and how many songs. Presentational, so the
/// snapshots draw it without a model.
struct PendingProposalRow: View {
    let proposal: AdminProposal
    let open: () -> Void

    var body: some View {
        let detail = proposal.pendingReviewDetail
        Button(action: open) {
            HStack(spacing: 12) {
                Image(systemName: "music.note.list")
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Propuesta de setlist por revisar")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    if !detail.isEmpty {
                        Text(detail)
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkMuted)
                    }
                }
                Spacer(minLength: 4)
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(BS.accent)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(BS.ink.opacity(0.07)))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Abre la propuesta para revisarla")
    }
}

/// The «⋯ Opciones del servicio» button. Presentational, so the snapshots draw it without a model.
struct ServiceOptionsToggle: View {
    @Binding var open: Bool

    var body: some View {
        Button {
            withAnimation(Motion.slide) { open.toggle() }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: "ellipsis.circle")
                    .font(.system(size: 17))
                Text("Opciones del servicio")
                    .font(.bsBody(15, .semibold))
                Spacer(minLength: 4)
                Image(systemName: "chevron.down")
                    .font(.system(size: 12, weight: .semibold))
                    .rotationEffect(.degrees(open ? 180 : 0))
            }
            .foregroundStyle(BS.inkMuted)
            .padding(.horizontal, 14)
            .padding(.vertical, 11)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.04)))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .accessibilityValue(open ? "Abiertas" : "Cerradas")
    }
}

struct ServiceDetailView: View {
    @Environment(AppModel.self) private var model
    let service: AppService
    let today: String

    /// The row the services list holds now for this service: a save from «Mensajes del servicio»
    /// reloads the list, and the page shows the texts it brought (spec D6).
    private var current: AppService {
        if case .loaded(_, let list) = model.services, let row = list.first(where: { $0.id == service.id }) { return row }
        return service
    }

    @Environment(\.openSong) private var openSong
    @Environment(\.songZoom) private var songZoom

    /// The track: this service's songs. A tap opens one, as its row does.
    private var pista: Pista? {
        guard let openSong else { return nil }
        let songs = current.songs
        return .songs(songs) { index in
            guard songs.indices.contains(index) else { return }
            let origin = "setlist-\(index + 1)-\(songs[index].slug ?? "")"
            if let seed = SongSeed(songs[index], origin: songZoom == nil ? nil : origin, set: SetRun(songs), spot: SetRun.spot(ofRow: index, in: songs)) {
                openSong(seed)
            }
        }
    }

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                let service = current
                VStack(alignment: .leading, spacing: 32) {
                    ServiceBanner(service: service, today: today).arrivalPart(.head)
                    if service.hasNotes { ServiceNotes(service: service).arrivalPart(.notes) }
                    ProposeEntry(service: service)
                    VStack(alignment: .leading, spacing: 32) {
                        SetMap(songs: service.songs)
                        SetlistSection(songs: service.songs, rehearse: service)
                    }
                    .arrivalPart(.setlist)
                    ServiceTeam(service: service, admin: ServiceAdminActions.shown(model))
                    ServiceAdminActions(service: service, today: today)
                    // MA1 D6: who in its seats has opened it (admins; nothing on any failure).
                    ServiceSeenSection(roleId: service.id)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 32)
                .pageWidth()
                .dayLight(ServiceTone(service.kind).glow)
            }
            // «Cambió el setlist», «Mensaje del pastor», «Cambió tu servicio»: the page goes to that part, back to the top
            // too when it was already open further down, and marks it once.
            .landsOnArrival(current.hasNotes ? [.head, .notes, .setlist] : [.head, .setlist], serviceId: service.id) { part in
                reader.scrollTo(part, anchor: ArrivalPart.anchor)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .closablePage()
        .pista(pista)
        // MA1 D4: «abrió el servicio» (throttled per service).
        .recordsServiceOpen(service.id)
    }
}

/// A service's head: the day as big as a page of a calendar, in the light of its own colour.
struct ServiceBanner: View {
    let service: AppService
    let today: String

    var body: some View {
        let leaf = ServiceDay.leaf(service.date)
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 14) {
                Text(leaf.day)
                    .font(.bsDisplay(96, relativeTo: .largeTitle))
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .padding(.vertical, -14)
                VStack(alignment: .leading, spacing: 2) {
                    Text(service.title)
                        .font(.bsDisplay(34, relativeTo: .title))
                        .minimumScaleFactor(0.6)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    Text([service.kind == .special ? leaf.weekday + " de " + longMonth.lowercased() : longMonth, service.time].compactMap { $0 }.joined(separator: " · "))
                        .font(.bsBody(18, .semibold))
                        .monospacedDigit()
                }
                Spacer(minLength: 0)
            }
            .foregroundStyle(BS.ink)
            CountdownReader(
                today: today, date: service.date, time: service.time, other: ServiceDay.countdown(from: today, to: service.date)
            ) { words, look in
                ChipRow {
                    if service.isMine { SeatBadge(seats: service.mySeats) }
                    if let words { CountdownChip(text: words, look: look) }
                    // Only when the title doesn't already say it.
                    if service.worshipNight, service.title.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil) != "noche de alabanza" {
                        CountdownChip(text: "Noche de alabanza")
                    }
                }
            }
        }
        .padding(.top, 12)
        .accessibilityElement(children: .combine)
    }

    /// «Enero».
    private var longMonth: String { ServiceDay.monthHeader(service.date).split(separator: " ").first.map(String.init) ?? "" }
}

/// The set as it runs: each song's cover as high as its tempo, tied to the next in the order they are played, with its key
/// at the foot. A medley's tie is solid: it is played without stopping. Nothing for a set with fewer than two tempos.
struct SetMap: View {
    @Environment(\.openSong) private var openSong
    @Environment(\.dynamicTypeSize) private var typeSize
    let songs: [AppSong]

    private static let rise: CGFloat = 54

    private var tempos: [Int] { songs.compactMap(\.bpm) }

    var body: some View {
        if tempos.count > 1, !typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    Image(systemName: "metronome").font(.system(size: 13, weight: .semibold))
                    Text("Así corre el set").font(.bsBody(15, .semibold))
                }
                .foregroundStyle(BS.tempo)
                GeometryReader { box in map(box.size.width) }
                    .frame(height: Self.rise + 110)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
        }
    }

    private var spoken: String {
        let lines: [String] = songs.map { song in
            var parts = [song.title]
            if let bpm = song.bpm { parts.append("\(bpm) por minuto") }
            if let key = song.key ?? song.songKey { parts.append("tono \(Transpose.spoken(key))") }
            return parts.joined(separator: ", ")
        }
        return "Así corre el set: " + lines.joined(separator: ". ")
    }

    private func map(_ width: CGFloat) -> some View {
        let step = width / CGFloat(max(1, songs.count))
        let cover = min(56, max(26, step - 12))
        let low = CGFloat(tempos.min() ?? 0), high = CGFloat(tempos.max() ?? 1)
        // A set all at one pace stays flat: ten beats of difference are not a mountain.
        let range = max(high - low, 40)
        let centers = songs.indices.map { index -> CGPoint in
            let bpm = songs[index].bpm.map { CGFloat($0) } ?? low
            return CGPoint(x: step * (CGFloat(index) + 0.5), y: 18 + cover / 2 + Self.rise * (1 - (bpm - low) / range))
        }
        return ZStack(alignment: .topLeading) {
            Canvas { context, _ in
                for index in songs.indices.dropFirst() {
                    var path = Path()
                    let from = centers[index - 1], to = centers[index]
                    path.move(to: from)
                    let middle = (from.x + to.x) / 2
                    path.addCurve(to: to, control1: CGPoint(x: middle, y: from.y), control2: CGPoint(x: middle, y: to.y))
                    let tied = songs[index].medley != nil && songs[index].medley == songs[index - 1].medley
                    context.stroke(path, with: .color(BS.tempo.opacity(tied ? 1 : 0.85)), style: StrokeStyle(lineWidth: tied ? 4 : 2.5, lineCap: .round, dash: tied ? [] : [0.5, 6.5]))
                }
            }
            ForEach(Array(songs.enumerated()), id: \.offset) { index, song in
                let at = centers[index]
                CoverView(url: song.cover, size: cover)
                    .shadow(color: .black.opacity(0.3), radius: 8, y: 5)
                    .position(at)
                if let bpm = song.bpm {
                    Text("\(bpm)")
                        .font(.bsBody(13, .semibold))
                        .monospacedDigit()
                        .foregroundStyle(BS.ink)
                        .position(x: at.x, y: at.y - cover / 2 - 10)
                }
                if let key = song.key ?? song.songKey {
                    KeyText(key: key, size: 22)
                        .foregroundStyle(BS.key)
                        .position(x: at.x, y: Self.rise + 96)
                }
            }
        }
        .dynamicTypeSize(.large)
    }
}
