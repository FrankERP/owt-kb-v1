import SwiftUI

// «Ver tonos»: the button on a song of a lead's proposal and the sheet it opens. Frank chose it on 2026-12-27 over
// folding this into the key's own menu, which stays as it was and keeps every other key. A tap on a key puts it on the
// song and the sheet stays, so two can be compared.

/// Under the author on a proposal's row: how often the song was played, and the way into its keys.
struct SongKeysButton: View {
    let title: String
    let history: SongKeyHistory
    let open: () -> Void

    var body: some View {
        let _ = Fluidez.hit("SongKeysButton")
        if history.total == 0 {
            Text(SongKeyHistoryCopy.never)
                .font(.bsBody(13))
                .foregroundStyle(BS.inkDim)
        } else {
            Button(action: open) {
                HStack(spacing: 6) {
                    Text(SongKeyHistoryCopy.button)
                        .font(.bsBody(13, .semibold))
                        .foregroundStyle(BS.accent)
                    Text(SongKeyHistoryCopy.times(history.total))
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                    Image(systemName: "chevron.right")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(BS.accent)
                }
                .lineLimit(1)
                .padding(.horizontal, 11)
                .frame(minHeight: 32)
                .overlay(Capsule().strokeBorder(BS.accent.opacity(0.45), lineWidth: 1))
                // 44 pt under the finger, 32 on screen: the row keeps its height.
                .padding(.vertical, 6)
                .contentShape(Rectangle())
            }
            .buttonStyle(PressStyle())
            .padding(.vertical, -4)
            .accessibilityLabel("\(SongKeyHistoryCopy.button) de \(title), \(SongKeyHistoryCopy.times(history.total))")
        }
    }
}

struct SongKeysSheet: View {
    @Environment(\.dismiss) private var dismiss
    let song: DraftSong
    let cover: String?
    let history: SongKeyHistory
    let pick: (String) -> Void

    var body: some View {
        let _ = Fluidez.hit("SongKeysSheet")
        NavigationStack {
            VStack(spacing: 0) {
                // The head stays while the keys scroll, so «Listo» is always there.
                SongKeysHead(song: song, cover: cover) { dismiss() }
                    .padding(.leading, 20)
                    .padding(.trailing, 12)
                    .padding(.top, 20)
                    .padding(.bottom, 12)
                ScrollView {
                    SongKeysContent(song: song, history: history, pick: pick)
                        .padding(.horizontal, 20)
                        .padding(.top, 8)
                        .padding(.bottom, 24)
                }
            }
            .background(BS.base.ignoresSafeArea())
            // The pushed page keeps its bar, with the way back.
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: SongPlaysRoute.self) { SongPlaysPage(slug: $0.slug) }
        }
        .haptic(.pick, trigger: song.playKey)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}

struct SongPlaysRoute: Hashable { let slug: String }

/// The song and «Listo», over everything else.
struct SongKeysHead: View {
    let song: DraftSong
    let cover: String?
    let done: () -> Void

    var body: some View {
        let _ = Fluidez.hit("SongKeysHead")
        HStack(spacing: 14) {
            CoverView(url: cover, size: 52)
            VStack(alignment: .leading, spacing: 2) {
                Text(song.title)
                    .font(.bsDisplay(26))
                    .foregroundStyle(BS.ink)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                byline
                    .font(.bsBody(14))
                    .foregroundStyle(BS.inkMuted)
                    .lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: done) {
                Text(SongKeyHistoryCopy.done)
                    .font(.bsBody(17, .semibold))
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(WordButtonStyle(tone: BS.accent))
        }
    }

    private var byline: Text {
        let author = song.author ?? ""
        guard let original = song.key, !original.isEmpty else { return Text(verbatim: author) }
        let before = author.isEmpty ? "original " : author + " · original "
        return Text(verbatim: before)
            + Text(Transpose.shown(original)).foregroundStyle(BS.key).accessibilityLabel(Transpose.spoken(original))
    }
}

/// The sheet's body, apart from it so a test can draw it.
struct SongKeysContent: View {
    @Environment(\.dynamicTypeSize) private var typeSize
    let song: DraftSong
    let history: SongKeyHistory
    let pick: (String) -> Void

