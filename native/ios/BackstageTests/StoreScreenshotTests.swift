import ImageIO
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import XCTest
@testable import Backstage

/// The App Store's screenshots: whole screens (a status bar, the top bar, the screen, the tab bar) drawn from the
/// app's own views over INVENTED data, at the exact pixel sizes App Store Connect takes, opaque (no alpha channel).
/// Skipped unless `STORE_SHOT_DIR` is set (`TEST_RUNNER_STORE_SHOT_DIR` on xcodebuild); the workflow
/// `ios-store-screenshots.yml` runs only this class and pushes the PNGs to the `store-screenshots` branch.
///
/// Everything here is public once uploaded: the people are ordinary made-up first names that match no one on the
/// team (none of `SnapshotTests`' aliases), and the songs, their words and chords are written for these images.
@MainActor
final class StoreScreenshotTests: XCTestCase {
    func testDrawsTheStoreScreenshots() async throws {
        guard let dir = ProcessInfo.processInfo.environment["STORE_SHOT_DIR"], !dir.isEmpty else {
            throw XCTSkip("STORE_SHOT_DIR is not set")
        }
        let model = try await StoreFixture.availabilityModel()
        for device in StoreDevice.all {
            let folder = "\(dir)/\(device.folder)"
            try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
            for (index, shot) in StoreShot.allCases.enumerated() {
                try draw(composition(shot, on: device, model: model), on: device, to: "\(folder)/\(index + 1)-\(shot.rawValue).png")
            }
        }
    }

    // MARK: The screens

    @ViewBuilder
    private func composition(_ shot: StoreShot, on device: StoreDevice, model: AppModel) -> some View {
        let me = StoreFixture.me
        let tabs = MainDestinations.of(me)
        let services = StoreFixture.services
        let today = StoreFixture.today
        switch shot {
        case .inicio:
            StoreFrame(device: device, tabs: tabs, selected: .home) {
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    ScrollView {
                        HomeScreen(me: me, banner: nil, services: .loaded(today: today, services: services), onlyMine: .constant(false), open: { _ in }, retry: {})
                    }
                }
                .readableColumn(AdaptiveLayout.wide)
            }
        case .servicio:
            StoreFrame(device: device, tabs: tabs, selected: .home) {
                ScrollView {
                    ServiceFullCard(service: services[1], today: today)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                }
                .closablePage()
                .readableColumn()
            }
        case .biblioteca:
            StoreFrame(device: device, tabs: tabs, selected: .library) {
                if device.regular {
                    // The iPad's Biblioteca: the list beside the chosen song (`LibraryView`'s split view).
                    VStack(spacing: 0) {
                        PageToolsRow()
                        HStack(alignment: .top, spacing: 0) {
                            ScrollView {
                                LibraryScreen(catalogue: .loaded(StoreFixture.catalogue), query: .constant(""), open: { _ in }, retry: {})
                            }
                            .frame(width: 380)
                            Rectangle().fill(BS.ink.opacity(0.10)).frame(width: 1)
                            ScrollView {
                                SongPage(seed: SongSeed(StoreFixture.sunrise.song), load: .loaded(StoreFixture.sunrise), retry: {})
                            }
                            .frame(maxWidth: .infinity)
                        }
                    }
                } else {
                    VStack(spacing: 0) {
                        TopBar(me: me) {}
                        ScrollView {
                            LibraryScreen(catalogue: .loaded(StoreFixture.catalogue), query: .constant(""), open: { _ in }, retry: {})
                        }
                    }
                }
            }
        case .cancion:
            StoreFrame(device: device, tabs: tabs, selected: .library) {
                ScrollView {
                    SongPage(seed: SongSeed(StoreFixture.lighthouse.song), load: .loaded(StoreFixture.lighthouse), retry: {})
                }
                .closablePage()
                .readableColumn()
            }
        case .disponibilidad:
            StoreFrame(device: device, tabs: tabs, selected: .calendar) {
                MyAvailabilityScreen()
                    .readableColumn()
                    .environment(model)
            }
        case .avisos:
            StoreFrame(device: device, tabs: tabs, selected: .home) {
                VStack(spacing: 0) {
                    TopBar(me: me) {}
                    ScrollView {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(NoticesCopy.title)
                                .font(.bsDisplay(52, relativeTo: .largeTitle))
                                .foregroundStyle(BS.ink)
                                .besidePageTools()
                                .padding(.horizontal, 20)
                                .padding(.top, 28)
                            NoticesScreen(items: StoreFixture.notices(), loaded: true, line: nil, open: { _ in }, retry: {})
                        }
                    }
                }
                .readableColumn()
            }
        }
    }

    // MARK: Drawing

    /// Hosts the view in a window of the device's size in points and draws it at the device's scale, then writes it
    /// as an RGB PNG with no alpha channel and checks the file it wrote.
    private func draw<V: View>(_ view: V, on device: StoreDevice, to path: String) throws {
        let light = UITraitCollection(userInterfaceStyle: .light)
        let size = device.points
        let host = UIHostingController(
            rootView: view
                .frame(width: size.width, height: size.height, alignment: .top)
                .background(BS.base)
                .environment(\.horizontalSizeClass, device.regular ? .regular : .compact)
                .environment(\.noticesBell, NoticesBell(unread: 2) {})
                // An iPad's one bar is the system's tabs, which `StoreFrame` draws.
                .environment(\.pageTools, device.regular ? PageTools(me: StoreFixture.me) {} : nil)
        )
        host.overrideUserInterfaceStyle = .light
        host.safeAreaRegions = []
        if device.regular { host.traitOverrides.horizontalSizeClass = .regular }
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.overrideUserInterfaceStyle = .light
        window.rootViewController = host
        window.makeKeyAndVisible()
        host.view.frame = window.bounds
        host.view.setNeedsLayout()
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.8))
        host.view.layoutIfNeeded()

        let format = UIGraphicsImageRendererFormat()
        format.scale = device.scale
        format.opaque = true
        format.preferredRange = .standard
        let backdrop = UIColor(BS.base).resolvedColor(with: light)
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            backdrop.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true)
        }
        window.isHidden = true

        let drawn = try XCTUnwrap(image.cgImage, "nothing drawn for \(path)")
        let width = device.pixels.width
        let height = device.pixels.height
        XCTAssertEqual(drawn.width, width, path)
        XCTAssertEqual(drawn.height, height, path)

        // Redraw into an 8-bit sRGB context with no alpha, so the PNG is written as RGB (App Store Connect refuses
        // an image with an alpha channel, even an opaque one).
        let space = try XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB))
        let context = try XCTUnwrap(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ))
        context.setFillColor(backdrop.cgColor)
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        context.draw(drawn, in: CGRect(x: 0, y: 0, width: width, height: height))
        let flat = try XCTUnwrap(context.makeImage())
        let url = URL(fileURLWithPath: path)
        let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, flat, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destination), "could not write \(path)")

        // What was written: the exact size, and no alpha channel.
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(url as CFURL, nil))
        let properties = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        XCTAssertEqual(properties[kCGImagePropertyPixelWidth] as? Int, width, path)
        XCTAssertEqual(properties[kCGImagePropertyPixelHeight] as? Int, height, path)
        XCTAssertEqual(properties[kCGImagePropertyHasAlpha] as? Bool ?? false, false, "\(path) has an alpha channel")
    }
}

