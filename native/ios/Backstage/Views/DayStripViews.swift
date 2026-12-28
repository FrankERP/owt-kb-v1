import SwiftUI

// «La tira» (2.0): time as a row of days. One small tile a service, the same on Inicio (what comes, and which are
// yours) and on «Roles del mes» (the whole month, and what is missing on each day). A tile is the date leaf every card
// already has, with one more line under the number for the one thing that screen asks of the day.

/// One day of the strip: the weekday on the day's colour, the number, and a foot.
struct DayTile: View {
    /// What the foot says. Never by colour alone: a word, a number in a dashed outline (an empty seat's), a tick.
    enum Mark: Equatable {
        /// Nothing to say of the day: the foot is the month.
        case none
        /// The reader serves that day.
        case mine
        /// Seats with nobody in them.
        case missing(Int)
        /// Every seat has someone.
        case complete
    }

    let date: String
    let tone: ServiceTone
    var mark: Mark = .none
    /// Unpublished: only admins see it.
    var draft = false

    @ScaledMetric(relativeTo: .title) private var width: CGFloat = 52

    var body: some View {
        let leaf = ServiceDay.leaf(date)
        VStack(spacing: 0) {
            LeafHead(weekday: leaf.weekday, color: tone.fill, size: 10, pad: 3)
            Text(leaf.day)
                .font(.bsDisplay(24))
                .monospacedDigit()
                .foregroundStyle(BS.ink)
                .padding(.top, 4)
            HStack(spacing: 3) {
                if draft {
                    // «Sin publicar», the same sign its card has.
                    Image(systemName: "eye.slash")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(BS.warning)
                }
                foot(leaf.month)
            }
            .frame(minHeight: 18)
            .padding(.bottom, 6)
        }
        .lineLimit(1)
        .minimumScaleFactor(0.6)
        .frame(width: min(width, 96))
        .background(BS.card)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .strokeBorder(mark == .mine ? BS.positive.opacity(0.75) : BS.ink.opacity(0.12), lineWidth: mark == .mine ? 1.5 : 1)
        )
    }

    @ViewBuilder
    private func foot(_ month: String) -> some View {
        switch mark {
        case .none:
            Text(month.uppercased())
                .font(.bsLabel(10))
                .tracking(10 * 0.12)
                .foregroundStyle(BS.inkDim)
        case .mine:
            Text("Tú")
                .font(.bsBody(13, .extrabold))
                .foregroundStyle(BS.positive)
        case .missing(let count):
            Text("\(count)")
                .font(.bsBody(12, .extrabold))
                .monospacedDigit()
                .foregroundStyle(BS.warning)
                .padding(.horizontal, 7)
                .overlay(Capsule().strokeBorder(BS.warning.opacity(0.8), style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
        case .complete:
            Image(systemName: "checkmark")
                .font(.system(size: 10, weight: .bold))
                .foregroundStyle(BS.inkDim)
        }
    }
}

/// Inicio's strip: every service that comes, in order, the reader's own marked «Tú». It answers «¿me toca?, ¿cuándo?»
/// for the next weeks without a scroll down the list. A tap opens the day's page.
struct UpcomingStrip: View {
    let services: [AppService]
    let open: (AppService) -> Void

    private var mine: Int { services.filter(\.isMine).count }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                SheetTitle(text: "Lo que viene", hairline: true)
                if mine > 0 {
                    Text(mine == 1 ? "Te toca 1 vez" : "Te toca \(mine) veces")
                        .font(.bsBody(13, .semibold))
                        .foregroundStyle(BS.positive)
                        .lineLimit(1)
                        .fixedSize()
                }
            }
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 8) {
                    ForEach(services) { service in
                        Button { open(service) } label: {
                            DayTile(date: service.date, tone: ServiceTone(service.kind), mark: service.isMine ? .mine : .none)
                        }
                        .buttonStyle(CardPressStyle())
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(spoken(service))
                        .accessibilityHint("Abre el servicio")
                        .accessibilityAddTraits(.isButton)
                        .scrollTransition(axis: .horizontal) { tile, phase in
                            tile.opacity(phase.isIdentity ? 1 : 0.35).scaleEffect(phase.isIdentity ? 1 : 0.9)
                        }
                    }
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 2)
            }
            // To the edges of the screen: the row goes on past them.
            .padding(.horizontal, -20)
        }
    }

    private func spoken(_ service: AppService) -> String {
        var parts = [service.title, ServiceDay.longLabel(service.date)]
        if service.isMine {
            parts.append(service.mySeats.isEmpty ? "te toca" : "te toca: \(service.mySeats.joined(separator: ", "))")
        }
        return parts.joined(separator: ", ")
    }
}

/// «Roles del mes»: the whole month in one look, before its cards. Each service a tile whose foot counts the seats
/// with nobody in them (or ticks a full day, or says «Tú»); a tap takes the page to that day's card.
struct MonthRolesStrip: View {
    let answer: MonthRolesResponse
    let go: (MonthRolesService) -> Void

    static func missing(_ service: MonthRolesService) -> Int {
        (service.singers + service.players).filter(\.people.isEmpty).count
    }

    private static func mark(_ service: MonthRolesService) -> DayTile.Mark {
        let empty = missing(service)
        if empty > 0 { return .missing(empty) }
        let mine = (service.singers + service.players).contains { $0.people.contains(where: \.mine) }
        return mine ? .mine : .complete
    }

    private var totalMissing: Int { answer.services.map(Self.missing).reduce(0, +) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 6) {
                    ForEach(answer.services) { service in
                        Button { go(service) } label: {
                            DayTile(
                                date: service.date, tone: ServiceTone(service.kind), mark: Self.mark(service),
                                draft: answer.mixed && !service.published
                            )
                            .opacity(service.date < answer.today ? 0.55 : 1)
                        }
                        .buttonStyle(CardPressStyle())
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(spoken(service))
                        .accessibilityHint("Va a ese día")
                        .accessibilityAddTraits(.isButton)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 2)
            }
            .padding(.horizontal, -12)
            HStack(spacing: 6) {
                if totalMissing > 0 {
                    Text("\(totalMissing)")
                        .font(.bsBody(12, .extrabold))
                        .monospacedDigit()
                        .foregroundStyle(BS.warning)
                        .padding(.horizontal, 7)
                        .overlay(Capsule().strokeBorder(BS.warning.opacity(0.8), style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
                    Text(totalMissing == 1 ? "lugar sin nadie en el mes" : "lugares sin nadie en el mes")
                } else {
                    Image(systemName: "checkmark").font(.system(size: 11, weight: .bold))
                    Text("Todos los lugares del mes tienen a alguien")
                }
            }
            .font(.bsBody(13))
            .foregroundStyle(BS.inkMuted)
            .padding(.horizontal, 4)
            .accessibilityElement(children: .combine)
        }
    }

    private func spoken(_ service: MonthRolesService) -> String {
        let empty = Self.missing(service)
        let state = empty == 0 ? "completo" : empty == 1 ? "falta 1 lugar" : "faltan \(empty) lugares"
        return "\(ServiceDay.longLabel(service.date).capitalizedFirst), \(state)"
    }
}
