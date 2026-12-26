import AppKit
import PiopioKit
import SwiftUI

// A subagent in its parent's transcript (docs/spec/37 SB2, docs/design/subagents option A): one quiet row that stays
// live. A ring while it works, a check when it's done, red when it failed, dashed while queued; then its title and,
// in grey, what it's doing or how it ended. A click opens it beside the conversation (the page acts on it).

/// Where a subagent stands now: the app sets these from the sessions list, as it does sides.
public struct SubagentInfo: Sendable, Hashable {
    public var id: String
    public var title: String
    /// queued, working, done, failed or stopped.
    public var state: String
    /// What it's doing while it works.
    public var line: String?
    public var startedAt: Date?
    public var endedAt: Date?
    public var costUsd: Double?
    /// The Watchdog's note while it looks stuck or repeats itself ("looks stuck: nothing new for 10 minutes").
    public var alert: String?
    /// Who does it when it isn't Piopio's own subagent ("Codex", a custom one's name), and the plan it uses
    /// ("ChatGPT Plus plan"), said when it's done (docs/spec/60 HW10).
    public var agent: String?
    public var plan: String?
    /// One that changes files in a worktree of its own (docs/spec/60 HW7): how many it changed, and "merged" or
    /// "discarded" once that's settled. `changes` is false for one that only reads.
    public var changes = false
    public var files: Int?
    public var finished: String?

    /// Merge and Discard wait on its row: it isn't working, and its worktree is still there.
    var unsettled: Bool { changes && finished == nil && ["done", "failed", "stopped"].contains(state) }

    public init(id: String, title: String, state: String, line: String? = nil, startedAt: Date? = nil, endedAt: Date? = nil, costUsd: Double? = nil, alert: String? = nil, agent: String? = nil, plan: String? = nil, changes: Bool = false, files: Int? = nil, finished: String? = nil) {
        self.id = id; self.title = title; self.state = state; self.line = line
        self.startedAt = startedAt; self.endedAt = endedAt; self.costUsd = costUsd; self.alert = alert
        self.agent = agent; self.plan = plan
        self.changes = changes; self.files = files; self.finished = finished
    }

    /// "Codex · Review the export", or only the title for Piopio's own.
    static func titled(_ title: String, by agent: String?) -> String {
        agent.map { $0.isEmpty ? title : "\($0) · \(title)" } ?? title
    }

    /// The Watchdog's note shows while it works, in amber, in place of what it's doing.
    public var alerting: Bool { state == "working" && alert?.isEmpty == false }

    /// The grey line: "Reading oauth.ts", "queued · starts when one finishes", "done · 1m 52s · $0.03".
    public var status: String {
        let took = startedAt.flatMap { start in endedAt.map { Self.duration($0.timeIntervalSince(start)) } }
        let cost = costUsd.flatMap { $0 > 0 ? ($0 < 0.01 ? "<$0.01" : String(format: "$%.2f", $0)) : nil }
        let changed = changes ? files.map { $0 == 0 ? "no changes" : $0 == 1 ? "1 file" : "\($0) files" } : nil
        switch state {
        case "queued": return "queued · starts when one finishes"
        case "working" where alerting: return alert!
        case "working": return line.map { $0.isEmpty ? "working" : $0 } ?? "working"
        case "done": return ([finished ?? "done", took, changed, cost ?? plan].compactMap { $0 }).joined(separator: " · ")
        case "failed": return ([finished ?? "failed", took, changed].compactMap { $0 }).joined(separator: " · ")
        default: return ([finished ?? "stopped", changed].compactMap { $0 }).joined(separator: " · ")
        }
    }

    static func duration(_ seconds: TimeInterval) -> String {
        let s = max(1, Int(seconds.rounded()))
        return s < 60 ? "\(s)s" : "\(s / 60)m \(String(format: "%02d", s % 60))s"
    }
}

/// What the subagent links in the transcript do; the conversation's page acts on them.
public enum SubagentActionKind {
    public static let open = "subagent-open"
    public static let merge = "subagent-merge"
    public static let discard = "subagent-discard"
}

/// One row: its subagent (or only a title while the call starts it), and whether it's the one open beside.
public final class SubagentRowModel: @unchecked Sendable {
    let id: String?
    let title: String
    let state: String
    let status: String
    let open: Bool
    /// The status is the Watchdog's note: amber.
    let alert: Bool
    /// Merge and Discard show; Merge only when it changed something.
    let discards: Bool
    let merges: Bool
    /// A coordinator's thread (docs/spec/61), not a subagent.
    let thread: Bool
    var onAction: (@MainActor (TranscriptAction) -> Void)?

    init(id: String?, title: String, state: String, status: String, open: Bool, alert: Bool = false, discards: Bool = false, merges: Bool = false, thread: Bool = false) {
        self.thread = thread
        self.id = id; self.title = title; self.state = state; self.status = status; self.open = open; self.alert = alert
        self.discards = discards; self.merges = merges
    }

    static let height: CGFloat = 28
}

final class SubagentRowAttachment: NSTextAttachment, @unchecked Sendable {
    let model: SubagentRowModel

