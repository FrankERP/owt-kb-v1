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
        .background(BS.base.opacity(0.6))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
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
            Text(text).font(.bsLabel(12))
        }
        .foregroundStyle(ink)
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .background(Capsule().fill(look == .running ? BS.positive.opacity(0.15) : .clear))
        .overlay(Capsule().strokeBorder(look == .quiet ? BS.ink.opacity(0.16) : ink.opacity(0.40), lineWidth: 1))
    }

    private var ink: Color {
        switch look {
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

/// «Tú · EG» with the seat's glyph, in the app's one green (`MINE_CHIP`). A seat with no name
/// says «Te toca».
struct MineChip: View {
    let seats: [String]

    var body: some View {
        HStack(spacing: 6) {
            LineIcon(name: SeatGlyph.asset(for: seats.first ?? ""), size: 11)
            Text(seats.isEmpty ? "Te toca" : "Tú · \(seats.joined(separator: ", "))")
                .font(.bsLabel(12))
        }
        .foregroundStyle(BS.positive)
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .background(Capsule().fill(BS.positive.opacity(0.10)))
        .overlay(Capsule().strokeBorder(BS.positive.opacity(0.35), lineWidth: 1))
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
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                songs
                Spacer(minLength: 4)
                lead(leads)
            }
            VStack(alignment: .leading, spacing: 10) {
                lead(leads)
                songs
            }
        }
    }

    /// «Lead Elisa y Irene»: the seat in the lilac of the voices, as on the stage.
    @ViewBuilder
    private func lead(_ leads: [AppPerson]) -> some View {
        if !leads.isEmpty {
            (Text("Lead ").foregroundColor(BS.voces) + Text(joinNames(leads.map(\.name))).foregroundColor(BS.ink))
                .font(.bsBody(14, .semibold))
                .lineLimit(2)
        }
    }

    @ViewBuilder
    private var songs: some View {
        if service.songs.isEmpty {
            HStack(spacing: 6) {
                Image(systemName: "music.note").font(.system(size: 11))
                Text("Setlist pendiente").font(.bsBody(14))
            }
            .foregroundStyle(BS.inkDim)
            .fixedSize()
        } else {
            HStack(spacing: 5) {
                ForEach(Array(service.songs.prefix(5).enumerated()), id: \.offset) { _, song in
                    CoverView(url: song.cover, size: 30)
                }
                if service.songs.count > 5 {
                    Text("+\(service.songs.count - 5)").font(.bsLabel(12)).foregroundStyle(BS.inkMuted)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(service.songs.count == 1 ? "1 canción" : "\(service.songs.count) canciones")
        }
    }
}

// MARK: The card's head

/// The leaf, the day in the display face, the clock and the chips (`DayCard`'s framed header).
struct ServiceHead: View {
    let service: AppService
    let today: String
    /// On the service's own stage.
    var large = false

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            DateLeaf(date: service.date, tone: ServiceTone(service.kind))
            VStack(alignment: .leading, spacing: large ? 5 : 6) {
                HStack(alignment: .top) {
                    Text(service.title)
                        .font(.bsDisplay(large ? 38 : 25, relativeTo: large ? .largeTitle : .title2))
                        .lineSpacing(-3)
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 8)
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
    let service: AppService
    let today: String

    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 8) {
                ServiceHead(service: service, today: today)
                Spacer(minLength: 0)
                if !typeSize.isAccessibilitySize {
                    EscenaMini(escena: Escena(service), color: ServiceTone(service.kind).fill)
                }
            }
            ServiceFacts(service: service)
        }
        .padding(16)
        .cardSurface(tone: ServiceTone(service.kind))
    }
}

// MARK: The full card (the next service, and a service's page)

/// The day and everyone in their place. What goes under the light, wherever a service is shown whole.
struct ServiceStage: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let service: AppService
    let today: String
    var scale: CGFloat = 1

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            ServiceHead(service: service, today: today, large: true)
                .arrivalPart(.head)
            let escena = Escena(service)
            // At the biggest text the team is a list, further down (`ServiceBody`).
            if !typeSize.isAccessibilitySize, !escena.everyone.isEmpty {
                EscenaView(escena: escena, key: service.id, scale: scale)
            }
        }
        .padding(.bottom, 34)
    }
}

/// Who works it from the room, right under the stage's edge.
private struct BoothLine: View {
    let booth: [EscenaPlace]