// MARK: Devices and screens

/// The sizes App Store Connect takes: iPhone 6.9" and 6.3" at 3x, iPad 13" at 2x (portrait).
private struct StoreDevice {
    let folder: String
    let points: CGSize
    let scale: CGFloat
    /// The iPad: the regular horizontal size class, as `SnapshotTests.render(regular:)` draws it.
    let regular: Bool
    /// The height of the status bar's band at the top.
    let statusBar: CGFloat

    var pixels: (width: Int, height: Int) {
        (Int((points.width * scale).rounded()), Int((points.height * scale).rounded()))
    }

    static let all: [StoreDevice] = [
        StoreDevice(folder: "iphone-6.9", points: CGSize(width: 440, height: 956), scale: 3, regular: false, statusBar: 62),
        StoreDevice(folder: "iphone-6.3", points: CGSize(width: 402, height: 874), scale: 3, regular: false, statusBar: 62),
        StoreDevice(folder: "ipad-13", points: CGSize(width: 1_032, height: 1_376), scale: 2, regular: true, statusBar: 24),
    ]
}

/// The screenshots, in the store's order.
private enum StoreShot: String, CaseIterable {
    case inicio
    case servicio
    case biblioteca
    case cancion
    case disponibilidad
    case avisos
}

/// A whole screen: the status bar, the content filling from the top, and the tab bar (floating at the bottom on an
/// iPhone, at the top on an iPad). The app's tab bar is the system's `TabView` inside `MainTabs`, which needs the
/// signed-in app model, so it is drawn here from the tabs' own names and symbols (`MainDestinations.of`).
private struct StoreFrame<Content: View>: View {
    let device: StoreDevice
    let tabs: [MainTab]
    let selected: MainTab
    let content: Content

