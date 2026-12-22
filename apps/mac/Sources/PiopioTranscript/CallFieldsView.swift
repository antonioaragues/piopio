import PiopioKit
import SwiftUI

/// What a call would send or write, whole (docs/spec/59 WC1): each field with its label, then its text. Home's Waiting on
/// you and a chat's card show the same view. It's all plain text: nothing in it becomes a link (57 §7).
public struct CallFieldsView: View {
    let fields: [DecisionField]

    public init(_ fields: [DecisionField]) { self.fields = fields }

    static let label: CGFloat = 84

    public var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ForEach(fields.filter { $0.kind != .text }) { row($0) }
            ForEach(fields.filter { $0.kind == .text }) { long($0) }
        }
        .font(.system(size: 13))
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
    }

    private func row(_ f: DecisionField) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text(verbatim: f.label).foregroundStyle(Color(nsColor: DS.fg3)).frame(width: Self.label, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: f.value.words).foregroundStyle(Color(nsColor: DS.fg)).fontWeight(f.id == "subject" || f.id == "title" ? .medium : .regular)
                if let was = f.was, !was.words.isEmpty {
                    Text(verbatim: "Was \(was.words)").font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg3))
                }
                if let changed = f.changedByPiopio {
                    Text(verbatim: changed).font(.system(size: 12)).foregroundStyle(Color(nsColor: DS.fg2))
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    /// The text itself, under a hairline; one that isn't the main text says what it is.
    private func long(_ f: DecisionField) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Rectangle().fill(Color(nsColor: DS.line)).frame(height: 1).padding(.vertical, 3)
            if f.id != "body" && f.id != "text" { Text(verbatim: f.label).foregroundStyle(Color(nsColor: DS.fg3)) }
            Text(verbatim: f.value.words.isEmpty ? "(empty)" : f.value.words)
                .foregroundStyle(Color(nsColor: f.value.words.isEmpty ? DS.fg3 : DS.fg))
                .lineSpacing(4)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
