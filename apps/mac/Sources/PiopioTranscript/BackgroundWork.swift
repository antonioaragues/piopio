import AppKit
import Foundation
import PiopioKit
import SwiftUI

// Background work in the Summary column (docs/spec/43): what a conversation left running and what it ran, its
// background commands (05-build §9 TM4) and its subagents (37), as one list of rows: running first, then finished.

/// One row of the Background block.
public struct BackgroundRow: Sendable, Hashable, Identifiable {
    public enum Kind: Sendable, Hashable { case command, subagent }
    public var kind: Kind
    /// The process id ("p1-k3x") or the subagent's session id.
    public var id: String
    /// "npm run dev", or the subagent's title.
    public var title: String
    /// The grey line under the title: a command's address while it runs, what a subagent is doing, or how it ended.
    public var line: String?
    /// The glyph's state, in `SubagentGlyph`'s words: working, queued, done, failed or stopped.
    public var state: String
    /// When it started, for the time that ticks while it runs.
    public var startedAt: Date?
    public var endedAt: Date?
    /// A command's local addresses (a dev server's).
    public var urls: [String] = []
    /// The Watchdog's note is the line (amber).
    public var alerting = false

    /// When it ended, for the order and for Clear: its end, else its start.
    var finishedAt: Date { endedAt ?? startedAt ?? .distantPast }
    /// Running or waiting to: it has Stop, and its time ticks (queued has no time yet).
    public var running: Bool { state == "working" || state == "queued" }
    /// The time that ticks on the right while it works: "1m 04s".
    public func elapsed(at now: Date) -> String? {
        guard state == "working", let startedAt else { return nil }
        return BackgroundWork.duration(now.timeIntervalSince(startedAt))
    }
}

public enum BackgroundWork {
    /// The block's rows: running ones oldest first (commands, then subagents), finished ones newest first. Finished
    /// ones that ended by `clearedAt` (you cleared them) aren't listed; a subagent you ask again ends later and is back.
    public static func rows(processes: [BackgroundProcess], subagents: [SubagentInfo], clearedAt: Date? = nil) -> (running: [BackgroundRow], finished: [BackgroundRow]) {
        let all = processes.map(row) + subagents.map(row)
        let running = all.filter(\.running).sorted { a, b in
            if a.kind != b.kind { return a.kind == .command }
            return (a.startedAt ?? .distantFuture) < (b.startedAt ?? .distantFuture)
        }
        let finished = all.filter { row in !row.running && !(clearedAt.map { row.finishedAt <= $0 } ?? false) }
            .sorted { $0.finishedAt > $1.finishedAt }
        return (running, finished)
    }

    /// The head's answer: "2 running · 3 finished", "3 finished".
    public static func summary(running: Int, finished: Int) -> String {
        [running > 0 ? "\(running) running" : nil, finished > 0 ? "\(finished) finished" : nil].compactMap { $0 }.joined(separator: " · ")
    }

    /// A background command: its label; while it runs, its address; when it ends, how ("finished · 2m 10s",
    /// "failed · exit 1 · 12s").
    static func row(_ p: BackgroundProcess) -> BackgroundRow {
        let started = ISODate.parse(p.startedAt), ended = p.endedAt.flatMap(ISODate.parse)
        let took = started.flatMap { s in ended.map { duration($0.timeIntervalSince(s)) } }
        let state: String, line: String?
        switch p.status {
        case .running:
            state = "working"
            line = p.urls.first.map(address)
        case .stopped:
            state = "stopped"
            line = (["stopped", took].compactMap { $0 }).joined(separator: " · ")
        case .exited:
            let code = p.exitCode
            state = code == nil || code == 0 ? "done" : "failed"
            line = (code == nil || code == 0 ? ["finished", took] : ["failed", code.map { "exit \($0)" }, took]).compactMap { $0 }.joined(separator: " · ")
        }
        return BackgroundRow(kind: .command, id: p.id, title: label(p), line: line, state: state, startedAt: started, endedAt: ended, urls: p.urls)
    }

    /// A subagent: its title, and the line its transcript row shows (37 SB2).
    static func row(_ s: SubagentInfo) -> BackgroundRow {
        BackgroundRow(kind: .subagent, id: s.id, title: s.title, line: s.status, state: s.state == "starting" ? "working" : s.state,
                      startedAt: s.startedAt, endedAt: s.endedAt, alerting: s.alerting)
    }