    var body: some View {
        if !booth.isEmpty {
            FlowLayout(spacing: 18, lineSpacing: 10) {
                ForEach(booth) { person in
                    HStack(spacing: 8) {
                        FaceView(name: person.name ?? "?", photo: person.photo, mine: person.mine, size: 30, badge: person.glyph)
                        VStack(alignment: .leading, spacing: 0) {
                            Text(person.mine ? "Tú" : person.name ?? "Falta")
                                .font(.bsBody(14, .semibold))
                                .foregroundStyle(person.mine ? BS.positive : BS.ink)
                            Text(person.seat).font(.bsLabel(11)).foregroundStyle(BS.inkMuted)
                        }
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(person.spoken)
                }
            }
        }
    }
}

/// What is under a stage: the booth, the notes, and the setlist. With accessibility sizes the team too, as a list.
struct ServiceBody: View {
    /// Optional so the snapshots draw the card without a model: a member's card.
    @Environment(AppModel.self) private var model: AppModel?
    @Environment(\.dynamicTypeSize) private var typeSize
    let service: AppService
    /// «Proponer setlist» (W1); off where no navigation stack can take the link (the Calendario's day sheet).
    var proposes = true
    /// «Ensayar» and «Atril» beside the songs; off on the service's page, whose console has them.
    var tools = true
    /// On Inicio: what to play and in which key comes before the notes.
    var songsFirst = false

    var body: some View {
        VStack(alignment: .leading, spacing: 26) {
            if songsFirst { setlist }
            if !typeSize.isAccessibilitySize { BoothLine(booth: Escena(service).booth) }
            if service.hasNotes {
                VStack(alignment: .leading, spacing: 14) {
                    if let message = service.pastorMessage {
                        NoteBox(title: "Mensaje del pastor", text: message, symbol: "megaphone", pastor: true)
                    }
                    if let notes = service.teamNotes {
                        NoteBox(title: "Notas para el equipo", text: notes, symbol: "text.bubble", pastor: false)
                    }
                }
                .arrivalPart(.notes)
            }
            // A Lead proposes the setlist from here (W1); nothing shows for anyone else.
            if proposes { ProposeEntry(service: service) }
            if !songsFirst { setlist }
            if typeSize.isAccessibilitySize, !service.sections.isEmpty {
                let admin = model.map { ServiceAdminActions.shown($0) } ?? false
                VStack(alignment: .leading, spacing: 4) {
                    SheetTitle(text: "Equipo")
                        .padding(.bottom, 4)
                    ForEach(Array(service.sections.enumerated()), id: \.element.id) { index, section in
                        if index > 0 {
                            Rectangle().fill(BS.ink.opacity(0.06)).frame(height: 1)
                        }
                        TeamSectionView(section: section, startsOpen: TeamOpening.startsOpen(section, admin: admin))
                    }
                }
                // Another service under this spot (Inicio's next one) starts from its own sections.
                .id(service.id)
            }
        }
    }