    init(model: SubagentRowModel) {
        self.model = model
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = SubagentRowViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

final class SubagentRowViewProvider: NSTextAttachmentViewProvider {
    override func loadView() {
        let model = (textAttachment as! SubagentRowAttachment).model
        view = MainActor.assumeIsolated { ArrowHostingView(rootView: SubagentRowView(model: model)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let width = textContainer?.size.width ?? proposedLineFragment.width
        return CGRect(x: 0, y: -8, width: width, height: SubagentRowModel.height)
    }
}

struct SubagentRowView: View {
    let model: SubagentRowModel
    @State private var hovering = false

    var body: some View {
        HStack(spacing: 0) {
            opens
            if model.discards {
                TextButton(title: "Discard", help: "Remove its worktree and branch, with its changes") { act(SubagentActionKind.discard) }
            }
            if model.merges {
                TextButton(title: "Merge", strong: true, help: "Bring its changes into this folder") { act(SubagentActionKind.merge) }
            }
        }
        .background((hovering || model.open) && model.id != nil ? Color(nsColor: DS.chip) : .clear, in: RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous))
        .onHover { hovering = $0 }
        .accessibilityElement(children: .contain)
    }

    private func act(_ kind: String) {
        guard let id = model.id else { return }
        MainActor.assumeIsolated { model.onAction?(.offer(kind: kind, callId: id)) }
    }

    private var opens: some View {
        Button { act(model.thread ? SideActionKind.open : SubagentActionKind.open) } label: {
            HStack(spacing: 9) {
                SubagentGlyph(state: model.state)
                Text(model.title).font(.system(size: 13.5)).foregroundStyle(Color(nsColor: DS.fg)).lineLimit(1).layoutPriority(1)
                Text(model.status).font(.system(size: 13)).foregroundStyle(Color(nsColor: model.alert ? DS.amber : DS.fg3)).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 6)
                Image(systemName: "chevron.right").font(.system(size: 10, weight: .semibold)).foregroundStyle(Color(nsColor: DS.fg3))
                    .opacity(model.id != nil && (hovering || model.open) ? 1 : 0)
            }
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .help(model.id == nil ? "Starting" : model.open ? "Open beside" : model.thread ? "Open this thread beside" : "Open it beside the conversation. Its result comes back here.")
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(model.thread ? "Thread" : "Subagent") \(model.title), \(model.status)")
        .accessibilityAddTraits(.isButton)
    }
}

/// A ring while it works, a check when done, red when failed, dashed while queued, a stop when stopped (the design's
/// status vocabulary: accent ring = running, green = done, red = failed, grey = idle).
public struct SubagentGlyph: View {
    let state: String

    public init(state: String) { self.state = state }

    public var body: some View {
        Group {
            switch state {
            case "working", "starting":
                Circle().trim(from: 0, to: 0.72)
                    .stroke(Color(nsColor: DS.accent), style: StrokeStyle(lineWidth: 1.6, lineCap: .round))
                    .background(Circle().stroke(Color(nsColor: DS.accent).opacity(0.2), lineWidth: 1.6))
                    .frame(width: 11, height: 11)
                    .turning(period: 0.9)
            case "done":
                Image(systemName: "checkmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color(nsColor: DS.green))
            case "failed":
                Image(systemName: "exclamationmark.circle.fill").font(.system(size: 13)).foregroundStyle(Color(nsColor: DS.red))
            case "needs_you":
                WaitingDot()
            case "queued":
                Image(systemName: "circle.dashed").font(.system(size: 13)).foregroundStyle(Color(nsColor: DS.fg3))
            default:
                Image(systemName: "stop.circle").font(.system(size: 13)).foregroundStyle(Color(nsColor: DS.fg3))
            }
        }
        .frame(width: 14, height: 14)
    }
}

extension ItemRenderer {
    /// A `task` call as its subagent's row (docs/spec/37, 60 HW10), whichever agent does it. One to a coding agent that
    /// ended without a conversation keeps its card, which has the reason or the answer.
    static func isPiopioTask(_ t: ToolItem) -> Bool {
        guard t.tool == "task" else { return false }
        guard TaskAgents.name(t) != nil else { return true }
        if case .task(let id?, _, _)? = t.details, !id.isEmpty { return true }
        return t.status == .running
    }

    func subagentRow(_ t: ToolItem) -> NSAttributedString {
        let title = SubagentInfo.titled(t.args["description"]?.stringValue ?? "Subagent", by: TaskAgents.name(t))
        var sessionId: String?
        var status: ToolDetails.TaskStatus?
        if case .task(let id, let s, _)? = t.details { sessionId = id; status = s }
        if let id = sessionId, let s = subagents.first(where: { $0.id == id }) {
            let model = SubagentRowModel(id: id, title: s.title.isEmpty ? title : SubagentInfo.titled(s.title, by: s.agent), state: s.state, status: s.status, open: openSubagent == id, alert: s.alerting,
                                         discards: s.unsettled, merges: s.unsettled && (s.files ?? 0) > 0)
            return attachmentParagraph(SubagentRowAttachment(model: model), spacing: 4)
        }
        // Not in the sessions list (yet, or anymore): what the call itself knows.
        let state: String = switch (t.status, status) {
        case (.error, _), (_, .error?): "failed"
        case (_, .stopped?), (.interrupted, _): "stopped"
        case (_, .queued?): "queued"
        case (_, .done?): "done"
        case (.done, .started?): "working"
        default: "starting"
        }
        let line = state == "starting" ? "starting" : SubagentInfo(id: sessionId ?? "", title: title, state: state).status
        let model = SubagentRowModel(id: sessionId, title: title, state: state, status: line, open: sessionId != nil && openSubagent == sessionId)
        return attachmentParagraph(SubagentRowAttachment(model: model), spacing: 4)
    }

    /// A `[Task]` report its row already says: how its subagent ended (SB5), or the Watchdog's note, which the row shows
    /// in amber while it lasts.
    static func endsOnly(_ title: String) -> Bool {
        title.hasPrefix("Result from ") && [" · finished", " · failed", " · was stopped", " · looks stuck", " · is repeating itself"].contains { title.hasSuffix($0) }
    }
}
