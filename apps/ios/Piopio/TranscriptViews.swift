import PiopioKit
import PiopioPhoneKit
import SwiftUI

/// One item of a transcript. Kinds the phone doesn't draw in full are a grey line, never a gap.
struct ItemView: View {
    let item: TimelineItem
    let root: String?
    /// Where each turn's checklist and time show; nil draws an item on its own (its own list and time).
    var layout: ToolWords.StepsLayout?
    /// Each turn's work folded into its first line (`TurnFold`).
    var fold: TurnFold?
    var processes: [BackgroundProcess] = []
    let open: (StepsItem) -> Void

    var body: some View {
        switch item {
        case .user(let u):
            VStack(alignment: .trailing, spacing: 6) {
                ForEach(u.attachments ?? [], id: \.self) { Label($0.name, systemImage: $0.kind == .image ? "photo" : "doc").font(.footnote).foregroundStyle(Color.fg2) }
                // Comments on a visual or a page (docs/spec/71 QU2) read as what was written on each pin.
                Text(verbatim: CommentMessage.summary(u.text) ?? u.text).textSelection(.enabled).padding(.horizontal, 14).padding(.vertical, 10).background(Color.bubble, in: .rect(cornerRadius: 18))
            }
            .padding(.leading, 48).frame(maxWidth: .infinity, alignment: .trailing)
            .accessibilityElement(children: .combine).accessibilityLabel("You: \(CommentMessage.summary(u.text) ?? u.text)")
        case .assistant(let a):
            VStack(alignment: .leading, spacing: 12) {
                AnswerView(answer: a)
                if let head = fold?.answers[a.id], let parts = fold?.parts[head] { TurnReceiptView(parts: parts, processes: processes, root: root) }
            }
        case .steps(let s):
            if let layout {
                StepsLine(steps: s, root: root, plan: layout.plans[s.id]?.todos ?? [], parts: fold?.parts[s.id], live: fold?.live == s.id) { open(s) }
            } else {
                StepsLine(steps: s, root: root) { open(s) }
            }
        case .tool(let t):
            if let parts = fold?.parts[t.id] {
                // A turn whose only work is a command it left running: that command is its line.
                let head = StepsItem(id: t.id, at: t.at, tools: [])
                StepsLine(steps: head, root: root, plan: [], parts: parts, live: fold?.live == t.id) { open(head) }
            } else {
                let s = StepsItem(id: t.id, at: t.at, tools: [t])
                StepsLine(steps: s, root: root) { open(s) }
            }
        case .system(let s): note(s.text, s.level == .error ? .removed : .fg2)
        case .compaction: note("Earlier messages were summed up")
        case .checkpoint: EmptyView()
        case .approval(let a): note(a.title)
        case .result(let r): note([r.card.title, r.card.detail].compactMap { $0 }.joined(separator: " · "))
        case .agentMsg(let m): note("\(m.fromAgent.name) to \(m.toAgent.name): \(m.text)")
        }
    }

