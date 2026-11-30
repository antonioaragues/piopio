import AppKit
import ImageIO
import PiopioKit
import SwiftUI

// The pictures make_image made (docs/spec/44 §4): the pictures themselves, not file cards. One is drawn large, at its
// own shape; two to four sit in a grid of two columns. A click opens one in the viewer; drag it out to Finder or
// another app; the context menu copies, saves, opens it elsewhere or shows it in Finder.

/// The pictures, and somewhere to send "open" (the document wires it, as it does file cards).
public final class MadeImagesModel: @unchecked Sendable {
    struct Picture: Hashable {
        let file: PresentedFile
        /// Width over height, read from the file's header (1 when it can't be read).
        let aspect: CGFloat
        var url: URL { URL(fileURLWithPath: file.path) }
    }

    let pictures: [Picture]
    var onAction: (@MainActor (TranscriptAction) -> Void)?

    /// Nil when there's nothing to draw: no files, or a file that's gone (the file cards say so instead).
    init?(files: [PresentedFile]) {
        guard !files.isEmpty, files.allSatisfy({ !$0.isMissing && FileManager.default.fileExists(atPath: $0.path) }) else { return nil }
        pictures = files.map { Picture(file: $0, aspect: Self.aspect(of: URL(fileURLWithPath: $0.path))) }
    }

    static let maxWidth: CGFloat = 560
    static let gap: CGFloat = 8
    /// A tall picture alone is kept to this height, so it doesn't fill the window.
    static let maxHeight: CGFloat = 520

    /// The drawn width: the column's, up to `maxWidth`; a single tall picture narrower, to keep its height.
    func width(for available: CGFloat) -> CGFloat {
        let w = min(Self.maxWidth, available)
        guard pictures.count == 1, let p = pictures.first else { return w }
        return min(w, Self.maxHeight * p.aspect)
    }

    func height(for available: CGFloat) -> CGFloat {
        let w = width(for: available)
        if pictures.count == 1 { return (w / max(pictures[0].aspect, 0.1)).rounded() }
        let tile = (w - Self.gap) / 2
        let rows = CGFloat((pictures.count + 1) / 2)
        return rows * (tile / max(pictures[0].aspect, 0.1)).rounded() + (rows - 1) * Self.gap
    }

    /// Width over height from the image's header, without decoding it.
    static func aspect(of url: URL) -> CGFloat {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? CGFloat, let h = props[kCGImagePropertyPixelHeight] as? CGFloat, h > 0 else { return 1 }
        return w / h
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
            if model.pictures.count == 1 {
                MadeImageTile(picture: model.pictures[0], size: geo.size, open: open)
            } else {
                let tile = (geo.size.width - MadeImagesModel.gap) / 2
                let size = CGSize(width: tile, height: (tile / max(model.pictures[0].aspect, 0.1)).rounded())
                let rows = stride(from: 0, to: model.pictures.count, by: 2).map { Array(model.pictures[$0..<min($0 + 2, model.pictures.count)]) }
                VStack(alignment: .leading, spacing: MadeImagesModel.gap) {
                    ForEach(rows.indices, id: \.self) { r in
                        HStack(spacing: MadeImagesModel.gap) {
                            ForEach(rows[r], id: \.self) { p in MadeImageTile(picture: p, size: size, open: open) }
                        }
                    }
                }
            }
        }
    }

    private func open(_ picture: MadeImagesModel.Picture) {
        MainActor.assumeIsolated { model.onAction?(.openFile(path: picture.file.path, line: nil)) }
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
