import AppKit
import Observation
import PiopioKit
import SwiftUI

// How a conversation asks before it acts (docs/design/approvals, design 2 "A sentence and a split button"): one plain
// sentence with the names in bold, what it will write quoted on a soft grey ground, then Not now and one black button
// with the action's own verb. Its arrow holds the rarer choices: don't ask again, and change it first. Once answered,
// the card is gone and a grey line in the past tense says what happened (ItemRenderer.approvalCard).
//
// A SwiftUI view hosted in the transcript, not text with links: its buttons take the click that brings the window
// forward, Tab reaches them, and VoiceOver reads it as one group with real buttons.

/// The pending approvals of a conversation, oldest first: the first one is what ⌘↩ answers, and approvals of the same
/// tool waiting together can be answered at once.
@Observable
public final class PendingApprovals: @unchecked Sendable {
    public internal(set) var items: [ApprovalItem] = []

    public init() {}

    /// The one ⌘↩ answers.
    public var first: ApprovalItem? { items.first }

    /// Others of the same tool waiting with this one (itself included).
    func alike(_ item: ApprovalItem) -> [ApprovalItem] { items.filter { $0.tool == item.tool } }
}

/// What one card shows, in words, with the fallback for approvals that carry no `ask` (agents', older sessions').
public struct ApprovalWords: Equatable, Sendable {
    public var question: String
    public var verb: String
    public var heading: String?
    public var text: String?
    public var rows: [(label: String, value: String)]
    public var context: String?

    public static func == (a: ApprovalWords, b: ApprovalWords) -> Bool {
        a.question == b.question && a.verb == b.verb && a.heading == b.heading && a.text == b.text && a.context == b.context
            && a.rows.map(\.label) == b.rows.map(\.label) && a.rows.map(\.value) == b.rows.map(\.value)
    }

    public init(_ a: ApprovalItem) {
        if let ask = a.ask {
            question = ask.question
            verb = ask.verb
            heading = ask.heading.flatMap { $0.isEmpty ? nil : $0 }
            text = ask.text.flatMap { $0.isEmpty ? nil : $0 }
            rows = (ask.rows ?? []).map { ($0.label, $0.value) }
            context = ask.context
        } else {
            question = a.title.hasSuffix("?") ? a.title : a.title + "?"
            verb = "Allow"
            heading = nil
            text = nil
            rows = []
            context = nil
        }
    }

    /// The question without its ** marks, for VoiceOver and tooltips.
    public var plainQuestion: String { question.replacingOccurrences(of: "**", with: "") }

    /// "Save a draft to **Ana** in **Outlook**?" as runs: the bold parts in `fg`, semibold; the rest in `fg2`.
    static func sentence(_ s: String, size: CGFloat, base: NSColor, strong: NSColor) -> NSAttributedString {
        let out = NSMutableAttributedString()
        for (i, part) in s.components(separatedBy: "**").enumerated() where !part.isEmpty {
            let bold = i % 2 == 1
            out.append(NSAttributedString(string: part, attributes: [
                .font: NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular),
                .foregroundColor: bold ? strong : base,
            ]))
        }
        return out
    }
}

/// One card: the approval, its words, and where its answers go (the document wires it, as it does file cards).
public final class ApprovalCardModel: @unchecked Sendable {
    let item: ApprovalItem
    let words: ApprovalWords
    var onAction: (@MainActor (TranscriptAction) -> Void)?
    /// The conversation's pending approvals (the document's), for ⌘↩ and "all N".
    var pending: PendingApprovals?

    init(_ item: ApprovalItem) {
        self.item = item
        self.words = ApprovalWords(item)
    }

    // Layout, shared by the view and the height the text view reserves for it.
    static let top: CGFloat = 15
    static let bottom: CGFloat = 14
    static let side: CGFloat = 16
    static let indent: CGFloat = 25 // the icon's column: what follows lines up with the sentence
    static let footer: CGFloat = 26
    static let quotePad = (top: CGFloat(10), bottom: CGFloat(11), side: CGFloat(13))
    nonisolated(unsafe) static let sentenceFont = NSFont.systemFont(ofSize: 13)
    nonisolated(unsafe) static let headingFont = NSFont.systemFont(ofSize: 13, weight: .semibold)
    nonisolated(unsafe) static let textFont = NSFont.systemFont(ofSize: 12)
    static let sentenceSpacing: CGFloat = 2
    static let textSpacing: CGFloat = 1.5
    static let rowLabel: CGFloat = 76

