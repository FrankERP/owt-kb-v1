import SwiftUI

// A worship service («Cartelera»): its day is a block of paint with the number on it. On its own page that is a poster under
// the bar (`ServicePoster`); in a list, the leading side of a card (`DateSide`); anywhere smaller, a tile (`DateLeaf`). Under
// it, the songs as squares and the team as circles, straight on the page: no box inside a box.

// MARK: Pieces

/// The date as a tile of its day's paint: the weekday, the number in the display face, the month (`DateTile`).
struct DateLeaf: View {
    let date: String
    let tone: ServiceTone

    var body: some View { PaintedLeaf(date: date, paint: tone.paint) }
}

struct PaintedLeaf: View {
    let date: String
    let paint: Color
    var ink: Color = BS.onPaint
    /// The groups it is for, along its side.
    var stripe: [Color] = []
    var scale: CGFloat = 1

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        VStack(spacing: 0) {
            Text(leaf.weekday.uppercased())
                .font(.bsLabel(11 * scale))
                .tracking(1)
                .padding(.top, 8 * scale)
            Text(leaf.day)
                .font(.bsDisplay(30 * scale))
                .monospacedDigit()
            Text(leaf.month.uppercased())
                .font(.bsLabel(11 * scale))
                .tracking(1)
                .padding(.bottom, 8 * scale)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .foregroundStyle(ink)
        .frame(width: 58 * scale)
        .background(paint)
        .overlay(alignment: .trailing) { if !stripe.isEmpty { GroupStripe(colors: stripe, down: true).frame(width: 6 * scale) } }
        .clipShape(RoundedRectangle(cornerRadius: BS.blockRadius * min(scale, 1.2), style: .continuous))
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

/// «En 4 días»: words, not a chip, because nothing happens when it is touched. The last hour before it starts is in the
/// accent, and «En curso» in the green of «tú» with its dot. Nothing moves: the words already say it.
struct CountdownChip: View {
    @Environment(\.paintInk) private var paint
    let text: String
    var look: ServiceCountdown.Look = .quiet

    var body: some View {
        HStack(spacing: 6) {
            if look == .running {
                Circle().fill(ink).frame(width: 7, height: 7)
            }
            Text(text).font(.bsBody(15, look == .quiet ? .regular : .extrabold))
        }
        .foregroundStyle(ink)
        .padding(.vertical, 3)
    }

    private var ink: Color {
        if let paint { return paint.words }
        return switch look {
        case .quiet: BS.inkMuted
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

/// «Tú · EG» with the seat's glyph, in the app's one green (`MINE_CHIP`). A seat with no name says «Te toca». On paint it is
/// a chip of the poster's own ink, where the green still reads.
struct MineChip: View {
    @Environment(\.paintInk) private var paint
    let seats: [String]

    var body: some View {
        HStack(spacing: 6) {
            LineIcon(name: SeatGlyph.asset(for: seats.first ?? ""), size: 13)
            Text(seats.isEmpty ? "Te toca" : "Tú · \(seats.joined(separator: ", "))")
                .font(.bsBody(14, .extrabold))
        }
        .mineChip(paint)
    }
}

extension View {
    /// The shape of «tú» on a card and on paint.
    func mineChip(_ paint: PaintInk?) -> some View {
        foregroundStyle(paint?.mine ?? BS.positive)
            .padding(.horizontal, 11)
            .padding(.vertical, 5)
            .background(Capsule().fill(paint?.words ?? BS.positive.opacity(0.14)))
    }
}

/// The clock line: the hour in the body face.
struct ClockLine: View {
    let time: String

    var body: some View {
        HStack(spacing: 6) {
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
    /// On its own colour (a song's poster): no corners, or they would draw a square that is not there.
    var melts = false

    var body: some View {
        let radius = size >= 100 ? 14.0 : (size >= 52 ? 10.0 : (size >= 40 ? 8.0 : 6.0))
        ZStack(alignment: .topLeading) {
            RemoteImage(url) {
                Image(systemName: "music.note")
                    .font(.system(size: size * 0.34))
                    .foregroundStyle(BS.inkDim)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(BS.raised)
            }
            .frame(width: size, height: size)
            if let number {
                Text("\(number)")
                    .font(.custom("Urbanist-ExtraBold", fixedSize: 12))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                    .frame(minWidth: 21, minHeight: 21)
                    .background(BS.base)
                    .clipShape(UnevenRoundedRectangle(bottomTrailingRadius: 8, style: .continuous))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: melts ? 0 : radius, style: .continuous))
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
                FlowLayout(spacing: 9, lineSpacing: 4) {
                    // One strip, as sleeves side by side on a shelf.
                    HStack(spacing: 2) {
                        ForEach(Array(service.songs.prefix(5).enumerated()), id: \.offset) { _, song in
                            CoverView(url: song.cover, size: 30)
                        }
                    }
                    Text(service.songs.count == 1 ? "1 canción" : "\(service.songs.count) canciones")
                        .frame(minHeight: 30)
                        .font(.bsBody(14))
                        .foregroundStyle(BS.inkMuted)
                }
            }
        }
    }
}

// MARK: The card's head

/// What a card says of its service beside the date: the day in the display face, the clock, how soon, and «tú».
struct ServiceHead: View {
    let service: AppService
    let today: String

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(service.title)
                .font(.bsDisplay(27, relativeTo: .title2))
                .foregroundStyle(BS.ink)
                .lineLimit(3)
                .fixedSize(horizontal: false, vertical: true)
            CountdownReader(
                today: today, date: service.date, time: service.time,
                other: ServiceDay.countdown(from: today, to: service.date)
            ) { words, look in
                VStack(alignment: .leading, spacing: 8) {
                    if service.time != nil || words != nil {
                        FlowLayout(spacing: 10, lineSpacing: 0) {
                            if let time = service.time { ClockLine(time: time).padding(.vertical, 3) }
                            if let words { CountdownChip(text: words, look: look) }
                        }
                    }
                    if service.worshipNight, !service.titleSaysWorshipNight {
                        Text("Noche de alabanza").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                    }
                    if service.isMine { MineChip(seats: service.mySeats) }
                }
            }
        }
        .accessibilityElement(children: .combine)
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

/// A service in the list: its date down the side in its day's paint, who leads as faces, its songs as pictures
/// (`DayCardDisclosure`, folded). Tapping it opens the service's page, whose poster is that same paint.
struct ServiceFoldedCard: View {
    let service: AppService
    let today: String

    var body: some View {
        DatedCard {
            DateSide(date: service.date, paint: ServiceTone(service.kind).paint)
        } content: {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 8) {
                    ServiceHead(service: service, today: today).frame(maxWidth: .infinity, alignment: .leading)
                    CardChevron()
                }
                ServiceFacts(service: service)
            }
        }
    }
}

/// «It opens», as the system's lists say it.
struct CardChevron: View {
    var body: some View {
        Image(systemName: "chevron.right")
            .font(.system(size: 14, weight: .semibold))
            .foregroundStyle(BS.inkDim)
            .padding(.top, 9)
            .accessibilityHidden(true)
    }
}

// MARK: The full card (the next service, and a service's page)

/// The service as a card: its poster, then everything else on it (`DayCard`, framed). Inicio's next one and a day's sheet.
struct ServiceFullCard: View {
    let service: AppService
    let today: String
    /// «Proponer setlist» (W1); off where no navigation stack can take the link (the Calendario's day sheet).
    var proposes = true

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ServicePoster(service: service, today: today, size: .card)
                .arrivalPart(.head)
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(ServiceTone(service.kind).paint)
            ServiceBody(service: service, proposes: proposes)
                .padding(20)
        }
        .cardSurface()
    }
}

/// What a service holds under its poster: the messages, the setlist and the team by section, straight on whatever is behind.
struct ServiceBody: View {
    /// Optional so the snapshots draw the card without a model: a member's card.
    @Environment(AppModel.self) private var model: AppModel?
    let service: AppService
    var proposes = true

