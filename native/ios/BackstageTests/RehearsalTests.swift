import XCTest
@testable import Backstage

/// «Ensayar el setlist»: the answer the server suite builds decodes, the words said about it, and the run in the player.
@MainActor
final class RehearsalTests: XCTestCase {
    private struct Contract: Decodable {
        let answer: RehearsalResponse
        let watching: RehearsalResponse
    }

    private static func contract() throws -> Contract {
        let native = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try JSONDecoder().decode(Contract.self, from: Data(contentsOf: native.appendingPathComponent("contract/rehearsal.json")))
    }

    /// The same answer, for the snapshots.
    static func answer() throws -> Rehearsal { try contract().answer.rehearsal }

    func testTheServersAnswerDecodes() throws {
        let set = try Self.answer()
        XCTAssertEqual(set.songs, 4)
        XCTAssertEqual(set.full.tracks.map(\.key), ["rio-d", "canto-bb", "alba-g"])
        XCTAssertEqual(set.mine?.label, "Guitarra eléctrica")
        XCTAssertEqual(set.mine?.tracks.first?.bars.count, 60)
        XCTAssertEqual(set.letras?.count, 3)
        XCTAssertEqual(set.musica?.url.hasPrefix("https://www.youtube.com/watch_videos?video_ids="), true)
        XCTAssertNil(try Self.contract().watching.rehearsal.mine)
        XCTAssertEqual(
            set.full.tracks[0].mix,
            MixPlayer.Track(slug: "rio-slug", mixKey: "rio-d", title: "Río de gracia", label: "Banda completa", artist: "Banda Prueba", cover: nil, tone: "D")
        )
    }

    func testTheWords() throws {
        let set = try Self.answer()
        XCTAssertEqual(RehearsalCopy.count(set.full.tracks.count, of: set.songs), "3 de 4 canciones")
        XCTAssertEqual(RehearsalCopy.count(1, of: 1), "1 canción")
        XCTAssertEqual(RehearsalCopy.count(6, of: 6), "6 canciones")
        XCTAssertEqual(RehearsalCopy.skipped(set.full.skipped), "Sin mezcla, se salta: Canción nueva.")
        XCTAssertEqual(RehearsalCopy.skipped(["A", "B", "C"]), "Sin mezcla, se saltan: A, B y C.")
        XCTAssertNil(RehearsalCopy.skipped([]))
        XCTAssertEqual(RehearsalCopy.otherKeys(set.full), "En otro tono: Tu nombre es mi canto (B♭ en vez de B).")
        let tracks = set.full.tracks.map(\.mix)
        XCTAssertEqual(RehearsalCopy.caption(tracks[1], in: MixPlayer.Run(tracks: tracks, index: 1)), "2 de 3 · Banda completa")
        XCTAssertEqual(RehearsalCopy.caption(tracks[1], in: nil), "Banda completa")
    }

    // MARK: The run

    private let set = ["rio", "canto", "alba"].map {
        MixPlayer.Track(slug: $0, mixKey: "full", title: $0, label: "Banda completa", artist: nil, cover: nil)
    }

