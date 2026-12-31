import AppKit
import PiopioKit
import ImageIO
import Observation
import SwiftUI

// Card chrome for the TextKit 2 transcript (docs/design 8e "Transcript", docs/spikes/s2):
// - Static cards (code, table, quote, user bubble, error card, system note) are single paragraphs,
//   lines joined with U+2028, tagged `.piopioCard`; `CardLayoutFragment` draws them behind the text.
// - Capsules behind runs tagged `.piopioPill` (action buttons, file chips) are drawn by the same fragment.
// - Interactive cards (tool calls, thinking) are attachments whose view expands in place.

extension NSAttributedString.Key {
    public static let piopioCard = NSAttributedString.Key("piopio.card")
    /// A capsule behind the run: `PillStyle.rawValue`.
    static let piopioPill = NSAttributedString.Key("piopio.pill")
    /// Natural (single-line) width of a user bubble's text; the document turns it into indents per column width.
    static let piopioBubbleWidth = NSAttributedString.Key("piopio.bubbleWidth")
    /// A quote's rule in another colour (an agent's answer, docs/spec/21 D6).
    static let piopioCardTint = NSAttributedString.Key("piopio.cardTint")
    /// A right-aligned tab stop this far from the column's right edge (a code card's Copy button); the document sets
    /// it per column width.
    static let piopioRightTab = NSAttributedString.Key("piopio.rightTab")
    /// Marks a Copy button showing "Copied", to find it again when it goes back.
    static let piopioCopyToken = NSAttributedString.Key("piopio.copyToken")
}

public enum CardStyle: String, Sendable { case code, quote, table, user, errorCard, link, note, pills, divider, approval }

enum PillStyle: String { case primary, secondary, file, code, button, tag }

let lineSeparator = "\u{2028}"

/// Draws card backgrounds and pills for the paragraphs that carry them.
final class CardLayoutFragment: NSTextLayoutFragment {
    static let padding: CGFloat = 12
    static let bubblePadH: CGFloat = 14
    static let bubblePadV: CGFloat = 10
    var card: CardStyle = .pills

    var lines: [NSTextLineFragment] { textLineFragments.filter { $0.characterRange.length > 0 } }

    /// Union of the text lines in fragment coordinates.
    private var textBounds: CGRect {
        guard let first = lines.first else { return .zero }
        return lines.dropFirst().reduce(first.typographicBounds) { $0.union($1.typographicBounds) }
    }

    /// Full column width, in fragment coordinates (fragments start at the paragraph indent).
    private func columnRect(_ text: CGRect, pad: CGFloat) -> CGRect {
        let width = textLayoutManager?.textContainer?.size.width ?? layoutFragmentFrame.width
        let originX = layoutFragmentFrame.minX
        return CGRect(x: -originX, y: text.minY - pad, width: width, height: text.height + 2 * pad)
    }

    var cardRect: CGRect {
        let text = textBounds
        guard text != .zero else { return .zero }
        switch card {
        case .code:
            // The card starts where its header strip does, a strip's padding above the label.
            var r = columnRect(text, pad: Self.padding)
            if let strip = codeStrip { r.size.height = r.maxY - strip.top; r.origin.y = strip.top }
            return r
        case .table, .errorCard, .link, .approval: return columnRect(text, pad: Self.padding)
        case .quote: return columnRect(text, pad: 2)
        case .user:
            // The bubble hugs the text. Line metrics can come back narrower than the text (seen as a 28-pt bubble
            // behind longer text), so the width measured when the message was rendered is the floor.
            var r = text
            if let p = (textElement as? NSTextParagraph)?.attributedString, p.length > 0,
               let natural = p.attribute(.piopioBubbleWidth, at: 0, effectiveRange: nil) as? NSNumber {
                let available = columnRect(text, pad: 0).maxX - r.minX - Self.bubblePadH
                r.size.width = max(r.width, min(CGFloat(natural.doubleValue), available))
            }
            // Tall lines put their extra height above the glyphs, which left the text low in the bubble: centre the
            // bubble on the glyphs (the first line's ascender down to the last line's descender), same height.
            if let first = lines.first, let p = (textElement as? NSTextParagraph)?.attributedString, p.length > 0,
               let font = p.attribute(.font, at: 0, effectiveRange: nil) as? NSFont {
                let glyphTop = first.typographicBounds.minY + first.glyphOrigin.y - font.ascender
                r.origin.y += max(0, glyphTop - r.minY) / 2
            }
            return r.insetBy(dx: -Self.bubblePadH, dy: -Self.bubblePadV)
        case .note: return text.insetBy(dx: -12, dy: -5)
        case .pills: return .zero
        case .divider: return columnRect(text, pad: 0)
        }
    }

    /// A code card's header strip (docs/design/code-blocks, A): its top and the hairline under it, in fragment
    /// coordinates, the label's glyphs centred in it.
    private var codeStrip: (top: CGFloat, divider: CGFloat)? {
        guard card == .code, let first = lines.first else { return nil }
        let font = ItemRenderer.codeHeaderFont
        let baseline = first.typographicBounds.minY + first.glyphOrigin.y
        let pad: CGFloat = 8.5
        return (baseline - font.ascender - pad, baseline - font.descender + pad)
    }

    override var renderingSurfaceBounds: CGRect {
        let base = super.renderingSurfaceBounds.union(cardRect)
        return base.insetBy(dx: -8, dy: -6) // pills overhang their glyphs a little
    }

