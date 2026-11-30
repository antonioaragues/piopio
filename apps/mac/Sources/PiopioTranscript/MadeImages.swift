import AppKit
import ImageIO
import PiopioKit
import SwiftUI

// make_image in the transcript (docs/spec/44 §4, design A chosen 2026-12-01):
// - While it works, a placeholder at the picture's shape (the call's aspect), with a shimmer and the time, so nothing
//   jumps when the picture arrives.
// - Done, the pictures themselves: one large at its own shape, two to four in a grid of two columns. Under them, the
//   model and the price on the left, and Show in Finder, Copy and Save a copy on the right. A click opens a picture in
//   the viewer; drag one out to Finder or another app; its context menu has the rest.

/// The pictures (or the placeholder for them), and somewhere to send "open" (the document wires it, as it does file cards).
public final class MadeImagesModel: @unchecked Sendable {
    struct Picture: Hashable {
        let file: PresentedFile
        /// Width over height, read from the file's header (1 when it can't be read).
        let aspect: CGFloat
        var url: URL { URL(fileURLWithPath: file.path) }
    }

    enum Content {
        /// Still working: the shape asked for, how many, and since when.
        case making(aspect: CGFloat, count: Int, since: Date?)
        case done([Picture], image: ToolDetails.Image?)
    }

    let content: Content
    var onAction: (@MainActor (TranscriptAction) -> Void)?

    /// Nil when there's nothing to draw: no files, or a file that's gone (the file cards say so instead).
    init?(files: [PresentedFile], image: ToolDetails.Image?) {
        guard !files.isEmpty, files.allSatisfy({ !$0.isMissing && FileManager.default.fileExists(atPath: $0.path) }) else { return nil }
        content = .done(files.map { Picture(file: $0, aspect: Self.aspect(of: URL(fileURLWithPath: $0.path))) }, image: image)
    }

    /// The placeholder while make_image runs: `aspect` as the call gave it ("16:9"; square when absent).
    init(making aspect: String?, count: Int, since: Date?) {
        content = .making(aspect: Self.ratio(aspect), count: max(1, count), since: since)
    }

    static let maxWidth: CGFloat = 560
    static let gap: CGFloat = 8
    /// A tall picture alone is kept to this height, so it doesn't fill the window.
    static let maxHeight: CGFloat = 520
    /// The row under the pictures: the model and price, and the buttons.
    static let footer: CGFloat = 30

    var pictures: [Picture] { if case .done(let p, _) = content { p } else { [] } }

    /// The shape of the area the pictures fill (the first picture's, or the one asked for).
    private var shape: CGFloat {
        switch content {
        case .making(let aspect, _, _): aspect
        case .done(let pictures, _): pictures.first?.aspect ?? 1
        }
    }

    private var grid: Bool { if case .done(let p, _) = content { p.count > 1 } else { false } }

    /// The drawn width: the column's, up to `maxWidth`; a single tall picture narrower, to keep its height.
    func width(for available: CGFloat) -> CGFloat {
        let w = min(Self.maxWidth, available)
        return grid ? w : min(w, Self.maxHeight * shape)
    }

    /// The pictures' (or the placeholder's) height, without the footer.
    func picturesHeight(for available: CGFloat) -> CGFloat {
        let w = width(for: available)
        guard grid else { return (w / max(shape, 0.1)).rounded() }
        let tile = (w - Self.gap) / 2
        let rows = CGFloat((pictures.count + 1) / 2)
        return rows * (tile / max(shape, 0.1)).rounded() + (rows - 1) * Self.gap
    }

    func height(for available: CGFloat) -> CGFloat {
        picturesHeight(for: available) + (pictures.isEmpty ? 0 : Self.footer)
    }

    /// "16:9" → 16/9; anything else is square.
    static func ratio(_ aspect: String?) -> CGFloat {
        let parts = (aspect ?? "").split(separator: ":").compactMap { Double($0) }
        guard parts.count == 2, parts[1] > 0 else { return 1 }
        return CGFloat(parts[0] / parts[1])
    }

    /// Width over height from the image's header, without decoding it.
    static func aspect(of url: URL) -> CGFloat {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? CGFloat, let h = props[kCGImagePropertyPixelHeight] as? CGFloat, h > 0 else { return 1 }
        return w / h
    }

