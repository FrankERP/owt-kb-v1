import SwiftUI

// The top of the screen on an iPad and the Mac (2026-12-26). From iPadOS 18 the tabs are a bar of the system's at the top,
// and the app's own `TopBar` under it made two. There the bar goes, and what it held (the ministry switch, the bell and
// the profile) sits at the end of the page's own title, as the App Store's profile does, and scrolls with it. A phone, and
// an iPad on iOS 17 (its tabs are at the bottom), keep `TopBar`; so does someone whose one screen has no tabs.

/// What a page carries at the end of its title, and whose it is.
struct PageTools: Equatable {
    let me: Me
    let profile: () -> Void

    static func == (a: PageTools, b: PageTools) -> Bool { a.me == b.me }
}

extension EnvironmentValues {
    /// Set by `MainTabs` only where the system's tabs are at the top; nil everywhere else, and then `TopBar` draws.
    @Entry var pageTools: PageTools? = nil
}

extension View {
    /// On a tab's title: the tools at its other end, where there is no `TopBar` to hold them. Nothing otherwise.
    func besidePageTools() -> some View { modifier(BesidePageTools()) }
}

private struct BesidePageTools: ViewModifier {
    @Environment(\.pageTools) private var tools

    func body(content: Content) -> some View {
        let _ = Fluidez.hit("BesidePageTools")
        if let tools {
            HStack(alignment: .top, spacing: 12) {
                content
                Spacer(minLength: 0)
                PageToolButtons(tools: tools)
            }
        } else {
            content
        }
    }
}

/// The same tools on a line of their own, over the two sides of a screen whose list is too narrow for its title and them
/// (the Biblioteca, the Calendario): as wide as Inicio, so the bell and the profile stay put from one tab to the next.
/// Nothing where `TopBar` draws.
struct PageToolsRow: View {
    @Environment(\.pageTools) private var tools

    var body: some View {
        let _ = Fluidez.hit("PageToolsRow")
        if let tools {
            PageToolButtons(tools: tools, spread: true)
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .frame(maxWidth: AdaptiveLayout.wide)
        }
    }
}

private struct PageToolButtons: View {
    @Environment(\.ministrySwitch) private var ministrySwitch
    @Environment(\.noticesBell) private var noticesBell
    let tools: PageTools
    /// The switch at one end and the rest at the other.
    var spread = false

    var body: some View {
        let _ = Fluidez.hit("PageToolButtons")
        HStack(spacing: 4) {
            if let ministrySwitch {
                MinistryMenu(control: ministrySwitch)
                    // Its words line up with the title under them.
                    .padding(.leading, spread ? -10 : 0)
            }
            if spread { Spacer(minLength: 0) }
            if let noticesBell {
                NoticesBellButton(bell: noticesBell)
            }
            ProfileButton(me: tools.me, action: tools.profile)
        }
        .fixedSize(horizontal: !spread, vertical: true)
    }
}

/// The face that opens «Tu perfil».
struct ProfileButton: View {
    let me: Me
    let action: () -> Void

    var body: some View {
        let _ = Fluidez.hit("ProfileButton")
        Button(action: action) {
            FaceView(name: me.displayName, photo: me.photoUrl, size: 36)
                .reach(4)
        }
        .buttonStyle(PressStyle())
        .accessibilityLabel("Tu perfil")
    }
}

/// Two blocks one under another, or side by side once each gets at least a phone's width: Inicio's next service and what
/// comes after it. The second keeps a card's width; the first takes the rest.
struct PageColumns: Layout {
    /// Side by side from this much room on: an iPad of 11 inches standing up already has it, a phone never does.
    static let from: CGFloat = 760
    static let second = AdaptiveLayout.gridCardMinimum...440
    static let gutter: CGFloat = 24
    /// Between the two when they are stacked, and how far down the second starts beside the first.
    var gap: CGFloat
    var lead: CGFloat

    /// The two widths side by side; nil keeps one column.
    static func widths(_ room: CGFloat) -> (first: CGFloat, second: CGFloat)? {
        guard room >= from, room.isFinite else { return nil }
        let second = min(max(room * 0.4, Self.second.lowerBound), Self.second.upperBound)
        return (room - gutter - second, second)
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let room = proposal.replacingUnspecifiedDimensions(by: CGSize(width: 353, height: 0)).width
        let height: CGFloat
        if let widths = Self.widths(room), subviews.count == 2 {
            height = max(tall(subviews[0], widths.first), lead + tall(subviews[1], widths.second))
        } else {
            height = subviews.map { tall($0, room) }.reduce(0, +) + gap * CGFloat(max(0, subviews.count - 1))
        }
        return CGSize(width: room, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        if let widths = Self.widths(bounds.width), subviews.count == 2 {
            place(subviews[0], at: bounds.origin, width: widths.first)
            place(subviews[1], at: CGPoint(x: bounds.minX + widths.first + Self.gutter, y: bounds.minY + lead), width: widths.second)
        } else {
            var y = bounds.minY
            for block in subviews {
                place(block, at: CGPoint(x: bounds.minX, y: y), width: bounds.width)
                y += tall(block, bounds.width) + gap
            }
        }
    }

    private func tall(_ block: LayoutSubview, _ width: CGFloat) -> CGFloat {
        block.sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    }

    private func place(_ block: LayoutSubview, at point: CGPoint, width: CGFloat) {
        block.place(at: point, anchor: .topLeading, proposal: ProposedViewSize(width: width, height: nil))
    }
}
