import AppKit
import SwiftUI

/// A text to edit where it's read, as tall as what it holds. SwiftUI's TextEditor puts the cursor at the end as it loads
/// and scrolls to it, which hid who an email goes to (docs/spec/59 §12): this one scrolls only while you're in it.
struct GrowingTextArea: NSViewRepresentable {
    @Binding var text: String
    let label: String
    /// You entered it, or left it.
    let focused: (Bool) -> Void

    static let attributes: [NSAttributedString.Key: Any] = {
        let p = NSMutableParagraphStyle()
        p.lineSpacing = 4
        return [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: DS.fg, .paragraphStyle: p]
    }()

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> Area {
        let container = NSTextContainer(size: NSSize(width: 0, height: CGFloat.greatestFiniteMagnitude))
        container.lineFragmentPadding = 0
        let manager = NSLayoutManager(), storage = NSTextStorage()
        manager.addTextContainer(container)
        storage.addLayoutManager(manager)
        let view = Area(frame: .zero, textContainer: container)
        view.drawsBackground = false
        view.isRichText = false
        view.allowsUndo = true
        view.isVerticallyResizable = false
        view.textContainerInset = .zero
        view.defaultParagraphStyle = Self.attributes[.paragraphStyle] as? NSParagraphStyle
        view.typingAttributes = Self.attributes
        view.delegate = context.coordinator
        view.setAccessibilityLabel(label)
        view.show(text)
        return view
    }

    func updateNSView(_ view: Area, context: Context) {
        context.coordinator.parent = self
        view.focused = { on in Task { @MainActor in context.coordinator.parent.focused(on) } }
        if view.string != text, !view.hasMarkedText() { view.show(text) }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView view: Area, context: Context) -> CGSize? {
        guard let width = proposal.width, width > 0, width.isFinite else { return nil }
        return CGSize(width: width, height: view.height(for: width))
    }

    @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: GrowingTextArea
        init(_ parent: GrowingTextArea) { self.parent = parent }

        func textDidChange(_ note: Notification) {
            if let view = note.object as? NSTextView { parent.text = view.string }
        }

        /// Tab goes on to the next field, as in the ones above.
        func textView(_ view: NSTextView, doCommandBy command: Selector) -> Bool {
            switch command {
            case #selector(NSResponder.insertTab(_:)): view.window?.selectNextKeyView(nil); return true
            case #selector(NSResponder.insertBacktab(_:)): view.window?.selectPreviousKeyView(nil); return true
            default: return false
            }
        }
    }

    final class Area: NSTextView {
        var focused: ((Bool) -> Void)?

        /// Another text, with the cursor where it was, or at the start.
        func show(_ text: String) {
            let at = min(selectedRange().location, (text as NSString).length)
            textStorage?.setAttributedString(NSAttributedString(string: text, attributes: GrowingTextArea.attributes))
            setSelectedRange(NSRange(location: window?.firstResponder === self ? at : 0, length: 0))
            undoManager?.removeAllActions(withTarget: textStorage as Any)
        }

        func height(for width: CGFloat) -> CGFloat {
            guard let container = textContainer, let manager = layoutManager else { return 0 }
            container.size = NSSize(width: width, height: .greatestFiniteMagnitude)
            manager.ensureLayout(for: container)
            let height = ceil(max(manager.usedRect(for: container).height, 20))
            // SwiftUI tries several widths: the text keeps the one it's shown at.
            if bounds.width > 0 { container.size.width = bounds.width }
            return height
        }

        override func setFrameSize(_ size: NSSize) {
            super.setFrameSize(size)
            if size.width > 0 { textContainer?.size.width = size.width }
        }

        override func scrollRangeToVisible(_ range: NSRange) {
            if window?.firstResponder === self { super.scrollRangeToVisible(range) }
        }

        override func becomeFirstResponder() -> Bool {
            let ok = super.becomeFirstResponder()
            if ok { focused?(true) }
            return ok
        }

        override func resignFirstResponder() -> Bool {
            let ok = super.resignFirstResponder()
            if ok { focused?(false) }
            return ok
        }
    }
}
