import SwiftUI

// Inicio in 2.0: not a summary of what comes, but the service itself on stage. It opens on the next one the reader serves
// in and answers, in this order: whether it is their turn and when, what they do, what to rehearse and in which key. The
// track (`Pista.services`) puts any other day on the same stage, with its own light.

/// Which service is on stage.
enum HomePick {
    /// The one the person picked while it is still on the list, else the next one they serve in, else the next one.
    static func on(_ chosen: String?, in list: [AppService]) -> AppService? {
        list.first { $0.id == chosen } ?? list.first(where: \.isMine) ?? list.first
    }
}

struct HomeStage<Extra: View>: View {
    let me: Me
    let service: AppService
    let today: String
    let list: [AppService]
    @Binding var onlyMine: Bool
    @Binding var chosen: String?
    var zoom: Namespace.ID?
    let open: (AppService) -> Void
    var addToCalendar: ((AppService) -> Void)?
    var openProposal: ((String) -> Void)?
    /// «Mi disponibilidad» and the invitation to turn the notices on, where they live here.
    @ViewBuilder let extra: Extra
    /// The day that arrives comes from the side it is on.
    @State private var forward = true

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack(alignment: .top) {
                stage
                    .id(service.id)
                    .transition(arrival)
            }
            after.padding(.top, 44)
        }
        .onChange(of: service.id) { old, now in
            let days = list.map(\.id)
            forward = (days.firstIndex(of: now) ?? 0) >= (days.firstIndex(of: old) ?? 0)
        }
    }

    private var arrival: AnyTransition {
        let insertion: AnyTransition = Motion.reduced ? AnyTransition.opacity : AnyTransition.offset(x: forward ? 36 : -36).combined(with: .opacity)
        return AnyTransition.asymmetric(insertion: insertion, removal: AnyTransition.opacity.animation(Motion.leaving(Motion.fast)))
    }

    private var stage: some View {
        VStack(alignment: .leading, spacing: 0) {
            StageHead(name: me.displayName, service: service, today: today)
                .besidePageTools()
                .contentShape(Rectangle())
                .simultaneousGesture(swipe)
                .contextMenu {
                    Button { open(service) } label: { Label("Abrir", systemImage: "arrow.up.forward.square") }
                    if let addToCalendar, ServiceEvent.make(service) != nil {
                        Button { addToCalendar(service) } label: { Label("Agregar al calendario", systemImage: "calendar.badge.plus") }
                    }
                }
            PageColumns(gap: 36, lead: 0) {
                VStack(alignment: .leading, spacing: 20) {
                    if let openProposal {
                        // A lead's proposal for this service that waits on the admin (Frank, 2026-12-16).
                        NextServicePendingProposal(service: service, open: openProposal)
                    }
                    ProposeEntry(service: service)
                    SetlistSection(songs: service.songs, rehearse: service)
                }
                .padding(.top, 24)
                VStack(alignment: .leading, spacing: 24) {
                    FacesStrip(service: service) { open(service) }
                        .zoomSource(id: service.id, in: zoom)
                    ServiceNotes(service: service)
                    // After what the page is for: they are asked once and stay out of the way.
                    extra
                }
                .padding(.top, 24)
            }
        }
        // MA1 D4: shown whole, it counts as opened, as the web's hero card.
        .recordsServiceOpen(service.id)
    }

    /// To the day before or after, from the head: the track is where it is said, this is the shortcut.
    private var swipe: some Gesture {
        DragGesture(minimumDistance: 30)
            .onEnded { drag in
                let across = drag.translation.width
                guard abs(across) > 60, abs(across) > abs(drag.translation.height) * 2,
                      let at = list.firstIndex(where: { $0.id == service.id }) else { return }
                let next = across < 0 ? at + 1 : at - 1
                guard list.indices.contains(next) else { return }
                withAnimation(Motion.slide) { chosen = list[next].id }
            }
    }

    // MARK: After it

    @ViewBuilder
    private var after: some View {
        let rest = list.filter { $0.id != service.id && $0.date >= service.date && (!onlyMine || $0.isMine) }
        VStack(alignment: .leading, spacing: 12) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 12) {
                    SheetTitle(text: "Después")
                    MineFilter(onlyMine: $onlyMine)
                }
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: "Después")
                    MineFilter(onlyMine: $onlyMine)
                }
            }
            if rest.isEmpty {
                QuietState(
                    onlyMine
                        ? "No tienes más servicios asignados en los próximos tres meses."
                        : "No hay más servicios publicados en los próximos tres meses.",
                    .icon("calendar")
                )
            }
            AdaptiveCardStack {
                ForEach(Array(rest.enumerated()), id: \.element.id) { index, service in
                    Button { open(service) } label: { ServiceFoldedCard(service: service, today: today) }
                        .buttonStyle(CardPressStyle())
                        .serviceMenu(service, today: today, open: { open(service) }, addToCalendar: addToCalendar)
                        .zoomSource(id: service.id, in: zoom)
                        .arrives(index, key: service.id, on: "inicio")
                }
            }
        }
    }
}

/// The answer before anything else: «Te toca el domingo», the day and the hour, and the reader's place.
struct StageHead: View {
    let name: String
    let service: AppService
    let today: String

