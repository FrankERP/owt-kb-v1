import SwiftUI

/// iPad (and, later, the Mac) without a second app: every screen was drawn for a phone's width, so on a regular
/// width the screens keep that shape in a centred column instead of stretching edge to edge, and the few that gain
/// from the room (Inicio's services, the Biblioteca) use it. A compact width (every iPhone, an iPad in Slide Over or
/// a narrow Split View) draws exactly as before: nothing here changes a phone.
enum AdaptiveLayout {
    /// The column most screens keep on a wide screen: two of the phone's cards side by side, or one comfortable
    /// page of text.
    static let column: CGFloat = 760
    /// Inicio's width on a wide screen: its later services sit in a grid of phone-width cards. A song's page too: its
    /// words go in two columns there (`SongColumns`), everything else on it keeps `column`.
    static let wide: CGFloat = 1_120
    /// The narrowest a service card in Inicio's grid gets, about a phone's card.
    static let gridCardMinimum: CGFloat = 340
}

private struct ReadableColumn: ViewModifier {
    @Environment(\.horizontalSizeClass) private var sizeClass
    let maxWidth: CGFloat

    func body(content: Content) -> some View {
        if sizeClass == .regular {
            content
                .frame(maxWidth: maxWidth)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(BS.base.ignoresSafeArea())
        } else {
            content
        }
    }
}

extension View {
    /// On a regular width, this screen (and every page pushed onto it) keeps a centred column; on a compact
    /// width, nothing changes.
    func readableColumn(_ maxWidth: CGFloat = AdaptiveLayout.column) -> some View {
        modifier(ReadableColumn(maxWidth: maxWidth))
    }

    /// On a regular width, a block that reads best at the column's width (Inicio's next service) stays that
    /// wide, on the leading side, inside a wider screen.
    func columnWide() -> some View {
        modifier(ColumnWide())
    }
}

private struct ColumnWide: ViewModifier {
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        if sizeClass == .regular {
            content.frame(maxWidth: AdaptiveLayout.column, alignment: .leading)
        } else {
            content
        }
    }
}

/// Cards one under another on a phone; on a regular width, a grid of phone-width cards (two or three across).
struct AdaptiveCardStack<Content: View>: View {
    @Environment(\.horizontalSizeClass) private var sizeClass
    var spacing: CGFloat = 12
    @ViewBuilder let content: () -> Content

    var body: some View {
        if sizeClass == .regular {
            LazyVGrid(
                columns: [GridItem(.adaptive(minimum: AdaptiveLayout.gridCardMinimum), spacing: spacing, alignment: .top)],
                alignment: .leading,
                spacing: spacing
            ) {
                content()
            }
        } else {
            VStack(spacing: spacing) {
                content()
            }
        }
    }
}

/// What the Biblioteca's right side shows before a song is chosen (iPad).
struct LibraryEmptyDetail: View {
    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "music.note.list")
                .font(.system(size: 34, weight: .regular))
                .foregroundStyle(BS.inkDim)
                .accessibilityHidden(true)
            Text("Elige una canción")
                .font(.bsBody(17, .semibold))
                .foregroundStyle(BS.ink)
            Text("Su letra, acordes y mezclas aparecen aquí.")
                .font(.bsBody(15))
                .foregroundStyle(BS.inkDim)
                .multilineTextAlignment(.center)
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(BS.base.ignoresSafeArea())
    }
}

extension EnvironmentValues {
    /// How a page's X closes it when the page is not on a stack to pop: the song chosen in the Biblioteca's right
    /// side on an iPad clears the choice. None (the default): the X pops the page, as always.
    @Entry var closePage: (() -> Void)? = nil
}