    init(device: StoreDevice, tabs: [MainTab], selected: MainTab, @ViewBuilder content: () -> Content) {
        self.device = device
        self.tabs = tabs
        self.selected = selected
        self.content = content()
    }

    var body: some View {
        VStack(spacing: 0) {
            StoreStatusBar(device: device)
            if device.regular {
                StorePadTabBar(tabs: tabs, selected: selected)
            }
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                .clipped()
        }
        .overlay(alignment: .bottom) {
            if !device.regular {
                StorePhoneTabBar(tabs: tabs, selected: selected)
                    .padding(.horizontal, 21)
                    .padding(.bottom, 18)
            }
        }
        .background(BS.base)
    }
}

private struct StoreStatusBar: View {
    let device: StoreDevice

    var body: some View {
        HStack(spacing: 6) {
            Text("9:41")
                .font(.system(size: device.regular ? 14 : 17, weight: .semibold))
            if device.regular {
                Text("jue 7 ene")
                    .font(.system(size: 14, weight: .semibold))
            }
            Spacer(minLength: 0)
            if !device.regular {
                Image(systemName: "cellularbars")
            }
            Image(systemName: "wifi")
            Image(systemName: "battery.100percent")
                .font(.system(size: device.regular ? 17 : 20, weight: .regular))
        }
        .font(.system(size: device.regular ? 13 : 15, weight: .semibold))
        .foregroundStyle(BS.ink)
        .padding(.horizontal, device.regular ? 20 : 36)
        .padding(.top, device.regular ? 4 : 18)
        .frame(height: device.statusBar, alignment: .top)
        .frame(maxWidth: .infinity)
        .accessibilityHidden(true)
    }
}

/// The iPhone's floating tab bar: the tabs' own names and symbols (`MainTab.title`, `systemImage`).
private struct StorePhoneTabBar: View {
    let tabs: [MainTab]
    let selected: MainTab

    var body: some View {
        HStack(spacing: 0) {
            ForEach(tabs, id: \.self) { tab in
                let on = tab == selected
                VStack(spacing: 2) {
                    Image(systemName: tab.systemImage)
                        .symbolVariant(.fill)
                        .font(.system(size: 20, weight: .medium))
                        .frame(height: 26)
                    Text(tab.title)
                        .font(.system(size: 10, weight: .semibold))
                }
                .foregroundStyle(on ? BS.accent : BS.ink)
                .frame(maxWidth: .infinity)
                .frame(height: 54)
                .background {
                    if on { Capsule().fill(BS.ink.opacity(0.08)) }
                }
            }
        }
        .padding(4)
        .background(Capsule().fill(.regularMaterial))
        .overlay(Capsule().strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
        .shadow(color: .black.opacity(0.12), radius: 16, y: 6)
    }
}

/// The iPad's tab bar (a regular width): the names in a floating bar at the top, the sidebar's button beside it.
private struct StorePadTabBar: View {
    let tabs: [MainTab]
    let selected: MainTab

    var body: some View {
        HStack(spacing: 0) {
            Image(systemName: "sidebar.left")
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(BS.ink)
                .frame(width: 44, height: 44)
                .background(Circle().fill(.regularMaterial))
                .overlay(Circle().strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
            Spacer(minLength: 0)
            HStack(spacing: 2) {
                ForEach(tabs, id: \.self) { tab in
                    let on = tab == selected
                    Text(tab.title)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(on ? BS.accent : BS.ink)
                        .padding(.horizontal, 18)
                        .frame(height: 36)
                        .background {
                            if on { Capsule().fill(BS.ink.opacity(0.08)) }
                        }
                }
            }
            .padding(4)
            .background(Capsule().fill(.regularMaterial))
            .overlay(Capsule().strokeBorder(BS.ink.opacity(0.08), lineWidth: 1))
            .shadow(color: .black.opacity(0.10), radius: 12, y: 4)
            Spacer(minLength: 0)
            Color.clear.frame(width: 44, height: 44)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 6)
    }
}

// MARK: Invented data

/// Made-up people, songs, words and chords for the store's images. No name here is anyone's on the team.
private enum StoreFixture {
    static let today = "2027-01-07"

    static let me = Me(id: "store-me", name: "Mateo", alias: "Mateo", photoUrl: nil, role: "member", ministries: ["worship"])