    var body: some View {
        VStack(alignment: .leading, spacing: 30) {
            if service.hasNotes {
                VStack(alignment: .leading, spacing: 10) {
                    if let message = service.pastorMessage {
                        NoteBox(title: "Mensaje del pastor", text: message, symbol: "megaphone.fill", pastor: true)
                    }
                    if let notes = service.teamNotes {
                        NoteBox(title: "Notas para el equipo", text: notes, symbol: "text.bubble.fill", pastor: false)
                    }
                }
                .arrivalPart(.notes)
            }
            // A Lead proposes the setlist from here (W1); nothing shows for anyone else.
            if proposes { ProposeEntry(service: service) }
            // Not in a sheet either: the player's bar would sound behind it, out of reach.
            SetlistSection(songs: service.songs, rehearse: proposes ? service : nil)
                .arrivalPart(.setlist)
            if !service.sections.isEmpty {
                let admin = model.map { ServiceAdminActions.shown($0) } ?? false
                VStack(alignment: .leading, spacing: 6) {
                    SheetTitle(text: "Equipo")
                    ForEach(service.sections) { section in
                        TeamSectionView(section: section, startsOpen: TeamOpening.startsOpen(section, admin: admin))
                    }
                }
                // Another service under this spot (Inicio's next one) starts from its own sections.
                .id(service.id)
            }
        }
    }
}

/// The pastor's message and the team notes: whose words they are, then the words.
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
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 7) {
                Image(systemName: symbol).font(.system(size: 13)).accessibilityHidden(true)
                Text(title).font(.bsBody(14, .semibold))
            }
            .foregroundStyle(BS.inkMuted)
            Text(text)
                .font(.bsBody(17, pastor ? .semibold : .regular))
                .foregroundStyle(BS.ink)
                .lineLimit(expanded ? nil : 3)
                .textSelection(.enabled)
                .frame(maxWidth: AdaptiveLayout.reading, alignment: .leading)
                .onTapGesture { withAnimation(Motion.move) { expanded.toggle() } }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.ink.opacity(0.08)))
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
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 0) {
                SheetTitle(text: "Setlist", count: songs.isEmpty ? nil : songs.count)
                // The whole set on a stand, from its first song. Not where the set is only looked at (a preview, the
                // Calendario's day).
                if openSong != nil, let set, !set.songs.isEmpty {
                    Spacer(minLength: 8)
                    StageButton(place: SetPlace(run: set, index: 0))
                }
            }
            // The card's one filled button, as on the web's.
            if let rehearse, !songs.isEmpty {
                RehearseButton(service: rehearse)
                    .padding(.bottom, 6)
            }
            if songs.isEmpty {
                HStack(spacing: 10) {
                    Image(systemName: "music.note.list").font(.system(size: 16))
                    Text("Setlist pendiente").font(.bsBody(16))
                }
                .foregroundStyle(BS.inkMuted)
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(
                    RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous)
                        .strokeBorder(BS.ink.opacity(0.24), style: StrokeStyle(lineWidth: 1.5, dash: [5, 5]))
                )
            } else {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(SongRun.runs(songs)) { run in
                        if run.songs.count > 1 {
                            // One bar down the side joins what is played without a stop, and their covers touch.
                            VStack(alignment: .leading, spacing: 0) {
                                Label("Medley · \(run.songs.count) canciones seguidas", systemImage: "link")
                                    .font(.bsBody(14, .semibold))
                                    .foregroundStyle(BS.inkMuted)
                                    .padding(.bottom, 8)
                                ForEach(run.songs, id: \.number) { entry in
                                    row(entry, in: set, tight: true)
                                }
                            }
                            .padding(.leading, 14)
                            .overlay(alignment: .leading) { Capsule().fill(BS.ink).frame(width: 3) }
                            .padding(.vertical, 8)
                        } else if let entry = run.songs.first {
                            row(entry, in: set)
                        }
                    }
                }
            }
        }
    }

    private func row(_ entry: (number: Int, song: AppSong), in set: SetRun?, tight: Bool = false) -> some View {
        SongRowView(number: entry.number, song: entry.song, set: set, spot: SetRun.spot(ofRow: entry.number - 1, in: songs), tight: tight)
    }
}