    private func note(_ text: String, _ color: Color = .fg2) -> some View {
        Text(verbatim: text).font(.subheadline).foregroundStyle(color).frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Unified 1-line turn header (collapsed by default): focus / "Worked for 4m 38s ›" opens the full trace sheet,
/// and the inline "2/5" steps pill toggles the checklist card in place.
struct StepsLine: View {
    let steps: StepsItem
    let root: String?
    /// The turn's plan when this line carries its pill (nil: the line's own list).
    var plan: [Todo]?
    /// What the turn folded into this line (nil: the line alone).
    var parts: [TurnFold.Part]?
    /// The turn isn't over: the line works on between its steps.
    var live = false
    let open: () -> Void
    @State private var stepsOpen = false

    var body: some View {
        let turn = ToolWords.turnLine(steps, parts: parts, plan: plan, live: live, root: root)
        let list = turn.todos
        let done = list.filter { $0.status == .done }.count
        let running = turn.working
        let now = turn.focus
        let worked = turn.worked
        let all = turn.all

        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 8) {
                Button(action: open) {
                    HStack(alignment: .firstTextBaseline, spacing: 7) {
                        // What failed shows on the folded line: after "Worked for", or after a summary that doesn't say it.
                        let failure = turn.failure.flatMap { worked != nil || $0.background ? $0.words : nil }
                        if running { RunningRing() } else if failure != nil { Circle().fill(Color.removed).frame(width: 7, height: 7).accessibilityHidden(true) }
                        (now.map { Text(verbatim: $0) } ?? worked.map { Text(verbatim: $0) } ?? line(all))
                            .lineLimit(1)
                        if !running, let failure { Text(verbatim: "· \(failure)").foregroundStyle(Color.removed).lineLimit(1).accessibilityLabel("Failed: \(failure)") }
                        Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).accessibilityHidden(true)
                    }
                    .font(.subheadline)
                    .foregroundStyle(running ? Color.fg : Color.fg2)
                    .frame(minHeight: 28)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows thought and tool trace")

                if !list.isEmpty {
                    Button { withAnimation(.easeOut(duration: 0.15)) { stepsOpen.toggle() } } label: {
                        HStack(spacing: 5) {
                            Image(systemName: done >= list.count ? "checkmark.circle" : "circle.dashed")
                                .font(.caption)
                            Text("\(done)/\(list.count)")
                                .font(.footnote.weight(.medium).monospacedDigit())
                        }
                        .foregroundStyle(stepsOpen ? Color.fg : Color.fg2)
                        .padding(.horizontal, 9).padding(.vertical, 4)
                        .background(stepsOpen ? Color.chip : .clear, in: Capsule())
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(done) of \(list.count) steps")
                    .accessibilityValue(stepsOpen ? "Expanded" : "Collapsed")
                }
                Spacer(minLength: 0)
            }

            if stepsOpen, !list.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(list.enumerated()), id: \.offset) { _, todo in
                        HStack(alignment: .firstTextBaseline, spacing: 9) {
                            stepMarker(todo.status, running: running)
                            Text(verbatim: todo.text)
                                .font(.subheadline.weight((todo.status == .inProgress || todo.status == .waiting) ? .medium : .regular))
                                .foregroundStyle(todo.status == .done ? Color.fg2 : Color.fg)
                                .fixedSize(horizontal: false, vertical: true)
                            Spacer(minLength: 0)
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.card, in: .rect(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.line, lineWidth: 0.5) }
            }
        }
    }

    @ViewBuilder private func stepMarker(_ status: Todo.Status, running: Bool) -> some View {
        switch status {
        case .done:
            Image(systemName: "checkmark.circle").font(.footnote).foregroundStyle(Color.fg2)
        case .inProgress:
            if running { RunningRing() } else { Image(systemName: "circle.inset.filled").font(.footnote).foregroundStyle(Color.fg) }
        case .waiting:
            Image(systemName: "pause.circle").font(.footnote).foregroundStyle(Color.fg2)
        case .pending:
            Image(systemName: "circle").font(.footnote).foregroundStyle(Color.fg2.opacity(0.6))
        }
    }

    private func line(_ all: StepsItem) -> Text {
        ToolWords.activityParts(all, root: root).enumerated().reduce(Text(verbatim: "")) { text, p in
            let part = p.element
            var words = Text(verbatim: (p.offset > 0 ? ", " : "") + [part.text, part.chip].compactMap { $0 }.joined(separator: " "))
            if part.warning { words = words.foregroundStyle(Color.removed) }
            guard let added = part.added else { return Text("\(text)\(words)") }
            return Text("\(text)\(words)\(Text(verbatim: " +\(added)").foregroundStyle(Color.added))")
        }
    }
}

struct AnswerView: View {
    let answer: AssistantItem

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            let text = answer.text
            if !text.isEmpty { MarkdownView(text: text) }
            else if answer.status == .streaming { RunningRing().accessibilityLabel("Answering") }
            if answer.status == .aborted { Text("Stopped").font(.footnote).foregroundStyle(Color.fg2) }
            if let error = answer.error { Label(error, systemImage: "exclamationmark.triangle").font(.subheadline).foregroundStyle(Color.removed) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct MarkdownView: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(MarkdownStream(text: text).blocks.enumerated()), id: \.offset) { BlockView(block: $0.element) }
        }
        .textSelection(.enabled)
    }
}

