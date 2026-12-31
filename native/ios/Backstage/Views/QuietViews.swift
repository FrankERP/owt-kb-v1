import SwiftUI

/// What a screen or a list says when it has nothing to show: a small icon, one sentence, one thing to do. The same
/// layout when there is nothing yet, when a read failed, with no connection and when the door is closed, so none of them
/// shouts louder than the others.
struct QuietState: View {
    enum Kind {
        case empty, failed, offline, closed, noMatch
        /// Nothing yet of something with an icon of its own.
        case icon(String)

        var symbol: String {
            switch self {
            case .empty: "tray"
            case .failed: "exclamationmark.circle"
            case .offline: "wifi.slash"
            case .closed: "lock"
            case .noMatch: "magnifyingglass"
            case .icon(let symbol): symbol
            }
        }
    }

    let text: String
    let kind: Kind
    let action: String
    let run: (() -> Void)?

    init(_ text: String, _ kind: Kind = .empty, action: String = "Intentar de nuevo", run: (() -> Void)? = nil) {
        self.text = text
        self.kind = kind
        self.action = action
        self.run = run
    }

    var body: some View {
        let _ = Fluidez.hit("QuietState")
        VStack(spacing: 12) {
            Image(systemName: kind.symbol)
                .font(.system(size: 24))
                .foregroundStyle(BS.inkDim)
                .accessibilityHidden(true)
            Text(text)
                .font(.bsBody(16))
                .foregroundStyle(BS.inkMuted)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if let run {
                Button(action: run) {
                    Text(action)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.vertical, 8)
                }
                .buttonStyle(JovenesQuietStyle())
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: 420)
        .padding(.horizontal, 24)
        .padding(.vertical, 36)
        .frame(maxWidth: .infinity)
    }
}