    /// The icon of what it acts on: mail, calendar, a site, an app, a message.
    var symbol: String {
        let t = item.tool
        if t.hasPrefix("mail_") || t.hasPrefix("gmail_") { return "envelope" }
        if t.hasPrefix("calendar_") { return "calendar" }
        if t.hasPrefix("browser") || item.title.lowercased().contains("site") { return "globe" }
        if t == "make_app" { return "square.grid.2x2" }
        if t == "send_message" { return "paperplane" }
        if t == "let_in" { return "person" }
        if t == "answer_in" { return "number" }
        return "hand.raised"
    }

    var hasQuote: Bool { words.heading != nil || words.text != nil || !words.rows.isEmpty }

    func height(width: CGFloat) -> CGFloat {
        let inner = max(160, width - Self.side * 2 - Self.indent)
        let sentence = Self.measure(ApprovalWords.sentence(words.question, size: 14, base: DS.fg2, strong: DS.fg), inner, spacing: Self.sentenceSpacing, lines: 4)
        var total = Self.top + max(18, sentence)
        if hasQuote {
            let q = inner - Self.quotePad.side * 2
            var quote = Self.quotePad.top + Self.quotePad.bottom
            if let heading = words.heading { quote += Self.measure(NSAttributedString(string: heading, attributes: [.font: Self.headingFont]), q, spacing: 0, lines: 2) }
            if let text = words.text {
                if words.heading != nil { quote += 3 }
                quote += Self.measure(NSAttributedString(string: text, attributes: [.font: Self.textFont]), q, spacing: Self.textSpacing, lines: 2)
            }
            if !words.rows.isEmpty {
                if words.heading != nil || words.text != nil { quote += 6 }
                let rowWidth = q - Self.rowLabel
                for r in words.rows { quote += Self.measure(NSAttributedString(string: r.value, attributes: [.font: Self.textFont]), rowWidth, spacing: 0, lines: 2) }
                quote += CGFloat(words.rows.count - 1) * 4
            }
            total += 12 + quote
        }
        return ceil(total + 13 + Self.footer + Self.bottom)
    }

    /// The text's height at this width, `lines` at most (the view clamps it the same way).
    static func measure(_ text: NSAttributedString, _ width: CGFloat, spacing: CGFloat, lines: Int) -> CGFloat {
        let p = NSMutableParagraphStyle()
        p.lineSpacing = spacing
        func h(_ s: NSAttributedString) -> CGFloat {
            let m = NSMutableAttributedString(attributedString: s)
            m.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: m.length))
            return ceil(m.boundingRect(with: NSSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height)
        }
        let font = (text.length > 0 ? text.attribute(.font, at: 0, effectiveRange: nil) as? NSFont : nil) ?? textFont
        let most = NSAttributedString(string: Array(repeating: "A", count: lines).joined(separator: "\n"), attributes: [.font: font])
        return min(h(text), h(most))
    }
}

final class ApprovalCardAttachment: NSTextAttachment, @unchecked Sendable {
    let model: ApprovalCardModel

