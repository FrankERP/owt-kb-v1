import UIKit
import SwiftUI

// «Jóvenes» for the pastors (ADR-0091 J1, spec D5–D9): the tab (the web's `/jovenes`), the Calendario
// (`/jovenes/calendario`), a meeting's page (`/jovenes/reunion/<token>`) and «Mi parte». Drawn in the services'
// card language (date leaf, small-caps titles, faces, the one green for «tú»); a group's colour is identity only
// (rail, date leaf band, chips, dots), never a state.

// MARK: Colour (D7)

enum JovenesTone {
    private static func rgb(_ c: (Double, Double, Double)) -> UIColor {
        UIColor(red: c.0 / 255, green: c.1 / 255, blue: c.2 / 255, alpha: 1)
    }

    /// brand.css' `--group-*` hues: the dark value in dark, the light one in light.
    private static func role(dark: (Double, Double, Double), light: (Double, Double, Double)) -> Color {
        Color(uiColor: UIColor { traits in traits.userInterfaceStyle == .light ? rgb(light) : rgb(dark) })
    }

    private static let groups: [String: Color] = [
        "otro-nivel": role(dark: (106, 168, 255), light: (29, 95, 191)),
        "invencibles": role(dark: (177, 140, 255), light: (109, 63, 209)),
        "emprendedores": role(dark: (45, 212, 191), light: (8, 105, 96)),
        "adrenalin": role(dark: (255, 138, 76), light: (168, 62, 10)),
        "guerreras": role(dark: (244, 114, 182), light: (185, 28, 105)),
    ]

    /// The whole ministry in the accent, a known group in its hue, anything else neutral.
    static func color(_ key: String) -> Color {
        if key == "ministry" { return BS.accent }
        return groups[key] ?? BS.inkDim
    }

    /// The meeting's leading colour (the date leaf's band): its first audience's.
    static func lead(_ meeting: JovenesMeeting) -> Color { color(meeting.audience.first?.key ?? "none") }
}

// MARK: Small pieces

/// The date leaf with the audience's colour on its band (the services' `DateLeaf`, any colour).
struct JovenesDateLeaf: View {
    let date: String
    let color: Color
    var scale: CGFloat = 1

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        VStack(spacing: 0) {
            Text(leaf.weekday.uppercased())
                .font(.bsLabel(10 * scale))
                .tracking(10 * scale * 0.16)
                .foregroundStyle(color)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 3 * scale)
                .background(color.opacity(0.14))
            Text(leaf.day)
                .font(.bsDisplay(28 * scale))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .padding(.top, 6 * scale)
            Text(leaf.month.uppercased())
                .font(.bsLabel(10 * scale))
                .tracking(10 * scale * 0.16)
                .foregroundStyle(BS.inkDim)
                .padding(.top, 2 * scale)
                .padding(.bottom, 6 * scale)
        }
        .frame(width: 58 * scale)
        .background(BS.base.opacity(0.6))
        .clipShape(RoundedRectangle(cornerRadius: 12 * scale, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12 * scale, style: .continuous).strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
        .accessibilityHidden(true)
    }
}

/// `.brand-surface` with the meeting's rail: one segment per audience, top to bottom (the web's `AudienceRail`).
struct JovenesCardSurface: ViewModifier {
    let rail: [Color]
    var muted = false

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(BS.card)
            .overlay(alignment: .leading) {
                VStack(spacing: 0) {
                    ForEach(Array(rail.enumerated()), id: \.offset) { _, color in
                        Rectangle().fill(color)
                    }
                }
                .frame(width: 3)
                .opacity(muted ? 0.5 : 1)
            }
            .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.08), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.06), radius: 1, y: 1)
            .shadow(color: .black.opacity(0.05), radius: 6, y: 4)
    }
}

extension View {
    fileprivate func jovenesCard(_ meeting: JovenesMeeting, muted: Bool = false) -> some View {
        modifier(JovenesCardSurface(rail: meeting.audience.map { JovenesTone.color($0.key) }, muted: muted))
    }
}

/// A small-caps capsule chip.
struct JovenesChip: View {
    let text: String
    var color: Color = BS.inkMuted
    var dot: Color?
    var mine = false

    var body: some View {
        HStack(spacing: 5) {
            if let dot {
                Circle().fill(dot).frame(width: 7, height: 7)
            }
            Text(text.uppercased())
                .font(.bsLabel(10))
                .tracking(1)
        }
        .foregroundStyle(mine ? BS.positive : color)
        .padding(.horizontal, 10)
        .padding(.vertical, 3)
        .background(Capsule().fill(mine ? BS.positive.opacity(0.10) : .clear))
        .overlay(Capsule().strokeBorder(mine ? BS.positive.opacity(0.35) : BS.ink.opacity(0.16), lineWidth: 1))
    }
}

/// Who a meeting is for: a dot in its colour, the monogram beside the name (ADR-0086).
struct AudienceChips: View {
    let audience: [JovenesAudience]

    var body: some View {
        ForEach(audience, id: \.key) { a in
            JovenesChip(text: a.monogram.map { "\($0) · \(a.label)" } ?? a.label, dot: JovenesTone.color(a.key))
        }
    }
}

/// The clock, the arrival and the place, each optional (the web's `MeetingMeta`).
private struct MeetingMeta: View {
    let meeting: JovenesMeeting