    override func draw(at point: CGPoint, in context: CGContext) {
        let rect = cardRect.offsetBy(dx: point.x, dy: point.y)
        context.saveGState()
        switch card {
        case .code:
            // A white card with a hairline, like tables; its header a field-grey strip over a hairline.
            fill(context, rect, DS.card, radius: DS.Radius.code)
            if let strip = codeStrip {
                let divider = strip.divider + point.y
                context.saveGState()
                context.addPath(CGPath(roundedRect: rect, cornerWidth: DS.Radius.code, cornerHeight: DS.Radius.code, transform: nil))
                context.clip()
                context.setFillColor(DS.cardField.cgColor)
                context.fill(CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: divider - rect.minY))
                context.setFillColor(DS.line.cgColor)
                context.fill(CGRect(x: rect.minX, y: divider - 0.5, width: rect.width, height: 0.5))
                context.restoreGState()
            }
            stroke(context, rect, DS.line, radius: DS.Radius.code)
        case .table, .link:
            stroke(context, rect, DS.line, radius: DS.Radius.card)
        case .errorCard:
            // An interruption sits in a quiet grey box (option A, chosen 2026-12-31; it replaced grey 11h's bare
            // lines): a field-grey fill and a hairline, its text and links unchanged.
            fill(context, rect, DS.cardField, radius: DS.Radius.card)
            stroke(context, rect, DS.line, radius: DS.Radius.card)
        case .approval:
            // docs/design/grey 11c: field fill and a hairline, nothing louder.
            fill(context, rect, DS.card, radius: DS.Radius.card)
            stroke(context, rect, DS.line, radius: DS.Radius.card)
        case .quote:
            let tint = (textElement as? NSTextParagraph)?.attributedString.attribute(.piopioCardTint, at: 0, effectiveRange: nil) as? NSColor
            context.setFillColor((tint ?? DS.line).cgColor)
            context.fill(CGRect(x: rect.minX, y: rect.minY, width: tint == nil ? 3 : 2, height: rect.height))
        case .user:
            fill(context, rect, DS.bubble, radius: 14)
        case .note:
            break
        case .pills:
            break
        case .divider:
            // Hairlines either side of the centered label (docs/design 2a checkpoint divider).
            let text = textBounds.offsetBy(dx: point.x, dy: point.y)
            context.setFillColor(DS.line.cgColor)
            context.fill(CGRect(x: rect.minX, y: text.midY, width: max(0, text.minX - 12 - rect.minX), height: 0.5))
            context.fill(CGRect(x: text.maxX + 12, y: text.midY, width: max(0, rect.maxX - text.maxX - 12), height: 0.5))
        }
        drawPills(at: point, in: context)
        // Your bubble's selection stays on its text: a wrapped line's selection would start at the column's edge.
        drawSelection(at: point, in: context, clip: card == .user ? rect.insetBy(dx: Self.bubblePadH, dy: 0) : nil)
        context.restoreGState()
        drawText(super.draw, at: point, in: context)
    }

    /// Capsules behind runs tagged `.piopioPill` (in this paragraph's own coordinates).
    private func drawPills(at point: CGPoint, in context: CGContext) {
        guard let paragraph = (textElement as? NSTextParagraph)?.attributedString else { return }
        paragraph.enumerateAttribute(.piopioPill, in: NSRange(location: 0, length: paragraph.length)) { value, range, _ in
            guard let raw = value as? String, let style = PillStyle(rawValue: raw) else { return }
            for line in lines {
                let lr = line.characterRange
                let start = max(range.location, lr.location), end = min(NSMaxRange(range), NSMaxRange(lr))
                guard start < end else { continue }
                let x0 = line.locationForCharacter(at: start).x, x1 = line.locationForCharacter(at: end).x
                let b = line.typographicBounds
                let rect = CGRect(x: b.minX + x0 - 2, y: b.minY + 1, width: x1 - x0 + 4, height: b.height - 2).offsetBy(dx: point.x, dy: point.y)
                switch style {
                case .primary:
                    // Sized from the label's font at its baseline (tall lines put their extra space above the text),
                    // and only as wide as the run: its thin spaces are the padding, so the pill's edges line up with
                    // the card's text instead of overhanging it.
                    let font = paragraph.attribute(.font, at: start, effectiveRange: nil) as? NSFont ?? .systemFont(ofSize: 12, weight: .medium)
                    let baseline = b.minY + line.glyphOrigin.y + point.y
                    let pad: CGFloat = 3.5
                    let pill = CGRect(x: rect.minX + 2, y: baseline - font.ascender - pad, width: rect.width - 4, height: font.ascender - font.descender + pad * 2)
                    fill(context, pill, DS.inv, radius: 6)
                case .secondary: break
                case .file:
                    // Sized from the name's font at the baseline, like code chips: the chip line is tall, and its bounds
                    // would leave the name sitting at the bottom of the chip.
                    let font = NSFont.systemFont(ofSize: 12, weight: .medium)
                    let baseline = b.minY + line.glyphOrigin.y + point.y
                    let pad: CGFloat = 7
                    let chip = CGRect(x: rect.minX - 4, y: baseline - font.ascender - pad, width: rect.width + 8, height: font.ascender - font.descender + pad * 2)
                    fill(context, chip, DS.card, radius: DS.Radius.button)
                    stroke(context, chip, DS.line, radius: DS.Radius.button)
                case .button:
                    // A code card's Copy: a quiet text button on the header strip, no chrome (docs/design/code-blocks).
                    break
                case .code:
                    // Inline code and project paths (docs/design/code-blocks, A): a light fill, radius 4, tight to the
                    // text (its thin spaces are the side padding). Sized from the chip's font at its baseline: tall
                    // lines put their extra space above the text, so the line's bounds would leave it sitting low.
                    let font = ItemRenderer.chipFont
                    let baseline = b.minY + line.glyphOrigin.y + point.y
                    let pad: CGFloat = 2
                    let chip = CGRect(x: rect.minX + 1, y: baseline - font.ascender - pad, width: rect.width - 2, height: font.ascender - font.descender + pad * 2)
                    fill(context, chip, DS.codeChip, radius: 4)
                case .tag:
                    // A soft capsule label (an automation's run: "From Daily price check · 08:00"): the bubble grey,
                    // sized from the label's font; its thin spaces are the padding.
                    let font = paragraph.attribute(.font, at: start, effectiveRange: nil) as? NSFont ?? .systemFont(ofSize: 12)
                    let baseline = b.minY + line.glyphOrigin.y + point.y
                    let pad: CGFloat = 3
                    let h = font.ascender - font.descender + pad * 2
                    let tag = CGRect(x: rect.minX + 2, y: baseline - font.ascender - pad, width: rect.width - 4, height: h)
                    fill(context, tag, DS.bubble, radius: h / 2)
                }
            }
        }
    }

    private func fill(_ c: CGContext, _ r: CGRect, _ color: NSColor, radius: CGFloat) {
        c.setFillColor(color.cgColor)
        c.addPath(CGPath(roundedRect: r, cornerWidth: radius, cornerHeight: radius, transform: nil))
        c.fillPath()
    }

    private func stroke(_ c: CGContext, _ r: CGRect, _ color: NSColor, radius: CGFloat) {
        c.setStrokeColor(color.cgColor)
        c.setLineWidth(0.5)
        c.addPath(CGPath(roundedRect: r.insetBy(dx: 0.25, dy: 0.25), cornerWidth: radius, cornerHeight: radius, transform: nil))
        c.strokePath()
    }
}

/// Text drawn without macOS font smoothing ("stem darkening"), as browsers do with `-webkit-font-smoothing:
/// antialiased`: the same SF Pro reads lighter and crisper (about 10% less ink measured against Claude's app).
func drawText(_ draw: (CGPoint, CGContext) -> Void, at point: CGPoint, in context: CGContext) {
    context.saveGState()
    context.setAllowsFontSmoothing(false)
    context.setShouldSmoothFonts(false)
    draw(point, context)
    context.restoreGState()
}

/// A plain paragraph: only its text, drawn without font smoothing.
final class PlainLayoutFragment: NSTextLayoutFragment {
    override func draw(at point: CGPoint, in context: CGContext) {
        drawSelection(at: point, in: context)
        drawText(super.draw, at: point, in: context)
    }
}

extension NSTextLayoutFragment {
    /// The transcript draws its selection itself, between a card's fill and its text (`TranscriptTextView` hides the
    /// text view's own, which sits beneath the fragments and spans a bubble's indent). The document marks the selected
    /// text with a background rendering attribute (`TranscriptDocument.paintSelection`).
    func drawSelection(at point: CGPoint, in context: CGContext, clip: CGRect? = nil) {
        guard let manager = textLayoutManager else { return }
        let origin = layoutFragmentFrame.origin
        manager.enumerateRenderingAttributes(from: rangeInElement.location, reverse: false) { _, attributes, range in
            guard range.location.compare(self.rangeInElement.endLocation) == .orderedAscending else { return false }
            guard let color = attributes[.backgroundColor] as? NSColor, let part = range.intersection(self.rangeInElement) else { return true }
            context.saveGState()
            if let clip { context.clip(to: clip) }
            context.setFillColor(color.cgColor)
            manager.enumerateTextSegments(in: part, type: .selection, options: .rangeNotRequired) { _, frame, _, _ in
                context.fill(frame.offsetBy(dx: point.x - origin.x, dy: point.y - origin.y))
                return true
            }
            context.restoreGState()
            return true
        }
    }
}