/// A song on the setlist: its cover with its place, the title, the author and tempo, who leads it
/// on a worship night, and the key it is played in, large enough to read from a stand.
struct SongRowView: View {
    @Environment(\.openSong) private var openSong
    @Environment(\.songZoom) private var zoom
    @Environment(\.currentSongSlug) private var currentSlug
    @Environment(\.dynamicTypeSize) private var typeSize
    /// A song is looked for by its name: at the accessibility sizes it wraps, and what goes with it takes lines of its own.
    private var large: Bool { typeSize.isAccessibilitySize }
    let number: Int
    let song: AppSong
    /// The set it is in, which its page keeps for «Sigue» and Atril; nil in a past day's.
    let set: SetRun?
    /// Its place there: a set may sing one song twice.
    let spot: Int
    /// In a medley: its cover touches the next one's.
    var tight = false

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
        HStack(spacing: 14) {
            CoverView(url: song.cover, size: 58, number: number)
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(isCurrent ? BS.accent : BS.ink)
                    .lineLimit(large ? 3 : 1)
                if large, let author = song.author {
                    Text(author).font(.bsBody(14)).foregroundStyle(BS.inkMuted).lineLimit(2)
                }
                HStack(spacing: 8) {
                    if !large, let author = song.author {
                        Text(author).lineLimit(1)
                    }
                    if let bpm = song.bpm {
                        HStack(spacing: 3) {
                            Image(systemName: "metronome").font(.system(size: 11))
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
            Spacer(minLength: 4)
            if let key = song.key ?? song.songKey {
                KeyPill(key: key)
            }
        }
        .padding(.vertical, tight ? 0 : 6)
        .accessibilityElement(children: .combine)
    }
}

// MARK: Team

/// A section (Voces, Banda, Cabina): its glyph, «Voces 8», then each seat's faces with their names (`TeamSections`). Folds
/// on a tap.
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
                    LineIcon(name: SeatGlyph.section(section.id), size: 19)
                        .foregroundStyle(BS.ink)
                        .frame(width: 24)
                    HStack(spacing: 6) {
                        Text(section.label)
                            .font(.bsBody(19, .extrabold))
                            .foregroundStyle(BS.ink)
                        Text("\(FaceStack.unique(section.people).count)")
                            .font(.bsBody(19))
                            .foregroundStyle(BS.inkDim)
                    }
                    Spacer()
                    // With the largest letters the faces broke the section's own name in two.
                    if !isOpen, !typeSize.isAccessibilitySize {
                        FaceStack(people: section.people, max: 4, size: 24)
                    }
                    Image(systemName: "chevron.down")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(BS.accent)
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
                VStack(alignment: .leading, spacing: 20) {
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
                .padding(.bottom, 16)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }
}

/// A group inside a section, with an optional caption («Lead · 2»). The space around it is what groups it.
private struct TeamBox<Content: View>: View {
    let title: String?
    @ViewBuilder let content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let title {
                Text(title)
                    .font(.bsBody(14, .semibold))
                    .foregroundStyle(BS.inkDim)
            }
            content
        }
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
                size: 44,
                badge: section == "voces" ? nil : SeatGlyph.asset(for: person.seat, section: section)
            )
            VStack(alignment: .leading, spacing: 1) {
                Text(person.name)
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(person.mine ? BS.positive : BS.ink)
                    .lineLimit(2)
                let seat = showSeat && !person.seat.isEmpty ? person.seat : nil
                if person.mine || seat != nil {
                    Text([person.mine ? "Tú" : nil, seat].compactMap { $0 }.joined(separator: " · "))
                        .font(.bsBody(14, person.mine ? .semibold : .regular))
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
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(BS.accent)
                    .frame(width: 30)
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
            .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.card))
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
            .foregroundStyle(BS.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 48)
            .background(RoundedRectangle(cornerRadius: BS.blockRadius, style: .continuous).fill(BS.ink.opacity(0.08)))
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

    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(spacing: 0) {
                    ServicePoster(service: current, today: today)
                        .arrivalPart(.head)
                        .padding(.horizontal, 20)
                        .padding(.top, 6)
                        .padding(.bottom, 26)
                        .pageWide()
                        .poster { ServiceTone(current.kind).paint }
                    VStack(spacing: 30) {
                        ServiceBody(service: current)
                        ServiceAdminActions(service: current, today: today)
                        // MA1 D6: who in its seats has opened it (admins; nothing on any failure).
                        ServiceSeenSection(roleId: current.id)
                    }
                    .padding(.horizontal, 20)
                    .padding(.top, 26)
                    .padding(.bottom, 40)
                    .pageWide()
                }
            }
            // «Cambió el setlist», «Mensaje del pastor», «Cambió tu servicio»: the page goes to that part, back to the top
            // too when it was already open further down, and marks it once.
            .landsOnArrival(current.hasNotes ? [.head, .notes, .setlist] : [.head, .setlist], serviceId: service.id) { part in
                reader.scrollTo(part, anchor: ArrivalPart.anchor)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .closablePage()
        // MA1 D4: «abrió el servicio» (throttled per service).
        .recordsServiceOpen(service.id)
    }
}