    /// "Nano Banana 2 · $0.07"; a price it wasn't told isn't $0.
    static func line(_ image: ToolDetails.Image?) -> String? {
        guard let image else { return nil }
        guard let usd = image.costUsd else { return "\(image.model) · price not reported" }
        return "\(image.model) · \(usd < 0.01 ? "under $0.01" : String(format: "$%.2f", usd))"
    }
}

final class MadeImagesAttachment: NSTextAttachment, @unchecked Sendable {
    let model: MadeImagesModel

    init(model: MadeImagesModel) {
        self.model = model
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = MadeImagesViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

final class MadeImagesViewProvider: NSTextAttachmentViewProvider {
    override func loadView() {
        let model = (textAttachment as! MadeImagesAttachment).model
        view = MainActor.assumeIsolated { ArrowHostingView(rootView: MadeImagesView(model: model)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let model = (textAttachment as! MadeImagesAttachment).model
        let available = textContainer?.size.width ?? proposedLineFragment.width
        return CGRect(x: 0, y: 0, width: model.width(for: available), height: model.height(for: available))
    }
}

struct MadeImagesView: View {
    let model: MadeImagesModel

    var body: some View {
        GeometryReader { geo in
            switch model.content {
            case .making(_, let count, let since):
                MakingImagePlaceholder(count: count, since: since)
                    .frame(width: geo.size.width, height: geo.size.height)
            case .done(let pictures, let image):
                VStack(alignment: .leading, spacing: 0) {
                    picturesView(pictures, width: geo.size.width)
                    footer(pictures, image: image)
                }
            }
        }
    }

    @ViewBuilder private func picturesView(_ pictures: [MadeImagesModel.Picture], width: CGFloat) -> some View {
        if pictures.count == 1 {
            MadeImageTile(picture: pictures[0], size: CGSize(width: width, height: (width / max(pictures[0].aspect, 0.1)).rounded()), open: open)
        } else {
            let tile = (width - MadeImagesModel.gap) / 2
            let size = CGSize(width: tile, height: (tile / max(pictures[0].aspect, 0.1)).rounded())
            let rows = stride(from: 0, to: pictures.count, by: 2).map { Array(pictures[$0..<min($0 + 2, pictures.count)]) }
            VStack(alignment: .leading, spacing: MadeImagesModel.gap) {
                ForEach(rows.indices, id: \.self) { r in
                    HStack(spacing: MadeImagesModel.gap) {
                        ForEach(rows[r], id: \.self) { p in MadeImageTile(picture: p, size: size, open: open) }
                    }
                }
            }
        }
    }

    /// The model and price, then Show in Finder, Copy and Save a copy, for all the pictures at once.
    private func footer(_ pictures: [MadeImagesModel.Picture], image: ToolDetails.Image?) -> some View {
        let urls = pictures.map(\.url)
        let many = pictures.count > 1
        return HStack(spacing: 2) {
            if let line = MadeImagesModel.line(image) {
                Text(line).font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg3)).lineLimit(1)
            }
            Spacer(minLength: 8)
            FooterButton(symbol: "folder", help: "Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting(urls) }
            FooterButton(symbol: "doc.on.doc", help: many ? "Copy the images" : "Copy the image") {
                let images = urls.compactMap { NSImage(contentsOf: $0) }
                guard !images.isEmpty else { return }
                NSPasteboard.general.clearContents()
                NSPasteboard.general.writeObjects(images)
            }
            FooterButton(symbol: "arrow.down.circle", help: many ? "Save copies…" : "Save a copy…") { MadeImagesSaving.save(urls) }
        }
        .frame(height: MadeImagesModel.footer)
    }

    private func open(_ picture: MadeImagesModel.Picture) {
        MainActor.assumeIsolated { model.onAction?(.openFile(path: picture.file.path, line: nil)) }
    }
}

private struct FooterButton: View {
    let symbol: String
    let help: String
    let action: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 13, weight: .regular))
                .foregroundStyle(Color(nsColor: hovering ? DS.fg : DS.fg2))
                .frame(width: 26, height: 24)
                .background(Color(nsColor: hovering ? DS.chip : .clear), in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(help)
        .accessibilityLabel(help.replacingOccurrences(of: "…", with: ""))
    }
}

/// While make_image runs: the picture's space, a soft shimmer, and how long it has taken.
struct MakingImagePlaceholder: View {
    let count: Int
    let since: Date?
    @State private var phase: CGFloat = -1
    private static let shape = RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous)