final class CardLayoutDelegate: NSObject, NSTextLayoutManagerDelegate {
    func textLayoutManager(_ textLayoutManager: NSTextLayoutManager, textLayoutFragmentFor location: NSTextLocation, in textElement: NSTextElement) -> NSTextLayoutFragment {
        let range = textElement.elementRange
        if let paragraph = textElement as? NSTextParagraph, paragraph.attributedString.length > 0 {
            let text = paragraph.attributedString
            var style: CardStyle?
            if let raw = text.attribute(.piopioCard, at: 0, effectiveRange: nil) as? String { style = CardStyle(rawValue: raw) }
            if style == nil {
                var hasPill = false
                text.enumerateAttribute(.piopioPill, in: NSRange(location: 0, length: text.length)) { v, _, stop in
                    if v != nil { hasPill = true; stop.pointee = true }
                }
                if hasPill { style = .pills }
            }
            if let style {
                let f = CardLayoutFragment(textElement: textElement, range: range)
                f.card = style
                return f
            }
        }
        return PlainLayoutFragment(textElement: textElement, range: range)
    }
}

// MARK: Disclosure cards (tool calls, thinking)

/// An image a step returned (a screenshot it read): the kept file, and what opens it.
public struct CardImage: Sendable, Hashable {
    public var url: URL
    public var stored: String
    public var name: String
    /// Where a simulator step touched, as fractions of the picture (docs/design/simulator-panel round 2, 3B): a ring.
    public var markX: Double? = nil
    public var markY: Double? = nil
}

/// Model behind an expandable card. Built on any thread; mutated on the main thread.
@Observable
public final class DisclosureCard: @unchecked Sendable {
    /// `activity`: a turn's tool calls folded into one quiet line that opens to their cards (docs/design v2).
    /// `divider`: a soft phase heading inside an activity trace when the agent switched steps/focus.
    public enum Kind: Sendable { case tool, thinking, activity, plan, divider }
    /// How the expanded body is drawn: plain text, terminal output, diff rows, nested cards (activity), or a plan.
    public enum Body: Sendable { case text(String), terminal(String), diff([DiffLine]), cards([DisclosureCard]), plan(PlanContent) }
    /// Activity: done (✓), still working (spinner).
    public var working = false
    public let kind: Kind
    public var title: String
    /// An activity line's pieces; when empty, `title` is the line.
    public var parts: [ActivityPart] = []
    /// Activity: "Worked for 4m 38s" for multi-step or longer turns once finished.
    public var workedLabel: String?
    /// Activity: when the stretch started, for the live ticking timer while `working` is true.
    public var startedAt: Date?
    /// Activity: checklist steps shown behind the inline "2/5 steps" toggle (collapsed by default).
    public var todos: [Todo] = []
    public var stepsExpanded = false
    public var stepsToggledByReader = false
    /// Titles of steps whose optional `detail` sentence the reader opened.
    public var openStepDetails: Set<String> = []
    /// A step in a turn's trace: the item it came from (an activity line's thought, so the live one finds it; what the
    /// agent wrote along the way).
    public var sourceId: String?
    /// What the agent wrote you along the way, read in the trace (a thought's look, in the text's own grey).
    public var narration = false
    /// Activity, once over: what failed, read on the folded line in red with a red dot ("1 step failed").
    public var failure: String?
    /// The plan this line's pill shows (`ToolWords.StepsPlan.key`), and who keeps what the reader opened of it.
    public var planKey: String?
    public var onStepsToggle: (@MainActor (DisclosureCard) -> Void)?
    /// Tool: ran inside Piopio's sandbox or via auto-review (subtle shield mark in the log).
    public var sandboxed = false
    public var detail: String
    public var trailing: String
    public var content: Body
    /// Line counts shown in green/red after the detail (edit/write).
    public var added = 0
    public var removed = 0
    public var failed = false
    /// Waiting for your approval (amber dot).
    public var waiting = false
    public var expanded = false
    /// The reader opened or closed it, so re-renders keep their choice.
    public var toggledByReader = false
    /// Diff cards show the first `previewLines` until "more lines" is clicked.
    public var showAll = false
    /// A link in the header (a subagent's "Open"); in an activity log it shows on hover.
    public var action: (title: String, action: TranscriptAction)?
    /// The step's icon in an activity log (an SF Symbol).
    public var glyph = "circle"
    /// Activity: images its steps returned, as thumbnails at the end of the line (the line grows to fit them).
    public var images: [CardImage] = []
    /// Commands cut at the end; paths in the middle.
    public var truncateTail = false
    /// The width last laid out at, so nested rows measure with the same width.
    @ObservationIgnored var measuredWidth: CGFloat = 600
    @ObservationIgnored var onToggle: (@MainActor (DisclosureCard) -> Void)?
    @ObservationIgnored var onAction: (@MainActor (TranscriptAction) -> Void)?

    public init(kind: Kind, title: String, detail: String = "", trailing: String = "", body: String) {
        self.kind = kind
        self.title = title
        self.detail = detail
        self.trailing = trailing
        self.content = .text(body)
    }

    /// A plan (docs/spec/09 P1–P3): open while it waits for you, folded to one line once answered.
    public init(plan: PlanContent) {
        self.kind = .plan
        self.title = "Plan"
        self.detail = ""
        self.trailing = ""
        self.content = .plan(plan)
        // A plan waiting for you is always open (it has no fold); an answered one starts folded.
        self.expanded = !plan.answered
    }

    public init(tool title: String, detail: String, trailing: String, content: Body) {
        self.kind = .tool
        self.title = title
        self.detail = detail
        self.trailing = trailing
        self.content = content
    }

    var body: String {
        get {
            switch content {
            case .text(let s), .terminal(let s): s
            case .diff(let lines): lines.map(\.text).joined(separator: "\n")
            case .cards(let cards): cards.map(\.title).joined(separator: "\n")
            case .plan(let p): ([p.summary] + p.steps).joined(separator: "\n")
            }
        }
        set { content = .text(newValue) }
    }

    var isEmpty: Bool {
        switch content {
        case .text(let s), .terminal(let s): s.isEmpty
        case .diff(let lines): lines.isEmpty
        case .cards(let cards): cards.isEmpty
        case .plan: false
        }
    }

    /// The quiet line's height (activity, thinking).
    static let lineHeight: CGFloat = 24
    /// An activity line with thumbnails.
    static let imageLineHeight: CGFloat = 40
    /// The quiet line's height for this card.
    var lineHeight: CGFloat { images.isEmpty ? Self.lineHeight : Self.imageLineHeight }

    static let collapsedHeight: CGFloat = 26
    static let diffRowHeight: CGFloat = 17
    static let previewLines = 12

    /// Diff rows shown now, and how many are hidden behind "more lines".
    var visibleDiff: (lines: [DiffLine], hidden: Int) {
        guard case .diff(let lines) = content else { return ([], 0) }
        if showAll || lines.count <= Self.previewLines + 2 { return (lines, 0) }
        return (Array(lines.prefix(Self.previewLines)), lines.count - Self.previewLines)
    }

