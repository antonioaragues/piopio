import AppKit
import PiopioTranscript
import SwiftUI

/// Images over the window, with the conversation blurred behind (docs/design/j3-ideas): a thumbnail in the
/// transcript (one the agent read, or one you sent) opens here instead of the file sheet. Smaller than the window, so
/// you can see you're still in Piopio. ← → and the strip step through the group, Esc, ✕ or a click outside close it.
struct ImageViewer: View {
    let urls: [URL]
    let close: () -> Void
    @State private var index: Int
    @State private var shown = false
    /// The image on screen, read once for its URL (nil inside: it couldn't be read).
    @State private var loaded: (url: URL, image: NSImage?)?
    @FocusState private var focused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(urls: [URL], start: Int, close: @escaping () -> Void) {
        self.urls = urls
        self.close = close
        _index = State(initialValue: min(max(0, start), urls.count - 1))
    }

    private var url: URL { urls[index] }

    var body: some View {
        ZStack {
            // A material blurs what's behind, the transcript's text view too (SwiftUI's blur doesn't reach AppKit views).
            ZStack {
                Rectangle().fill(.ultraThinMaterial)
                Color.black.opacity(0.32)
            }
            .ignoresSafeArea()
            .contentShape(Rectangle())
            .onTapGesture(perform: close)
            VStack(spacing: 14) {
                header
                GeometryReader { geometry in
                    if loaded?.url != url {
                        Color.clear
                    } else if let image = loaded?.image {
                        // Never larger than the image itself.
                        Image(nsImage: image)
                            .resizable()
                            .interpolation(.high)
                            .scaledToFit()
                            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                            .shadow(color: .black.opacity(0.35), radius: 24, y: 10)
                            .frame(maxWidth: min(geometry.size.width, image.size.width), maxHeight: min(geometry.size.height, image.size.height))
                            .frame(width: geometry.size.width, height: geometry.size.height)
                            .accessibilityLabel(url.lastPathComponent)
                    } else {
                        Text("This image can't be shown").font(.system(size: 13)).foregroundStyle(.white.opacity(0.8))
                            .frame(width: geometry.size.width, height: geometry.size.height)
                    }
                }
                .scaleEffect(shown || reduceMotion ? 1 : 0.96)
                .opacity(shown || reduceMotion ? 1 : 0.4)
                if urls.count > 1 { strip }
            }
            .padding(.horizontal, 84)
            .padding(.vertical, 22)
            if urls.count > 1 {
                HStack {
                    arrow("chevron.left", "Previous", enabled: index > 0) { index -= 1 }
                    Spacer()
                    arrow("chevron.right", "Next", enabled: index < urls.count - 1) { index += 1 }
                }
                .padding(.horizontal, 24)
            }
        }
        .focusable()
        .focusEffectDisabled()
        .focused($focused)
        .onKeyPress(.leftArrow) { step(-1) }
        .onKeyPress(.rightArrow) { step(1) }
        .onKeyPress(.escape) { close(); return .handled }
        .task(id: url) { loaded = (url, NSImage(contentsOf: url)) }
        .onAppear {
            focused = true
            withAnimation(.smooth(duration: 0.24)) { shown = true }
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Spacer()
            Text(url.lastPathComponent).font(.system(size: 13, weight: .semibold)).lineLimit(1).truncationMode(.middle)
            if loaded?.url == url, let size = loaded?.image?.representations.first.map({ "\($0.pixelsWide) × \($0.pixelsHigh)" }) {
                Text(size).font(.system(size: 12)).monospacedDigit().opacity(0.75)
            }
            if urls.count > 1 { Text("\(index + 1) of \(urls.count)").font(.system(size: 12)).monospacedDigit().opacity(0.75) }
            Spacer()
        }
        .foregroundStyle(.white)
        .overlay(alignment: .trailing) {
            HStack(spacing: 4) {
                headerButton("folder", "Reveal in Finder") { NSWorkspace.shared.activateFileViewerSelecting([url]) }
                headerButton("arrow.down.circle", "Save a copy…") { FileSaving.saveCopy(of: url) }
                headerButton("arrow.up.forward.app", "Open in its default app") { NSWorkspace.shared.open(url) }
                headerButton("xmark", "Close", action: close)
            }
            .padding(.trailing, -60)
        }
        .frame(height: 30)
    }

    /// The group's images, the one shown in white.
    private var strip: some View {
        HStack(spacing: 8) {
            ForEach(Array(urls.enumerated()), id: \.offset) { i, u in
                Button { index = i } label: {
                    StripThumbnail(url: u)
                        .frame(width: 64, height: 42)
                        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(.white.opacity(i == index ? 1 : 0.3), lineWidth: i == index ? 2 : 0.5))
                        .opacity(i == index ? 1 : 0.6)
                }
                .buttonStyle(.plain)
                .help(u.lastPathComponent)
                .accessibilityLabel(u.lastPathComponent)
                .accessibilityAddTraits(i == index ? .isSelected : [])
            }
        }
        .frame(height: 46)
    }

    private func step(_ by: Int) -> KeyPress.Result {
        let next = index + by
        guard urls.indices.contains(next) else { return .ignored }
        index = next
        return .handled
    }

    private func arrow(_ symbol: String, _ label: String, enabled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                .frame(width: 36, height: 36)
                .background(.white.opacity(0.16), in: Circle())
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .opacity(enabled ? 1 : 0.35)
        .disabled(!enabled)
        .help(label)
        .accessibilityLabel(label)
    }

    private func headerButton(_ symbol: String, _ label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 12, weight: .medium)).foregroundStyle(.white)
                .frame(width: 28, height: 28)
                .background(.white.opacity(0.14), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(label)
        .accessibilityLabel(label)
    }
}

/// A strip image, read once and small.
private struct StripThumbnail: View {
    let url: URL
    @State private var image: NSImage?

    var body: some View {
        ZStack {
            Color.white.opacity(0.1)
            if let image { Image(nsImage: image).resizable().scaledToFill() }
        }
        .task(id: url) { image = NSImage(contentsOf: url) }
    }
}
