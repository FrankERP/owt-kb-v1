import SwiftUI

/// The end of a publish, in the sheet that asked for it: a check, what was published and who is told
/// (`PublishedEnd`), and «Listo». It shows only after the server's answer.
struct PublishedEndView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let end: PublishedEnd
    let done: () -> Void
    @State private var shown = false

    var body: some View {
        ScrollView {
            PublishedEndContent(end: end)
                .scaleEffect(shown || reduceMotion ? 1 : 0.94)
                .opacity(shown || reduceMotion ? 1 : 0)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            Button("Listo", action: done)
                .buttonStyle(BrandButtonStyle())
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
        }
        .background(BS.base.ignoresSafeArea())
        .presentationDragIndicator(.visible)
        .sensoryFeedback(.success, trigger: shown)
        .onAppear {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.25)) { shown = true }
            AccessibilityNotification.Announcement([end.title, end.what, end.toldLine, end.toldNote].compactMap { $0 }.joined(separator: ". ")).post()
        }
    }
}

/// Apart from its scroll view so a snapshot can draw it.
struct PublishedEndContent: View {
    let end: PublishedEnd

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "checkmark.circle.fill")
                .font(.system(size: 54))
                .foregroundStyle(BS.positive)
                .accessibilityHidden(true)
            Text(end.title)
                .font(.bsDisplay(28))
                .foregroundStyle(BS.ink)
                .accessibilityAddTraits(.isHeader)
            Text(end.what)
                .font(.bsBody(17))
                .foregroundStyle(BS.inkMuted)
            if let line = end.toldLine {
                VStack(spacing: 4) {
                    Label(line, systemImage: "bell.fill")
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    if let note = end.toldNote {
                        Text(note).font(.bsBody(13)).foregroundStyle(BS.inkDim)
                    }
                }
                .padding(.top, 6)
            }
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24)
        .padding(.top, 48)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity)
    }
}
