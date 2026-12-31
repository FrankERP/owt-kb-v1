import SwiftUI
import UIKit

/// Photos and album covers, kept: a decoded copy in memory for this run and the bytes on disk
/// for the next, so a face is there the moment its card is — and with no signal. `AsyncImage`
/// keeps nothing and fetched every picture again on every launch.
///
/// Sanity's CDN names an asset by its content hash and its size: the same URL is the same
/// picture for ever, so a kept copy is never stale and is read before the network
/// (`returnCacheDataElseLoad`); a changed photo arrives under a new URL. Any other host — a
/// member with no uploaded photo shows their Google picture, which can change under one URL —
/// keeps the protocol's own expiry.
final class ImageStore: @unchecked Sendable {
    static let shared = ImageStore()

    private let memory = NSCache<NSURL, UIImage>()
    private let session: URLSession

    private init() {
        let config = URLSessionConfiguration.default
        config.urlCache = URLCache(memoryCapacity: 8 << 20, diskCapacity: 256 << 20)
        session = URLSession(configuration: config)
        memory.countLimit = 400
    }

    /// The decoded picture, when this run already drew it.
    func cached(_ url: URL) -> UIImage? {
        memory.object(forKey: url as NSURL)
    }

    func image(for url: URL) async -> UIImage? {
        if let hit = cached(url) { return hit }
        var request = URLRequest(url: url)
        if url.host == "cdn.sanity.io" { request.cachePolicy = .returnCacheDataElseLoad }
        guard let (data, response) = try? await session.data(for: request),
              (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? true,
              let decoded = UIImage(data: data) else { return nil }
        // Decode off the main thread, so a list of covers scrolls without a hitch.
        let ready = await decoded.byPreparingForDisplay() ?? decoded
        memory.setObject(ready, forKey: url as NSURL)
        return ready
    }

    /// Signing out leaves nobody's face on the phone.
    func clear() {
        memory.removeAllObjects()
        session.configuration.urlCache?.removeAllCachedResponses()
    }
}

/// A remote picture over its placeholder: drawn at once when kept, faded in when fetched.
struct RemoteImage<Placeholder: View>: View {
    private let url: URL?
    private let placeholder: Placeholder
    @State private var image: UIImage?
    /// The address `image` came from.
    @State private var shown: URL?
    /// The picture was kept and hides all that is under it: then the initials or the note behind it are not even built. In
    /// a list of songs or faces that is half of each row's work, done while the finger is moving.
    @State private var covers: Bool

    init(_ address: String?, @ViewBuilder placeholder: () -> Placeholder) {
        let url = address.flatMap(URL.init(string:))
        self.url = url
        self.placeholder = placeholder()
        let kept = url.flatMap(ImageStore.shared.cached)
        _image = State(initialValue: kept)
        _shown = State(initialValue: kept == nil ? nil : url)
        _covers = State(initialValue: kept?.isOpaque ?? false)
    }

    var body: some View {
        let _ = Fluidez.hit("RemoteImage")
        ZStack {
            if !covers || image == nil { placeholder }
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .transition(.opacity)
            }
        }
        .task(id: url) {
            // This runs each time a page comes back: the picture already there stays, and is not written again, which would
            // draw every face of the page again.
            if image != nil, shown == url { return }
            // A reused cell drops the last person's picture before it fetches this one's.
            covers = false
            image = url.flatMap(ImageStore.shared.cached)
            shown = url
            guard let url, image == nil else { return }
            let loaded = await ImageStore.shared.image(for: url)
            if Task.isCancelled { return }
            withAnimation(Motion.fade) { image = loaded }
        }
    }
}

extension UIImage {
    /// Nothing under it can be seen through it.
    var isOpaque: Bool {
        switch cgImage?.alphaInfo {
        case .some(.none), .noneSkipFirst, .noneSkipLast: true
        default: false
        }
    }
}