    var body: some View {
        let _ = Fluidez.hit("SongKeysContent")
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 10) {
                SheetTitle(text: SongKeyHistoryCopy.title(history))
                if !history.keys.isEmpty { keys }
                if let unkeyed = SongKeyHistoryCopy.unkeyed(history) { note(unkeyed) }
            }
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 7) {
                    SheetTitle(text: SongKeyHistoryCopy.mine)
                    // «Tú» in its green, as everywhere.
                    Text(SongKeyHistoryCopy.you.uppercased()).font(.bsLabel(12)).tracking(12 * 0.22).foregroundStyle(BS.positive)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(SongKeyHistoryCopy.mine) \(SongKeyHistoryCopy.you)")
                .accessibilityAddTraits(.isHeader)
                if history.mine.plays.isEmpty {
                    Text(SongKeyHistoryCopy.notMine(history))
                        .font(.bsBody(15))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    led(history.mine)
                }
            }
            ForEach(Array(history.partners.enumerated()), id: \.offset) { _, partner in
                VStack(alignment: .leading, spacing: 10) {
                    SheetTitle(text: SongKeyHistoryCopy.partner(partner.name))
                    led(partner.led)
                }
            }
            if let apart = history.apart {
                apartLine(apart)
                    .font(.bsBody(15))
                    .foregroundStyle(BS.ink)
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(14)
                    .background(RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous).fill(BS.raised))
            }
            if let foot = SongKeyHistoryCopy.foot(history) { note(foot) }
            if let slug = history.slug {
                NavigationLink(value: SongPlaysRoute(slug: slug)) {
                    HStack(spacing: 6) {
                        Text(SongKeyHistoryCopy.plays)
                        Image(systemName: "chevron.right").font(.system(size: 12, weight: .semibold))
                    }
                    .font(.bsBody(15, .semibold))
                }
                .buttonStyle(WordButtonStyle(tone: BS.accent))
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// One panel of rows with a hairline between two; the chosen one wears a ring instead.
    private var keys: some View {
        let shape = RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
        return VStack(spacing: 0) {
            ForEach(Array(history.keys.enumerated()), id: \.element.key) { index, item in
                let ringed = isChosen(item) || (index > 0 && isChosen(history.keys[index - 1]))
                row(item)
                    .overlay(alignment: .top) {
                        if index > 0, !ringed { Rectangle().fill(BS.ink.opacity(0.10)).frame(height: 1) }
                    }
            }
        }
        .background(shape.fill(BS.raised))
        .overlay(shape.strokeBorder(BS.ink.opacity(0.08), lineWidth: 1).allowsHitTesting(false))
    }

    private func isChosen(_ item: SongKeyHistory.Key) -> Bool { Transpose.same(item.key, song.playKey) }

    private func apartLine(_ apart: SongKeyHistory.Apart) -> Text {
        let words = SongKeyHistoryCopy.apart(apart.name)
        let mine = Text(verbatim: words[0]) + inked(apart.mine)
        let theirs = Text(verbatim: words[1]) + inked(apart.theirs)
        return mine + theirs + Text(verbatim: words[2])
    }

    private func inked(_ key: String) -> Text {
        Text(Transpose.shown(key)).foregroundStyle(BS.key).accessibilityLabel(Transpose.spoken(key))
    }

    private func note(_ text: String) -> some View {
        Text(text)
            .font(.bsBody(13))
            .foregroundStyle(BS.inkDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func row(_ item: SongKeyHistory.Key) -> some View {
        let chosen = isChosen(item)
        let tag = SongKeyHistoryCopy.tag(run: item.run, original: song.key.map { Transpose.same($0, item.key) } ?? false)
        let most = history.keys.first?.count ?? 1
        let shape = RoundedRectangle(cornerRadius: BS.panelRadius, style: .continuous)
        return Button { if !chosen { pick(item.key) } } label: {
            HStack(spacing: 12) {
                Text(Transpose.shown(item.key))
                    .font(.bsLabel(20))
                    .foregroundStyle(BS.key)
                    .frame(minWidth: 38, alignment: .leading)
                // Decoration: the number beside it says the same.
                if !typeSize.isAccessibilitySize {
                    Capsule()
                        .fill(BS.ink.opacity(0.10))
                        .frame(width: 104, height: 6)
                        .overlay(alignment: .leading) {
                            Capsule().fill(BS.inkDim).frame(width: max(6, 104 * CGFloat(item.count) / CGFloat(max(1, most))), height: 6)
                        }
                }
                Text("\(item.count)")
                    .font(.bsBody(16, .semibold))
                    .monospacedDigit()
                    .foregroundStyle(BS.ink)
                    .frame(minWidth: 22, alignment: .trailing)
                if let tag {
                    Text(tag)
                        .font(.bsBody(13))
                        .foregroundStyle(BS.inkMuted)
                }
                Spacer(minLength: 0)
                Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 22))
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(chosen ? BS.onBrand : BS.ink.opacity(0.28), BS.brand)
            }
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: 52)
            .overlay(shape.strokeBorder(chosen ? BS.accent : .clear, lineWidth: 1.5))
            .contentShape(shape)
        }
        .buttonStyle(CardPressStyle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([Transpose.spoken(item.key), SongKeyHistoryCopy.times(item.count), tag].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(chosen ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint(chosen ? "" : "Pone este tono")
        .accessibilityAction { if !chosen { pick(item.key) } }
    }

    private func led(_ led: SongKeyHistory.Led) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(led.plays.enumerated()), id: \.offset) { _, play in
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    Text(play.key.map { Transpose.shown($0) } ?? "—")
                        .font(.bsLabel(16))
                        .foregroundStyle(BS.key)
                        .frame(minWidth: 38, alignment: .leading)
                    Text(SongKeyHistoryCopy.play(play))
                        .font(.bsBody(15))
                        .foregroundStyle(BS.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(play.key.map { Transpose.spoken($0) } ?? "sin tono guardado"), \(SongKeyHistoryCopy.play(play))")
            }
            if let more = SongKeyHistoryCopy.more(led.more) { note(more).padding(.leading, 50) }
        }
    }
}

/// The song's own «Últimas veces tocada», read inside the sheet: the proposal behind it may hold unsaved work, so
/// nothing here opens another page.
private struct SongPlaysPage: View {
    @Environment(AppModel.self) private var model
    let slug: String
    @State private var load: AppModel.SongLoad?

    var body: some View {
        let _ = Fluidez.hit("SongPlaysPage")
        Group {
            switch load {
            case .none:
                ProgressView().tint(BS.accent).frame(maxWidth: .infinity, maxHeight: .infinity)
            case .some(.loaded(let detail)) where !detail.history.isEmpty:
                ScrollView {
                    SongHistorySection(plays: detail.history, slug: slug)
                        .padding(16)
                }
            case .some(.loaded), .some(.missing):
                QuietState("No hay más que mostrar de esta canción.", .empty).frame(maxHeight: .infinity)
            case .some(.failed(let text)):
                QuietState(text.isEmpty ? "No se pudo abrir la canción." : text, .failed) { load = nil }.frame(maxHeight: .infinity)
            }
        }
        .background(BS.base.ignoresSafeArea())
        .environment(\.openSong, nil)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: load == nil) { if load == nil { load = await model.loadSong(slug: slug) } }
    }
}
