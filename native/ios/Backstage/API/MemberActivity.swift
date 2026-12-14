import Foundation

// «Actividad detallada», the member's side on the iPhone (MA1 spec D4, D8, D10;
// `docs/superpowers/specs/2026-12-13-member-activity-detail-design.md`): the day ping, «abrió el servicio», the
// one-time notice and the profile's line. Every call here is fire-and-forget for the member: a failure never shows
// an error (D4), and a failed notice read shows nothing (D8, never nag on an error).

// MARK: Who it is about

extension Me {
    /// A worship member (a super-admin counts as a member of every ministry): the only people whose activity the
    /// admins see, so the only ones the profile's line and the notice speak to (D3, D8).
    var sharesActivity: Bool { ministries.contains("worship") || role == "super-admin" }
}

// MARK: The words

enum MemberActivityCopy {
    static let noticeTitle = "Tu actividad en Backstage"
    static let noticeBody = "Para organizar mejor los servicios, los admins de tu ministerio pueden ver cuándo entras, qué servicios abres, cuándo cambias tu disponibilidad y qué avisos lees y cuándo."
    static let noticeAction = "Entendido"
    static let noticeFailed = "No se pudo guardar, intenta otra vez"
    static let profileLine = "Los admins pueden ver cuándo entras, qué servicios abres, cuándo cambias tu disponibilidad y qué avisos lees y cuándo."
    /// MA2 D4: these words are the notice's second version; the calls say so, so a member who dismissed the first
    /// words sees these once more, and an older build (no version) never spends the second showing.
    static let noticeVersion = 2
}

// MARK: The wire

/// `POST /api/app/v1/me/activity`'s answer, as the app acts on it.
enum MemberActivityOutcome: Equatable, Sendable {
    /// `204`: recorded (or a no-op the server chose).
    case recorded
    /// `403`: not a worship member. The app stops sending for this launch.
    case notInWorship
    /// Anything else, or no answer: silent.
    case failed

    static func from(status: Int) -> MemberActivityOutcome {
        switch status {
        case 200..<300: return .recorded
        case 403: return .notInWorship
        default: return .failed
        }
    }
}

struct MemberActivityBody: Encodable, Equatable {
    /// The role id of a service just opened; absent for the day ping (`{}`).
    let opened: String?

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(opened, forKey: .opened)
    }

    private enum CodingKeys: String, CodingKey { case opened }
}

struct ActivityNoticeAnswer: Decodable, Equatable, Sendable {
    let show: Bool
}

struct ActivityNoticeDismissAnswer: Decodable, Equatable, Sendable {
    let ok: Bool
}

// MARK: The throttle (D4)

/// What has been sent this launch, in memory only: the day ping at most once per CDMX calendar day, «abrió» at most
/// once per service every 30 minutes, and nothing at all after a `403`.
struct MemberActivityThrottle: Equatable {
    static let openedWindow: TimeInterval = 30 * 60

    private(set) var pingedDay: String?
    private(set) var opened: [String: Date] = [:]
    private(set) var stopped = false

    /// Today in Mexico City, `YYYY-MM-DD`, from the phone's clock.
    static func day(_ now: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Mexico_City") ?? .current
        let c = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", c.year ?? 2026, c.month ?? 1, c.day ?? 1)
    }

    /// True when the day ping should go now; marks it sent.
    mutating func takeDay(_ day: String) -> Bool {
        guard !stopped, pingedDay != day else { return false }
        pingedDay = day
        return true
    }

    /// A ping that failed: the next foreground on the same day tries again.
    mutating func giveBackDay(_ day: String) {
        if pingedDay == day { pingedDay = nil }
    }

    /// True when «abrió» for this service should go now; marks it sent.
    mutating func takeOpened(_ roleId: String, now: Date) -> Bool {
        guard !stopped, !roleId.isEmpty else { return false }
        if let last = opened[roleId], now.timeIntervalSince(last) < Self.openedWindow { return false }
        opened[roleId] = now
        return true
    }

    /// A `403`: not a worship member. Nothing more is sent this launch.
    mutating func stop() { stopped = true }
}

// MARK: The client

extension APIClient {
    private static let activityPath = "/api/app/v1/me/activity"
    private static let activityNoticePath = "/api/app/v1/me/activity-notice"
    static let activityNoticeReadPath = "\(activityNoticePath)?version=\(MemberActivityCopy.noticeVersion)"
    static let activityNoticeDismissBody = Data("{\"version\":\(MemberActivityCopy.noticeVersion)}".utf8)

    /// The day ping (`opened` nil, body `{}`) or «abrió el servicio» (`{ opened }`). A lost answer is `.failed`;
    /// a session that ended throws, as on every call.
    func recordActivity(opened: String?) async throws -> MemberActivityOutcome {
        guard let body = try? JSONEncoder().encode(MemberActivityBody(opened: opened)) else { return .failed }
        let status: Int
        do {
            (_, status) = try await send(Self.activityPath, method: "POST", body: body, timeout: 20)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return .failed
        }
        return MemberActivityOutcome.from(status: status)
    }

    /// Whether the one-time notice should show. Anything but a readable `200 { show: true }` is false.
    func activityNotice() async throws -> Bool {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.activityNoticeReadPath, method: "GET", body: nil, timeout: 20)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return false
        }
        guard (200..<300).contains(status),
              let answer = try? JSONDecoder().decode(ActivityNoticeAnswer.self, from: data)
        else { return false }
        return answer.show
    }

    /// «Entendido»: true only when the server answered `{ ok: true }`; the sheet stays open otherwise.
    func dismissActivityNotice() async throws -> Bool {
        let (data, status): (Data, Int)
        do {
            (data, status) = try await send(Self.activityNoticePath, method: "POST", body: Self.activityNoticeDismissBody, timeout: 20)
        } catch APIError.session(let cause) where cause != .signedOut && cause != .accountDisabled {
            return false
        }
        guard (200..<300).contains(status),
              let answer = try? JSONDecoder().decode(ActivityNoticeDismissAnswer.self, from: data)
        else { return false }
        return answer.ok
    }
}