    var body: some View {
        let greeting = HomeGreeting.make(name: name, today: today, services: [service])
        VStack(alignment: .leading, spacing: 6) {
            Text(service.isMine ? greeting.hello ?? "" : "Este día no te toca")
                .font(.bsBody(17, .semibold))
                .foregroundStyle(BS.inkMuted)
            title(greeting)
                .font(.bsDisplay(52, relativeTo: .largeTitle))
                .lineSpacing(-6)
                .lineLimit(3)
                .minimumScaleFactor(0.6)
                .fixedSize(horizontal: false, vertical: true)
                .leavesUnderBar()
                .accessibilityAddTraits(.isHeader)
            // A special has a name of its own, which «Te toca el jueves» does not say.
            if service.isMine, service.kind == .special {
                Text(service.title)
                    .font(.bsDisplay(28, relativeTo: .title2))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text([ServiceDay.longLabel(service.date).capitalizedFirst, service.time].compactMap { $0 }.joined(separator: " · "))
                .font(.bsBody(18, .semibold))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .fixedSize(horizontal: false, vertical: true)
            CountdownReader(
                today: today, date: service.date, time: service.time, other: ServiceDay.countdown(from: today, to: service.date)
            ) { words, look in
                ChipRow {
                    if service.isMine { SeatBadge(seats: service.mySeats) }
                    if let words { CountdownChip(text: words, look: look) }
                }
            }
            .padding(.top, 8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.top, 18)
    }

    private func title(_ greeting: HomeGreeting) -> Text {
        if service.isMine {
            return Text(greeting.lead).foregroundColor(BS.ink) + Text(greeting.day).foregroundColor(BS.positive)
        }
        let day = service.kind == .special ? service.title : "\(service.title) \(ServiceDay.leaf(service.date).day)"
        return Text(day).foregroundColor(BS.ink)
    }
}

/// The reader's place in a service, as big as the question it answers.
struct SeatBadge: View {
    let seats: [String]

    var body: some View {
        HStack(spacing: 7) {
            LineIcon(name: SeatGlyph.asset(for: seats.first ?? ""), size: 16)
            Text(seats.isEmpty ? "Te toca" : "Tú · \(seats.joined(separator: ", "))")
                .font(.bsBody(16, .extrabold))
        }
        .foregroundStyle(BS.onPositive)
        .padding(.horizontal, 13)
        .padding(.vertical, 6)
        .background(Capsule().fill(BS.positive))
        .accessibilityElement(children: .combine)
    }
}

/// Who one serves with, as faces: one each, with every place they have. The whole team, by sections, is on the service.
struct FacesStrip: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    let service: AppService
    let open: () -> Void

    private struct Member: Identifiable {
        let id: String
        let person: AppPerson
        var seats: [String]
    }

    private var members: [Member] {
        var out: [Member] = []
        for person in service.people {
            let key = person.name.lowercased()
            if let at = out.firstIndex(where: { $0.id == key }) {
                if !person.seat.isEmpty, !out[at].seats.contains(person.seat) { out[at].seats.append(person.seat) }
            } else {
                out.append(Member(id: key, person: person, seats: person.seat.isEmpty ? [] : [person.seat]))
            }
        }
        return out
    }

    var body: some View {
        let members = self.members
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                SheetTitle(text: "Equipo", count: members.isEmpty ? nil : members.count)
                Button(action: open) {
                    HStack(spacing: 5) {
                        Text("Servicio completo").font(.bsBody(15, .semibold))
                        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(BS.accent)
                    .lineLimit(1)
                    .fixedSize()
                    .reach(12)
                }
                .buttonStyle(PressStyle())
            }
            if members.isEmpty {
                Text("Todavía no hay equipo.").font(.bsBody(15)).foregroundStyle(BS.inkMuted)
            } else {
                if sizeClass == .regular {
                    // A wide screen has room for all of them at once.
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 74), spacing: 12, alignment: .top)], spacing: 16) { faces(members) }
                } else {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(alignment: .top, spacing: 12) { faces(members) }
                            .padding(.horizontal, 20)
                    }
                    .padding(.horizontal, -20)
                    .scrollClipDisabled()
                }
            }
        }
    }

    private func faces(_ members: [Member]) -> some View {
        ForEach(members) { member in
            VStack(spacing: 6) {
                FaceView(name: member.person.name, photo: member.person.photo, mine: member.person.mine, size: 60)
                VStack(spacing: 0) {
                    Text(member.person.mine ? "Tú" : member.person.name)
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(member.person.mine ? BS.positive : BS.ink)
                    Text(member.seats.joined(separator: ", "))
                        .font(.bsBody(12))
                        .foregroundStyle(BS.inkDim)
                }
                .lineLimit(1)
                .minimumScaleFactor(0.8)
            }
            .frame(width: 74)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(member.person.mine ? "Tú" : member.person.name), \(member.seats.joined(separator: ", "))")
        }
    }
}

/// The pastor's message and the team's notes.
struct ServiceNotes: View {
    let service: AppService

    var body: some View {
        if service.hasNotes {
            VStack(alignment: .leading, spacing: 12) {
                if let message = service.pastorMessage {
                    NoteBox(title: "Mensaje del pastor", text: message, symbol: "megaphone", pastor: true)
                }
                if let notes = service.teamNotes {
                    NoteBox(title: "Notas para el equipo", text: notes, symbol: "text.bubble", pastor: false)
                }
            }
        }
    }
}
