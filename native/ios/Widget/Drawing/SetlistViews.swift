import AppIntents
import SwiftUI
import WidgetKit
#if WIDGET_TESTS
@testable import Backstage
#endif

// «Setlist»: the next service's songs in order with their key. On a weekend with two services, SÁB and DOM change the day
// in place.

enum SetlistSize { case medium, large, extraLarge }

struct SetlistWidgetView: View {
    let face: NextServiceFace
    let service: NextServicePlan.Service
    let size: SetlistSize

    private var songs: [NextServicePlan.Song] { service.setlist ?? [] }
    /// The two days of the weekend, or none to choose.
    private var days: [NextServicePlan.Service] { face.weekend }

    var body: some View {
        switch size {
        case .medium: WidgetSheet(drawn: WidgetDrawn.medium) { pen, box in medium(pen, box) }
        case .large: WidgetSheet(drawn: WidgetDrawn.large) { pen, box in large(pen, box) }
        case .extraLarge: WidgetSheet(drawn: WidgetDrawn.extraLarge) { pen, box in extraLarge(pen, box) }
        }
    }

    // MARK: Medium

    private func medium(_ pen: WidgetPen, _ box: CGSize) -> some View {
        // Never under the room two tabs need for «SÁB 30» at 11 points.
        let side = max(pen.poster(112), 104)
        let shown = WidgetWords.songs(songs.count, rows: 5)
        return HStack(spacing: 0) {
            VStack(spacing: 0) {
                if !days.isEmpty { tabs(pen, height: pen.poster(40), size: 12) }
                header(pen) {
                    let figure = pen.poster(days.isEmpty ? 64 : 50)
                    VStack(alignment: .leading, spacing: 0) {
                        if days.isEmpty {
                            Text("\(service.weekday) · \(service.month)".uppercased())
                                .face(.label, pen.still(11), pen.paint.onDay, tracking: 0.16)
                                .capHigh(.label, pen.still(11))
                            Spacer(minLength: 0)
                        }
                        Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
                        Spacer(minLength: 0)
                        if let time = service.time {
                            Text(time).face(.display, pen.poster(20), pen.paint.onDay).capHigh(.display, pen.poster(20))
                        }
                    }
                    .padding(EdgeInsets(top: pen.poster(16), leading: pen.poster(14), bottom: pen.poster(16), trailing: 4))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    .dayBlock(service.kind, pen, from: UnitPoint(x: 0.4, y: 0), to: UnitPoint(x: 0.6, y: 1))
                }
            }
            .frame(width: side)
            .posterCorners(pen)
            Group {
                if songs.isEmpty {
                    empty(pen)
                } else {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(Array(songs.prefix(shown.drawn).enumerated()), id: \.offset) { place, song in
                            row(song, place, pen) { mediumRow(song, place, pen) }
                                .frame(height: pen.poster(29))
                        }
                        if shown.left > 0 { more(shown.left, pen, lead: 20).frame(height: pen.poster(24)) }
                    }
                }
            }
            .padding(.horizontal, pen.poster(14))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .lit(service.kind, pen)
        }
    }

    private func mediumRow(_ song: NextServicePlan.Song, _ place: Int, _ pen: WidgetPen) -> some View {
        HStack(spacing: pen.poster(9)) {
            number(place, pen, size: 13, width: 11)
            title(song, pen.words(14), pen).lineLimit(1)
            Spacer(minLength: 0)
            key(song, pen, width: 28, height: 21, size: 15)
        }
    }

    // MARK: Large

    private func large(_ pen: WidgetPen, _ box: CGSize) -> some View {
        let tabbed = !days.isEmpty
        let shown = WidgetWords.songs(songs.count, rows: tabbed ? 7 : 9)
        let many = songs.count > 5
        return VStack(spacing: 0) {
            VStack(spacing: 0) {
                if tabbed { tabs(pen, height: pen.poster(40), size: 13) }
                header(pen) {
                    let figure = pen.poster(tabbed ? 54 : 66)
                    let name = pen.poster(26)
                    HStack(spacing: pen.poster(11)) {
                        Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
                        VStack(alignment: .leading, spacing: pen.poster(10)) {
                            Text(service.month.uppercased())
                                .face(.label, pen.still(11), pen.paint.onDay, tracking: 0.16)
                                .capHigh(.label, pen.still(11))
                            Text(service.weekdayName.uppercased()).face(.display, name, pen.paint.onDay, tracking: 0.02).capHigh(.display, name)
                        }
                        Spacer(minLength: 0)
                        if let time = service.time { Text(time).face(.display, pen.poster(24), pen.paint.onDay).fixedSize() }
                    }
                    .padding(.horizontal, pen.poster(18))
                    .frame(height: pen.poster(tabbed ? 70 : 84))
                    .dayBlock(service.kind, pen, from: UnitPoint(x: 0, y: 0.4), to: UnitPoint(x: 1, y: 0.6))
                }
            }
            .posterCorners(pen)
            VStack(spacing: 0) {
                HStack {
                    Text("Setlist\(songs.isEmpty ? "" : " · \(songs.count)")".uppercased())
                        .face(.label, pen.still(11), pen.paint.muted, tracking: 0.16)
                        .fixedSize()
                    Spacer(minLength: 12)
                    Text(WidgetWords.seat(service)).face(.semibold, pen.words(13), pen.paint.mine).lineLimit(1).privacySensitive()
                }
                .frame(height: pen.poster(36))
                .padding(.leading, pen.poster(4))
                .padding(.trailing, pen.poster(2))
                .accessibilityHidden(true)
                if songs.isEmpty {
                    empty(pen, leading: 4).frame(maxHeight: .infinity, alignment: .bottom).padding(.bottom, pen.poster(16))
                } else {
                    ForEach(Array(songs.prefix(shown.drawn).enumerated()), id: \.offset) { place, song in
                        row(song, place, pen) { largeRow(song, place, pen, many: many) }
                            .frame(maxHeight: pen.poster(56))
                    }
                    if shown.left > 0 { more(shown.left, pen, lead: 23).frame(maxHeight: pen.poster(50)) }
                }
            }
            .padding(.leading, pen.poster(14))
            .padding(.trailing, pen.poster(16))
            .padding(.bottom, songs.isEmpty ? 0 : pen.poster(12))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .lit(service.kind, pen)
        }
    }

    private func largeRow(_ song: NextServicePlan.Song, _ place: Int, _ pen: WidgetPen, many: Bool) -> some View {
        HStack(spacing: pen.poster(11)) {
            number(place, pen, size: 15, width: 12)
            VStack(alignment: .leading, spacing: 0) {
                title(song, pen.words(many ? 14 : 16), pen).lineLimit(1)
                if !many, !WidgetWords.under(song).isEmpty {
                    Text(WidgetWords.under(song)).face(.regular, pen.words(12), pen.paint.muted).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            if many, let bpm = song.bpm { tempo(bpm, pen, size: 13) }
            key(song, pen, width: many ? 30 : 36, height: many ? 21 : 26, size: many ? 15 : 17)
        }
        .frame(maxHeight: .infinity)
    }

    // MARK: Extra large (iPad)

    private func extraLarge(_ pen: WidgetPen, _ box: CGSize) -> some View {
        let shown = WidgetWords.songs(songs.count, rows: 9)
        // As many as five take the whole height; more, each a little less.
        let tight = songs.count > 7
        return HStack(spacing: 0) {
            VStack(spacing: 0) {
                if !days.isEmpty { tabs(pen, height: pen.poster(44), size: 14) }
                header(pen) {
                    let figure = pen.poster(days.isEmpty ? 120 : 104)
                    let name = pen.poster(30)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(service.month.uppercased()).face(.label, pen.still(12), pen.paint.onDay, tracking: 0.16)
                        Spacer(minLength: 0)
                        Text(service.day).face(.display, figure, pen.paint.onDay).capHigh(.display, figure)
                        Text(service.weekdayName.uppercased())
                            .face(.display, name, pen.paint.onDay, tracking: 0.02)
                            .capHigh(.display, name)
                            .padding(.top, pen.poster(16))
                        Spacer(minLength: 0)
                        if service.id == face.next?.id {
                            Text(face.words).face(.extrabold, pen.words(19), pen.paint.onDay).lineLimit(1).minimumScaleFactor(0.7)
                        }
                        HStack(spacing: 0) {
                            if let time = service.time { Text("\(time) · ").face(.semibold, pen.words(14), pen.paint.onDay).fixedSize() }
                            Text(WidgetWords.seat(service)).face(.semibold, pen.words(14), pen.paint.onDay).lineLimit(1).privacySensitive()
                        }
                        .padding(.top, 2)
                    }
                    .padding(.horizontal, pen.poster(22))
                    .padding(.vertical, pen.poster(20))
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    .dayBlock(service.kind, pen, from: UnitPoint(x: 0.4, y: 0), to: UnitPoint(x: 0.6, y: 1))
                }
            }
            .frame(width: pen.poster(236))
            .posterCorners(pen)
            VStack(spacing: 0) {
                HStack(spacing: pen.poster(14)) {
                    Text("Setlist\(songs.isEmpty ? "" : " · \(songs.count)")".uppercased())
                        .face(.label, pen.still(11), pen.paint.muted, tracking: 0.16)
                    Spacer(minLength: 0)
                    if !songs.isEmpty {
                        Text("BPM").face(.label, pen.still(11), pen.paint.dim, tracking: 0.16)
                        Text("TONO").face(.label, pen.still(11), pen.paint.dim, tracking: 0.16)
                    }
                }
                .frame(height: pen.poster(34))
                .accessibilityHidden(true)
                if songs.isEmpty {
                    empty(pen).frame(maxHeight: .infinity)
                } else {
                    ForEach(Array(songs.prefix(shown.drawn).enumerated()), id: \.offset) { place, song in
                        row(song, place, pen) { wideRow(song, place, pen, tight: tight) }
                            .overlay(alignment: .top) { Rectangle().fill(pen.paint.hair).frame(height: 1) }
                            .frame(maxHeight: pen.poster(62))
                    }
                    if shown.left > 0 { more(shown.left, pen, lead: 28).frame(maxHeight: pen.poster(40)) }
                }
            }
            .padding(EdgeInsets(top: pen.poster(10), leading: pen.poster(22), bottom: pen.poster(14), trailing: pen.poster(24)))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .lit(service.kind, pen)
        }
    }

    private func wideRow(_ song: NextServicePlan.Song, _ place: Int, _ pen: WidgetPen, tight: Bool) -> some View {
        HStack(spacing: pen.poster(14)) {
            number(place, pen, size: 17, width: 14)
            title(song, pen.words(tight ? 16 : 18), pen)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
            Text(song.artist ?? "")
                .face(.regular, pen.words(14), pen.paint.muted)
                .lineLimit(1)
                .frame(width: pen.poster(120), alignment: .leading)
            Text(song.bpm.map(String.init) ?? "").face(.display, pen.words(17), pen.paint.muted).fixedSize()
                .frame(width: pen.poster(34), alignment: .trailing)
            key(song, pen, width: 44, height: tight ? 23 : 30, size: tight ? 16 : 19)
        }
        .frame(maxHeight: .infinity)
    }

    // MARK: The pieces

    /// The day's block opens its service, and says it whole.
    private func header<Content: View>(_ pen: WidgetPen, @ViewBuilder content: () -> Content) -> some View {
        WidgetLink(NextServiceLink.url(service.id), says: WidgetWords.spokenSetlist(service)) { content() }
    }

    private func tabs(_ pen: WidgetPen, height: CGFloat, size: CGFloat) -> some View {
        HStack(spacing: 0) {
            ForEach(days) { day in
                let on = day.id == service.id
                Button(intent: ShowSetlistDay(dayNumber: day.dayNumber)) {
                    Text(WidgetWords.tab(day))
                        .face(.label, pen.still(size), on ? pen.paint.onDay : pen.paint.word(day.kind), tracking: pen.scale < 0.95 ? 0.04 : size < 13 ? 0.07 : 0.1)
                        .fixedSize()
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background { if on { Rectangle().fill(pen.paint.look == .full ? pen.paint.fillRGB(day.kind).color : .white.opacity(0.26)).widgetAccentable() } }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(day.spokenDay)
                .accessibilityHint("Muestra su setlist")
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .frame(height: height)
    }

    /// A song opens itself, or its service when the setlist no longer points at it.
    private func row<Content: View>(
        _ song: NextServicePlan.Song, _ place: Int, _ pen: WidgetPen, @ViewBuilder content: () -> Content
    ) -> some View {
        let url = NextServiceLink.url(service.id, song: song.slug.map { (slug: $0, place: place) })
        return WidgetLink(url, says: WidgetWords.spokenSong(song, place: place)) { content() }
            .privacySensitive()
    }

    /// The title, with an arrow before it when it follows the one above without a stop.
    private func title(_ song: NextServicePlan.Song, _ size: CGFloat, _ pen: WidgetPen) -> Text {
        let title = Text(song.title).face(.semibold, size, pen.paint.ink)
        guard song.medley == .next else { return title }
        let arrow = Text(Image(systemName: "arrow.turn.down.right")).font(.system(size: size * 0.72, weight: .semibold)).foregroundStyle(pen.paint.muted)
        return Text("\(arrow) \(title)")
    }

    private func number(_ place: Int, _ pen: WidgetPen, size: CGFloat, width: CGFloat) -> some View {
        Text("\(place + 1)").face(.display, pen.still(size), pen.paint.muted).fixedSize().frame(width: pen.poster(width))
    }

    private func tempo(_ bpm: Int, _ pen: WidgetPen, size: CGFloat) -> some View {
        Text("\(bpm)").face(.display, pen.still(size), pen.paint.muted).fixedSize()
    }

    @ViewBuilder
    private func key(_ song: NextServicePlan.Song, _ pen: WidgetPen, width: CGFloat, height: CGFloat, size: CGFloat) -> some View {
        if let key = song.key {
            WidgetKey(key: key, pen: pen, width: pen.poster(width), height: max(pen.poster(height), 17), size: pen.still(size))
        }
    }

    private func more(_ left: Int, _ pen: WidgetPen, lead: CGFloat) -> some View {
        Text("y \(left) más")
            .face(.semibold, pen.words(12), pen.paint.muted)
            .padding(.leading, pen.poster(lead))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }

    private func empty(_ pen: WidgetPen, leading: CGFloat = 4) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(WidgetWords.noSetlist).face(.display, pen.poster(24), pen.paint.ink).lineLimit(1)
            Text("Aparece aquí en cuanto lo publiquen.").face(.regular, pen.words(13), pen.paint.muted)
        }
        .padding(.horizontal, pen.poster(leading))
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityHidden(true)
    }
}