    var body: some View {
        ZStack {
            Self.shape.fill(Color(nsColor: DS.chip))
            GeometryReader { geo in
                LinearGradient(colors: [.clear, Color(nsColor: DS.fg3).opacity(0.10), .clear], startPoint: .leading, endPoint: .trailing)
                    .frame(width: geo.size.width * 0.6)
                    .offset(x: phase * geo.size.width)
            }
            .clipShape(Self.shape)
            VStack(spacing: 6) {
                Image(systemName: "photo").font(.system(size: 18)).foregroundStyle(Color(nsColor: DS.fg3))
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text("\(count > 1 ? "Making \(count) images" : "Making an image")\(since.map { " · \(Self.elapsed(from: $0, to: context.date))" } ?? "")")
                        .font(.system(size: 12.5).monospacedDigit()).foregroundStyle(Color(nsColor: DS.fg2))
                }
            }
        }
        .overlay(Self.shape.strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
        .accessibilityElement(children: .combine)
        .onAppear { withAnimation(.linear(duration: 1.6).repeatForever(autoreverses: false)) { phase = 1.2 } }
    }

    /// "0:08", "1:12".
    nonisolated static func elapsed(from start: Date, to now: Date) -> String {
        let s = max(0, Int(now.timeIntervalSince(start)))
        return "\(s / 60):\(String(format: "%02d", s % 60))"
    }
}

/// One picture: drawn at the tile's size; a click opens it.
struct MadeImageTile: View {
    let picture: MadeImagesModel.Picture
    let size: CGSize
    let open: (MadeImagesModel.Picture) -> Void
    @State private var image: NSImage?
    @State private var hovering = false
    private static let shape = RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous)

    var body: some View {
        Button { open(picture) } label: {
            ZStack {
                Self.shape.fill(Color(nsColor: DS.chip))
                if let image {
                    Image(nsImage: image).resizable().aspectRatio(contentMode: .fill).frame(width: size.width, height: size.height)
                } else {
                    Image(systemName: "photo").font(.system(size: 18)).foregroundStyle(Color(nsColor: DS.fg3))
                }
            }
            .frame(width: size.width, height: size.height)
            .clipShape(Self.shape)
            .overlay(Self.shape.strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
            .brightness(hovering ? -0.03 : 0)
            .contentShape(Self.shape)
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help("Open \(picture.file.name)")
        .accessibilityLabel("Image \(picture.file.name)\(picture.file.description.map { ": \($0)" } ?? "")")
        .onDrag { NSItemProvider(contentsOf: picture.url) ?? NSItemProvider() }
        .contextMenu {
            Button("Open") { open(picture) }
            Button("Open in Default App") { NSWorkspace.shared.open(picture.url) }
            Button("Copy Image") {
                guard let full = NSImage(contentsOf: picture.url) else { return }
                NSPasteboard.general.clearContents()
                NSPasteboard.general.writeObjects([full])
            }
            Button("Save a Copy…") { FileSaving.saveCopy(of: picture.url) }
            Button("Show in Finder") { NSWorkspace.shared.activateFileViewerSelecting([picture.url]) }
        }
        // Read at twice the drawn size, for Retina screens.
        .task(id: picture.url) { image = await StepThumbnail.load(picture.url, maxPixel: Int(max(size.width, size.height) * 2)) }
    }
}

/// Save a copy of one picture (a save panel), or of several into a folder you pick.
enum MadeImagesSaving {
    @MainActor static func save(_ urls: [URL]) {
        if urls.count == 1, let url = urls.first { return FileSaving.saveCopy(of: url) }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.prompt = "Save Here"
        panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        for url in urls {
            var target = folder.appendingPathComponent(url.lastPathComponent)
            var n = 2
            while FileManager.default.fileExists(atPath: target.path) {
                target = folder.appendingPathComponent("\(url.deletingPathExtension().lastPathComponent) \(n).\(url.pathExtension)")
                n += 1
            }
            do { try FileManager.default.copyItem(at: url, to: target) } catch { NSAlert(error: error).runModal(); return }
        }
    }
}