    var body: some View {
        let time = meeting.time
        let arrival = meeting.arrival
        if time != nil || arrival != nil || meeting.place != nil {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 14) { parts }
                VStack(alignment: .leading, spacing: 4) { parts }
            }
        }
    }

    @ViewBuilder
    private var parts: some View {
        if meeting.time != nil || meeting.arrival != nil {
            HStack(spacing: 6) {
                Image(systemName: "clock").font(.system(size: 13)).foregroundStyle(BS.inkDim)
                if let time = meeting.time {
                    Text(time).font(.bsBody(15, .semibold)).monospacedDigit().foregroundStyle(BS.ink)
                }
                if let arrival = meeting.arrival {
                    Text(meeting.time == nil ? "llegada \(arrival)" : "· llegada \(arrival)")
                        .font(.bsBody(15)).monospacedDigit().foregroundStyle(BS.inkMuted)
                }
            }
        }
        if let place = meeting.place {
            HStack(spacing: 6) {
                Image(systemName: "mappin.and.ellipse").font(.system(size: 13)).foregroundStyle(BS.inkDim)
                Text(place).font(.bsBody(15)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// A meeting's head: the leaf, the heading, the meta, the chips.
private struct MeetingHead: View {
    let meeting: JovenesMeeting
    let today: String
    /// The countdown chip: on the next meeting and the last one held (the web's card).
    var countdown = false
    var chevron = false

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            JovenesDateLeaf(date: meeting.date, color: JovenesTone.lead(meeting))
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top) {
                    Text(meeting.heading.uppercased())
                        .font(.bsDisplay(22))
                        .tracking(0.44)
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                    Spacer(minLength: 8)
                    if chevron {
                        Image(systemName: "chevron.right")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(BS.inkMuted)
                            .frame(width: 34, height: 34)
                            .overlay(Circle().strokeBorder(BS.ink.opacity(0.12), lineWidth: 1))
                            .offset(x: 4, y: -4)
                    }
                }
                MeetingMeta(meeting: meeting)
                CountdownReader(
                    today: today, date: meeting.date, time: meeting.time,
                    other: JovenesCalendar.countdown(today: today, date: meeting.date)
                ) { words, look in
                    ChipRow {
                        AudienceChips(audience: meeting.audience)
                        if countdown, let words { CountdownChip(text: words, look: look) }
                        if meeting.isMine {
                            JovenesChip(text: "Tú · \(meeting.mine.joined(separator: " · "))", mine: true)
                        }
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibleName)
    }

    private var accessibleName: String {
        var parts = [meeting.heading, ServiceDay.longLabel(meeting.date)]
        if let time = meeting.time { parts.append(time) }
        if let place = meeting.place { parts.append(place) }
        parts.append(meeting.audience.map(\.label).joined(separator: ", "))
        if meeting.isMine { parts.append("te toca: \(meeting.mine.joined(separator: ", "))") }
        return parts.joined(separator: ", ")
    }
}

// MARK: The meeting's body (the web's `MeetingBody`)

/// «Tú · Frank» in green, a name in ink, or «Sin asignar».
private func personWords(name: String?, mine: Bool) -> (text: String, color: Color, italic: Bool) {
    if mine { return ("Tú · \(name ?? "")", BS.positive, false) }
    if let name, !name.isEmpty { return (name, BS.ink, false) }
    return ("Sin asignar", BS.inkMuted, true)
}

private struct MeetingBodyView: View {
    let meeting: JovenesMeeting
    /// «Llenar mi parte →» under a step that is the reader's; nil on the meeting's own page (it holds the forms).
    var openPart: ((String) -> Void)?
    /// «+ foto» on the reader's own seat without a photo: the profile.
    var addPhoto: (() -> Void)?
    var teamTitle: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            if !meeting.seats.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    if let teamTitle { SheetTitle(text: teamTitle) }
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 140), spacing: 14, alignment: .leading)], alignment: .leading, spacing: 14) {
                        ForEach(meeting.seats, id: \.key) { seat in seatView(seat) }
                    }
                }
            }
            if !meeting.program.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    SheetTitle(text: "Programa")
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(meeting.program.enumerated()), id: \.element.key) { index, step in
                            StepView(step: step, index: index, last: index == meeting.program.count - 1, openPart: openPart)
                        }
                    }
                }
            }
            if let notes = meeting.notes, !notes.isEmpty {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "text.alignleft").font(.system(size: 14)).foregroundStyle(BS.inkDim).padding(.top, 2)
                    Text(notes).font(.bsBody(15)).foregroundStyle(BS.inkMuted).textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(0.05)))
            }
        }
    }

    private func seatView(_ seat: JovenesSeat) -> some View {
        let words = personWords(name: seat.name, mine: seat.mine)
        return HStack(spacing: 10) {
            FaceView(name: seat.name ?? "?", photo: seat.photo, mine: seat.mine, size: 36)
            VStack(alignment: .leading, spacing: 2) {
                Text(seat.label.uppercased())
                    .font(.bsLabel(10))
                    .tracking(1.6)
                    .foregroundStyle(BS.inkDim)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
                Text(words.text)
                    .font(.bsBody(16, .semibold))
                    .italic(words.italic)
                    .foregroundStyle(words.color)
                    .fixedSize(horizontal: false, vertical: true)
                // «+ foto» on your own face (the web's link to the upload), under the name so the seat's label
                // never breaks to make room for it.
                if seat.mine, seat.photo == nil, let addPhoto {
                    Button(action: addPhoto) {
                        Text("+\u{00a0}FOTO").font(.bsLabel(10)).tracking(1.6).foregroundStyle(BS.accent)
                            .frame(minHeight: 24, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Agregar tu foto")
                }
            }
        }
    }
}

/// A program line: a numbered dot on a line, then the part or the free line.
private struct StepView: View {
    let step: JovenesStep
    let index: Int
    let last: Bool
    var openPart: ((String) -> Void)?

    var body: some View {
        let mine = step.mine || step.people.contains(where: \.mine)
        HStack(alignment: .top, spacing: 12) {
            Text("\(index + 1)")
                .font(.bsLabel(11))
                .monospacedDigit()
                .foregroundStyle(mine ? BS.positive : BS.inkMuted)
                .frame(width: 28, height: 28)
                .background(Circle().fill(mine ? BS.positive.opacity(0.10) : BS.base.opacity(0.6)))
                .overlay(Circle().strokeBorder(mine ? BS.positive : BS.ink.opacity(0.18), lineWidth: 1))
                .frame(maxHeight: .infinity, alignment: .top)
                .background(alignment: .top) {
                    if !last {
                        Rectangle().fill(BS.ink.opacity(0.14)).frame(width: 1).padding(.top, 28)
                    }
                }
                .accessibilityHidden(true)
            Group {
                if step.part != nil { partDetail } else { freeLine }
            }
            .padding(.top, 3)
            .padding(.bottom, last ? 0 : 16)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder
    private var freeLine: some View {
        if step.people.count > 1 {
            // A free line of several people (2026-12-10): all of them under its name, like a part's.
            VStack(alignment: .leading, spacing: 6) {
                Text(step.label).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                peopleChips
                if let note = step.note {
                    Text(note).font(.bsBody(14)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
                }
            }
        } else {
            singleFreeLine
        }
    }

    /// The step's people as faces and names that wrap: a part's one or two, a free line's several.
    private var peopleChips: some View {
        ChipRow {
            ForEach(Array(step.people.enumerated()), id: \.offset) { _, p in
                let who = personWords(name: p.name, mine: p.mine)
                HStack(spacing: 6) {
                    FaceView(name: p.name ?? "?", photo: p.photo, mine: p.mine, size: 24)
                    Text(who.text).font(.bsBody(15)).italic(who.italic).foregroundStyle(who.color)
                }
            }
        }
    }

    private var singleFreeLine: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(step.label).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                if let note = step.note { Text(note).font(.bsBody(14)).foregroundStyle(BS.inkMuted) }
            }
            Spacer(minLength: 8)
            if step.name != nil || step.mine {
                let who = personWords(name: step.name, mine: step.mine)
                HStack(spacing: 6) {
                    if let name = step.name { FaceView(name: name, photo: step.photo, mine: step.mine, size: 24) }
                    Text(who.text).font(.bsBody(15)).italic(who.italic).foregroundStyle(who.color).lineLimit(1)
                }
            }
        }
    }

    private var partDetail: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Text(step.label).font(.bsBody(16, .semibold)).foregroundStyle(BS.ink)
                if let music = step.music { JovenesChip(text: music) }
            }
            if step.part == "alabanza" {
                if let songs = step.songs, !songs.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        ForEach(Array(songs.enumerated()), id: \.offset) { _, song in
                            HStack(alignment: .firstTextBaseline, spacing: 8) {
                                Text(song.title).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                                // Rose is the musical key, here as everywhere (ADR-0071).
                                if let key = song.key { Text(Transpose.shown(key)).font(.bsLabel(11)).foregroundStyle(BS.key) }
                            }
                        }
                    }
                } else {
                    Text("Setlist por definir").font(.bsBody(15)).italic().foregroundStyle(BS.inkMuted)
                }
            } else if !step.people.isEmpty {
                peopleChips
            } else {
                Text("Sin asignar").font(.bsBody(15)).italic().foregroundStyle(BS.inkMuted)
            }
            if let note = step.note {
                Text(note).font(.bsBody(14)).foregroundStyle(BS.inkMuted).fixedSize(horizontal: false, vertical: true)
            }
            if let helpers = step.helpers {
                (Text("Apoyan: ").foregroundColor(BS.inkDim) + Text(helpers).foregroundColor(BS.inkMuted))
                    .font(.bsBody(14))
            }
            if step.isMyPart, let part = step.part, let openPart {
                Button { openPart(part) } label: {
                    Text(step.pending ? "Llenar mi parte\u{00a0}→" : "Editar mi parte\u{00a0}→")
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.accent)
                        .frame(minHeight: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: Cards

/// The next meeting, open and lit: the head, then the team, the program and the notes.
private struct MeetingFullCard: View {
    let meeting: JovenesMeeting
    let today: String
    let open: () -> Void
    let openPart: (String) -> Void
    let addPhoto: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: open) {
                MeetingHead(meeting: meeting, today: today, countdown: true, chevron: true)
                    .padding(.vertical, 16)
                    .padding(.leading, 20)
                    .padding(.trailing, 16)
                    .background(alignment: .top) {
                        LinearGradient(colors: [BS.ink.opacity(0.06), .clear], startPoint: .top, endPoint: .bottom)
                            .frame(height: 144)
                    }
                    .contentShape(Rectangle())
            }
            .buttonStyle(CardPressStyle())
            .accessibilityHint("Abre la reunión")
            Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1)
            MeetingBodyView(meeting: meeting, openPart: openPart, addPhoto: addPhoto, teamTitle: "Equipo")
                .padding(.vertical, 20)
                .padding(.leading, 20)
                .padding(.trailing, 16)
        }
        .jovenesCard(meeting)
    }
}