    init(model: ApprovalCardModel) {
        self.model = model
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = NSImage(size: NSSize(width: 1, height: 1))
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = ApprovalCardViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

final class ApprovalCardViewProvider: NSTextAttachmentViewProvider {
    override func loadView() {
        let model = (textAttachment as! ApprovalCardAttachment).model
        view = MainActor.assumeIsolated { AskHostingView(rootView: ApprovalCardView(model: model)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let model = (textAttachment as! ApprovalCardAttachment).model
        let width = textContainer?.size.width ?? proposedLineFragment.width
        return CGRect(x: 0, y: -6, width: width, height: model.height(width: width))
    }
}

/// A card's host: an arrow over it, and the click that brings the window forward goes to its buttons (with Piopio
/// behind another app, Allow did nothing the first time, 2026-12-10).
final class AskHostingView<Content: View>: NSHostingView<Content>, ArrowCursorArea {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func resetCursorRects() {
        super.resetCursorRects()
        addCursorRect(bounds, cursor: .arrow)
    }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if !trackingAreas.contains(where: { $0.owner === self && $0.options.contains(.cursorUpdate) }) {
            addTrackingArea(NSTrackingArea(rect: .zero, options: [.cursorUpdate, .activeInKeyWindow, .inVisibleRect], owner: self, userInfo: nil))
        }
    }

    override func cursorUpdate(with event: NSEvent) {
        NSCursor.arrow.set()
    }
}

struct ApprovalCardView: View {
    let model: ApprovalCardModel

    private var words: ApprovalWords { model.words }
    private var item: ApprovalItem { model.item }
    /// ⌘↩ answers this one (the first waiting).
    private var answersReturn: Bool { model.pending?.first?.approvalId == item.approvalId }
    /// Everything it would send, over the card: the quote is only its start (docs/spec/59 §4.1).
    @State private var showsAll = false
    private var alike: [ApprovalItem] { model.pending.map { $0.alike(item) } ?? [] }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                WaitingDot(size: 8)
                    .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
                    .frame(width: 15)
                    .accessibilityHidden(true)
                Text(AttributedString(ApprovalWords.sentence(words.question, size: 14, base: DS.waitingText, strong: DS.fg)))
                    .lineSpacing(ApprovalCardModel.sentenceSpacing)
                    .lineLimit(4)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if model.hasQuote { quote.padding(.top, 12).padding(.leading, ApprovalCardModel.indent) }
            footer.padding(.top, 13).padding(.leading, ApprovalCardModel.indent)
            Spacer(minLength: 0)
        }
        .padding(.top, ApprovalCardModel.top).padding(.bottom, ApprovalCardModel.bottom)
        .padding(.leading, ApprovalCardModel.side).padding(.trailing, 14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(nsColor: DS.waitingTint), in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color(nsColor: DS.waitingLine), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Waiting for you: \(words.plainQuestion)")
    }

    /// What it will write: the heading in bold, the text under it, or label and value rows.
    private var quote: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let heading = words.heading {
                Text(heading).font(Font(ApprovalCardModel.headingFont)).foregroundStyle(Color(nsColor: DS.fg))
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                    .help(heading)
            }
            if let text = words.text {
                Text(text).font(Font(ApprovalCardModel.textFont)).foregroundStyle(Color(nsColor: DS.waitingText))
                    .lineSpacing(ApprovalCardModel.textSpacing).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                    .padding(.top, words.heading == nil ? 0 : 3)
                    .help(text)
            }
            if !words.rows.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(Array(words.rows.enumerated()), id: \.offset) { _, row in
                        HStack(alignment: .firstTextBaseline, spacing: 0) {
                            Text(row.label).foregroundStyle(Color(nsColor: DS.waitingText)).frame(width: ApprovalCardModel.rowLabel, alignment: .leading)
                            Text(row.value).foregroundStyle(Color(nsColor: DS.fg)).lineLimit(2).fixedSize(horizontal: false, vertical: true)
                        }
                        .font(Font(ApprovalCardModel.textFont))
                    }
                }
                .padding(.top, words.heading == nil && words.text == nil ? 0 : 6)
            }
        }
        .padding(.top, ApprovalCardModel.quotePad.top).padding(.bottom, ApprovalCardModel.quotePad.bottom)
        .padding(.horizontal, ApprovalCardModel.quotePad.side)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: DS.waitingWell), in: RoundedRectangle(cornerRadius: 9, style: .continuous))
        .accessibilityElement(children: .combine)
    }

    private var footer: some View {
        HStack(spacing: 4) {
            if let context = words.context, !context.isEmpty {
                Text(context).font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.waitingText)).lineLimit(1).truncationMode(.middle)
            }
            if let fields = item.ask?.fields, !fields.isEmpty {
                TextButton(title: "Show all", help: "Everything it would send or write") { showsAll = true }
                    .popover(isPresented: $showsAll, arrowEdge: .bottom) {
                        ScrollView { CallFieldsView(fields).padding(16) }
                            .frame(width: 460).frame(maxHeight: 440).fixedSize(horizontal: false, vertical: true)
                    }
            }
            if item.tool == "let_in" || item.tool == "answer_in" {
                TextButton(title: "Shared memory ›", help: "What it could tell them: look through it, and take out what you'd rather keep") { act(.offer(kind: "shared-memory", callId: item.approvalId)) }
            }
            Spacer(minLength: 8)
            TextButton(title: item.tool == "answer_in" ? "Not There" : "Not now", help: "Says no. To say why, or what to do instead, type it in the box below and press Return") {
                act(.decideApproval(approvalId: item.approvalId, approve: false))
            }
            .accessibilityLabel(item.tool == "answer_in" ? "Not There" : "Not now")
            SplitButton(title: words.verb, shortcut: answersReturn ? "⌘↩" : nil, help: words.plainQuestion) {
                act(.decideApproval(approvalId: item.approvalId, approve: true))
            } menu: { menuItems }
        }
        .frame(height: ApprovalCardModel.footer)
    }

    /// The arrow's choices: all the alike ones at once, don't ask again, change it first.
    private var menuItems: [SplitButton.Item] {
        var out: [SplitButton.Item] = []
        // About a person or a channel: answered one by one, and there's nothing to change first.
        if item.tool == "let_in" || item.tool == "answer_in" { return out }
        let together = alike
        if together.count > 1 {
            out.append(.init(title: "\(words.verb) all \(together.count)", subtitle: nil) { [model] in
                MainActor.assumeIsolated { model.onAction?(.approveAll(approvalIds: together.map(\.approvalId))) }
            })
        }
        if !item.always.isEmpty {
            // With its own words, the menu says what stops asking; an agent's label already says it ("Always allow …").
            let title = item.ask != nil ? "\(words.verb), and don't ask again" : item.always
            out.append(.init(title: title, subtitle: item.ask != nil ? item.always : nil) { [model, item] in
                MainActor.assumeIsolated { model.onAction?(.allowAlways(approvalId: item.approvalId)) }
            })
        }
        out.append(.init(title: "Change it first…", subtitle: "Tell it what to change, in the box below", separated: !out.isEmpty) { [model, item] in
            MainActor.assumeIsolated { model.onAction?(.reviseApproval(approvalId: item.approvalId)) }
        })
        return out
    }

    private func act(_ action: TranscriptAction) {
        MainActor.assumeIsolated { model.onAction?(action) }
    }
}

