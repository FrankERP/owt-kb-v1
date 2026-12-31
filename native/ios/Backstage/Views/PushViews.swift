import SwiftUI
import UIKit

extension Me {
    /// Who is ever asked for notifications (N-P1 D7 «Asking»; N-N2): anyone in a ministry, or a super-admin.
    /// Until N-N2 only Alabanza's people were asked, so someone only in Jóvenes or Kids never got a push.
    var asksForNotifications: Bool { !ministries.isEmpty || role == "super-admin" }

    /// Whether Alabanza's Inicio (where the invite row lives) is one of this person's pages. Someone without it
    /// gets the invite at the top of their own ministry's page instead.
    var hasWorshipHome: Bool { ministries.contains("worship") || role == "super-admin" }

    /// Whether this ministry's page carries «Activa las notificaciones» (N-N2): only for someone with no Alabanza
    /// Inicio, on Jóvenes when they are in it, otherwise on Kids — one page, so the row never shows twice.
    func invitesPush(on page: AppMinistry) -> Bool {
        guard asksForNotifications, !hasWorshipHome else { return false }
        switch page {
        case .worship: return false
        case .jovenes: return ministries.contains("jovenes")
        case .kids: return !ministries.contains("jovenes")
        }
    }
}

/// Inicio's «Activa las notificaciones» (spec D7, D8): only while the system has never asked and
/// «Ahora no» is not snoozing it. «Activar» runs the system prompt.
struct PushInviteRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let _ = Fluidez.hit("PushInviteRow")
        if model.push.showsInvite {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: "bell.badge")
                        .font(.system(size: 15))
                        .foregroundStyle(BS.accent)
                        .frame(width: 32, height: 32)
                        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                    VStack(alignment: .leading, spacing: 4) {
                        Text(PushCopy.inviteTitle)
                            .font(.bsBody(16, .semibold))
                            .foregroundStyle(BS.ink)
                        Text(PushCopy.inviteBody)
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkMuted)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                HStack(spacing: 10) {
                    Button(PushCopy.enable) {
                        Task { await model.push.requestPermission() }
                    }
                    .buttonStyle(BrandButtonStyle())
                    Button(PushCopy.notNow) {
                        withAnimation(Motion.move) { model.push.snoozeInvite() }
                    }
                    .buttonStyle(WordButtonStyle())
                    .font(.bsBody(16, .semibold))
                    .foregroundStyle(BS.inkMuted)
                    .frame(minHeight: 50)
                    .padding(.horizontal, 12)
                }
            }
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
            .transition(.opacity)
        }
    }
}

/// The profile's notification rows (spec D7): «Activar notificaciones» before the system has
/// asked, «Notificaciones apagadas» with «Abrir Ajustes» when refused, and «Probar notificación»
/// with its answer when allowed. Nothing until the status has been read.
struct PushProfileRows: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL

    var body: some View {
        let _ = Fluidez.hit("PushProfileRows")
        switch model.push.authorization {
        case nil:
            EmptyView()
        case .notDetermined?:
            row(icon: "bell", title: PushCopy.enableNotifications, subtitle: nil) {
                Task { await model.push.requestPermission() }
            }
        case .denied?:
            row(icon: "bell.slash", title: PushCopy.offTitle, subtitle: PushCopy.offBody, action: PushCopy.openSettings) {
                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
            }
        case .authorized?:
            VStack(alignment: .leading, spacing: 8) {
                row(icon: "bell.badge", title: PushCopy.test, subtitle: nil, busy: model.push.testing) {
                    Task { await model.push.test() }
                }
                if let outcome = model.push.testOutcome {
                    let copy = outcome.copy
                    VStack(alignment: .leading, spacing: 2) {
                        Text(copy.line)
                            .font(.bsBody(14, .semibold))
                            .foregroundStyle(Self.tone(outcome))
                        if let detail = copy.detail, !detail.isEmpty {
                            Text(detail)
                                .font(.bsBody(12))
                                .foregroundStyle(BS.inkDim)
                                .textSelection(.enabled)
                        }
                    }
                    .padding(.horizontal, 4)
                    .accessibilityElement(children: .combine)
                }
            }
            .animation(Motion.fade, value: model.push.testOutcome)
        }
    }

    private static func tone(_ outcome: PushTestOutcome) -> Color {
        if case .sent(let n) = outcome, n > 0 { return BS.positive }
        return BS.warning
    }

    private func row(
        icon: String,
        title: String,
        subtitle: String?,
        action: String? = nil,
        busy: Bool = false,
        perform: @escaping () -> Void
    ) -> some View {
        Button(action: perform) {
            HStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 15))
                    .foregroundStyle(BS.accent)
                    .frame(width: 32, height: 32)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BS.accent.opacity(0.14)))
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(.bsBody(16, .semibold))
                        .foregroundStyle(BS.ink)
                    if let subtitle {
                        Text(subtitle)
                            .font(.bsBody(13))
                            .foregroundStyle(BS.inkDim)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 4)
                if busy {
                    ProgressView()
                } else if let action {
                    Text(action)
                        .font(.bsBody(14, .semibold))
                        .foregroundStyle(BS.accent)
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(BS.inkDim)
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BS.accent.opacity(0.05)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BS.accent.opacity(0.25), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(CardPressStyle())
        .disabled(busy)
        .staysBright(busy)
        .accessibilityElement(children: .combine)
    }
}