    static func person(_ name: String, _ seat: String, mine: Bool = false) -> AppPerson {
        AppPerson(name: name, seat: seat, photo: nil, mine: mine)
    }

    static func song(_ title: String, key: String, original: String? = nil, bpm: Int, medley: String? = nil) -> AppSong {
        AppSong(
            id: title, slug: nil, title: title, author: "Oasis Worship", key: key, songKey: original ?? key, bpm: bpm,
            timeSig: "4/4", cover: nil, coverLarge: nil, medley: medley, leads: []
        )
    }

    static let saturdayTeam: [AppSection] = [
        AppSection(id: "voces", label: "Voces", people: [
            person("Laura", "Lead"),
            person("Clara", "BGV"), person("Rubén", "BGV"),
            person("Irene", "Coro"),
        ]),
        AppSection(id: "banda", label: "Banda", people: [
            person("Óscar", "Keys"), person("Gael", "Drums"), person("Mateo", "EG", mine: true),
            person("Esteban", "AG"), person("Beatriz", "Bass"),
        ]),
        AppSection(id: "cabina", label: "Cabina", people: [person("Renata", "Console")]),
    ]

    static let sundayTeam: [AppSection] = [
        AppSection(id: "voces", label: "Voces", people: [
            person("Felipe", "Lead"), person("Alba", "Lead"),
            person("Irene", "BGV"), person("Clara", "BGV"),
        ]),
        AppSection(id: "banda", label: "Banda", people: [
            person("Óscar", "Keys"), person("Ignacio", "Drums"), person("Mateo", "EG", mine: true),
            person("Beatriz", "Bass"),
        ]),
        AppSection(id: "cabina", label: "Cabina", people: [person("Renata", "Console"), person("Esteban", "Stream")]),
    ]

    static let laterTeam: [AppSection] = [
        AppSection(id: "voces", label: "Voces", people: [person("Laura", "Lead"), person("Rubén", "BGV")]),
        AppSection(id: "banda", label: "Banda", people: [person("Óscar", "Keys"), person("Gael", "Drums"), person("Beatriz", "Bass")]),
        AppSection(id: "cabina", label: "Cabina", people: [person("Ignacio", "Console")]),
    ]

    static let services: [AppService] = [
        AppService(
            id: "sat-9", kind: .saturday, date: "2027-01-09", time: "18:00", title: "Sábado", worshipNight: false,
            seated: true, mySeats: ["EG"], sections: saturdayTeam,
            songs: [
                song("Amanece en tu presencia", key: "G", bpm: 74),
                song("Faro de mi alma", key: "G", original: "A", bpm: 70, medley: "A"),
                song("Hogar en ti", key: "D", bpm: 68, medley: "A"),
                song("Manos abiertas", key: "E", bpm: 72),
            ],
            teamNotes: "Prueba de sonido a las 17:00. Entramos con la banda completa desde la primera canción.",
            pastorMessage: nil
        ),
        AppService(
            id: "sun-10", kind: .sunday, date: "2027-01-10", time: "11:00", title: "Domingo", worshipNight: false,
            seated: true, mySeats: ["EG"], sections: sundayTeam,
            songs: [
                song("Cada paso que doy", key: "A", bpm: 120),
                song("Cántaro lleno", key: "D", bpm: 70, medley: "B"),
                song("Canción del valle", key: "D", original: "E", bpm: 72, medley: "B"),
            ],
            // No team notes here: the service's page then shows its team on a phone's first screen.
            teamNotes: nil,
            pastorMessage: "Este domingo hablamos de cómo Dios nos sostiene en las temporadas difíciles."
        ),
        AppService(
            id: "sat-16", kind: .saturday, date: "2027-01-16", time: "18:00", title: "Sábado", worshipNight: false,
            seated: false, mySeats: [], sections: laterTeam, songs: [], teamNotes: nil, pastorMessage: nil
        ),
        AppService(
            id: "sun-17", kind: .sunday, date: "2027-01-17", time: "11:00", title: "Domingo", worshipNight: false,
            seated: false, mySeats: [], sections: laterTeam, songs: [], teamNotes: nil, pastorMessage: nil
        ),
        AppService(
            id: "spc-22", kind: .special, date: "2027-01-22", time: "19:30", title: "Noche de alabanza", worshipNight: true,
            seated: true, mySeats: ["EG"], sections: saturdayTeam,
            songs: [song("Canción del valle", key: "D", bpm: 72), song("Hogar en ti", key: "D", bpm: 68)],
            teamNotes: nil, pastorMessage: nil
        ),
        AppService(
            id: "sun-24", kind: .sunday, date: "2027-01-24", time: "11:00", title: "Domingo", worshipNight: false,
            seated: true, mySeats: ["EG"], sections: sundayTeam, songs: [], teamNotes: nil, pastorMessage: nil
        ),
        AppService(
            id: "sun-31", kind: .sunday, date: "2027-01-31", time: "11:00", title: "Domingo", worshipNight: false,
            seated: false, mySeats: [], sections: laterTeam, songs: [], teamNotes: nil, pastorMessage: nil
        ),
        AppService(
            id: "sun-7", kind: .sunday, date: "2027-02-07", time: "11:00", title: "Domingo", worshipNight: false,
            seated: false, mySeats: [], sections: laterTeam, songs: [], teamNotes: nil, pastorMessage: nil
        ),
    ]