    private func waiting(seconds: Double = 12, _ what: String, _ done: () -> Bool) async {
        let limit = Date().addingTimeInterval(seconds)
        while !done(), Date() < limit { try? await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertTrue(done(), what)
    }

    /// Silence, so the real player has something to play.
    private func silence(_ name: String, seconds: Int = 1) throws -> URL {
        let rate = 8_000
        let bytes = rate * 2 * seconds
        var data = Data()
        func int(_ v: Int) { withUnsafeBytes(of: UInt32(v).littleEndian) { data.append(contentsOf: $0) } }
        func short(_ v: Int) { withUnsafeBytes(of: UInt16(v).littleEndian) { data.append(contentsOf: $0) } }
        data.append(Data("RIFF".utf8)); int(36 + bytes); data.append(Data("WAVEfmt ".utf8)); int(16)
        short(1); short(1); int(rate); int(rate * 2); short(2); short(16)
        data.append(Data("data".utf8)); int(bytes); data.append(Data(count: bytes))
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("\(name)-\(UUID().uuidString).wav")
        try data.write(to: file)
        return file
    }

    func testASongThatIsGoneIsLeftOutAndTheLastOneSaysSo() async {
        let player = MixPlayer()
        var asked: [String] = []
        player.resolve = { slug, _ in
            asked.append(slug)
            return .gone("Ya no está.")
        }
        player.play(set)
        XCTAssertEqual(player.run?.place, "1 de 3")
        await waiting("the run went to its end") { if case .failed = player.status { true } else { false } }
        XCTAssertEqual(asked, ["rio", "canto", "alba"])
        XCTAssertEqual(player.run?.missed, [0, 1, 2])
        XCTAssertEqual(player.status, .failed("Ya no está."))
        player.stop()
        XCTAssertNil(player.run)
    }

    func testWithNoSignalTheRunWaitsWhereItIs() async {
        let player = MixPlayer()
        var asked: [String] = []
        player.resolve = { slug, _ in
            asked.append(slug)
            return .failed("Sin conexión.")
        }
        player.play(set, from: 1)
        await waiting("it said so") { player.status == .failed("Sin conexión.") }
        XCTAssertEqual(player.run?.index, 1)
        XCTAssertEqual(player.run?.missed, [])
        player.toggle(set[1])
        await waiting("the same song is asked for again") { asked == ["canto", "canto"] }
        XCTAssertNotNil(player.run)
        player.stop()
    }

    func testNextAndPreviousAsEveryPlayer() {
        let run = MixPlayer.Run(tracks: set, index: 1)
        let player = MixPlayer.fixture(track: set[1], status: .playing, elapsed: 30, duration: 100, speed: 0.75, run: run)
        player.previous()
        XCTAssertEqual(player.run?.index, 1, "well into a song: its start")
        XCTAssertEqual(player.elapsed, 0)
        player.previous()
        XCTAssertEqual(player.run?.index, 0)
        XCTAssertEqual(player.speed, 1, "a slow speed belongs to its song")
        player.previous()
        XCTAssertEqual(player.run?.index, 0, "the first has none before")
        player.jump(to: 2)
        player.next()
        XCTAssertEqual(player.run?.index, 2, "nothing after the last")
        player.jump(to: 9)
        XCTAssertEqual(player.run?.index, 2)
        player.stop()
    }

    func testOneMixPlayedOnItsOwnEndsTheRun() {
        let player = MixPlayer.fixture(track: set[0], status: .playing, elapsed: 5, duration: 100, run: MixPlayer.Run(tracks: set))
        player.toggle(MixPlayer.Track(slug: "santo", mixKey: "k1", title: "Santo", label: "Bajo", artist: nil, cover: nil))
        XCTAssertNil(player.run)
        player.play([])
        XCTAssertEqual(player.track?.slug, "santo", "an empty set is nothing to play")
        player.stop()
    }

    func testAPauseBetweenTwoSongsHoldsTheRun() async {
        let player = MixPlayer()
        var asked = 0
        player.resolve = { _, _ in
            asked += 1
            try? await Task.sleep(nanoseconds: 50_000_000)
            return .failed("tarde")
        }
        player.play(set)
        player.toggle(set[0])
        XCTAssertEqual(player.status, .paused)
        try? await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertEqual(player.status, .paused, "the late answer is dropped")
        XCTAssertNotNil(player.run)
        player.toggle(set[0])
        await waiting("asked again") { asked == 2 }
        player.stop()
    }

    /// The real player, over short silent files.
    func testTheSetPlaysToItsLastSongByItself() async throws {
        let files = try Dictionary(uniqueKeysWithValues: set.map { ($0.slug, try silence($0.slug)) })
        let player = MixPlayer()
        var asked: [String] = []
        player.resolve = { slug, _ in
            asked.append(slug)
            return .url(files[slug]!)
        }
        player.play(set)
        await waiting(seconds: 30, "the second song") { (player.run?.index ?? 0) >= 1 }
        await waiting(seconds: 30, "the last song") { player.run?.index == 2 }
        await waiting(seconds: 30, "the end") { player.run?.index == 2 && player.status == .paused && player.elapsed == 0 && player.duration > 0 }
        XCTAssertEqual(asked, ["rio", "canto", "alba"], "each address once, in order")
        XCTAssertEqual(player.run?.missed, [])
        player.stop()
    }

    func testAFileThatIsNotSoundIsLeftOut() async throws {
        let broken = FileManager.default.temporaryDirectory.appendingPathComponent("broken-\(UUID().uuidString).wav")
        try Data("not a sound".utf8).write(to: broken)
        let good = try silence("canto", seconds: 5)
        let player = MixPlayer()
        player.resolve = { slug, _ in .url(slug == "rio" ? broken : good) }
        player.play(set)
        await waiting(seconds: 30, "the next one plays") { player.run?.index == 1 && player.duration > 0 }
        XCTAssertEqual(player.run?.missed, [0])
        player.stop()
    }

    func testWhatIsTheSignalAndWhatIsTheFile() {
        let offline = NSError(domain: NSURLErrorDomain, code: NSURLErrorNotConnectedToInternet)
        XCTAssertTrue(MixPlayer.isConnection(offline))
        XCTAssertTrue(MixPlayer.isConnection(NSError(domain: "AVFoundationErrorDomain", code: -11800, userInfo: [NSUnderlyingErrorKey: offline])))
        XCTAssertTrue(MixPlayer.isConnection(nil), "nothing to tell: waiting loses nothing")
        XCTAssertFalse(MixPlayer.isConnection(NSError(domain: NSURLErrorDomain, code: NSURLErrorFileDoesNotExist)))
        XCTAssertFalse(MixPlayer.isConnection(NSError(domain: "AVFoundationErrorDomain", code: -11829)))
    }
}