/// A meeting in a list: the head, then who as faces, how many parts, whether it has a note.
struct MeetingFoldedCard: View {
    let meeting: JovenesMeeting
    let today: String
    var held = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            MeetingHead(meeting: meeting, today: today, countdown: held, chevron: true)
            let faces = meeting.seats.filter { $0.name != nil }
            if !faces.isEmpty || !meeting.program.isEmpty || meeting.notes != nil {
                HStack(spacing: 12) {
                    if !faces.isEmpty {
                        HStack(spacing: -8) {
                            ForEach(faces.prefix(5), id: \.key) { seat in
                                FaceView(name: seat.name ?? "?", photo: seat.photo, mine: seat.mine, size: 28)
                            }
                        }
                    }
                    if !meeting.program.isEmpty {
                        Text(JovenesCopy.programCount(meeting.program.count)).font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    }
                    if meeting.notes != nil {
                        Label("Nota", systemImage: "text.alignleft").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                    }
                }
                .padding(.leading, 72)
            }
        }
        .padding(.vertical, 16)
        .padding(.leading, 20)
        .padding(.trailing, 16)
        .jovenesCard(meeting, muted: held)
    }
}

/// The reader's next turns as one card with the green rail (the web's `Turns`).
private struct TurnsCard: View {
    let turns: [JovenesMeeting]
    let today: String
    let open: (JovenesMeeting) -> Void

    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(turns.enumerated()), id: \.element.token) { index, m in
                if index > 0 { Rectangle().fill(BS.ink.opacity(0.08)).frame(height: 1) }
                Button { open(m) } label: {
                    HStack(spacing: 14) {
                        JovenesDateLeaf(date: m.date, color: JovenesTone.lead(m))
                        VStack(alignment: .leading, spacing: 6) {
                            Text(m.heading.uppercased())
                                .font(.bsDisplay(20))
                                .tracking(0.4)
                                .foregroundStyle(BS.ink)
                                .fixedSize(horizontal: false, vertical: true)
                            CountdownReader(
                                today: today, date: m.date, time: m.time,
                                other: JovenesCalendar.countdown(today: today, date: m.date)
                            ) { words, _ in
                                Text([words, m.time].compactMap { $0 }.joined(separator: " · "))
                                    .font(.bsBody(14))
                                    .foregroundStyle(BS.inkDim)
                            }
                            ChipRow {
                                ForEach(m.mine, id: \.self) { label in JovenesChip(text: label, mine: true) }
                            }
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.system(size: 13, weight: .semibold)).foregroundStyle(BS.inkDim)
                    }
                    .padding(.vertical, 14)
                    .padding(.leading, 20)
                    .padding(.trailing, 16)
                    .contentShape(Rectangle())
                }
                .buttonStyle(CardPressStyle())
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BS.card)
        .overlay(alignment: .leading) { Rectangle().fill(BS.positive).frame(width: 4) }
        .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
    }
}

// MARK: Navigation

struct JovenesMeetingRoute: Hashable {
    let token: String
    /// A part whose form opens with the page («Llenar mi parte →» on a card).
    var part: String?
    /// The card it grows from (per section: a token may sit in two sections, A16).
    var origin: String?
}

enum JovenesRoute: Hashable {
    case calendar
    case meeting(JovenesMeetingRoute)
    case myAvailability
    /// «Planear Jóvenes» (J2a).
    case planner
    /// A meeting opened from the planner by token and date (J2a D3b): a draft too.
    case plannedMeeting(token: String, date: String)
}

