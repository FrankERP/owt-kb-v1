import SwiftUI
import WidgetKit
import XCTest
@testable import Backstage

/// Draws the three widgets from their own code (`Widget/Drawing`) over invented services, each at its exact size and with the
/// system's corners, beside `SnapshotTests`' screens. What only the system does (the real tint, the Lock Screen's glass,
/// StandBy's enlargement) is imitated here, not proved. Skipped unless `SNAPSHOT_DIR` is set.
@MainActor
final class WidgetSnapshotTests: XCTestCase {
    private enum Behind { case card, glass, nothing }

    private let small = WidgetDrawn.small
    private let medium = WidgetDrawn.medium
    private let large = WidgetDrawn.large
    private let extraLarge = WidgetDrawn.extraLarge

    func testDrawsTheWidgets() throws {
        guard let dir = ProcessInfo.processInfo.environment["SNAPSHOT_DIR"], !dir.isEmpty else {
            throw XCTSkip("SNAPSHOT_DIR is not set")
        }
        try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
        let month = face([.dom3, .sab9, .dom10, .vie15, .sab16, .dom24])
        let weekend = face([.sab9, .dom10])
        let long = face([.long, .dom24])
        for (style, suffix) in [(UIUserInterfaceStyle.dark, "oscuro"), (.light, "claro")] {
            func sheet<V: View>(_ name: String, _ width: CGFloat, @ViewBuilder _ content: () -> V) throws {
                try draw(content(), style, width, "\(dir)/widgets-\(name)-\(suffix).png")
            }
            try sheet("1-los-tres", 830) {
                HStack(alignment: .top, spacing: 26) {
                    VStack(alignment: .leading, spacing: 22) {
                        next(month, small)
                        next(month, medium)
                        setlist(month, medium)
                        dates(month, medium)
                    }
                    VStack(spacing: 22) { setlist(month, large); dates(month, large) }
                }
            }
            try sheet("2-sabado-y-domingo", 830) {
                VStack(spacing: 22) {
                    HStack(spacing: 26) { setlist(weekend, medium); setlist(weekend, medium, sunday: true) }
                    HStack(spacing: 26) { setlist(weekend, large); setlist(face([.sab9, .full]), large, sunday: true) }
                }
            }
            try sheet("3-pocas-y-muchas-fechas", 830) {
                HStack(alignment: .top, spacing: 26) {
                    VStack(spacing: 22) {
                        dates(face([.dom3]), medium)
                        dates(face([.hoy, .dom3, .sab9]), medium)
                        dates(face([.long, .sab9, .dom10]), medium)
                        dates(face([.dom3]), large)
                    }
                    VStack(spacing: 22) {
                        dates(face([.dom3, .sab9, .long]), large)
                        dates(face([.dom3, .sab9, .long, .feb13, .feb21, .mar7]), large)
                        dates(face([.hoy, .dom3, .sab9, .dom10]), large)
                    }
                }
            }
            try sheet("4-datos-largos", 830) {
                VStack(spacing: 22) {
                    HStack(spacing: 26) { next(long, small); next(long, medium) }
                    HStack(alignment: .top, spacing: 26) { setlist(long, large); VStack(spacing: 22) { setlist(long, medium); setlist(face([.empty]), medium) } }
                    HStack(alignment: .top, spacing: 26) {
                        setlist(face([.empty]), large)
                        VStack(alignment: .leading, spacing: 22) { setlist(face([.six]), medium); next(face([.mie6, .long]), medium) }
                    }
                }
            }
            try sheet("5-el-mismo-dia-y-vacios", 830) {
                VStack(alignment: .leading, spacing: 22) {
                    HStack(spacing: 26) { next(today("15:00"), small); next(today("18:00"), medium); next(today("15:05"), small) }
                    HStack(spacing: 26) { next(today("15:05"), medium); next(face([]), medium) }
                    HStack(spacing: 26) { next(face([]), small); next(.closed(Date()), small); next(.closed(Date()), medium) }
                    HStack(spacing: 26) { WidgetNothing(closed: true, wide: true).seen(large); WidgetNothing(closed: false, wide: true).seen(large) }
                }
            }
            try sheet("6-ipad", 770) {
                VStack(spacing: 22) {
                    setlist(month, extraLarge)
                    setlist(face([.sab9, .full]), extraLarge, sunday: true)
                    setlist(face([.empty]), extraLarge)
                }
            }
            // An iPhone SE, and the smallest an iPad gives.
            try sheet("7-los-mas-chicos", 830) {
                let se = CGSize(width: 321, height: 148), seLarge = CGSize(width: 321, height: 324)
                let pad = CGSize(width: 305.5, height: 141), padLarge = CGSize(width: 305.5, height: 305.5)
                HStack(alignment: .top, spacing: 26) {
                    VStack(alignment: .leading, spacing: 18) {
                        next(long, CGSize(width: 148, height: 148))
                        next(long, se)
                        setlist(face([.sab30, .dom31]), se)
                        dates(face([.long, .sab9, .dom10]), se)
                        setlist(long, seLarge)
                        dates(month, seLarge)
                    }
                    VStack(alignment: .leading, spacing: 18) {
                        next(long, CGSize(width: 141, height: 141))
                        next(long, pad)
                        setlist(long, pad)
                        dates(month, pad)
                        setlist(face([.sab9, .full]), padLarge, sunday: true)
                        dates(face([.dom3, .sab9, .long, .feb13, .feb21, .mar7]), padLarge)
                    }
                }
            }
            // «xxLarge», where the words stop growing: accessibility sizes draw the same.
            try sheet("8-letra-grande", 830) {
                let phone = CGSize(width: 338, height: 158), phoneLarge = CGSize(width: 338, height: 354)
                HStack(alignment: .top, spacing: 26) {
                    VStack(alignment: .leading, spacing: 18) {
                        next(long, CGSize(width: 158, height: 158))
                        next(long, phone)
                        setlist(long, phone)
                        dates(face([.long, .sab9, .dom10]), phone)
                        next(.closed(Date()), CGSize(width: 158, height: 158))
                    }
                    VStack(alignment: .leading, spacing: 18) { setlist(month, phoneLarge); setlist(long, phoneLarge); dates(face([.dom3, .sab9, .long]), phoneLarge) }
                }
                .dynamicTypeSize(.accessibility3)
            }
        }
        // One colour, always on dark: a tinted Home Screen, the Lock Screen, and with no card (StandBy).
        try draw(
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 26) { next(month, small, .glass); next(month, medium, .glass) }
                HStack(spacing: 26) { setlist(weekend, medium, .glass); dates(month, medium, .glass) }
                HStack(spacing: 26) { setlist(weekend, large, .glass); dates(month, large, .glass) }
                HStack(spacing: 26) { next(month, small, .glass).redacted(reason: .privacy); setlist(month, medium, .glass).redacted(reason: .privacy) }
            },
            .dark, 830, "\(dir)/widgets-9-un-solo-color.png"
        )
        try draw(
            VStack(spacing: 22) {
                ForEach([month, long, today("15:00"), face([]), .closed(Date())], id: \.words) { face in
                    VStack(spacing: 8) {
                        NextServiceInline(face: face).font(.system(size: 17, weight: .semibold))
                        HStack(spacing: 18) {
                            NextServiceRectangular(face: face).frame(width: 172, height: 76)
                            NextServiceCircular(face: face).frame(width: 76, height: 76).background(Circle().fill(.white.opacity(0.18))).clipShape(Circle())
                        }
                    }
                }
                NextServiceInline(face: month).redacted(reason: .privacy)
            }
            .foregroundStyle(.white),
            .dark, 393, "\(dir)/widgets-10-pantalla-bloqueada.png"
        )
        try draw(
            VStack(alignment: .leading, spacing: 30) {
                HStack(spacing: 30) { next(month, small, .nothing); next(month, medium, .nothing) }
                HStack(spacing: 30) { setlist(weekend, medium, .nothing); dates(month, medium, .nothing) }
            }
            .background(.black),
            .dark, 830, "\(dir)/widgets-11-sin-tarjeta.png", wall: false
        )
    }

    // MARK: The widgets, as the system would hold them

    private func next(_ face: NextServiceFace, _ size: CGSize, _ behind: Behind = .card) -> some View {
        Group {
            if let service = face.next {
                if size.width > size.height * 1.5 { NextServiceMedium(face: face, service: service) } else { NextServiceSmall(face: face, service: service) }
            } else {
                WidgetNothing(closed: face.isClosed, wide: size.width > size.height * 1.5)
            }
        }
        .seen(size, look: behind == .glass ? .tinted : .full, bare: behind == .nothing)
    }

    private func setlist(_ face: NextServiceFace, _ size: CGSize, _ behind: Behind = .card, sunday: Bool = false) -> some View {
        let service = face.setlist(chosen: sunday ? face.weekend.last?.dayNumber : nil)!
        return SetlistWidgetView(face: face, service: service, size: size.width > 500 ? .extraLarge : size.height > 200 ? .large : .medium)
            .seen(size, look: behind == .glass ? .tinted : .full, bare: behind == .nothing)
    }

    private func dates(_ face: NextServiceFace, _ size: CGSize, _ behind: Behind = .card) -> some View {
        DatesWidgetView(face: face, large: size.height > 200).seen(size, look: behind == .glass ? .tinted : .full, bare: behind == .nothing)
    }

    // MARK: Invented services, through the app's own plan

    private enum Day { case hoy, dom3, mie6, sab9, dom10, full, long, sab16, vie15, dom24, sab30, dom31, feb13, feb21, mar7, empty, six }

    /// Noon of Monday 28 December 2026 in Mexico City.
    private func face(_ days: [Day]) -> NextServiceFace { face(days.map(service), at: "2026-12-28T18:00:00Z") }

    /// Sunday the 3rd itself, with a service at 11:00 (17:00 UTC) and another to come.
    private func today(_ utc: String) -> NextServiceFace {
        face([service(.dom3), service(.sab9)], at: "2027-01-03T\(utc):00Z")
    }

    private func face(_ services: [AppService], at iso: String) -> NextServiceFace {
        let now = ISO8601DateFormatter().date(from: iso)!
        return NextServicePlan.make(services, now: now).faces(from: now)[0]
    }

    private func service(_ day: Day) -> AppService {
        switch day {
        case .hoy: make(.special, "2026-12-28", "20:00", ["BGV"], title: "Ensayo general", set)
        case .dom3: make(.sunday, "2027-01-03", "11:00", ["EG"], set)
        case .mie6: make(.special, "2027-01-06", "19:30", ["Acústica"], title: "Noche de oración", set)
        case .sab9: make(.saturday, "2027-01-09", "18:00", ["EG"], Array(longSet.prefix(1)) + set.prefix(3))
        case .dom10: make(.sunday, "2027-01-10", "11:00", ["Lead", "Acústica"], set)
        case .full: make(.sunday, "2027-01-10", "11:00", ["Lead", "Acústica", "Coro"], longSet)
        case .vie15: make(.special, "2027-01-15", "19:30", ["EG"], title: "Noche de alabanza", set)
        case .long: make(.special, "2027-01-15", "19:30", ["Lead", "Acústica", "Coro"], title: "Noche de alabanza y oración", longSet)
        case .sab16: make(.saturday, "2027-01-16", "18:00", ["EG"], set)
        case .dom24: make(.sunday, "2027-01-24", "11:00", ["BGV"], set)
        case .sab30: make(.saturday, "2027-01-30", "18:00", ["EG"], set)
        case .dom31: make(.sunday, "2027-01-31", "11:00", ["EG"], set)
        case .feb13: make(.saturday, "2027-02-13", "18:00", ["EG"], set)
        case .feb21: make(.sunday, "2027-02-21", "11:00", ["FOH: Console"], set)
        case .mar7: make(.sunday, "2027-03-07", "11:00", ["BGV"], set)
        case .empty: make(.sunday, "2027-01-03", "11:00", ["EG"], [])
        case .six: make(.sunday, "2027-01-03", "11:00", ["EG"], Array(longSet.prefix(6)))
        }
    }

    private func make(
        _ kind: AppService.Kind, _ date: String, _ time: String, _ seats: [String], title: String = "", _ songs: [AppSong]
    ) -> AppService {
        AppService(
            id: date, kind: kind, date: date, time: time, title: title, worshipNight: false, seated: true, mySeats: seats, sections: [],
            songs: songs, teamNotes: nil, pastorMessage: nil
        )
    }

    private var set: [AppSong] {
        [
            song("Luz de la mañana", "Coro Ladera", "A", 72), song("Alto y claro", "Voces del Valle", "D", 128),
            song("Río adentro", "Voces del Valle", "E", 84), song("Aquí estoy", "Coro Ladera", "D", 66),
            song("Buenas noticias", "Coro Ladera", "G", 96),
        ]
    }

    private var longSet: [AppSong] {
        [
            song("Canto nuevo", "Norte Vivo", "G", 120), song("Cuando la noche se acaba y vuelve la mañana", "Voces del Valle", "Bb", 132),
            song("Nada me falta aquí", "Trío Alameda", "A", 76, medley: "m"), song("Cerca", "Norte Vivo", "D", 64, medley: "m"),
            song("Luz de la mañana", "Coro Ladera", "A", 72), song("Alto y claro", "Voces del Valle", "D", 128),
            song("Río adentro", "Voces del Valle", "F#m", 84), song("Aquí estoy", "Coro Ladera", "D/F#", 66),
            song("Buenas noticias", nil, "G", nil),
        ]
    }

    private func song(_ title: String, _ author: String?, _ key: String, _ bpm: Int?, medley: String? = nil) -> AppSong {
        AppSong(
            id: title, slug: title, title: title, author: author, key: key, songKey: key, bpm: bpm, timeSig: nil, cover: nil, coverLarge: nil,
            medley: medley, leads: []
        )
    }

    // MARK: The picture

    /// As `SnapshotTests`' own: in a real window, so the fonts and the appearance are the phone's.
    private func draw<V: View>(_ view: V, _ style: UIUserInterfaceStyle, _ width: CGFloat, _ path: String, wall: Bool = true) throws {
        let wallpaper = style == .dark
            ? [Color(red: 0.17, green: 0.20, blue: 0.26), Color(red: 0.09, green: 0.10, blue: 0.13)]
            : [Color(red: 0.83, green: 0.85, blue: 0.89), Color(red: 0.73, green: 0.76, blue: 0.81)]
        let host = UIHostingController(
            rootView: view
                .padding(24)
                .frame(width: width)
                .background { if wall { LinearGradient(colors: wallpaper, startPoint: .top, endPoint: .bottom) } else { Color.black } }
        )
        host.overrideUserInterfaceStyle = style
        host.safeAreaRegions = []
        var size = host.sizeThatFits(in: CGSize(width: width, height: 4_000))
        size.width = width
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.overrideUserInterfaceStyle = style
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.frame = window.bounds
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true
        try XCTUnwrap(image.pngData(), "nothing drawn for \(path)").write(to: URL(fileURLWithPath: path))
    }
}

private extension View {
    /// Held as the Home Screen holds it: its exact size, its corners, its card or the glass of a tinted screen.
    func seen(_ size: CGSize, look: WidgetLook = .full, bare: Bool = false) -> some View { modifier(Held(size: size, look: look, bare: bare)) }
}

private struct Held: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    let size: CGSize
    let look: WidgetLook
    let bare: Bool

    func body(content: Content) -> some View {
        content
            .environment(\.widgetLook, look)
            .environment(\.widgetBare, bare)
            .frame(width: size.width, height: size.height)
            .background(bare ? .clear : look == .full ? WidgetPaint(dark: scheme == .dark).card : .white.opacity(0.13))
            .clipShape(RoundedRectangle(cornerRadius: bare ? 0 : 24, style: .continuous))
    }
}
