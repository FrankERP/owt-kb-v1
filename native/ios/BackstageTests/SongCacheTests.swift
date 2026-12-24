import XCTest
@testable import Backstage

/// The songs the phone keeps to open with no signal: which ones (`SongKeeping`), where (`FileSongCache`), and what
/// the app does with them. `ScriptedTransport` answers an unscripted path as a lost connection.
final class SongKeepingTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func service(_ id: String, mine: Bool = false, _ slugs: [String?]) -> AppService {
        AppService(
            id: id, kind: .sunday, date: "2027-01-03", time: nil, title: "Domingo", worshipNight: false, seated: mine,
            mySeats: [], sections: [],
            songs: slugs.map { slug in
                AppSong(
                    id: slug, slug: slug, title: slug ?? "Sin canción", author: nil, key: nil, songKey: nil, bpm: nil,
                    timeSig: nil, cover: nil, coverLarge: nil, medley: nil, leads: []
                )
            },
            teamNotes: nil, pastorMessage: nil
        )
    }

    private func kept(_ slug: String, hoursAgo: Double, openedHoursAgo: Double? = nil) -> KeptSong {
        KeptSong(
            slug: slug, savedAt: now.addingTimeInterval(-hoursAgo * 3600),
            openedAt: openedHoursAgo.map { now.addingTimeInterval(-$0 * 3600) }
        )
    }

    func testThreeServicesWithASetlistThePersonsOwnFirst() {
        let list = [
            service("1", ["a", "b"]),
            service("2", []),
            service("3", ["c"]),
            service("4", [nil, "d"]),
            service("5", mine: true, ["b", "e"]),
        ]
        XCTAssertEqual(SongKeeping.wanted(list), ["b", "e", "a", "c"], "the 4th service with a setlist is left out")
        XCTAssertEqual(SongKeeping.wanted([]), [])
        XCTAssertEqual(SongKeeping.wanted([service("1", ["", nil])]), [])
    }

    func testACopyUnderTwelveHoursIsNotReadAgain() {
        let list = [service("1", ["a", "b", "c", "d"])]
        let plan = SongKeeping.plan(
            list, kept: [kept("a", hoursAgo: 11), kept("b", hoursAgo: 13), kept("c", hoursAgo: -2)], now: now
        )
        XCTAssertEqual(plan.download, ["b", "c", "d"], "b is old, c says it is from the future, d is new")
        XCTAssertEqual(plan.remove, [])
    }

    func testASongThatLeftTheServicesGoesUnlessItWasOpenedLately() {
        let opened = (0..<35).map { kept("o\($0)", hoursAgo: 1, openedHoursAgo: Double($0)) }
        let plan = SongKeeping.plan(
            [service("1", ["a"])],
            kept: opened.reversed() + [kept("a", hoursAgo: 1), kept("gone", hoursAgo: 1)], now: now
        )
        XCTAssertEqual(plan.download, [])
        XCTAssertEqual(Set(plan.remove), Set(["gone"] + (30..<35).map { "o\($0)" }))
    }
}

final class FileSongCacheTests: XCTestCase {
    private var folder: URL!
    private let at = Date(timeIntervalSince1970: 1_800_000_000)

