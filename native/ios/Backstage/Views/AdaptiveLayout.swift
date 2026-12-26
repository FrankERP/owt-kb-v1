import SwiftUI

/// iPad and the Mac without a second app: every screen was drawn for a phone's width, so on a regular
/// width the screens keep that shape in a centred column instead of stretching edge to edge, and the few that gain
/// from the room (Inicio, the Calendario, «Avisos», the Biblioteca) use it for two sides. A compact width (every iPhone, an iPad in Slide Over or
/// a narrow Split View) draws exactly as before: nothing here changes a phone.
enum AdaptiveLayout {
    /// The column most screens keep on a wide screen: two of the phone's cards side by side, or one comfortable
    /// page of text.
    static let column: CGFloat = 760
    /// Inicio's and the Calendario's width on a wide screen, for their two sides. A song's page too: its words go in two
    /// columns there (`SongColumns`), everything else on it keeps `column`.
    static let wide: CGFloat = 1_120
    /// The narrowest a service card in Inicio's grid gets, about a phone's card.
    static let gridCardMinimum: CGFloat = 340
    /// A paragraph is never wider: about 70 characters of the body face.
    static let reading: CGFloat = 540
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

    /// On a regular width, a block that reads best at the column's width (a song's mixes) stays that
    /// wide, on the leading side, inside a wider screen.
    func columnWide() -> some View {
        modifier(ColumnWide())
    }
}

extension View {
    /// The row whose page is the one beside its list, on a wide screen.
    func shownBeside(_ on: Bool) -> some View {
        overlay {
            RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
                .strokeBorder(BS.accent, lineWidth: 2)
                .opacity(on ? 1 : 0)
                .allowsHitTesting(false)
        }
        .accessibilityAddTraits(on ? .isSelected : [])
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
        QuietState("Elige una canción para ver aquí su letra, acordes y mezclas.", .icon("music.note.list"))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(BS.base.ignoresSafeArea())
    }
}

extension EnvironmentValues {
    /// How a page closes when it is not on a stack to pop: the song chosen in the Biblioteca's right side on an iPad
    /// clears the choice, with a ✕. None (the default): the page was pushed and its arrow pops it.
    @Entry var closePage: (() -> Void)? = nil
    /// The page is one side of a screen whose list is the other (the Calendario's, on a wide screen): it was not pushed, so
    /// it draws no way back.
    @Entry var pageBesideList = false
    /// The page this is drawn in, among the ones the keyboard may ask (`AppShortcuts.topPage`).
    @Entry var pageID: UUID? = nil
}
