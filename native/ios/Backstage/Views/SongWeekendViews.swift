import SwiftUI

// «Fin de semana» on a song's page (muestra 2.0, never merged): which coming day sings it and in what key, the rest of the
// set at hand when it was opened from one, and its parts down the trailing edge.

/// A coming service that sings a song: its day, the song's place in that set and its key there.
struct SongUse: Identifiable, Hashable {
    let id: String
    let date: String
    let tone: ServiceTone
    let number: Int
    let key: String?

    static func coming(slug: String, in services: [AppService]) -> [SongUse] {
        services.compactMap { service in
            guard let at = service.songs.firstIndex(where: { $0.slug == slug }) else { return nil }
            return SongUse(id: service.id, date: service.date, tone: ServiceTone(service.kind), number: at + 1, key: service.songs[at].key)
        }
    }

    var spoken: String {
        ["Se canta el \(ServiceDay.longLabel(date))", key.map { "en \(Transpose.spoken($0))" }].compactMap { $0 }.joined(separator: ", ")
    }
}

/// «SE CANTA  DOM 3 · A  JUE 14 · G»: each day as a block of its colour, joined to the key it is sung in that day.
struct SongUses: View {
    let uses: [SongUse]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Text("SE CANTA")
                    .font(.bsLabel(12))
                    .tracking(12 * 0.22)
                    .foregroundStyle(BS.sheetTitle)
                    .accessibilityHidden(true)
                ForEach(uses.prefix(4)) { use in
                    let leaf = ServiceDay.leaf(use.date)
                    HStack(spacing: 0) {
                        HStack(alignment: .firstTextBaseline, spacing: 5) {
                            Text(leaf.weekday.uppercased())
                                .font(.bsLabel(12))
                                .tracking(1.4)
                            Text(leaf.day)
                                .font(.bsDisplay(19))
                                .monospacedDigit()
                        }
                        .padding(.horizontal, 9)
                        .frame(minHeight: 30)
                        .background(use.tone.fill)
                        if let key = use.key {
                            Text(Transpose.shown(key))
                                .font(.bsLabel(13))
                                .padding(.horizontal, 9)
                                .frame(minWidth: 30, minHeight: 30)
                                .background(BS.keyFill)
                        }
                    }
                    .foregroundStyle(BS.onFill)
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(use.spoken)
                }
            }
            .padding(.horizontal, 20)
        }
    }
}

/// The set a song was opened from, at hand: every song by its place and its key, the one showing with its name. A tap puts
/// another one in this page's place, as «Sigue» does.
struct SetStrip: View {
    let place: SetPlace
    let open: (SongSeed) -> Void

    var body: some View {
        ScrollViewReader { row in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Array(place.run.songs.enumerated()), id: \.offset) { index, song in
                        let on = index == place.index
                        Button {
                            if let seed = place.run.song(at: index) { open(seed) }
                        } label: {
                            HStack(spacing: 7) {
                                Text("\(index + 1)")
                                    .font(.bsLabel(13))
                                    .monospacedDigit()
                                    .foregroundStyle(on ? BS.accent : BS.inkDim)
                                if on {
                                    Text(song.shortTitle)
                                        .font(.bsBody(14, .semibold))
                                        .foregroundStyle(BS.ink)
                                        .lineLimit(1)
                                }
                                if let key = song.playKey ?? song.key {
                                    KeyPill(key: key)
                                }
                            }
                            .padding(.horizontal, 10)
                            .frame(minHeight: 44)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(BS.ink.opacity(on ? 0.10 : 0.05)))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(on ? BS.accent : BS.ink.opacity(0.10), lineWidth: on ? 1.5 : 1)
                            )
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(PressStyle())
                        .disabled(on)
                        .staysBright()
                        .accessibilityLabel([
                            "\(index + 1) de \(place.run.songs.count): \(song.shortTitle)",
                            (song.playKey ?? song.key).map { "tono \(Transpose.spoken($0))" },
                        ].compactMap { $0 }.joined(separator: ", "))
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .id(index)
                    }
                }
                .padding(.horizontal, 20)
            }
            .onAppear { row.scrollTo(place.index, anchor: .center) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Canciones del set")
    }
}

/// The song's parts down the trailing edge, like the letters beside a list of contacts: a tap, or a finger run along it,
/// goes to that part. Its size is its own: it does not grow with the letter, and with the biggest letters it is not drawn
/// (the menu over the page still lists the parts).
struct PartsRail: View {
    let parts: [SongPart]
    let places: SongPlaces
    @State private var touched: Int?

    private var step: CGFloat { parts.count > 11 ? 24 : 30 }

    /// «V1», «PC», «C2», «P»: the first letter of each word, and its number.
    static func tag(_ name: String) -> String {
        var letters = ""
        var digits = ""
        for word in name.split(whereSeparator: { $0 == " " || $0 == "-" || $0 == "(" || $0 == ")" }) {
            if let number = Int(word) {
                digits = String(number)
            } else if let first = word.first, first.isLetter {
                letters.append(contentsOf: String(first).uppercased())
            }
        }
        let tag = String(letters.prefix(2)) + digits
        return tag.isEmpty ? "·" : String(tag.prefix(3))
    }

    var body: some View {
        let now = min(places.part, parts.count - 1)
        VStack(spacing: 0) {
            ForEach(Array(parts.enumerated()), id: \.offset) { index, part in
                Text(Self.tag(part.name))
                    .font(.custom("Jura-SemiBold", fixedSize: 11))
                    .foregroundStyle(index == now ? BS.onBrand : BS.inkMuted)
                    .frame(width: 32, height: step)
                    .background {
                        if index == now {
                            Capsule().fill(BS.brand).padding(.horizontal, 3).padding(.vertical, 2)
                        }
                    }
            }
        }
        .padding(.vertical, 5)
        .floatingGlass(Capsule(), interactive: false)
        .contentShape(Rectangle())
        .gesture(
            DragGesture(minimumDistance: 0)
                .onChanged { value in
                    let index = min(max(Int((value.location.y - 5) / step), 0), parts.count - 1)
                    if index != touched {
                        touched = index
                        places.go(toPart: index, still: true)
                    }
                }
                .onEnded { _ in touched = nil }
        )
        .haptic(.pick, trigger: touched)
        .animation(Motion.fade, value: now)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Partes de la canción")
        .accessibilityValue(parts.indices.contains(now) ? parts[now].name : "")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: places.go(toPart: min(now + 1, parts.count - 1), still: true)
            case .decrement: places.go(toPart: max(now - 1, 0), still: true)
            @unknown default: break
            }
        }
    }
}