private struct BlockView: View {
    let block: MarkdownBlock

    var body: some View {
        switch block {
        case .heading(let level, let text): Text(inline(text)).font(level <= 1 ? .title3.bold() : .headline).padding(.top, 4).accessibilityAddTraits(.isHeader)
        case .paragraph(let text): Text(inline(text)).lineSpacing(4)
        case .list(let items):
            VStack(alignment: .leading, spacing: 7) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        if let done = item.task { Image(systemName: done ? "checkmark.circle.fill" : "circle").font(.footnote).foregroundStyle(Color.fg2).accessibilityLabel(done ? "Done" : "To do") }
                        else { Text(verbatim: item.ordered ? "\(item.number ?? 1)." : "•").foregroundStyle(Color.fg2).monospacedDigit() }
                        Text(inline(item.text)).lineSpacing(3)
                    }
                    .padding(.leading, CGFloat(min(item.indent, 8)) * 7)
                }
            }
        case .quote(let text):
            Text(inline(text)).foregroundStyle(Color.fg2).padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Color.line).frame(width: 2) }
        case .code(_, let code, _):
            ScrollView(.horizontal) { Text(verbatim: code).font(.footnote.monospaced()).padding(12) }
                .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
                .frame(maxWidth: .infinity, alignment: .leading).background(Color.code, in: .rect(cornerRadius: 10))
        case .table(let header, let alignments, let rows):
            ScrollView(.horizontal) {
                Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 8) {
                    GridRow { cells(header, alignments).fontWeight(.semibold) }
                    ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                        Divider()
                        GridRow { cells(row, alignments) }
                    }
                }
                .font(.subheadline)
            }
            .scrollBounceBehavior(.basedOnSize, axes: .horizontal)
        case .rule: Divider()
        }
    }

    private func cells(_ row: [String], _ alignments: [TableAlignment]) -> some View {
        ForEach(Array(row.enumerated()), id: \.offset) { i, cell in
            let side = i < alignments.count ? alignments[i] : .leading
            Text(inline(cell)).gridColumnAlignment(side == .trailing ? .trailing : side == .center ? .center : .leading)
        }
    }

    private func inline(_ text: String) -> AttributedString {
        var out = (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
        for run in out.runs {
            if run.inlinePresentationIntent?.contains(.code) == true { out[run.range].backgroundColor = .chip }
            if run.link != nil { out[run.range].foregroundColor = .blue }
        }
        return out
    }
}

/// Each step of a turn: what it did, and its command, diff or output.
struct StepsSheet: View {
    let steps: StepsItem
    /// What the turn folded into this line, read in order (nil: the line alone).
    var parts: [TurnFold.Part]?
    let root: String?

    /// How a command left running in the background went, as the Mac says it: "finished · 15s", "failed · exit 3",
    /// "left running" (an agent's turn ended with it going); nothing for an ordinary command.
    static func commandState(_ t: ToolItem) -> String {
        if let ended = TurnFold.ended(t) { return ended.words }
        if TurnFold.leftRunning(t) { return "left running" }
        return TurnFold.isBackgroundCommand(t) ? "in the background" : ""
    }
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    ForEach(Array(ToolWords.turnTrace(parts ?? [.steps(steps)]).enumerated()), id: \.offset) { _, item in
                        switch item {
                        case .thought(let s):
                            entry(s.thinkingLive != nil ? "Thinking…" : ToolWords.thought(s.thinkingMs), "") { Text(verbatim: s.thinking ?? "").font(.subheadline).foregroundStyle(Color.fg2) }
                        case .text(_, let text):
                            entry("Wrote to you", "") { Text(verbatim: text).font(.subheadline).foregroundStyle(Color.fg) }
                        case .divider(let label):
                            HStack(spacing: 8) {
                                Text(verbatim: label).font(.caption.weight(.medium)).foregroundStyle(Color.fg2)
                                Rectangle().fill(Color.line).frame(height: 0.5)
                            }
                            .padding(.top, 4)
                        case .tool(let t):
                            let (title, detail) = ToolWords.toolTitle(t)
                            entry(title, t.tool == "bash" ? Self.commandState(t) : ToolWords.relative(detail, root: root)) { StepDetail(tool: t) }
                        }
                    }
                }
                .padding(18).frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Color.page).foregroundStyle(Color.fg)
            .navigationTitle("Steps").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func entry(_ title: String, _ detail: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(Text(verbatim: title).fontWeight(.semibold)) \(Text(verbatim: detail).foregroundStyle(Color.fg2))").font(.subheadline)
            content()
        }
    }
}

