import PiopioKit
import PiopioPhoneKit
import SwiftUI

/// One item of a transcript. Kinds the phone doesn't draw in full are a grey line, never a gap.
struct ItemView: View {
    let item: TimelineItem
    let root: String?
    let open: (StepsItem) -> Void

    var body: some View {
        switch item {
        case .user(let u):
            VStack(alignment: .trailing, spacing: 6) {
                ForEach(u.attachments ?? [], id: \.self) { Label($0.name, systemImage: $0.kind == .image ? "photo" : "doc").font(.footnote).foregroundStyle(Color.fg2) }
                Text(verbatim: u.text).textSelection(.enabled).padding(.horizontal, 14).padding(.vertical, 10).background(Color.bubble, in: .rect(cornerRadius: 18))
            }
            .padding(.leading, 48).frame(maxWidth: .infinity, alignment: .trailing)
            .accessibilityElement(children: .combine).accessibilityLabel("You: \(u.text)")
        case .assistant(let a): AnswerView(answer: a)
        case .steps(let s): StepsLine(steps: s, root: root) { open(s) }
        case .tool(let t):
            let s = StepsItem(id: t.id, at: t.at, tools: [t])
            StepsLine(steps: s, root: root) { open(s) }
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

/// "Thought for 6s, read 2 files, edited cart.ts +3": the Mac's words (`ToolWords`), opening to each step.
struct StepsLine: View {
    let steps: StepsItem
    let root: String?
    let open: () -> Void

    var body: some View {
        let now = ToolWords.activityNow(steps, root: root)
        let running = steps.tools.contains { $0.status == .running } || steps.thinkingLive != nil
        Button(action: open) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if running { RunningRing() }
                (now.map { Text(verbatim: $0) } ?? line).multilineTextAlignment(.leading)
                Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).accessibilityHidden(true)
            }
            .font(.subheadline).foregroundStyle(Color.fg2).frame(minHeight: 28).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityHint("Shows each step")
    }

    private var line: Text {
        ToolWords.activityParts(steps, root: root).enumerated().reduce(Text(verbatim: "")) { text, p in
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
    let root: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let thinking = steps.thinking, !thinking.isEmpty { entry(ToolWords.thought(steps.thinkingMs), "") { Text(verbatim: thinking).font(.subheadline).foregroundStyle(Color.fg2) } }
                    ForEach(steps.tools) { t in
                        let (title, detail) = ToolWords.toolTitle(t)
                        entry(title, t.tool == "bash" ? "" : ToolWords.relative(detail, root: root)) { StepDetail(tool: t) }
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