    override func setUp() {
        super.setUp()
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    static func songJSON(_ slug: String, lyrics: String = "Santo") -> Data {
        Data("""
        {"song":{"id":"id-\(slug)","slug":"\(slug)","title":"Canción","original":null,"artist":null,"key":"A","bpm":null,"timeSig":null,
         "cover":null,"coverLarge":null,"tags":[],"addedAt":null,"lyrics":"\(lyrics)","charts":[],"links":[]}}
        """.utf8)
    }

    func testRoundTripsAcrossLaunchesAndClears() {
        let cache = FileSongCache(directory: folder)
        XCTAssertEqual(cache.kept(memberId: "m1"), [])
        cache.save(Self.songJSON("a/b"), slug: "a/b", memberId: "m1", at: at, opened: false)
        let again = FileSongCache(directory: folder)
        XCTAssertEqual(again.load(slug: "a/b", memberId: "m1")?.lyrics, "Santo")
        XCTAssertEqual(again.kept(memberId: "m1"), [KeptSong(slug: "a/b", savedAt: at, openedAt: nil)])
        XCTAssertNil(again.load(slug: "otra", memberId: "m1"))
        again.clear()
        XCTAssertNil(cache.load(slug: "a/b", memberId: "m1"))
        XCTAssertEqual(cache.kept(memberId: "m1"), [])
    }

    func testAnotherPersonSeesNothingAndTheirFirstSongDropsTheRest() {
        let cache = FileSongCache(directory: folder)
        cache.save(Self.songJSON("a"), slug: "a", memberId: "m1", at: at, opened: true)
        XCTAssertNil(cache.load(slug: "a", memberId: "m2"))
        cache.remove(slug: "a", memberId: "m2")
        XCTAssertNotNil(cache.load(slug: "a", memberId: "m1"), "one person never touches another's")
        cache.save(Self.songJSON("b"), slug: "b", memberId: "m2", at: at, opened: false)
        XCTAssertNil(cache.load(slug: "a", memberId: "m1"))
        XCTAssertEqual(cache.kept(memberId: "m2").map(\.slug), ["b"])
    }

    func testReadingASongAgainKeepsWhenItWasOpened() {
        let cache = FileSongCache(directory: folder)
        cache.save(Self.songJSON("a"), slug: "a", memberId: "m1", at: at, opened: false)
        cache.markOpened(slug: "a", memberId: "m1", at: at.addingTimeInterval(60))
        cache.save(Self.songJSON("a", lyrics: "Nueva"), slug: "a", memberId: "m1", at: at.addingTimeInterval(120), opened: false)
        XCTAssertEqual(
            cache.kept(memberId: "m1"),
            [KeptSong(slug: "a", savedAt: at.addingTimeInterval(120), openedAt: at.addingTimeInterval(60))]
        )
        XCTAssertEqual(cache.load(slug: "a", memberId: "m1")?.lyrics, "Nueva")
        cache.remove(slug: "a", memberId: "m1")
        XCTAssertNil(cache.load(slug: "a", memberId: "m1"))
    }
}

@MainActor
final class SongsOfflineTests: XCTestCase {
    private let config = AppConfig(origin: "https://owt-backstage.vercel.app")
    private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)

    private static let meJSON = #"{"id":"m1","name":"Francisco","alias":"Frank","photoUrl":null,"role":"member","ministries":["worship"]}"#

    private static func servicesJSON(_ slugs: [String]) -> String {
        let songs = slugs.map {
            #"{"id":"\#($0)","slug":"\#($0)","title":"Canción","author":null,"key":"G","songKey":"A","bpm":null,"timeSig":null,"cover":null,"coverLarge":null,"medley":null,"leads":[]}"#
        }
        return #"{"today":"2026-12-23","services":[{"id":"sun-1","kind":"sunday","date":"2099-01-04","time":"11:00","title":"Domingo","worshipNight":false,"seated":true,"mySeats":["Keys"],"sections":[],"songs":[\#(songs.joined(separator: ","))],"teamNotes":null,"pastorMessage":null}]}"#
    }

    private static func song(_ slug: String, lyrics: String = "Santo") -> ScriptedTransport.Reply {
        .init(status: 200, json: String(decoding: FileSongCacheTests.songJSON(slug, lyrics: lyrics), as: UTF8.self))
    }

    private func makeModel(_ transport: ScriptedTransport, launch: MemoryLaunchCache = MemoryLaunchCache()) -> AppModel {
        AppModel(
            config: config,
            store: MemoryTokenStore(TokenSet(accessToken: "a1", refreshToken: "r1", accessExpiresAt: Date().addingTimeInterval(3600))),
            transport: transport, launchCache: launch, songCache: FileSongCache(directory: folder)
        )
    }