/// A quiet outlined button («Disponibilidad», «Planear», «Ver el calendario»).
struct JovenesQuietStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.bsBody(15, .semibold))
            .foregroundStyle(BS.ink)
            .padding(.horizontal, 16)
            .frame(minHeight: 44)
            .background(Capsule().fill(BS.ink.opacity(0.05)))
            .overlay(Capsule().strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

// MARK: The tab

struct JovenesTab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.ministryShowing) private var ministryShowing
    let me: Me
    let controller: JovenesController
    /// «Mi disponibilidad» from the profile is pushed here when the person has no Inicio (D5).
    let opensAvailability: Bool
    let profile: () -> Void
    @State private var path: [JovenesRoute] = []
    @State private var refreshes = 0
    /// A tapped meeting taken while the list was still loading: opened once it lands (Fable review 2026-12-23).
    @State private var pushedMeeting: String?
    @Namespace private var zoom

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                if me.invitesPush(on: .jovenes) {
                    PushInviteRow()
                        .padding(.horizontal, 20)
                        .padding(.top, 12)
                }
                JovenesHomeScreen(
                    phase: controller.phase,
                    reloadFailed: controller.reloadFailed,
                    zoom: zoom,
                    open: { token, origin, part in path.append(.meeting(JovenesMeetingRoute(token: token, part: part, origin: origin))) },
                    calendar: { path.append(.calendar) },
                    availability: { openAvailability() },
                    plan: { openPlanner() },
                    addPhoto: profile,
                    retry: { Task { await controller.retry() } }
                )
            }
            .background(BS.base.ignoresSafeArea())
            .safeAreaInset(edge: .top, spacing: 0) { TopBar(me: me, profile: profile) }
            .refreshable {
                await controller.reload()
                refreshes += 1
            }
            .sensoryFeedback(.impact(weight: .light), trigger: refreshes)
            .sensoryFeedback(trigger: path) { old, new in new.count > old.count ? .impact(weight: .light) : nil }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: JovenesRoute.self) { route in
                switch route {
                case .calendar:
                    JovenesCalendarScreen(controller: controller, zoom: zoom) { token, origin in
                        path.append(.meeting(JovenesMeetingRoute(token: token, part: nil, origin: origin)))
                    }
                case .meeting(let target):
                    if let origin = target.origin {
                        JovenesMeetingScreen(controller: controller, route: target, addPhoto: profile)
                            .zoomDestination(id: origin, in: zoom)
                    } else {
                        JovenesMeetingScreen(controller: controller, route: target, addPhoto: profile)
                    }
                case .myAvailability:
                    MyAvailabilityScreen()
                case .planner:
                    JovenesPlannerScreen(
                        openMeeting: { token, date in path.append(.plannedMeeting(token: token, date: date)) },
                        lostAccess: { Task { await controller.reload() } }
                    )
                case .plannedMeeting(let token, let date):
                    PlannedMeetingScreen(token: token, date: date, addPhoto: profile)
                }
            }
        }
        .task {
            controller.attach(.live(model))
            await controller.loadIfNeeded()
        }
        // The profile's row and the «Disponibilidad» button find the person's days ready (D5).
        .task { await model.myAvailability.loadIfNeeded() }
        // On first appearance too: a request made before this tab existed is still taken.
        .task(id: model.myAvailabilityRequests) {
            if opensAvailability, model.consumeMyAvailabilityRequest() { openAvailability() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await controller.refreshIfStale() } }
        }
        // A tapped Jóvenes push or aviso (`/jovenes/reunion/{token}`, Fable review 2026-12-23): on appear too, for a
        // cold start, and when Jóvenes comes forward for it.
        .task(id: model.pushTargetTick) { takePushTarget() }
        .onChange(of: ministryShowing) { _, now in if now { takePushTarget() } }
        .onChange(of: controller.phase) { _, _ in openPushedMeeting() }
    }

    private func takePushTarget() {
        guard ministryShowing, let target = model.pushTarget, target.isJovenes,
              case .jovenesMeeting(let token)? = model.consumePushTarget() else { return }
        pushedMeeting = token
        openPushedMeeting()
    }

    /// The meeting when Jóvenes' list holds it, else Jóvenes' first page; waits while the list is loading.
    private func openPushedMeeting() {
        guard let token = pushedMeeting else { return }
        switch JovenesPushOpen.decide(token: token, phase: controller.phase, current: path) {
        case .wait:
            return
        case .leave:
            pushedMeeting = nil
        case .open(let stack):
            pushedMeeting = nil
            path = stack
        }
    }

    /// One planner on the stack.
    private func openPlanner() {
        guard !path.contains(.planner) else { return }
        path.append(.planner)
    }

    /// One «Mi disponibilidad» on the stack.
    private func openAvailability() {
        guard path.last != .myAvailability else { return }
        path.append(.myAvailability)
    }
}