private struct StepDetail: View {
    let tool: ToolItem

    var body: some View {
        if tool.tool == "bash", let command = tool.args["command"]?.stringValue { block(command) }
        if case .diff(_, let patch)? = tool.details {
            ScrollView(.horizontal) {
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(Array(DiffLine.parse(patch).lines.enumerated()), id: \.offset) { _, l in
                        Text(verbatim: (l.kind == .added ? "+ " : l.kind == .removed ? "− " : "  ") + l.text)
                            .foregroundStyle(l.kind == .added ? Color.added : l.kind == .removed ? .removed : .fg2)
                    }
                }
                .font(.footnote.monospaced()).padding(12)
            }
            .frame(maxWidth: .infinity, alignment: .leading).background(Color.code, in: .rect(cornerRadius: 10))
        } else if let output = tool.output, !output.isEmpty { block(String(output.suffix(6000))) }
    }

    private func block(_ text: String) -> some View {
        Text(verbatim: text).font(.footnote.monospaced()).textSelection(.enabled).padding(12)
            .frame(maxWidth: .infinity, alignment: .leading).background(Color.code, in: .rect(cornerRadius: 10))
    }
}

/// Under a finished turn's answer: the files it changed (opens to them) and the commands it left running.
struct TurnReceiptView: View {
    let parts: [TurnFold.Part]
    let processes: [BackgroundProcess]
    let root: String?
    @State private var open = false

    var body: some View {
        let changes = TurnFold.changes(parts, root: root)
        let running = TurnFold.backgroundCommands(parts).compactMap { t -> (String, Date?)? in
            guard let id = TurnFold.processId(t), let p = processes.first(where: { $0.id == id }), p.status == .running else { return nil }
            let desc = t.args["description"]?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return (desc.isEmpty ? p.command : desc, ISODate.parse(p.startedAt))
        }
        VStack(alignment: .leading, spacing: 8) {
            if !changes.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                        HStack(spacing: 6) {
                            Text("\(changes.count) \(changes.count == 1 ? "file" : "files") changed").font(.subheadline.weight(.medium))
                            counts(changes.reduce(0) { $0 + $1.added }, changes.reduce(0) { $0 + $1.removed })
                            Image(systemName: open ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).foregroundStyle(Color.fg2)
                            Spacer(minLength: 0)
                        }
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(open ? "Expanded" : "Collapsed")
                    if open {
                        ForEach(changes, id: \.path) { c in
                            HStack(spacing: 6) {
                                Text(verbatim: ToolWords.relative(c.path, root: root)).font(.caption.monospaced()).foregroundStyle(Color.fg2).lineLimit(1).truncationMode(.head)
                                Spacer(minLength: 6)
                                counts(c.added, c.removed)
                            }
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(Color.card, in: .rect(cornerRadius: 12))
                .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.line, lineWidth: 0.5) }
            }
            if let first = running.first {
                HStack(spacing: 6) {
                    RunningRing()
                    Text("\(running.count) background \(running.count == 1 ? "task" : "tasks") · \(running.map(\.0).joined(separator: ", "))").lineLimit(1)
                    if let started = first.1 {
                        TimelineView(.periodic(from: .now, by: 1)) { ctx in Text(ToolWords.elapsedShort(ctx.date.timeIntervalSince(started))).monospacedDigit() }
                    }
                }
                .font(.footnote).foregroundStyle(Color.fg2)
            }
        }
    }

    private func counts(_ added: Int, _ removed: Int) -> some View {
        HStack(spacing: 4) {
            if added > 0 { Text(verbatim: "+\(added)").foregroundStyle(Color.added) }
            if removed > 0 { Text(verbatim: "−\(removed)").foregroundStyle(Color.removed) }
        }
        .font(.caption.monospaced())
    }

}
