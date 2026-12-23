import AppKit
import SwiftUI

/// SwiftUI host for a `TranscriptDocument`.
public struct TranscriptView: View {
    let document: TranscriptDocument

    public init(document: TranscriptDocument) { self.document = document }

    /// Keyed by its document, which owns the scroll view: another one (an agent moved to your cloud with its chat open)
    /// is another view. Without it the page kept showing the old one, and what you wrote seemed lost.
    public var body: some View { DocumentScroll(document: document).id(ObjectIdentifier(document)) }
}

private struct DocumentScroll: NSViewRepresentable {
    let document: TranscriptDocument

    func makeNSView(context: Context) -> NSScrollView { document.scrollView }
    func updateNSView(_ nsView: NSScrollView, context: Context) {}
}