/// The view's one black action with an arrow beside it for the rarer choices (an NSMenu at the arrow).
struct SplitButton: View {
    struct Item {
        var title: String
        var subtitle: String?
        var separated = false
        var run: () -> Void
    }

    let title: String
    var shortcut: String?
    var help: String?
    let action: () -> Void
    let menu: () -> [Item]
    @State private var hovering: Part?

    private enum Part { case main, arrow }

    init(title: String, shortcut: String? = nil, help: String? = nil, action: @escaping () -> Void, menu: @escaping () -> [Item]) {
        self.title = title; self.shortcut = shortcut; self.help = help; self.action = action; self.menu = menu
    }

    var body: some View {
        HStack(spacing: 0) {
            Button(action: action) {
                HStack(spacing: 4) {
                    Text(title).font(.system(size: 12, weight: .medium))
                    if let shortcut { Text(shortcut).font(.system(size: 12)).opacity(0.55) }
                }
                .padding(.leading, 12).padding(.trailing, 10).frame(height: 26)
                .background(hovering == .main ? Color(nsColor: DS.invfg).opacity(0.12) : .clear)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { hovering = $0 ? .main : (hovering == .main ? nil : hovering) }
            .help(help ?? "")
            .accessibilityLabel(title)
            .accessibilityHint(shortcut != nil ? "Command-Return" : "")
            if !menu().isEmpty { arrow }
        }
        .foregroundStyle(Color(nsColor: DS.invfg))
        .background(Color(nsColor: DS.inv), in: RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
        .clipShape(RoundedRectangle(cornerRadius: DS.Radius.button, style: .continuous))
        .fixedSize()
    }

    @ViewBuilder private var arrow: some View {
        Rectangle().fill(Color(nsColor: DS.invfg).opacity(0.22)).frame(width: 1, height: 26)
        Button { show() } label: {
            Image(systemName: "chevron.down").font(.system(size: 8.5, weight: .bold))
                .frame(width: 24, height: 26)
                .background(hovering == .arrow ? Color(nsColor: DS.invfg).opacity(0.12) : .clear)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 ? .arrow : (hovering == .arrow ? nil : hovering) }
        .help("More choices")
        .accessibilityLabel("More choices")
    }

    private func show() {
        let items = menu()
        let target = MenuTarget(items.map(\.run))
        let m = NSMenu()
        m.autoenablesItems = false
        for (i, item) in items.enumerated() {
            if item.separated { m.addItem(.separator()) }
            let mi = NSMenuItem(title: item.title, action: #selector(MenuTarget.run(_:)), keyEquivalent: "")
            mi.target = target
            mi.tag = i
            if let subtitle = item.subtitle { mi.subtitle = subtitle }
            m.addItem(mi)
        }
        // Under the arrow, where it was clicked (the menu blocks until it closes; `target` lives until then).
        let at = NSEvent.mouseLocation
        m.popUp(positioning: nil, at: NSPoint(x: at.x - 8, y: at.y - 14), in: nil)
        withExtendedLifetime(target) {}
    }
}

private final class MenuTarget: NSObject {
    let runs: [() -> Void]
    init(_ runs: [() -> Void]) { self.runs = runs }
    @objc func run(_ sender: NSMenuItem) { runs[sender.tag]() }
}