    static func entry(_ title: String, artist: String = "Oasis Worship", key: String, bpm: Int, added: String, tags: [String] = []) -> LibrarySong {
        let slug = title.lowercased()
            .folding(options: .diacriticInsensitive, locale: Locale(identifier: "es"))
            .replacingOccurrences(of: " ", with: "-")
        return LibrarySong(
            id: slug, slug: slug, title: title, original: nil, artist: artist, key: key, bpm: bpm, timeSig: "4/4",
            cover: nil, coverLarge: nil, tags: tags.map { SongTag(slug: $0.lowercased(), name: $0) }, addedAt: added
        )
    }

    static let catalogue: [LibrarySong] = [
        entry("Amanece en tu presencia", key: "G", bpm: 74, added: "2026-12-20T00:00:00Z", tags: ["Adoración"]),
        entry("Cada paso que doy", key: "A", bpm: 120, added: "2026-09-02T00:00:00Z", tags: ["Celebración"]),
        entry("Canción del valle", artist: "Oasis Jóvenes", key: "E", bpm: 72, added: "2026-12-12T00:00:00Z"),
        entry("Cántaro lleno", key: "D", bpm: 70, added: "2026-06-15T00:00:00Z"),
        entry("Faro de mi alma", key: "A", bpm: 70, added: "2026-12-28T00:00:00Z", tags: ["Adoración"]),
        entry("Hogar en ti", key: "D", bpm: 68, added: "2026-11-30T00:00:00Z"),
        entry("Manos abiertas", artist: "Oasis Jóvenes", key: "E", bpm: 72, added: "2026-04-21T00:00:00Z"),
        entry("Semilla y cosecha", key: "E", bpm: 76, added: "2026-03-08T00:00:00Z"),
        entry("Tu voz en la tormenta", key: "Bb", bpm: 128, added: "2026-08-19T00:00:00Z", tags: ["Celebración"]),
    ]

    private static func catalogueSong(_ title: String) -> LibrarySong {
        catalogue.first { $0.title == title } ?? catalogue[0]
    }

    /// The song page: an original song written for these images, its chart in G and A.
    static let lighthouse = SongDetail(
        song: catalogueSong("Faro de mi alma"),
        lyrics: nil,
        charts: [
            SongChart(key: "A", content: """
            # Verso 1
            [A]Cuando la noche cu[D]bre el mar
            [F#m]pierdo el rumbo, no sé a [E]dónde ir,
            [A]tu luz me alcanza [D]sin tardar,
            [Bm]siempre me guías de re[E]greso a ti.

            # Coro
            [D]Eres el [E]faro de mi [F#m]alma,
            [D]brillas en [E]medio del tempo[A]ral,
            [D]tu amor me [E]devuelve la [F#m]calma,
            [Bm]nunca me de[E]jas naufra[A]gar.

            # Verso 2
            [A]Si las olas suben [D]más,
            [F#m]firme está tu mano en el ti[E]món,
            [A]aunque el viento grite [D]fuerte,
            [Bm]canta en calma el cora[E]zón.

            # Puente
            [D]Puerto seguro, [E]roca eterna,
            [F#m]contigo descan[A]so, Señor.
            """, chordPro: true),
            SongChart(key: "G", content: """
            # Verso 1
            [G]Cuando la noche cu[C]bre el mar
            [Em]pierdo el rumbo, no sé a [D]dónde ir,
            """, chordPro: true),
        ],
        links: [
            SongLink(kind: "reference", label: "Escuchar la referencia", url: "https://example.com/faro-de-mi-alma"),
        ]
    )