    /// Height of the inline checklist card when `stepsExpanded` is true, from the same metrics it's drawn with.
    func checklistHeight(width: CGFloat) -> CGFloat {
        guard !todos.isEmpty else { return 0 }
        let m = StepsChecklistMetrics.self
        let inner = max(120, width - 2 * m.cardPaddingH - m.marker - m.markerGap)
        var total: CGFloat = 2 * m.cardPaddingV
        for (i, todo) in todos.enumerated() {
            if i > 0 { total += m.rowSpacing }
            let titleH = ceil(NSAttributedString(string: todo.text, attributes: [.font: m.titleFont])
                .boundingRect(with: NSSize(width: inner, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height)
            var rowH = max(m.marker + m.markerTop, titleH) + 2 * m.rowPaddingV
            if openStepDetails.contains(todo.text), let detail = todo.detail, !detail.isEmpty {
                let detailH = ceil(NSAttributedString(string: detail, attributes: [.font: m.detailFont])
                    .boundingRect(with: NSSize(width: inner, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height)
                rowH += m.detailSpacing + detailH
            }
            total += rowH
        }
        return total
    }

    func height(width: CGFloat) -> CGFloat {
        measuredWidth = width
        if case .plan(let plan) = content { return plan.height(width: width, folded: plan.answered && !expanded) }
        if kind == .divider { return 24 }
        // A simulator step with its picture is as tall as an activity line with pictures (round 2, 3B).
        let header = kind == .tool ? (images.isEmpty ? Self.collapsedHeight : Self.imageLineHeight) : lineHeight
        var total = header
        if kind == .activity, stepsExpanded, !todos.isEmpty {
            total += 6 + checklistHeight(width: width)
        }
        guard expanded, !isEmpty else { return total }
        if case .cards(let cards) = content {
            let gap: CGFloat = stepsExpanded && !todos.isEmpty ? 8 : 4
            if let only = soleCommand { return total + gap + only.bodyHeight(width: width) }
            return total + gap + cards.reduce(0) { $0 + $1.logHeight(width: width) + Self.logSpacing }
        }
        if case .diff = content { return Self.collapsedHeight + bodyHeight(width: width) }
        // A thought on its own: measured as it's drawn (13pt, 2pt line spacing, 14 in from the rule, 4 above and below),
        // so the rule under it ends with its text.
        if kind == .thinking {
            let text = Self.thoughtHeight(body.trimmingCharacters(in: .whitespacesAndNewlines), width: width - Self.thoughtInset)
            return header + min(text + 8, 360)
        }
        return header + bodyHeight(width: width)
    }

    /// The open body alone, under the header: diff rows, or text and output (long ones scroll inside the card).
    func bodyHeight(width: CGFloat) -> CGFloat {
        measuredWidth = width
        if case .diff = content {
            let (lines, hidden) = visibleDiff
            return CGFloat(lines.count) * Self.diffRowHeight + (hidden > 0 ? 24 : 0) + 10
        }
        let font: NSFont = kind == .tool ? .monospacedSystemFont(ofSize: 11.5, weight: .regular) : .systemFont(ofSize: 12)
        let text = NSAttributedString(string: body, attributes: [.font: font])
        let h = text.boundingRect(with: NSSize(width: max(50, width - 28), height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height
        return min(ceil(h) + 20, 360)
    }

    /// An activity whose one step is a command or script: the line already names it ("Running the tests…"), so it
    /// opens straight to the command and its output rather than to a row that says the same thing again.
    var soleCommand: DisclosureCard? {
        guard kind == .activity, case .cards(let cards) = content, cards.count == 1, let only = cards.first,
              only.kind == .tool, only.glyph == "apple.terminal", !only.isEmpty else { return nil }
        return only
    }
}

extension DisclosureCard {
    /// An activity log: a rail on the left, a glyph per step, and the step's text after it (docs/design/activity).
    static let logIndent: CGFloat = 26
    static let logSpacing: CGFloat = 2
    static var thoughtFont: NSFont { .systemFont(ofSize: 13) }
    /// A thought on its own sits this far in from its rule.
    static let thoughtInset: CGFloat = 14

    fileprivate static func thoughtHeight(_ text: String, width: CGFloat) -> CGFloat {
        let p = NSMutableParagraphStyle()
        p.lineSpacing = 2
        let s = NSAttributedString(string: text, attributes: [.font: thoughtFont, .paragraphStyle: p])
        return ceil(s.boundingRect(with: NSSize(width: max(50, width), height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading]).height)
    }

    /// The thinking's height at full length and clamped to two lines, at this width.
    func thoughtHeights(width: CGFloat) -> (full: CGFloat, clamped: CGFloat) {
        let full = Self.thoughtHeight(body, width: width - Self.logIndent)
        return (full, min(full, Self.thoughtHeight("A\nA", width: 200)))
    }

    /// A thought in the log shows two lines and "Show all"; at full length it scrolls past 360.
    var thoughtNeedsMore: Bool {
        let (full, clamped) = thoughtHeights(width: measuredWidth + Self.logIndent)
        return full > clamped + 1
    }

    /// A step's height inside an activity log.
    func logHeight(width: CGFloat) -> CGFloat {
        if kind == .divider { return 24 }
        guard kind == .thinking else { return height(width: width - Self.logIndent) }
        measuredWidth = width - Self.logIndent
        let (full, clamped) = thoughtHeights(width: width)
        let more = full > clamped + 1
        let text = showAll ? min(full, 360) : clamped
        return Self.collapsedHeight + text + (more ? 22 : 4)
    }
}

final class DisclosureAttachment: NSTextAttachment, @unchecked Sendable {
    let card: DisclosureCard

    init(card: DisclosureCard) {
        self.card = card
        super.init(data: nil, ofType: nil)
        allowsTextAttachmentView = true
        image = Self.blank // otherwise TextKit also draws its generic document placeholder
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private static let blank = NSImage(size: NSSize(width: 1, height: 1))

    override func viewProvider(for parentView: NSView?, location: NSTextLocation, textContainer: NSTextContainer?) -> NSTextAttachmentViewProvider? {
        let p = DisclosureViewProvider(textAttachment: self, parentView: parentView, textLayoutManager: textContainer?.textLayoutManager, location: location)
        p.tracksTextAttachmentViewBounds = true
        return p
    }
}

/// A view inside the transcript that wants the arrow cursor, not the text view's I-beam.
@MainActor protocol ArrowCursorArea: AnyObject {}

/// The transcript's text view: the I-beam over text, the arrow over the views it hosts (cards, message buttons) and
/// over what's laid on top of it (an approval card, buttons above the composer). Its I-beam covers its whole visible
/// rect and is set again on every mouse move, so those views can't keep the arrow on their own.
final class TranscriptTextView: NSTextView {
    /// When the selection's colour changes: the view gains or loses focus, or its window becomes or stops being key.
    var onFocusChange: (() -> Void)?
    /// Copies the selection itself when it can (a selection through a table); false lets the text view copy.
    var copyOverride: (() -> Bool)?

    override func copy(_ sender: Any?) {
        if copyOverride?() == true { return }
        super.copy(sender)
    }
    private var keyObservers: [NSObjectProtocol] = []

    /// The fragments draw the selection (`NSTextLayoutFragment.drawSelection`): AppKit's own view for it lies beneath
    /// them, hidden by card fills, and it reaches past a bubble's edge. It has no public type, hence the name check.
    func hideSystemSelection() {
        for view in subviews where !view.isHidden && String(describing: type(of: view)).hasSuffix("TextSelectionView") { view.isHidden = true }
    }

    override func layout() {
        super.layout()
        hideSystemSelection()
    }

    override func becomeFirstResponder() -> Bool {
        defer { onFocusChange?() }
        return super.becomeFirstResponder()
    }

    override func resignFirstResponder() -> Bool {
        defer { onFocusChange?() }
        return super.resignFirstResponder()
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        keyObservers.forEach(NotificationCenter.default.removeObserver)
        keyObservers = []
        guard let window else { return }
        for name in [NSWindow.didBecomeKeyNotification, NSWindow.didResignKeyNotification] {
            keyObservers.append(NotificationCenter.default.addObserver(forName: name, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.onFocusChange?() }
            })
        }
    }

    /// Sets the arrow when the mouse isn't over transcript text; true when it did.
    @discardableResult func arrowIfNeeded(_ event: NSEvent) -> Bool {
        guard let content = window?.contentView, let hit = content.hitTest(content.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow) else { return false }
        var view: NSView? = hit, hosted = false
        while let v = view {
            if v === self {
                if hosted { NSCursor.arrow.set() }
                return hosted
            }
            if v is ArrowCursorArea { hosted = true }
            view = v.superview
        }
        // Something on top of the transcript. Text fields (the composer) show their own I-beam.
        if hit is NSText || hit is NSTextField { return false }
        NSCursor.arrow.set()
        return true
    }

    /// A card's buttons (Allow, Deny, Undo…) are Piopio's action links in this text, and a text view ignores the click
    /// that brings its window forward: with Piopio behind another app, Allow did nothing the first time (2026-12-10).
    /// A button takes that click, so on an action link this view does too; anywhere else the click only activates the
    /// window, as before.
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool {
        if let event, actionLink(at: convert(event.locationInWindow, from: nil)) != nil { return true }
        return super.acceptsFirstMouse(for: event)
    }

    /// The Piopio action under this point (in this view's coordinates), if there's one.
    func actionLink(at point: NSPoint) -> TranscriptAction? {
        guard let layout = textLayoutManager, let content = layout.textContentManager, let storage = textStorage else { return nil }
        let p = CGPoint(x: point.x - textContainerOrigin.x, y: point.y - textContainerOrigin.y)
        guard let fragment = layout.textLayoutFragment(for: p) else { return nil }
        let frame = fragment.layoutFragmentFrame
        let local = CGPoint(x: p.x - frame.minX, y: p.y - frame.minY)
        guard let line = fragment.textLineFragments.first(where: { $0.typographicBounds.contains(local) }) else { return nil }
        let inLine = CGPoint(x: local.x - line.typographicBounds.minX, y: local.y - line.typographicBounds.minY)
        let index = content.offset(from: content.documentRange.location, to: fragment.rangeInElement.location) + line.characterIndex(for: inLine)
        // characterIndex(for:) gives the nearest edge between characters: the link may be the one before it.
        for i in [index, index - 1] where i >= 0 && i < storage.length {
            let link = storage.attribute(.link, at: i, effectiveRange: nil)
            if let url = (link as? URL) ?? (link as? String).flatMap(URL.init(string:)), let action = TranscriptAction(url: url) { return action }
        }
        return nil
    }

    override func mouseMoved(with event: NSEvent) {
        if !arrowIfNeeded(event) { super.mouseMoved(with: event) }
    }

    override func cursorUpdate(with event: NSEvent) {
        if !arrowIfNeeded(event) { super.cursorUpdate(with: event) }
    }
}

/// SwiftUI inside the transcript (cards, message buttons, the selection bar): an arrow, not the text view's I-beam,
/// which otherwise covers every view the text view hosts. Text inside that's selectable still sets its own cursor.
final class ArrowHostingView<Content: View>: NSHostingView<Content>, ArrowCursorArea {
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

final class DisclosureViewProvider: NSTextAttachmentViewProvider {
    private var card: DisclosureCard { (textAttachment as! DisclosureAttachment).card }

    override func loadView() {
        let card = self.card
        view = MainActor.assumeIsolated { ArrowHostingView(rootView: DisclosureCardView(card: card)) }
    }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: NSTextLocation, textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        let width = textContainer?.size.width ?? proposedLineFragment.width
        return CGRect(x: 0, y: -6, width: width, height: card.height(width: width))
    }
}

/// Quiet collapsible card: chevron, verb, monospace detail, duration (docs/design 2a tool cards). Activity and thinking
/// are a single 12-pt line instead (docs/design v2), the activity opening to its tool cards.
struct DisclosureCardView: View {
    let card: DisclosureCard
    /// For nested cards: what relays a toggle to the line that holds them (it changes height).
    var relay: (@MainActor () -> Void)?

    var body: some View {
        if case .plan(let plan) = card.content { PlanCardView(plan: plan, expanded: card.expanded, toggle: toggle) }
        else if card.kind == .tool { toolCard } else { quietLine }
    }

    private func toggle() {
        guard !card.isEmpty else { return }
        card.expanded.toggle()
        card.toggledByReader = true
        if let relay { relay() } else { card.onToggle?(card) }
    }

    private func toggleSteps() {
        guard !card.todos.isEmpty else { return }
        card.stepsExpanded.toggle()
        card.stepsToggledByReader = true
        card.onStepsToggle?(card)
        if let relay { relay() } else { card.onToggle?(card) }
    }

    /// Unified 1-line header (collapsed by default from second 0 to completion):
    /// Left: focus/worked label + elapsed time + chevron (opens chronological thought + tool trace).
    /// Inline right next to it (when steps exist): "◌ 2/5 steps" pill (opens the checklist card).
    private var quietLine: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Button(action: toggle) {
                    HStack(spacing: 5) {
                        if card.working {
                            RunningRing()
                        } else if card.waiting, card.todos.isEmpty {
                            WaitingDot()
                        } else if card.failure != nil {
                            Circle().fill(Color(nsColor: DS.red)).frame(width: 7, height: 7).accessibilityHidden(true)
                        }
                        if card.working {
                            Text(card.title)
                                .foregroundStyle(Color(nsColor: card.expanded ? DS.fg : DS.fg2))
                                .lineLimit(1).truncationMode(.tail)
                            if let startedAt = card.startedAt {
                                LiveElapsedText(since: startedAt)
                            }
                        } else if let worked = card.workedLabel {
                            Text(worked)
                                .foregroundStyle(Color(nsColor: card.expanded ? DS.fg : DS.fg3))
                                .lineLimit(1).truncationMode(.tail)
                        } else if card.parts.isEmpty {
                            Text(card.title).foregroundStyle(Color(nsColor: DS.fg3)).lineLimit(1).truncationMode(.tail)
                        } else {
                            Text(Self.line(card.parts)).lineLimit(1).truncationMode(.tail)
                        }
                        if !card.working, let failure = card.failure {
                            Text("· \(failure)").foregroundStyle(Color(nsColor: DS.red)).lineLimit(1).truncationMode(.middle)
                                .accessibilityLabel("Failed: \(failure)")
                        }
                        if !card.isEmpty {
                            Image(systemName: card.expanded ? "chevron.down" : "chevron.right")
                                .font(.system(size: 8.5, weight: .semibold))
                                .foregroundStyle(Color(nsColor: DS.fg3))
                        }
                    }
                    .font(.system(size: 13))
                    .frame(height: card.lineHeight)
                    .contentShape(Rectangle())
                    .help(card.parts.compactMap(\.help).joined(separator: "\n"))
                }
                .buttonStyle(.plain)

                if !card.todos.isEmpty {
                    StepsPillButton(todos: card.todos, waiting: card.waiting, open: card.stepsExpanded, action: toggleSteps)
                }

                Spacer(minLength: 0)
                if !card.images.isEmpty { StepImagesView(images: card.images) { card.onAction?($0) } }
            }

            if card.stepsExpanded, !card.todos.isEmpty {
                StepsChecklistCard(
                    todos: card.todos,
                    working: card.working,
                    waiting: card.waiting,
                    openDetails: card.openStepDetails,
                    onToggleDetail: { title in
                        if card.openStepDetails.contains(title) { card.openStepDetails.remove(title) }
                        else { card.openStepDetails.insert(title) }
                        card.onStepsToggle?(card)
                        if let relay { relay() } else { card.onToggle?(card) }
                    }
                )
                .padding(.top, 6)
            }

            if card.expanded, !card.isEmpty {
                let topPad: CGFloat = (card.stepsExpanded && !card.todos.isEmpty) ? 8 : 4
                switch card.content {
                case .cards where card.soleCommand != nil:
                    // One command: its command and output, nothing repeating the line.
                    if let only = card.soleCommand {
                        DisclosureCardView(card: only, relay: { [card] in card.onToggle?(card) }).expandedBody.padding(.top, topPad)
                    }
                case .cards(let cards):
                    // The log (docs/design/activity): steps in the order they happened, on a thin rail.
                    VStack(alignment: .leading, spacing: DisclosureCard.logSpacing) {
                        ForEach(Array(cards.enumerated()), id: \.offset) { _, child in
                            LogStepView(card: child, relay: { [card] in card.onToggle?(card) })
                                .frame(height: child.logHeight(width: card.measuredWidth))
                                .onAppear { child.onAction = card.onAction }
                        }
                    }
                    .padding(.top, topPad)
                    .background(alignment: .topLeading) {
                        Rectangle().fill(Color(nsColor: DS.line)).frame(width: 1).padding(.leading, 7.5).padding(.vertical, 13)
                    }
                case .text(let text), .terminal(let text):
                    // A thought on its own: small and grey, under a hairline rule.
                    ScrollView {
                        Text(text.trimmingCharacters(in: .whitespacesAndNewlines)).font(.system(size: 13)).lineSpacing(2).foregroundStyle(Color(nsColor: DS.fg3)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, DisclosureCard.thoughtInset).padding(.vertical, 4)
                    }
                    .overlay(alignment: .leading) { Rectangle().fill(Color(nsColor: DS.line)).frame(width: 1) }
                case .diff, .plan: EmptyView()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// The activity line as one run of text: "Thought for 4s, read documento-random.md, ran a command". Names a shade
    /// darker, no boxes; an edit's +N in green.
    static func line(_ parts: [ActivityPart]) -> AttributedString {
        var out = AttributedString()
        func add(_ text: String, _ color: NSColor, mono: Bool = false) {
            var run = AttributedString(text)
            run.foregroundColor = Color(nsColor: color)
            if mono { run.font = .system(size: 12, design: .monospaced) }
            out += run
        }
        for (i, part) in parts.enumerated() {
            add((i == 0 ? "" : ", ") + part.text, part.warning ? DS.fg2 : DS.fg3)
            if let chip = part.chip { add(" ", DS.fg3); add(chip, DS.fg2) }
            if let added = part.added { add(" +\(added)", DS.green, mono: true) }
        }
        return out
    }

    private var toolCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: toggle) {
                HStack(spacing: 8) {
                    if card.working { RunningRing() }
                    if card.waiting { WaitingDot() }
                    Text(card.title).font(.system(size: 12)).foregroundStyle(Color(nsColor: card.failed ? DS.fg : DS.fg3))
                        .lineLimit(1).truncationMode(.tail)
                    if !card.detail.isEmpty {
                        Text(card.detail)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundStyle(Color(nsColor: DS.fg2))
                            .lineLimit(1)
                            .truncationMode(.middle)
                    }
                    Spacer(minLength: 8)
                    if card.added > 0 { Text("+\(card.added)").font(.system(size: 12, weight: .medium)).foregroundStyle(Color(nsColor: DS.green)).monospacedDigit() }
                    if card.removed > 0 { Text("−\(card.removed)").font(.system(size: 12, weight: .medium)).foregroundStyle(Color(nsColor: DS.red)).monospacedDigit() }
                    if !card.trailing.isEmpty {
                        Text(card.trailing).font(.system(size: 12)).foregroundStyle(Color(nsColor: card.failed ? DS.fg2 : DS.fg3)).monospacedDigit()
                    }
                    if let action = card.action {
                        Button(action.title) { card.onAction?(action.action) }
                            .buttonStyle(.plain)
                            .font(.system(size: 12, weight: .medium))
                            .foregroundStyle(Color(nsColor: DS.accent))
                    }
                    if !card.isEmpty {
                        Image(systemName: card.expanded ? "chevron.down" : "chevron.right").font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color(nsColor: DS.fg3))
                    }
                }
                .frame(height: DisclosureCard.collapsedHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if card.expanded && !card.isEmpty { expandedBody }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    /// A tool card's open body: its diff, terminal output or text, in a white card with a hairline like code blocks
    /// and tables (docs/design/code-blocks, A), not a grey box.
    var expandedBody: some View {
        let shape = RoundedRectangle(cornerRadius: DS.Radius.code, style: .continuous)
        return Group {
            switch card.content {
            case .diff: diff
            case .terminal(let text): scrolling(text)
            case .text(let text): scrolling(text)
            case .cards, .plan: EmptyView()
            }
        }
        .background(Color(nsColor: DS.card), in: shape)
        .clipShape(shape)
        .overlay(shape.strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
    }

    private func scrolling(_ text: String) -> some View {
        ScrollView {
            Text(text)
                .font(card.kind == .tool ? .system(size: 11.5, design: .monospaced) : .system(size: 12))
                .foregroundStyle(Color(nsColor: DS.fg2))
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
        }
    }

    private var diff: some View {
        let (lines, hidden) = card.visibleDiff
        return VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                HStack(spacing: 0) {
                    Text(marker(line.kind)).frame(width: 18, alignment: .center).foregroundStyle(Color(nsColor: DS.fg3))
                    Text(line.text.isEmpty ? " " : line.text).lineLimit(1).truncationMode(.tail)
                        .foregroundStyle(Color(nsColor: line.kind == .hunk ? DS.fg3 : DS.fg))
                    Spacer(minLength: 0)
                }
                .font(.system(size: 11.5, design: .monospaced))
                .frame(height: DisclosureCard.diffRowHeight)
                .background(background(line.kind))
            }
            if hidden > 0 {
                Button {
                    card.showAll = true
                    if let relay { relay() } else { card.onToggle?(card) }
                } label: {
                    Text("… \(hidden) more lines").font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color(nsColor: DS.fg3))
                        .padding(.leading, 18).frame(height: 24).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 5)
        .textSelection(.enabled)
    }

    private func marker(_ kind: DiffLine.Kind) -> String {
        switch kind {
        case .added: "+"
        case .removed: "−"
        default: ""
        }
    }

    private func background(_ kind: DiffLine.Kind) -> Color {
        switch kind {
        case .added: Color(nsColor: DS.addbg)
        case .removed: Color(nsColor: DS.delbg)
        default: .clear
        }
    }
}

/// One step of an activity log: a glyph on the rail, the verb and its object, and on the right how it ended
/// (+N, exit code, duration). Open or Copy show while pointing at it. A thought shows two lines and "Show all".
struct LogStepView: View {
    let card: DisclosureCard
    var relay: (@MainActor () -> Void)?
    @State private var hovering = false

    var body: some View {
        if card.kind == .divider { dividerRow }
        else if card.kind == .thinking { thought }
        else { step }
    }

    private var dividerRow: some View {
        HStack(spacing: 8) {
            Text(card.title)
                .font(.system(size: 11.5, weight: .medium))
                .foregroundStyle(Color(nsColor: DS.fg2))
                .lineLimit(1).truncationMode(.tail)
            Rectangle().fill(Color(nsColor: DS.line)).frame(height: 0.5)
        }
        .padding(.leading, DisclosureCard.logIndent)
        .frame(height: 24)
    }

    private func changed() { if let relay { relay() } else { card.onToggle?(card) } }

    private var glyph: some View {
        Group {
            if card.working { RunningRing() }
            else if card.waiting { WaitingDot() }
            else {
                Image(systemName: card.failed ? "xmark" : card.glyph)
                    .font(.system(size: 10.5, weight: card.failed ? .bold : .regular))
                    .foregroundStyle(Color(nsColor: card.failed ? DS.red : DS.fg3))
            }
        }
        .frame(width: 16, height: 18)
        .background(Color(nsColor: DS.win))
        .frame(width: 16, height: DisclosureCard.collapsedHeight)
    }

    private var thought: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                glyph
                Text(card.title).font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg3))
                Spacer(minLength: 0)
            }
            .frame(height: DisclosureCard.collapsedHeight)
            Group {
                if card.showAll {
                    ScrollView { thoughtText }.frame(maxHeight: 360)
                } else {
                    thoughtText.lineLimit(2).truncationMode(.tail)
                }
            }
            .padding(.leading, DisclosureCard.logIndent)
            if card.thoughtNeedsMore {
                Button(card.showAll ? "Show less" : "Show all") {
                    card.showAll.toggle()
                    changed()
                }
                .buttonStyle(.plain)
                .font(.system(size: 12))
                .foregroundStyle(Color(nsColor: hovering ? DS.fg2 : DS.fg3))
                .onHover { hovering = $0 }
                .padding(.leading, DisclosureCard.logIndent)
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var thoughtText: some View {
        Text(card.body).font(.system(size: 13)).lineSpacing(2).foregroundStyle(Color(nsColor: card.narration ? DS.fg2 : DS.fg3))
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var step: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                guard !card.isEmpty else { return }
                card.expanded.toggle()
                card.toggledByReader = true
                changed()
            } label: {
                HStack(spacing: 10) {
                    glyph
                    HStack(spacing: 7) {
                        Text(card.title).font(.system(size: 12)).foregroundStyle(Color(nsColor: card.failed ? DS.fg2 : DS.fg3))
                            .lineLimit(1).truncationMode(.tail)
                        if !card.detail.isEmpty {
                            Text(card.detail).font(.system(size: 12, design: .monospaced)).foregroundStyle(Color(nsColor: DS.fg2))
                                .lineLimit(1).truncationMode(card.truncateTail ? .tail : .middle)
                        }
                        if card.sandboxed {
                            Image(systemName: "shield")
                                .font(.system(size: 10))
                                .foregroundStyle(Color(nsColor: DS.fg3))
                                .help("Ran automatically in sandbox")
                        }
                    }
                    Spacer(minLength: 8)
                    if let action = card.action, hovering {
                        Button(action.title) { card.onAction?(action.action) }
                            .buttonStyle(.plain)
                            .font(.system(size: 12))
                            .foregroundStyle(Color(nsColor: DS.fg2))
                    }
                    if card.added > 0 { Text("+\(card.added)").font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color(nsColor: DS.green)) }
                    if card.removed > 0 { Text("−\(card.removed)").font(.system(size: 11.5, design: .monospaced)).foregroundStyle(Color(nsColor: DS.red)) }
                    // A simulator step's picture, with a ring where it touched (round 2, 3B); a click opens it large.
                    if !card.images.isEmpty { StepImagesView(images: card.images) { card.onAction?($0) } }
                    if !card.trailing.isEmpty {
                        Text(card.trailing).font(.system(size: 12)).foregroundStyle(Color(nsColor: card.failed ? DS.red : DS.fg3)).monospacedDigit().fixedSize()
                    }
                    if !card.isEmpty {
                        Image(systemName: card.expanded ? "chevron.down" : "chevron.right").font(.system(size: 8.5, weight: .semibold)).foregroundStyle(Color(nsColor: DS.fg3))
                            .frame(width: 10)
                    }
                }
                .frame(height: card.images.isEmpty ? DisclosureCard.collapsedHeight : DisclosureCard.imageLineHeight)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .onHover { hovering = $0 }
            if card.expanded && !card.isEmpty {
                DisclosureCardView(card: card, relay: relay).expandedBody
                    .padding(.leading, DisclosureCard.logIndent)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The checklist card's sizes: drawn by `StepsChecklistCard` and measured by `DisclosureCard.checklistHeight`, so the
/// line's height matches what's drawn.
enum StepsChecklistMetrics {
    static let cardPaddingH: CGFloat = 14
    static let cardPaddingV: CGFloat = 8
    static let rowSpacing: CGFloat = 2
    static let rowPaddingV: CGFloat = 5
    static let marker: CGFloat = 16
    static let markerTop: CGFloat = 2
    static let markerGap: CGFloat = 10
    static let detailSpacing: CGFloat = 3
    static var titleFont: NSFont { .systemFont(ofSize: 13, weight: .medium) }
    static var detailFont: NSFont { .systemFont(ofSize: 12) }
}

/// What the reader opened of a plan's checklist: the card, and which steps show their sentence.
public struct StepsOpen: Sendable, Equatable {
    public var expanded: Bool
    public var details: Set<String>
}

/// Ticking elapsed time beside a live focus line, paused when the window is inactive.
private struct LiveElapsedText: View {
    let since: Date
    @Environment(\.controlActiveState) private var activeState

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let elapsed = ctx.date.timeIntervalSince(since)
            if elapsed >= 1 {
                Text(ToolWords.elapsedShort(elapsed))
                    .font(.system(size: 12).monospacedDigit())
                    .foregroundStyle(Color(nsColor: DS.fg3))
                    .fixedSize()
            }
        }
        .opacity(activeState == .inactive ? 0.7 : 1)
    }
}

/// Inline "◌ 2/5 steps" pill on the turn header; opens/closes the checklist card independently of the trace.
private struct StepsPillButton: View {
    let todos: [Todo]
    let waiting: Bool
    let open: Bool
    let action: () -> Void
    @State private var hovering = false

    private var done: Int { todos.filter { $0.status == .done }.count }

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if waiting {
                    WaitingDot()
                } else {
                    StepProgressRing(done: done, total: todos.count, active: open)
                }
                Text("\(done)/\(todos.count) \(todos.count == 1 ? "step" : "steps")")
                    .font(.system(size: 12, weight: .medium).monospacedDigit())
                    .foregroundStyle(Color(nsColor: open ? DS.fg : DS.fg2))
                    .fixedSize()
            }
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(Capsule().fill(Color(nsColor: (open || hovering) ? DS.chip : .clear)))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(open ? "Hide steps" : "Show steps")
        .accessibilityLabel("\(done) of \(todos.count) steps")
        .accessibilityValue(open ? "Expanded" : "Collapsed")
    }
}

/// Compact 13pt progress ring (checkmark circle when all steps are done).
private struct StepProgressRing: View {
    let done: Int
    let total: Int
    let active: Bool

    var body: some View {
        let fraction = total > 0 ? Double(done) / Double(total) : 0
        ZStack {
            if total > 0, done >= total {
                Circle().strokeBorder(Color(nsColor: active ? DS.fg : DS.fg2), lineWidth: 1.3)
                Image(systemName: "checkmark")
                    .font(.system(size: 7, weight: .bold))
                    .foregroundStyle(Color(nsColor: active ? DS.fg : DS.fg2))
            } else {
                Circle().strokeBorder(Color(nsColor: DS.line), lineWidth: 1.5)
                Circle()
                    .trim(from: 0, to: max(0.06, fraction))
                    .stroke(Color(nsColor: active ? DS.fg : DS.fg2), style: StrokeStyle(lineWidth: 1.5, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
        }
        .frame(width: 13, height: 13)
    }
}

/// Clean rounded checklist card shown inline under the turn header when the reader opens "N/M steps".
private struct StepsChecklistCard: View {
    let todos: [Todo]
    let working: Bool
    let waiting: Bool
    let openDetails: Set<String>
    let onToggleDetail: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: StepsChecklistMetrics.rowSpacing) {
            ForEach(Array(todos.enumerated()), id: \.offset) { _, todo in
                StepChecklistRow(
                    todo: todo,
                    working: working,
                    waitingOnUser: waiting && (todo.status == .inProgress || todo.status == .waiting),
                    detailOpen: openDetails.contains(todo.text),
                    onToggle: {
                        guard let d = todo.detail, !d.isEmpty else { return }
                        onToggleDetail(todo.text)
                    }
                )
            }
        }
        .padding(.horizontal, StepsChecklistMetrics.cardPaddingH)
        .padding(.vertical, StepsChecklistMetrics.cardPaddingV)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: DS.card), in: RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: DS.Radius.card, style: .continuous).strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
    }
}

private struct StepChecklistRow: View {
    let todo: Todo
    let working: Bool
    let waitingOnUser: Bool
    let detailOpen: Bool
    let onToggle: () -> Void
    @State private var hovering = false

    private var hasDetail: Bool { !(todo.detail ?? "").isEmpty }
    private var isActive: Bool { todo.status == .inProgress || todo.status == .waiting }

    var body: some View {
        Button(action: onToggle) {
            HStack(alignment: .top, spacing: StepsChecklistMetrics.markerGap) {
                marker.padding(.top, StepsChecklistMetrics.markerTop)
                VStack(alignment: .leading, spacing: StepsChecklistMetrics.detailSpacing) {
                    Text(todo.text)
                        .font(.system(size: 13, weight: isActive ? .medium : .regular))
                        .foregroundStyle(Color(nsColor: todo.status == .done ? DS.fg3 : isActive ? DS.fg : DS.fg2))
                        .fixedSize(horizontal: false, vertical: true)
                    if detailOpen, let detail = todo.detail, !detail.isEmpty {
                        Text(detail)
                            .font(.system(size: 12))
                            .foregroundStyle(Color(nsColor: DS.fg2))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 8)
                if waitingOnUser {
                    Text("waiting for you")
                        .font(.system(size: 12))
                        .foregroundStyle(Color(nsColor: DS.fg2))
                        .fixedSize()
                } else if todo.status == .waiting {
                    Text("waiting")
                        .font(.system(size: 12))
                        .foregroundStyle(Color(nsColor: DS.fg3))
                        .fixedSize()
                }
            }
            .padding(.horizontal, 6)
            .padding(.vertical, StepsChecklistMetrics.rowPaddingV)
            .background(RoundedRectangle(cornerRadius: DS.Radius.row, style: .continuous).fill(Color(nsColor: (hovering && hasDetail) ? DS.chip : .clear)))
            .padding(.horizontal, -6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .onHover { hovering = $0 }
        .help(hasDetail && !detailOpen ? (todo.detail ?? "") : "")
    }

    @ViewBuilder private var marker: some View {
        Group {
            if waitingOnUser {
                WaitingDot()
            } else {
                switch todo.status {
                case .done:
                    ZStack {
                        Circle().strokeBorder(Color(nsColor: DS.fg3), lineWidth: 1.2)
                        Image(systemName: "checkmark")
                            .font(.system(size: 7.5, weight: .bold))
                            .foregroundStyle(Color(nsColor: DS.fg3))
                    }
                    .frame(width: 15, height: 15)
                case .inProgress:
                    if working {
                        RunningRing(size: 13)
                    } else {
                        Circle().strokeBorder(Color(nsColor: DS.fg), lineWidth: 1.8)
                            .frame(width: 14, height: 14)
                    }
                case .waiting:
                    Image(systemName: "pause")
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(Color(nsColor: DS.fg2))
                        .frame(width: 15, height: 15)
                case .pending:
                    Circle().strokeBorder(Color(nsColor: DS.fg3).opacity(0.55), lineWidth: 1.25)
                        .frame(width: 15, height: 15)
                }
            }
        }
        .frame(width: StepsChecklistMetrics.marker, height: StepsChecklistMetrics.marker)
    }
}

/// The running mark (docs/design/grey): a 10pt grey ring with a turning gap.
public struct RunningRing: View {
    var size: CGFloat

    public init(size: CGFloat = 10) { self.size = size }

    public var body: some View {
        Circle()
            .trim(from: 0.12, to: 1)
            .stroke(Color(nsColor: DS.fg3), style: StrokeStyle(lineWidth: 1.4, lineCap: .round))
            .frame(width: size - 1.4, height: size - 1.4)
            .turning(period: 1)
            .frame(width: size, height: size)
            .accessibilityLabel("Running")
    }
}

/// Turns its content once per `period`, read from the clock. Not a `repeatForever` animation: that one never finishes,
/// and one outlived its ring in the sidebar, redrawing the window every frame (about 45% CPU while idle, 2026-11-26).
/// It holds still while another app is in front, as piopio does.
struct Turning: ViewModifier {
    let period: Double
    @Environment(\.controlActiveState) private var activeState

    func body(content: Content) -> some View {
        TimelineView(.animation(minimumInterval: 1 / 30, paused: activeState == .inactive)) { timeline in
            let turn = timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: period) / period
            content.rotationEffect(.degrees(turn * 360))
        }
    }
}

extension View {
    /// A spinner's turn (`Turning`).
    func turning(period: Double) -> some View { modifier(Turning(period: period)) }
}

/// Images a turn's steps returned (screenshots it read), at the end of its activity line: small rounded thumbnails,
/// the last few if there are many. A click opens the image, with all of them a step away in the viewer.
struct StepImagesView: View {
    let images: [CardImage]
    let open: @MainActor (TranscriptAction) -> Void
    static let shown = 3

    var body: some View {
        HStack(spacing: 6) {
            let hidden = max(0, images.count - Self.shown)
            if hidden > 0 {
                Text("+\(hidden)").font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg3)).monospacedDigit()
            }
            ForEach(images.suffix(Self.shown), id: \.self) { image in
                Button { open(.openAttachment(stored: image.stored, among: images.map(\.stored))) } label: { StepThumbnail(url: image.url, markX: image.markX, markY: image.markY) }
                    .buttonStyle(.plain)
                    .help("Open \(image.name)")
                    .accessibilityLabel("Image \(image.name)")
            }
        }
    }
}

/// One thumbnail, read small from the kept file (cached across re-renders).
struct StepThumbnail: View {
    let url: URL
    var markX: Double? = nil
    var markY: Double? = nil
    @State private var image: NSImage?
    static let size = CGSize(width: 52, height: 34)

    /// A tall picture (a phone's screen) is shown whole, as tall as the box and as narrow as it needs; a wide one fills it.
    private var frame: CGSize {
        guard let image, image.size.height > image.size.width, image.size.height > 0 else { return Self.size }
        return CGSize(width: max(12, Self.size.height * image.size.width / image.size.height), height: Self.size.height)
    }
    nonisolated(unsafe) private static let cache = NSCache<NSString, NSImage>()

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous).fill(Color(nsColor: DS.chip))
            if let image {
                Image(nsImage: image).resizable().aspectRatio(contentMode: .fill)
                    .frame(width: frame.width, height: frame.height)
            } else {
                Image(systemName: "photo").font(.system(size: 11)).foregroundStyle(Color(nsColor: DS.fg3))
            }
            if let markX, let markY, image != nil {
                Circle().strokeBorder(Color.white, lineWidth: 1.5)
                    .shadow(color: Color(nsColor: DS.accent).opacity(0.8), radius: 1.5)
                    .frame(width: 7, height: 7)
                    .position(x: markX * frame.width, y: markY * frame.height)
            }
        }
        .frame(width: frame.width, height: frame.height)
        .clipShape(RoundedRectangle(cornerRadius: 6, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 6, style: .continuous).strokeBorder(Color(nsColor: DS.line), lineWidth: 0.5))
        .contentShape(Rectangle())
        .task(id: url) { image = await Self.load(url) }
    }

    /// The image read at most `maxPixel` on its longer side (cached per file and size).
    static func load(_ url: URL, maxPixel: Int = 160) async -> NSImage? {
        let key = "\(maxPixel) \(url.path)" as NSString
        if let hit = cache.object(forKey: key) { return hit }
        let image = await Task.detached(priority: .utility) { () -> NSImage? in
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: maxPixel,
            ]
            guard let cg = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
            return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
        }.value
        if let image { cache.setObject(image, forKey: key) }
        return image
    }
}