/// The tab's content (the web's `/jovenes`), apart from the controller so a test can draw it.
struct JovenesHomeScreen: View {
    let phase: JovenesController.Phase
    var reloadFailed = false
    var zoom: Namespace.ID?
    /// Opens a meeting: its token, the card it grows from, and a part whose form opens with it.
    let open: (_ token: String, _ origin: String?, _ part: String?) -> Void
    let calendar: () -> Void
    let availability: () -> Void
    let plan: () -> Void
    let addPhoto: () -> Void
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if reloadFailed {
                HStack(spacing: 10) {
                    Image(systemName: "wifi.exclamationmark")
                    Text("No pudimos actualizar las reuniones.").font(.bsBody(14))
                }
                .foregroundStyle(BS.warning)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .overlay(alignment: .leading) { Rectangle().fill(BS.warning).frame(width: 2) }
                .padding(.top, 16)
            }
            Text("Jóvenes")
                .font(.bsDisplay(52, relativeTo: .largeTitle))
                .bigTitle()
                .foregroundStyle(BS.ink)
                .padding(.top, 28)
                .accessibilityAddTraits(.isHeader)
            if case .loaded(let answer) = phase, answer.home.next != nil {
                lede(answer.lede).padding(.top, 8)
            }
            HStack(spacing: 8) {
                Button(action: availability) { Label("Disponibilidad", systemImage: "calendar.badge.minus") }
                    .buttonStyle(JovenesQuietStyle())
                if case .loaded(let answer) = phase, answer.plans {
                    Button(action: plan) { Label("Planear", systemImage: "calendar") }
                        .buttonStyle(JovenesQuietStyle())
                }
            }
            .padding(.top, 18)
            switch phase {
            case .loading:
                ServicesSkeleton(title: "Próxima reunión").accessibilityLabel("Cargando reuniones")
            case .unavailable:
                quiet(JovenesCopy.unavailable)
            case .gone:
                quiet(JovenesCopy.gone)
            case .failed:
                VStack(alignment: .leading, spacing: 16) {
                    quiet(JovenesCopy.failed)
                    Button("Intentar de nuevo", action: retry).buttonStyle(BrandButtonStyle())
                }
            case .loaded(let answer):
                loaded(answer)
            }
        }
        .padding(.horizontal, 20)
        .padding(.bottom, 48)
    }

    private func lede(_ lede: JovenesLede) -> some View {
        var text = Text(lede.count).foregroundColor(BS.inkMuted)
        if let mine = lede.mine {
            text = text + Text(" · ").foregroundColor(BS.inkMuted) + Text(mine).foregroundColor(BS.ink)
        }
        return text.font(.bsBody(17)).fixedSize(horizontal: false, vertical: true)
    }

    private func title(_ text: String, count: Int? = nil, first: Bool = false) -> some View {
        SheetTitle(text: text, hairline: true, count: count)
            .padding(.top, first ? 28 : 40)
            .padding(.bottom, 12)
    }

    @ViewBuilder
    private func loaded(_ body: JovenesBody) -> some View {
        let home = body.home
        title("Próxima reunión", first: true)
        if let token = home.next, let next = body.meeting(token) {
            MeetingFullCard(
                meeting: next,
                today: body.today,
                open: { open(next.token, nil, nil) },
                openPart: { open(next.token, nil, $0) },
                addPhoto: addPhoto
            )
        } else {
            VStack(spacing: 12) {
                Image(systemName: "calendar.badge.exclamationmark").font(.system(size: 26)).foregroundStyle(BS.inkDim)
                Text(home.previous != nil ? "No hay próximas reuniones publicadas." : "Aún no hay reuniones publicadas.")
                    .font(.bsBody(16))
                    .foregroundStyle(BS.inkMuted)
                    .multilineTextAlignment(.center)
            }
            .padding(.vertical, 44)
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity)
            .overlay(
                RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                    .strokeBorder(BS.ink.opacity(0.16), style: StrokeStyle(lineWidth: 1, dash: [5, 4]))
            )
        }
        let turns = home.turns.compactMap { body.meeting($0) }
        if !turns.isEmpty {
            title("Te toca", count: home.turnsTotal)
            TurnsCard(turns: turns, today: body.today) { open($0.token, nil, nil) }
        }
        let upcoming = home.upcoming.compactMap { body.meeting($0) }
        if !upcoming.isEmpty {
            title("Lo que sigue")
            VStack(spacing: 12) {
                ForEach(upcoming) { m in
                    let origin = "upcoming-\(m.token)"
                    Button { open(m.token, origin, nil) } label: { MeetingFoldedCard(meeting: m, today: body.today) }
                        .buttonStyle(CardPressStyle())
                        .zoomSource(id: origin, in: zoom)
                }
            }
        }
        if home.next != nil {
            Button(action: calendar) {
                HStack(spacing: 8) {
                    Text(JovenesCopy.calendarButton(later: home.later))
                    Image(systemName: "arrow.right").font(.system(size: 13, weight: .semibold))
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(JovenesQuietStyle())
            .padding(.top, 18)
        }
        if let token = home.previous, let previous = body.meeting(token) {
            title("Reunión anterior")
            let origin = "previous-\(previous.token)"
            Button { open(previous.token, origin, nil) } label: { MeetingFoldedCard(meeting: previous, today: body.today, held: true) }
                .buttonStyle(CardPressStyle())
                .zoomSource(id: origin, in: zoom)
        }
    }

    private func quiet(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(BS.inkMuted)
            .padding(.vertical, 20)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// MARK: Calendario (D7)

private enum CalendarLens: Hashable { case list, month }

struct JovenesCalendarScreen: View {
    let controller: JovenesController
    let zoom: Namespace.ID
    let open: (_ token: String, _ origin: String?) -> Void
    @State private var lens: CalendarLens = .list
    @State private var filter = "all"
    @State private var month: String?
    @State private var picked: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("Calendario")
                    .font(.bsDisplay(40, relativeTo: .largeTitle))
                    .foregroundStyle(BS.ink)
                    .padding(.top, 8)
                    .accessibilityAddTraits(.isHeader)
                if let answer = controller.body {
                    content(answer)
                } else {
                    ServicesSkeleton(title: "Próxima reunión")
                }
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 48)
        }
        .background(BS.base.ignoresSafeArea())
        .refreshable { await controller.reload() }
        .closablePage()
    }

    @ViewBuilder
    private func content(_ body: JovenesBody) -> some View {
        let active = JovenesCalendar.validFilter(filter, in: body.filters)
        let kept = JovenesCalendar.applyFilter(body.coming, active)
        BrandSegments<CalendarLens>(
            segments: [.init(value: .list, label: "Lista"), .init(value: .month, label: "Mes")],
            selection: $lens
        )
            .padding(.top, 16)
        if !body.filters.isEmpty {
            filterRow(body.filters, active: active).padding(.top, 12)
        }
        if body.coming.isEmpty {
            Text(JovenesCopy.noneYet)
                .font(.bsBody(15))
                .foregroundStyle(BS.inkMuted)
                .padding(.vertical, 24)
        } else {
            switch lens {
            case .list: list(kept, today: body.today)
            case .month: monthView(kept, today: body.today)
            }
        }
    }

    private func filterRow(_ filters: [JovenesFilter], active: String) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(filters, id: \.value) { f in
                    let on = f.value == active
                    Button {
                        withAnimation(.snappy(duration: 0.25)) { filter = f.value; picked = nil }
                    } label: {
                        HStack(spacing: 6) {
                            if f.value != "all", f.value != "mine" {
                                Circle().fill(JovenesTone.color(f.value)).frame(width: 8, height: 8)
                            } else if f.value == "mine" {
                                Circle().fill(BS.positive).frame(width: 8, height: 8)
                            }
                            Text(f.label).font(.bsBody(14, on ? .semibold : .regular))
                            Text("\(f.count)").font(.bsBody(12, .semibold)).monospacedDigit().foregroundStyle(on ? BS.ink : BS.inkDim)
                        }
                        .foregroundStyle(on ? BS.ink : BS.inkMuted)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 34)
                        .background(Capsule().fill(on ? BS.accent.opacity(0.14) : BS.ink.opacity(0.04)))
                        .overlay(Capsule().strokeBorder(on ? BS.accent.opacity(0.45) : BS.ink.opacity(0.12), lineWidth: 1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityLabel("\(f.label), \(f.count)")
                }
            }
            .padding(.vertical, 2)
        }
        .scrollClipDisabled()
        .sensoryFeedback(.selection, trigger: filter)
    }

    @ViewBuilder
    private func list(_ meetings: [JovenesMeeting], today: String) -> some View {
        ForEach(JovenesCalendar.listRows(meetings)) { row in
            switch row {
            case .label(_, let title, let count):
                SheetTitle(text: title, hairline: true, count: count)
                    .padding(.top, 28)
                    .padding(.bottom, 12)
            case .meeting(let m):
                let origin = "calendar-\(m.token)"
                Button { open(m.token, origin) } label: { MeetingFoldedCard(meeting: m, today: today) }
                    .buttonStyle(CardPressStyle())
                    .zoomSource(id: origin, in: zoom)
                    .padding(.bottom, 12)
            }
        }
    }

    @ViewBuilder
    private func monthView(_ meetings: [JovenesMeeting], today: String) -> some View {
        let months = JovenesCalendar.months(meetings, today: today)
        let shown = months.contains(month ?? "") ? month! : months[0]
        let index = months.firstIndex(of: shown) ?? 0
        let marks = JovenesCalendar.dayMarks(meetings)
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Button { step(months, index - 1) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }
                    .disabled(index == 0)
                    .accessibilityLabel("Mes anterior")
                Spacer()
                Text(JovenesCalendar.monthTitle(shown))
                    .font(.bsDisplay(24))
                    .foregroundStyle(BS.ink)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Button { step(months, index + 1) } label: { Image(systemName: "chevron.right").frame(width: 44, height: 44) }
                    .disabled(index >= months.count - 1)
                    .accessibilityLabel("Mes siguiente")
            }
            .foregroundStyle(BS.ink)
            .padding(.top, 20)
            grid(shown, marks: marks, today: today)
            let legend = JovenesCalendar.legend(meetings, month: shown)
            if !legend.isEmpty {
                ChipRow { AudienceChips(audience: legend) }
            }
            let inMonth = meetings.filter { $0.date.hasPrefix(shown) }
            let listed = picked.map { day in inMonth.filter { $0.date == day } } ?? inMonth
            if listed.isEmpty {
                Text(JovenesCopy.noneThisMonth).font(.bsBody(15)).foregroundStyle(BS.inkMuted).padding(.vertical, 12)
            }
            ForEach(listed) { m in
                let origin = "month-\(m.token)"
                Button { open(m.token, origin) } label: { MeetingFoldedCard(meeting: m, today: today) }
                    .buttonStyle(CardPressStyle())
                    .zoomSource(id: origin, in: zoom)
            }
        }
    }

    private func step(_ months: [String], _ to: Int) {
        guard months.indices.contains(to) else { return }
        withAnimation(.snappy(duration: 0.25)) {
            month = months[to]
            picked = nil
        }
    }

    private func grid(_ month: String, marks: [String: JovenesCalendar.DayMark], today: String) -> some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: 4), count: 7)
        return LazyVGrid(columns: columns, spacing: 6) {
            ForEach(Array(["L", "M", "M", "J", "V", "S", "D"].enumerated()), id: \.offset) { _, d in
                Text(d).font(.bsLabel(11)).foregroundStyle(BS.inkDim).frame(maxWidth: .infinity).accessibilityHidden(true)
            }
            ForEach(Array(JovenesCalendar.cells(month).enumerated()), id: \.offset) { _, cell in
                if let cell {
                    dayCell(cell, mark: marks[cell.date], today: today)
                } else {
                    Color.clear.frame(height: 48)
                }
            }
        }
    }

    private func dayCell(_ cell: JovenesCalendar.Cell, mark: JovenesCalendar.DayMark?, today: String) -> some View {
        let isToday = cell.date == today
        let on = picked == cell.date
        return Button {
            guard mark != nil else { return }
            withAnimation(.snappy(duration: 0.2)) { picked = on ? nil : cell.date }
        } label: {
            VStack(spacing: 4) {
                Text("\(cell.day)")
                    .font(.bsBody(15, mark != nil ? .semibold : .regular))
                    .monospacedDigit()
                    .foregroundStyle(mark != nil ? BS.ink : BS.inkDim)
                HStack(spacing: 3) {
                    ForEach(Array((mark?.dots ?? []).prefix(3).enumerated()), id: \.offset) { _, dot in
                        Circle().fill(JovenesTone.color(dot.key)).frame(width: 5, height: 5)
                    }
                    if mark?.mine == true { Circle().fill(BS.positive).frame(width: 5, height: 5) }
                }
                .frame(height: 5)
            }
            .frame(maxWidth: .infinity, minHeight: 48)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(on ? BS.accent.opacity(0.16) : .clear))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(isToday ? BS.accent : .clear, lineWidth: 1.5)
            )
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(cellName(cell, mark: mark, isToday: isToday))
        .accessibilityAddTraits(on ? .isSelected : [])
    }

    private func cellName(_ cell: JovenesCalendar.Cell, mark: JovenesCalendar.DayMark?, isToday: Bool) -> String {
        var parts = [ServiceDay.longLabel(cell.date)]
        if isToday { parts.append("hoy") }
        if let mark {
            parts.append(mark.count == 1 ? "1 reunión" : "\(mark.count) reuniones")
            parts.append(mark.labels.joined(separator: ", "))
            if mark.mine { parts.append("te toca") }
        }
        return parts.joined(separator: ", ")
    }
}

