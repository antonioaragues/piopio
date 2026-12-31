import AppKit
import PiopioKit

/// Puts dictation into a box's text view (docs/spec/42 §3): final words are inserted where the cursor was, as typing
/// would; the words that may still change are the text view's marked text, in grey, the way an input method shows
/// what it hasn't settled. The SwiftUI box sees only the final words. Tidy replaces what was dictated in one undoable
/// step, so ⌘Z gives back the words as heard.
@MainActor
final class TextViewDictation {
    private weak var view: NSTextView?
    private var heard = ""
    /// Where the dictated text starts, and its length so far (UTF-16, as NSTextView counts).
    private var start: Int?
    private var length = 0
    private var savedMarkedAttributes: [NSAttributedString.Key: Any]?

    init(_ view: NSTextView) {
        self.view = view
        savedMarkedAttributes = view.markedTextAttributes
        view.markedTextAttributes = [.foregroundColor: NSColor.tertiaryLabelColor]
    }

    /// The text view that has the keyboard: the key window's, or (Piopio in the background) any window's. Callers check
    /// that it holds their box's words.
    static func focusedTextView(in window: NSWindow? = NSApp.keyWindow) -> NSTextView? {
        if let view = window?.firstResponder as? NSTextView { return view }
        return NSApp.windows.lazy.compactMap { $0.isVisible ? $0.firstResponder as? NSTextView : nil }.first
    }

    /// The words so far: all the final ones, and the ones that may still change.
    func update(finals: String, volatile: String) {
        guard let view else { return }
        if finals.count > heard.count, finals.hasPrefix(heard) {
            insert(String(finals.dropFirst(heard.count)), into: view)
            heard = finals
        }
        let shown = (heard.isEmpty && !volatile.isEmpty ? lead(in: view) : "") + volatile
        view.setMarkedText(NSAttributedString(string: shown, attributes: [.foregroundColor: NSColor.tertiaryLabelColor]),
                           selectedRange: NSRange(location: (shown as NSString).length, length: 0),
                           replacementRange: NSRange(location: NSNotFound, length: 0))
    }

    /// Done listening: the grey words go (the last of them arrived as final), the text view is as it was.
    func finish() {
        guard let view else { return }
        if view.hasMarkedText() {
            view.setMarkedText("", selectedRange: NSRange(location: 0, length: 0), replacementRange: NSRange(location: NSNotFound, length: 0))
            view.unmarkText()
        }
        view.markedTextAttributes = savedMarkedAttributes
    }

    /// What was dictated, as it is in the text view now: nil if it's been edited since, so Tidy leaves it alone.
    var dictated: (range: NSRange, text: String)? {
        guard let view, let start, length > 0 else { return nil }
        let range = NSRange(location: start, length: length)
        let string = view.string as NSString
        guard NSMaxRange(range) <= string.length else { return nil }
        let text = string.substring(with: range)
        return text.trimmingCharacters(in: .whitespaces) == heard.trimmingCharacters(in: .whitespaces) ? (range, text) : nil
    }

    /// Replaces what was dictated with Tidy's version, as its own step in the text view's undo.
    @discardableResult
    func replaceDictated(with tidied: String) -> Bool {
        guard let view, let (range, text) = dictated else { return false }
        let leadKept = text.prefix { $0 == " " }
        let replacement = String(leadKept) + tidied
        guard replacement != text, view.shouldChangeText(in: range, replacementString: replacement) else { return false }
        view.breakUndoCoalescing()
        view.textStorage?.replaceCharacters(in: range, with: NSAttributedString(string: replacement, attributes: view.typingAttributes))
        view.didChangeText()
        view.undoManager?.setActionName("Tidy")
        view.breakUndoCoalescing()
        let end = range.location + (replacement as NSString).length
        view.setSelectedRange(NSRange(location: end, length: 0))
        length = (replacement as NSString).length
        heard = tidied
        return true
    }

    private func insert(_ words: String, into view: NSTextView) {
        guard !words.isEmpty else { return }
        let replacing = view.hasMarkedText() ? view.markedRange() : view.selectedRange()
        let text = (heard.isEmpty ? lead(in: view, at: replacing.location) : "") + words
        if start == nil { start = replacing.location }
        view.insertText(text, replacementRange: replacing)
        length += (text as NSString).length
    }

    /// A space before the first words when they'd touch the word before the cursor.
    private func lead(in view: NSTextView, at location: Int? = nil) -> String {
        let at = location ?? (view.hasMarkedText() ? view.markedRange().location : view.selectedRange().location)
        let string = view.string as NSString
        guard at > 0, at <= string.length else { return "" }
        let previous = string.substring(with: NSRange(location: at - 1, length: 1)).first
        return DictationText.lead(before: previous)
    }
}