    /// The iPad's Biblioteca shows this one beside the list.
    static let sunrise = SongDetail(
        song: catalogueSong("Amanece en tu presencia"),
        lyrics: nil,
        charts: [
            SongChart(key: "G", content: """
            # Verso
            [G]Se abre el cielo, [D]llega la mañana,
            [Em]todo lo que res[C]pira te alaba,
            [G]traigo mi canto, [D]traigo mi vida,
            [Em]siempre tu misericordia es [C]nueva cada día.

            # Coro
            [C]Amanece en tu pre[G]sencia,
            [D]tu bondad me sale al [Em]paso,
            [C]no hay noche que re[G]sista
            [D]la luz de tu a[G]brazo.

            # Puente
            [Em]Santo, [C]santo, [G]santo es el [D]Señor.
            """, chordPro: true),
        ],
        links: []
    )

    /// «Mi disponibilidad»: four days marked from the read the fake calls answer.
    static let availabilityReadJSON = """
    {"readAt":"2027-01-07T18:00:00.000Z","today":"2027-01-07","until":"2028-01-07",
     "days":[{"date":"2027-01-17","note":"Viaje"},{"date":"2027-01-30","note":"Boda familiar"},
             {"date":"2027-01-31","note":"Boda familiar"},{"date":"2027-02-14","note":null}],
     "services":[{"date":"2027-01-09","tones":["sat"]},{"date":"2027-01-10","tones":["sun"]},
                 {"date":"2027-01-16","tones":["sat"]},{"date":"2027-01-17","tones":["sun"]},
                 {"date":"2027-01-22","tones":["special"]},{"date":"2027-01-23","tones":["sat"]},
                 {"date":"2027-01-24","tones":["sun"]},{"date":"2027-01-30","tones":["sat"]},
                 {"date":"2027-01-31","tones":["sun"]},{"date":"2027-02-06","tones":["sat"]},
                 {"date":"2027-02-07","tones":["sun"]},{"date":"2027-02-13","tones":["sat"]},
                 {"date":"2027-02-14","tones":["sun"]}],
     "rehearsal":true,"jovenesNotice":false,"upcoming":4}
    """

    /// An app model whose «Mi disponibilidad» store has landed that read (no network: the calls are fakes).
    @MainActor
    static func availabilityModel() async throws -> AppModel {
        let model = AppModel(config: AppConfig(origin: "https://owt-backstage.vercel.app"), store: MemoryTokenStore(), transport: ScriptedTransport())
        let read = try JSONDecoder().decode(MyAvailabilityRead.self, from: Data(availabilityReadJSON.utf8))
        let now = try XCTUnwrap(ISO8601DateFormatter().date(from: "2027-01-07T18:00:00Z"))
        model.myAvailability.calls = MyAvailabilityCalls(
            read: { .loaded(read) },
            save: { _ in .notSent },
            memberId: { "store-me" },
            now: { now },
            after: { _, _ in },
            say: { _ in }
        )
        await model.myAvailability.read()
        XCTAssertEqual(model.myAvailability.phase, .ready)
        return model
    }

    /// «Avisos»: times from now, so the clock reads «hace 20 min» and the like.
    static func notices() -> [MemberNotice] {
        let now = Date()
        func ago(_ seconds: TimeInterval) -> String { ISO8601DateFormatter().string(from: now.addingTimeInterval(-seconds)) }
        return [
            MemberNotice(
                id: "store.4", ministry: .worship, kind: "setlist", title: "Setlist de la semana",
                body: "Ya está el setlist del sábado 9.", path: "/", createdAt: ago(20 * 60), unread: true
            ),
            MemberNotice(
                id: "store.3", ministry: .worship, kind: "assignments", title: "Nuevo servicio asignado",
                body: "Te asignaron a Guitarra eléctrica el domingo 10.", path: "/", createdAt: ago(3 * 3600), unread: true
            ),
            MemberNotice(
                id: "store.2", ministry: .worship, kind: "reminders", title: "Ensayo general",
                body: "Mañana a las 19:00 ensayamos el setlist del fin de semana.", path: "/", createdAt: ago(26 * 3600), unread: false
            ),
            MemberNotice(
                id: "store.1", ministry: .worship, kind: "setlist", title: "Cambio en el setlist",
                body: "Laura subió Faro de mi alma a A para el sábado.", path: "/", createdAt: ago(50 * 3600), unread: false
            ),
        ]
    }
}
