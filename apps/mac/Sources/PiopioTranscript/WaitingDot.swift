import AppKit
import SwiftUI

/// What waits for your answer (docs/design/waiting): a yolk dot, with an ink edge in light mode so it reads on white.
/// The only colour that means "your turn"; blue is for links and the caret, red for what failed.
public struct WaitingDot: View {
    private let size: CGFloat
    public init(size: CGFloat = 7) { self.size = size }

    public var body: some View {
        Circle().fill(Color(nsColor: DS.waiting))
            .overlay(Circle().strokeBorder(Color(nsColor: DS.waitingEdge), lineWidth: 1))
            .frame(width: size, height: size)
    }

    /// The same dot in the transcript's text, before a title.
    nonisolated static func text() -> NSAttributedString {
        NSAttributedString(string: "●  ", attributes: [
            .font: NSFont.systemFont(ofSize: 7), .foregroundColor: DS.waiting, .strokeColor: DS.waitingEdge, .strokeWidth: -10, .baselineOffset: 1.5,
        ])
    }
}