    /// Signed in with one upcoming service, its songs read ahead.
    private func signedIn(_ transport: ScriptedTransport, songs: [String], launch: MemoryLaunchCache = MemoryLaunchCache()) async -> AppModel {
        transport.enqueue("/api/app/v1/me", .init(status: 200, json: Self.meJSON))
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(songs)))
        let model = makeModel(transport, launch: launch)
        await model.start()
        await model.songKeeping?.value
        return model
    }

    override func tearDown() {
        try? FileManager.default.removeItem(at: folder)
        super.tearDown()
    }

    func testTheNextServicesSongsOpenAfterALaunchWithNoSignal() async {
        let launch = MemoryLaunchCache()
        let online = ScriptedTransport()
        online.enqueue("/api/app/v1/songs/gracia", Self.song("gracia"))
        _ = await signedIn(online, songs: ["gracia"], launch: launch)

        let offline = makeModel(ScriptedTransport(), launch: launch)
        await offline.start()
        XCTAssertEqual(offline.keptSong(slug: "gracia")?.lyrics, "Santo")
        guard case .loaded(let detail) = await offline.loadSong(slug: "gracia") else { return XCTFail("the copy must open") }
        XCTAssertEqual(detail.song.slug, "gracia")
        guard case .failed = await offline.loadSong(slug: "otra") else { return XCTFail("a song never kept still says why") }
    }

    func testASongReadAheadLatelyIsNotReadAgain() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/songs/gracia", Self.song("gracia"))
        let model = await signedIn(transport, songs: ["gracia"])
        transport.enqueue("/api/app/v1/services", .init(status: 200, json: Self.servicesJSON(["gracia"])))
        await model.loadServices()
        await model.songKeeping?.value
        XCTAssertEqual(transport.requests(to: "/api/app/v1/songs/gracia").count, 1)
    }

    func testALostConnectionStopsTheRoundAndErasesNothing() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/songs/a", Self.song("a"))
        let model = await signedIn(transport, songs: ["a", "b", "c"])
        XCTAssertNotNil(model.keptSong(slug: "a"))
        XCTAssertEqual(transport.requests(to: "/api/app/v1/songs/b").count, 1)
        XCTAssertEqual(transport.requests(to: "/api/app/v1/songs/c").count, 0, "no signal: the rest waits for the next read")
        guard case .signedIn = model.phase else { return XCTFail("still signed in") }
        XCTAssertEqual(model.connection, .online, "a read ahead says nothing on screen")
    }

    func testASongThatLeftTheCatalogueLosesItsCopy() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/songs/gracia", Self.song("gracia"))
        let model = await signedIn(transport, songs: ["gracia"])
        transport.enqueue("/api/app/v1/songs/gracia", .init(status: 404, json: #"{"error":"not_found"}"#))
        let answer = await model.loadSong(slug: "gracia")
        XCTAssertEqual(answer, .missing)
        XCTAssertNil(model.keptSong(slug: "gracia"))
    }

    func testARefusedSongIsNotShownFromItsCopy() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/songs/gracia", Self.song("gracia"))
        let model = await signedIn(transport, songs: ["gracia"])
        transport.enqueue("/api/app/v1/songs/gracia", .init(status: 403, json: #"{"error":"forbidden"}"#))
        guard case .failed = await model.loadSong(slug: "gracia") else { return XCTFail("access is the server's to judge") }
        XCTAssertNil(model.keptSong(slug: "gracia"))
    }

    func testSigningOutLeavesNoSongs() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/songs/gracia", Self.song("gracia"))
        let model = await signedIn(transport, songs: ["gracia"])
        let cache = FileSongCache(directory: folder)
        XCTAssertEqual(cache.kept(memberId: "m1").count, 1)
        await model.signOut()
        XCTAssertEqual(cache.kept(memberId: "m1"), [])
        XCTAssertNil(model.keptSong(slug: "gracia"))
    }

    func testLeavingAlabanzaLeavesNoSongs() async {
        let transport = ScriptedTransport()
        transport.enqueue("/api/app/v1/songs/gracia", Self.song("gracia"))
        let model = await signedIn(transport, songs: ["gracia"])
        transport.enqueue("/api/app/v1/services", .init(status: 403, json: #"{"error":"forbidden"}"#))
        await model.loadServices()
        XCTAssertEqual(FileSongCache(directory: folder).kept(memberId: "m1"), [])
    }
}