// MARK: A meeting's page (D7)

struct JovenesMeetingScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesController
    let route: JovenesMeetingRoute
    let addPhoto: () -> Void
    @State private var editing: PartSheetItem?
    @State private var openedPart = false
    @State private var editingProgram = false
    /// The last meeting this page drew, so a reload that loses it can still say so before it goes back.
    @State private var lastSeen: JovenesMeeting?

    private var meeting: JovenesMeeting? { controller.body?.meeting(route.token) }

    var body: some View {
        ScrollView {
            if let shown = meeting ?? lastSeen, let answer = controller.body {
                page(shown, body: answer)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
            } else {
                switch controller.phase {
                case .failed:
                    // The planner's by-token read (J2a D3b) could not be read: say so, never a skeleton forever.
                    VStack(alignment: .leading, spacing: 16) {
                        Text(JovenesCopy.failed).font(.bsBody(15)).foregroundStyle(BS.inkMuted)
                        Button("Intentar de nuevo") { Task { await controller.retry() } }.buttonStyle(BrandButtonStyle())
                    }
                    .padding(20)
                case .unavailable:
                    Text(JovenesCopy.unavailable).font(.bsBody(15)).foregroundStyle(BS.inkMuted).padding(20)
                case .gone:
                    Text(JovenesCopy.gone).font(.bsBody(15)).foregroundStyle(BS.inkMuted).padding(20)
                default:
                    ServicesSkeleton(title: "Próxima reunión").padding(.horizontal, 20)
                }
            }
        }
        .background(BS.base.ignoresSafeArea())
        .refreshable { await controller.reload() }
        .closablePage()
        .sheet(item: $editing) { item in
            PartFormSheet(controller: controller, token: route.token, form: item.form, rev: item.rev, words: item.words)
        }
        .sheet(isPresented: $editingProgram) {
            if let shown = meeting ?? lastSeen {
                ProgramEditorSheet(calls: .meeting(model, controller), token: shown.token, date: shown.date)
            }
        }
        .onAppear {
            if let meeting { lastSeen = meeting }
            openRequestedPart()
        }
        .onChange(of: controller.phase) { _, phase in
            // The planner's by-token read (J2a D3b) says the meeting is gone: back, saying so.
            if phase == .gone, lastSeen != nil {
                model.toast = .bad(JovenesCopy.gone)
                dismiss()
            }
        }
        .onChange(of: controller.body) { _, answer in
            guard let answer else { return }
            if let now = answer.meeting(route.token) {
                lastSeen = now
            } else {
                // Unpublished or moved out of the reader's groups (D8): back to the list, saying so.
                model.toast = .bad(JovenesCopy.gone)
                dismiss()
            }
        }
    }

    /// «Llenar mi parte →» on a card: the page opens with that part's form.
    private func openRequestedPart() {
        guard !openedPart, let part = route.part, let meeting, let body = controller.body else { return }
        openedPart = true
        guard let form = meeting.forms.first(where: { $0.part == part }), let words = body.words(part) else { return }
        editing = PartSheetItem(form: form, rev: meeting.rev, words: words)
    }

    private func page(_ meeting: JovenesMeeting, body: JovenesBody) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            header(meeting, today: body.today)
            if meeting.programEditable {
                Button {
                    editingProgram = true
                } label: {
                    Label("Editar el programa", systemImage: "list.number").frame(maxWidth: .infinity)
                }
                .buttonStyle(JovenesQuietStyle())
            }
            let mine = meeting.myForms
            if !mine.isEmpty {
                SheetTitle(text: mine.count == 1 ? "Tu parte" : "Tus partes", hairline: true).padding(.top, 14)
                ForEach(mine, id: \.part) { form in partCard(form, meeting: meeting, body: body) }
            }
            SheetTitle(text: "La reunión", hairline: true).padding(.top, 14)
            MeetingBodyView(meeting: meeting, openPart: nil, addPhoto: addPhoto, teamTitle: "Equipo")
                .padding(.vertical, 20)
                .padding(.leading, 20)
                .padding(.trailing, 16)
                .jovenesCard(meeting)
            let others = meeting.othersForms
            if !others.isEmpty {
                SheetTitle(text: "Llenar por alguien más", hairline: true).padding(.top, 14)
                Text(JovenesCopy.othersLede)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
                ForEach(others, id: \.part) { form in partCard(form, meeting: meeting, body: body) }
            }
        }
    }

    private func header(_ meeting: JovenesMeeting, today: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 16) {
                JovenesDateLeaf(date: meeting.date, color: JovenesTone.lead(meeting), scale: 1.25)
                VStack(alignment: .leading, spacing: 6) {
                    Text(meeting.heading.uppercased())
                        .font(.bsDisplay(28, relativeTo: .largeTitle))
                        .tracking(0.5)
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(ServiceDay.longLabel(meeting.date).capitalizedFirst)
                        .font(.bsBody(16))
                        .foregroundStyle(BS.inkMuted)
                }
            }
            MeetingMeta(meeting: meeting)
            // As the web's page: how soon, only for a meeting still to come.
            CountdownReader(
                today: today, date: meeting.date, time: meeting.time,
                other: meeting.date >= today ? JovenesCalendar.countdown(today: today, date: meeting.date) : nil
            ) { words, look in
                ChipRow {
                    AudienceChips(audience: meeting.audience)
                    if let words { CountdownChip(text: words, look: look) }
                    if meeting.isMine { JovenesChip(text: "Tú · \(meeting.mine.joined(separator: " · "))", mine: true) }
                }
            }
        }
        .padding(.top, 8)
        .accessibilityElement(children: .combine)
    }

    /// A part as stored, with its button (D7).
    private func partCard(_ form: JovenesForm, meeting: JovenesMeeting, body: JovenesBody) -> some View {
        let words = body.words(form.part)
        let music = form.music.flatMap { value in words?.music?.first { $0.value == value }?.option }
        return VStack(alignment: .leading, spacing: 10) {
            Text(JovenesCopy.owner(form).uppercased())
                .font(.bsLabel(10))
                .tracking(1.6)
                .foregroundStyle(form.mine ? BS.positive : BS.inkDim)
            Text(form.label.uppercased())
                .font(.bsDisplay(22))
                .tracking(0.44)
                .foregroundStyle(BS.ink)
            if let music { stored(words?.musicLabel ?? "Música", music) }
            if let note = form.note { stored(words?.noteLabel ?? "Nota", note) }
            if let helpers = form.helpers { stored(words?.helpersLabel ?? "Apoyan", helpers) }
            if form.music == nil, form.note == nil, form.helpers == nil {
                Text("Aún sin llenar.").font(.bsBody(15)).italic().foregroundStyle(BS.inkMuted)
            }
            Button {
                guard let words else { return }
                editing = PartSheetItem(form: form, rev: meeting.rev, words: words)
            } label: {
                Text(buttonWords(form))
            }
            .buttonStyle(BrandButtonStyle())
            .padding(.top, 4)
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BS.card)
        .clipShape(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                .strokeBorder(form.mine ? BS.positive.opacity(0.4) : BS.ink.opacity(0.08), lineWidth: 1)
        )
    }

    private func buttonWords(_ form: JovenesForm) -> String {
        if form.mine { return form.owes ? "Llenar mi parte" : "Editar mi parte" }
        return form.owes ? "Llenar" : "Editar"
    }

    private func stored(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label.uppercased()).font(.bsLabel(10)).tracking(1.4).foregroundStyle(BS.inkDim)
            Text(value).font(.bsBody(15)).foregroundStyle(BS.inkMuted).textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct PartSheetItem: Identifiable {
    let id = UUID()
    let form: JovenesForm
    let rev: String?
    let words: JovenesPartWords
}

