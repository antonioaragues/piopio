import AppKit
import PiopioKit
import SwiftUI

// Under a finished turn's answer (docs/guide/projects.md): what the turn changed, "3 files changed +12 −3 ›", which opens
// to its files, with Review beside it; and what it left running, "1 background task · npm run dev · 1m 14s ›".

/// What a turn left: its files, and its background commands still running.
@Observable
public final class TurnReceiptModel: @unchecked Sendable {
    struct Running: Sendable, Equatable {
        var id: String?
        var title: String
        var startedAt: Date?
    }

    /// The turn's head: what the reader opened is kept by it.
    let head: String
    let changes: [TurnFold.Change]
    let running: [Running]
    /// Review opens this conversation's changes (a Build session's, not a chat's).
    let reviews: Bool
    /// The project's folder: files show from there.
    let root: String?
    var expanded: Bool
    var onAction: (@MainActor (TranscriptAction) -> Void)?
    var onToggle: (@MainActor (TurnReceiptModel) -> Void)?

    init(head: String, changes: [TurnFold.Change], running: [Running], reviews: Bool, root: String?, expanded: Bool) {
        self.head = head
        self.changes = changes
        self.running = running
        self.reviews = reviews
        self.root = root
        self.expanded = expanded
    }

    static let headerHeight: CGFloat = 38
    static let fileHeight: CGFloat = 24
    static let lineHeight: CGFloat = 24

    var height: CGFloat {
        var h: CGFloat = 0
        if !changes.isEmpty { h += Self.headerHeight + (expanded ? 8 + CGFloat(changes.count) * Self.fileHeight : 0) }
        if !running.isEmpty { h += (h > 0 ? 8 : 0) + Self.lineHeight }
        return h
    }

    var added: Int { changes.reduce(0) { $0 + $1.added } }
    var removed: Int { changes.reduce(0) { $0 + $1.removed } }
}

final class TurnReceiptAttachment: NSTextAttachment, @unchecked Sendable {
    let model: TurnReceiptModel

    init(model: TurnReceiptModel) {
        self.model = model
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = TurnReceiptViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

final class TurnReceiptViewProvider: NSTextAttachmentViewProvider {
    override func loadView() {
        let model = (textAttachment as! TurnReceiptAttachment).model
        view = MainActor.assumeIsolated { ArrowHostingView(rootView: TurnReceiptView(model: model)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let model = (textAttachment as! TurnReceiptAttachment).model
        let width = textContainer?.size.width ?? proposedLineFragment.width
        return CGRect(x: 0, y: -6, width: width, height: model.height)
    }
}

private struct TurnReceiptView: View {
    let model: TurnReceiptModel

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !model.changes.isEmpty { changes }
            if !model.running.isEmpty { background }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var changes: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Button {
                    model.expanded.toggle()
                    model.onToggle?(model)
                } label: {
                    HStack(spacing: 7) {
                        Text("\(model.changes.count) \(model.changes.count == 1 ? "file" : "files") changed")
                            .font(.system(size: 13, weight: .medium)).foregroundStyle(Color(nsColor: DS.fg))
                        counts(model.added, model.removed)
                        Image(systemName: model.expanded ? "chevron.down" : "chevron.right")
                            .font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color(nsColor: DS.fg3))
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(model.expanded ? "Expanded" : "Collapsed")
                Spacer(minLength: 8)
                if model.reviews {
                    Button("Review") { model.onAction?(.reviewChanges) }
                        .buttonStyle(.plain)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(Color(nsColor: DS.fg))
                        .padding(.horizontal, 10).frame(height: 24)
                        .background(Color(nsColor: DS.win), in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 7, style: .continuous).strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
                        .help("Review every change, line by line")
                }
            }
            .padding(.horizontal, 14)
            .frame(height: TurnReceiptModel.headerHeight)
            if model.expanded {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(model.changes, id: \.path) { change in FileRow(change: change, shown: shown(change.path)) { model.onAction?(.openFile(path: change.path, line: nil)) } }
                }
                .padding(.horizontal, 8)
                .padding(.vertical, 4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(nsColor: DS.win))
                .overlay(alignment: .top) { Rectangle().fill(Color(nsColor: DS.line)).frame(height: 0.5) }
            }
        }
        .background(Color(nsColor: DS.card), in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
    }

    private var background: some View {
        let first = model.running[0]
        return Button {
            if let id = first.id { model.onAction?(.openProcess(id)) }
        } label: {
            HStack(spacing: 7) {
                RunningRing()
                Text("\(model.running.count) background \(model.running.count == 1 ? "task" : "tasks")")
                Text("·")
                Text(model.running.map(\.title).joined(separator: ", ")).lineLimit(1).truncationMode(.middle)
                    .foregroundStyle(Color(nsColor: DS.fg2))
                if let startedAt = first.startedAt {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        Text(ToolWords.elapsedShort(ctx.date.timeIntervalSince(startedAt))).monospacedDigit()
                    }
                }
                if first.id != nil {
                    Image(systemName: "chevron.right").font(.system(size: 8.5, weight: .semibold))
                }
            }
            .font(.system(size: 12))
            .foregroundStyle(Color(nsColor: DS.fg3))
            .frame(height: TurnReceiptModel.lineHeight)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(first.id == nil)
        .help(first.id == nil ? "" : "Open in the terminal")
    }

    private func shown(_ path: String) -> String {
        guard let root = model.root, path.hasPrefix(root + "/") else { return path }
        return String(path.dropFirst(root.count + 1))
    }

    private func counts(_ added: Int, _ removed: Int) -> some View {
        HStack(spacing: 4) {
            if added > 0 { Text("+\(added)").foregroundStyle(Color(nsColor: DS.green)) }
            if removed > 0 { Text("−\(removed)").foregroundStyle(Color(nsColor: DS.red)) }
        }
        .font(.system(size: 12, design: .monospaced))
    }
}

private struct FileRow: View {
    let change: TurnFold.Change
    let shown: String
    let open: () -> Void
    @State private var hovering = false

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Text(shown).font(.system(size: 12, design: .monospaced)).foregroundStyle(Color(nsColor: DS.fg2))
                    .lineLimit(1).truncationMode(.head)
                Spacer(minLength: 8)
                HStack(spacing: 4) {
                    if change.added > 0 { Text("+\(change.added)").foregroundStyle(Color(nsColor: DS.green)) }
                    if change.removed > 0 { Text("−\(change.removed)").foregroundStyle(Color(nsColor: DS.red)) }
                }
                .font(.system(size: 12, design: .monospaced))
            }
            .padding(.horizontal, 6)
            .frame(height: TurnReceiptModel.fileHeight)
            .background(hovering ? Color(nsColor: DS.chip) : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help("Open \(change.path)")
    }
}
