import Foundation

/// A short line over the tabs, and what it means. The tone is always named by whoever says it: a line with no tone
/// used to take a green check, so «Ya no puedes planear Jóvenes» looked like good news.
struct AppToast: Equatable, Sendable {
    enum Tone: Equatable, Sendable {
        /// What the person asked for is done, and the server said so.
        case good
        /// Nothing went wrong and nothing was achieved: it was already so, or part of it is still unknown.
        case info
        /// It did not happen, or something was lost.
        case bad
    }

    let text: String
    let tone: Tone

    static func good(_ text: String) -> AppToast { AppToast(text: text, tone: .good) }
    static func info(_ text: String) -> AppToast { AppToast(text: text, tone: .info) }
    static func bad(_ text: String) -> AppToast { AppToast(text: text, tone: .bad) }

    /// The SF Symbol: only good news wears the check.
    var symbol: String {
        switch tone {
        case .good: "checkmark.circle.fill"
        case .info: "info.circle.fill"
        case .bad: "exclamationmark.triangle.fill"
        }
    }

    /// Two lines need longer to read than «Publicado».
    var seconds: Double { text.count > 40 ? 4.5 : 2.5 }
}