// MARK: The form (D4, D7, A7, A11, A13, A14)

struct PartFormSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let controller: JovenesController
    let token: String
    let form: JovenesForm
    let words: JovenesPartWords
    /// What the form opened with (trimmed) and the revision that came with it.
    @State private var base: JovenesPartValues
    @State private var rev: String?
    @State private var typed: JovenesPartValues
    @State private var message: String?
    @State private var saving = false
    @State private var landed = false
    /// A14: the part is no longer the reader's to fill; the text stays, to copy.
    @State private var partLost = false
    @State private var confirmDiscard = false
    @FocusState private var noteFocused: Bool

    init(controller: JovenesController, token: String, form: JovenesForm, rev: String?, words: JovenesPartWords) {
        self.controller = controller
        self.token = token
        self.form = form
        self.words = words
        _base = State(initialValue: form.values)
        _rev = State(initialValue: rev)
        _typed = State(initialValue: JovenesPartValues(note: form.note ?? "", music: form.music, helpers: form.helpers ?? ""))
    }

    private var dirty: Bool { typed.trimmed != base }
    private var canSave: Bool { dirty && !saving && !partLost && rev != nil }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(JovenesCopy.owner(form).uppercased())
                            .font(.bsLabel(10))
                            .tracking(1.6)
                            .foregroundStyle(form.mine ? BS.positive : BS.inkDim)
                        Text(words.label.uppercased())
                            .font(.bsDisplay(26))
                            .foregroundStyle(BS.ink)
                            .accessibilityAddTraits(.isHeader)
                        Text(words.ask)
                            .font(.bsBody(15))
                            .foregroundStyle(BS.inkMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let choices = words.music { musicField(choices) }
                    noteField
                    if words.helpers { helpersField }
                    if rev == nil, !partLost {
                        line(JovenesCopy.reloadToFill, tone: BS.warning)
                    }
                    if let message { line(message, tone: BS.negative) }
                    HStack(spacing: 12) {
                        if !dirty, message == nil, landed || base != JovenesPartValues(note: "", music: nil, helpers: "") {
                            Text("Guardado").font(.bsBody(14)).foregroundStyle(BS.inkDim)
                        }
                        Spacer(minLength: 0)
                    }
                    Button {
                        Task { await save() }
                    } label: {
                        if saving { ProgressView().tint(BS.base) } else { Text(form.mine ? "Guardar mi parte" : "Guardar") }
                    }
                    .buttonStyle(BrandButtonStyle())
                    .disabled(!canSave)
                    .opacity(canSave || saving ? 1 : 0.45)
                }
                .padding(20)
            }
            .background(BS.base.ignoresSafeArea())
            .scrollDismissesKeyboard(.interactively)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cerrar") { close() }.disabled(saving)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(dirty || saving)
        .confirmationDialog(JovenesCopy.discard, isPresented: $confirmDiscard, titleVisibility: .visible) {
            Button("Descartar", role: .destructive) { dismiss() }
            Button("Seguir editando", role: .cancel) {}
        }
    }

    private func close() {
        if dirty, !partLost { confirmDiscard = true } else { dismiss() }
    }

    private func line(_ text: String, tone: Color) -> some View {
        Text(text)
            .font(.bsBody(15))
            .foregroundStyle(tone)
            .padding(.leading, 12)
            .overlay(alignment: .leading) { Rectangle().fill(tone.opacity(0.6)).frame(width: 2) }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isStaticText)
    }

    private func fieldLabel(_ text: String) -> some View {
        Text(text.uppercased()).font(.bsLabel(11)).tracking(1.4).foregroundStyle(BS.inkDim)
    }

    private func musicField(_ choices: [JovenesMusicChoice]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            fieldLabel(words.musicLabel)
            HStack(spacing: 8) {
                ForEach(choices, id: \.value) { choice in
                    let on = typed.music == choice.value
                    Button {
                        withAnimation(.snappy(duration: 0.25)) { typed.music = choice.value }
                        message = nil
                    } label: {
                        Text(choice.short)
                            .font(.bsBody(15, on ? .semibold : .regular))
                            .foregroundStyle(on ? BS.base : BS.inkMuted)
                            .padding(.horizontal, 14)
                            .frame(maxWidth: .infinity, minHeight: 40)
                            .background(Capsule().fill(on ? BS.accent : BS.ink.opacity(0.05)))
                            .overlay(Capsule().strokeBorder(on ? .clear : BS.ink.opacity(0.10), lineWidth: 1))
                            .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .disabled(partLost || saving)
                    .accessibilityLabel(choice.option)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            .sensoryFeedback(.selection, trigger: typed.music)
            if typed.music == "alabanza" {
                Text(JovenesCopy.alabanzaNotice)
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var noteField: some View {
        let count = JovenesText.length(typed.note)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                fieldLabel(words.noteLabel)
                Spacer()
                Text("\(count)/\(words.noteLimit)")
                    .font(.bsLabel(11))
                    .monospacedDigit()
                    .foregroundStyle(count >= words.noteLimit - 20 ? BS.warning : BS.inkDim)
                    .accessibilityLabel("Máximo \(words.noteLimit) caracteres; llevas \(count).")
            }
            Group {
                if partLost {
                    // A14: what was typed stays, to copy.
                    Text(typed.note.isEmpty ? " " : typed.note)
                        .font(.bsBody(17))
                        .foregroundStyle(BS.inkMuted)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, minHeight: 88, alignment: .topLeading)
                } else {
                    TextField(words.notePlaceholder, text: $typed.note, axis: .vertical)
                        .font(.bsBody(17))
                        .lineLimit(4...10)
                        .focused($noteFocused)
                        .disabled(saving)
                        .onChange(of: typed.note) { _, now in
                            let clipped = JovenesText.clip(now, limit: words.noteLimit)
                            if clipped != now { typed.note = clipped }
                            message = nil
                        }
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
        }
    }

    private var helpersField: some View {
        VStack(alignment: .leading, spacing: 8) {
            fieldLabel(words.helpersLabel)
            Group {
                if partLost {
                    Text(typed.helpers.isEmpty ? " " : typed.helpers)
                        .font(.bsBody(17))
                        .foregroundStyle(BS.inkMuted)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    TextField(words.helpersPlaceholder, text: $typed.helpers)
                        .font(.bsBody(17))
                        .disabled(saving)
                        .onChange(of: typed.helpers) { _, now in
                            let clipped = JovenesText.clip(JovenesText.oneLine(now), limit: words.helpersLimit)
                            if clipped != now { typed.helpers = clipped }
                            message = nil
                        }
                }
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.card))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(BS.ink.opacity(0.14), lineWidth: 1))
        }
    }

    private enum After: Equatable { case stale, unknown, gone, forbidden(String) }

    private func save() async {
        guard !saving, !partLost else { return }
        guard let rev else {
            message = JovenesCopy.reloadToFill
            return
        }
        saving = true
        message = nil
        landed = false
        defer { saving = false }
        let sent = typed.trimmed
        switch await controller.save(token: token, part: form.part, body: typed.body(rev: rev, words: words)) {
        case .saved(let answered):
            controller.applySaved(token: token, part: form.part, values: sent, rev: answered)
            base = sent
            self.rev = answered ?? rev
            model.toast = .good(JovenesCopy.savedToast(mine: form.mine, label: words.label))
            noteFocused = false
            dismiss()
            Task { await controller.reload() }
        case .stale:
            await settle(.stale, sent: sent)
        case .unknown:
            message = JovenesCopy.unknown
            await settle(.unknown, sent: sent)
        case .gone:
            await settle(.gone, sent: sent)
        case .partForbidden(let text):
            // The writer refused this part to this person: read again, so the sheet reaches A14's state
            // («Ya no puedes editar esta parte.», «Guardar» off) when the part is no longer theirs.
            message = text
            await settle(.forbidden(text), sent: sent)
        case .noAccess:
            message = JovenesCopy.unavailable
            await controller.lostAccess()
        case .refused(let text):
            message = text
        }
    }

    /// After a 409, an unknown outcome or a 404: read again, then compare the reloaded part with what the form
    /// opened with and what was typed (D4, A7, A13, A14). A failed reload leaves the old revision.
    private func settle(_ after: After, sent: JovenesPartValues) async {
        guard await controller.reload() else {
            switch after {
            case .stale: message = JovenesCopy.stale
            case .unknown: message = JovenesCopy.unknown
            case .gone: message = JovenesCopy.notSaved
            case .forbidden(let text): message = text
            }
            return
        }
        guard let meeting = controller.body?.meeting(token) else {
            // The page behind goes back to the list with the same words (D8).
            message = JovenesCopy.gone
            partLost = true
            return
        }
        guard let stored = meeting.forms.first(where: { $0.part == form.part }) else {
            message = JovenesCopy.partLost
            partLost = true
            return
        }
        // Against what was SENT (the fields are off while saving, so it is also what is typed).
        switch JovenesReconcile.compare(reloaded: stored.values, base: base, typed: sent) {
        case .landed:
            base = stored.values
            rev = meeting.rev
            message = nil
            landed = true
        case .untouched:
            rev = meeting.rev
            switch after {
            case .stale: message = JovenesCopy.stale
            case .unknown: message = JovenesCopy.unknown
            case .gone: message = JovenesCopy.notSaved
            case .forbidden(let text): message = text
            }
        case .other:
            base = stored.values
            rev = meeting.rev
            message = JovenesCopy.stale
        }
    }
}