    /// "npm run dev", or the agent's label for it when the command is long: the drawer's tab and the row say the same.
    public static func label(_ p: BackgroundProcess) -> String {
        p.command.count <= 28 ? p.command : (p.description ?? String(p.command.prefix(26)) + "…")
    }

    /// "http://localhost:5173/" → "localhost:5173".
    static func address(_ url: String) -> String {
        guard let u = URL(string: url), let host = u.host() else { return url }
        return u.port.map { "\(host):\($0)" } ?? host
    }

    /// "12s", "1m 04s", "1h 02m".
    public static func duration(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds))
        if s < 60 { return "\(s)s" }
        if s < 3600 { return "\(s / 60)m \(String(format: "%02d", s % 60))s" }
        return "\(s / 3600)h \(String(format: "%02d", (s % 3600) / 60))m"
    }

    /// Extracts the process id ("p1-k3x") from `bash` background tool output ("Started in the background as p1-k3x: …").
    public static func processId(from output: String?) -> String? { TurnFold.processId(from: output) }
}

/// Live transcript row for a `bash` command started with `background: true`, matching `SubagentRow` and Claude's pattern:
/// visible right in the chat while it runs and once it exits, clicking opens its tab in the terminal drawer.
public final class BackgroundProcessRowModel: @unchecked Sendable {
    let processId: String?
    let title: String
    let isCommand: Bool
    let state: String
    let statusLine: String
    let startedAt: Date?
    var onAction: (@MainActor (TranscriptAction) -> Void)?

    init(processId: String?, title: String, isCommand: Bool, state: String, statusLine: String, startedAt: Date?) {
        self.processId = processId
        self.title = title
        self.isCommand = isCommand
        self.state = state
        self.statusLine = statusLine
        self.startedAt = startedAt
    }

    static let height: CGFloat = 28
}

final class BackgroundProcessRowAttachment: NSTextAttachment, @unchecked Sendable {
    let model: BackgroundProcessRowModel

    init(model: BackgroundProcessRowModel) {
        self.model = model
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = BackgroundProcessRowViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

final class BackgroundProcessRowViewProvider: NSTextAttachmentViewProvider {
    override func loadView() {
        let model = (textAttachment as! BackgroundProcessRowAttachment).model
        view = MainActor.assumeIsolated { ArrowHostingView(rootView: BackgroundProcessRowView(model: model)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let width = textContainer?.size.width ?? proposedLineFragment.width
        return CGRect(x: 0, y: -8, width: width, height: BackgroundProcessRowModel.height)
    }
}

private struct BackgroundProcessRowView: View {
    let model: BackgroundProcessRowModel
    @State private var hovering = false

    var body: some View {
        Button {
            if let id = model.processId { model.onAction?(.openProcess(id)) }
        } label: {
            HStack(spacing: 8) {
                SubagentGlyph(state: model.state)
                Text(model.title)
                    .font(model.isCommand ? .system(size: 12, design: .monospaced) : .system(size: 13, weight: .medium))
                    .foregroundStyle(Color(nsColor: DS.fg))
                    .lineLimit(1)
                    .truncationMode(.middle)
                if model.state == "working", let startedAt = model.startedAt {
                    TimelineView(.periodic(from: .now, by: 1)) { ctx in
                        let elapsed = BackgroundWork.duration(ctx.date.timeIntervalSince(startedAt))
                        Text("\(model.statusLine) · \(elapsed)")
                            .font(.system(size: 12).monospacedDigit())
                            .foregroundStyle(Color(nsColor: DS.fg3))
                            .lineLimit(1)
                    }
                } else {
                    Text(model.statusLine)
                        .font(.system(size: 12).monospacedDigit())
                        .foregroundStyle(Color(nsColor: model.state == "failed" ? DS.red : DS.fg3))
                        .lineLimit(1)
                }
                Spacer(minLength: 4)
                if model.processId != nil {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 8.5, weight: .semibold))
                        .foregroundStyle(Color(nsColor: DS.fg3))
                }
            }
            .padding(.horizontal, 6)
            .frame(height: BackgroundProcessRowModel.height)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.processId == nil)
        .background(hovering && model.processId != nil ? Color(nsColor: DS.chip) : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
        .onHover { hovering = $0 }
        .help(model.processId == nil ? "" : "Open in the terminal")
    }
}