    /// Not in a sheet: the player's bar would sound behind it, out of reach.
    private var setlist: some View {
        SetlistSection(songs: service.songs, rehearse: proposes && tools ? service : nil, tools: tools)
            .arrivalPart(.setlist)
    }
}

/// The service as a card, stage included: a long press on one, the Calendario's day, an aviso.
struct ServiceFullCard: View {
    let service: AppService
    let today: String
    var proposes = true

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ServiceStage(service: service, today: today, scale: 0.86)
                .padding(.horizontal, 16)
                .padding(.top, 16)
                .escenario(ServiceTone(service.kind).fill, rise: 0)
            ServiceBody(service: service, proposes: proposes)
                .padding(16)
        }
        .cardSurface()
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
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.system(size: 14))
                .foregroundStyle(pastor ? BS.accent : BS.inkMuted)
                .frame(width: 32, height: 32)
                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(pastor ? BS.accent.opacity(0.14) : BS.ink.opacity(0.07)))
            VStack(alignment: .leading, spacing: 4) {
                Text(title.uppercased())
                    .font(.bsLabel(11))
                    .tracking(1.1)
                    .foregroundStyle(pastor ? BS.accent : BS.inkDim)
                Text(text)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .lineLimit(expanded ? nil : 3)
                    .textSelection(.enabled)
                    .frame(maxWidth: AdaptiveLayout.reading, alignment: .leading)
                    .onTapGesture { withAnimation(Motion.move) { expanded.toggle() } }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(pastor ? BS.accent.opacity(0.05) : BS.ink.opacity(0.03)))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(pastor ? BS.accent.opacity(0.25) : BS.ink.opacity(0.10), lineWidth: 1))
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
    /// «Atril» beside the title; off where the page's console has it.
    let tools: Bool

    init(songs: [AppSong], live: Bool = true, rehearse: AppService? = nil, tools: Bool = true) {
        self.tools = tools
        self.songs = songs
        self.live = live
        self.rehearse = rehearse
    }

    var body: some View {
        let set = live ? SetRun(songs) : nil
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 0) {
                Text("SETLIST")
                    .font(.bsLabel(12))
                    .tracking(12 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                if !songs.isEmpty {
                    Text(" · \(songs.count)")
                        .font(.bsLabel(12))
                        .foregroundStyle(BS.inkDim)
                }
                // The whole set on a stand, from its first song. Not where the set is only looked at (a preview, the
                // Calendario's day).
                if tools, openSong != nil, let set, !set.songs.isEmpty {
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
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(SongRun.runs(songs)) { run in
                        if run.songs.count > 1 {
                            VStack(alignment: .leading, spacing: 2) {
                                HStack(spacing: 6) {
                                    Image(systemName: "link").font(.system(size: 10))
                                    Text("MEDLEY · \(run.songs.count) CANCIONES SEGUIDAS")
                                        .font(.bsLabel(10))
                                        .tracking(1.8)
                                }
                                .foregroundStyle(BS.inkDim)
                                .padding(.leading, 6)
                                .padding(.bottom, 2)
                                ForEach(run.songs, id: \.number) { entry in
                                    row(entry, in: set)
                                }
                            }
                            .padding(.horizontal, 8)
                            .padding(.top, 8)
                            .padding(.bottom, 4)
                            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.ink.opacity(0.03)))
                            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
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
    @Environment(\.openSong) private var openSong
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
        HStack(spacing: 14) {
            CoverView(url: song.cover, size: 54, number: number)
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title)
                    .font(.bsBody(17, .semibold))
                    .foregroundStyle(isCurrent ? BS.accent : BS.ink)
                    .lineLimit(1)
                HStack(spacing: 8) {
                    if let author = song.author {
                        Text(author).lineLimit(1)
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
            Spacer(minLength: 4)
            if let key = song.key ?? song.songKey {
                KeyMark(key: key)
            }
        }
        .padding(.vertical, 6)
        .accessibilityElement(children: .combine)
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
                        .frame(width: 36, height: 36)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.07)))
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
                        .frame(width: 28, height: 28)
                        .overlay(Circle().strokeBorder(BS.ink.opacity(0.10), lineWidth: 1))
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
        .padding(.horizontal, 12)
        .padding(.top, title == nil ? 12 : 8)
        .padding(.bottom, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.04)))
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
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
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
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.08)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.30), lineWidth: 1))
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

/// «Ensayar el setlist» and «Atril», floating over a service's page.
private struct ServiceConsole: View {
    @Environment(\.openSong) private var openSong
    let service: AppService

    var body: some View {
        HStack(spacing: 6) {
            RehearseButton(service: service)
            if openSong != nil, let set = Optional(SetRun(service.songs)), !set.songs.isEmpty {
                StageButton(place: SetPlace(run: set, index: 0), bare: true)
            }
        }
        .padding(6)
        .floatingGlass(in: Capsule(), pressable: false)
    }
}

struct ServiceDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass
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
                let wide = sizeClass == .regular
                VStack(alignment: .leading, spacing: 0) {
                    ServiceStage(service: current, today: today)
                        .padding(.horizontal, wide ? 24 : 0)
                        .padding(.top, wide ? 24 : 10)
                        .escenario(ServiceTone(current.kind).fill, key: current.id, margin: 20, sheet: wide)
                    ServiceBody(service: current, tools: false)
                        .padding(.top, 20)
                    VStack(spacing: 14) {
                        ServiceAdminActions(service: current, today: today)
                        // MA1 D6: who in its seats has opened it (admins; nothing on any failure).
                        ServiceSeenSection(roleId: current.id)
                    }
                    .padding(.top, 32)
                }
                .padding(.horizontal, 20)
                .padding(.bottom, 24)
            }
            // «Cambió el setlist», «Mensaje del pastor», «Cambió tu servicio»: the page goes to that part, back to the top
            // too when it was already open further down, and marks it once.
            .landsOnArrival(current.hasNotes ? [.head, .notes, .setlist] : [.head, .setlist], serviceId: service.id) { part in
                reader.scrollTo(part, anchor: ArrivalPart.anchor)
            }
        }
        .fadesUnderBars()
        .background(BS.base.ignoresSafeArea())
        .closablePage()
        // What is touched here is under the thumb: the whole set, to hear it or to read it.
        .console {
            if !current.songs.isEmpty { ServiceConsole(service: current) }
        }
        .stageOwnsTheScreen()
        // MA1 D4: «abrió el servicio» (throttled per service).
        .recordsServiceOpen(service.id)
    }
}
