import Foundation

// Comments on what you see (docs/spec/71).

/// A message of comments as the engine writes it (packages/engine/src/comments.ts `compose`), read back for the
/// transcripts, the Mac's and the phone's: "3 comments on Settings · B" and a line per comment, the crops beside it as
/// any message's images.
public enum CommentMessage {
    public struct Row: Equatable, Sendable {
        public var n: Int
        public var text: String
        public var reply: Bool
    }

    public static func parse(_ text: String) -> (title: String, rows: [Row])? {
        let lines = text.components(separatedBy: "\n")
        guard let head = lines.first, let m = head.wholeMatch(of: /(\d+) comments? on «(.+)» \((.+)\):/) else { return nil }
        var rows: [Row] = []
        for line in lines.dropFirst() where line.hasPrefix("[c") {
            if let r = line.wholeMatch(of: /\[c(\d+)\] your reply, in the thread of c\d+ \(.*\): «(.*)»/), let n = Int(r.1) {
                rows.append(Row(n: n, text: String(r.2), reply: true))
            } else if let r = line.wholeMatch(of: /\[c(\d+)\] on .*?(?: «[^»]*»)?(?: \([^)]*\))?: «(.*)»/), let n = Int(r.1) {
                rows.append(Row(n: n, text: String(r.2), reply: false))
            }
        }
        guard !rows.isEmpty, rows.count == Int(m.1) else { return nil }
        return (String(m.2), rows)
    }

    /// What the bubble says.
    public static func summary(_ text: String) -> String? {
        guard let (title, rows) = parse(text) else { return nil }
        let head = rows.count == 1 ? "1 comment on \(title)" : "\(rows.count) comments on \(title)"
        return ([head] + rows.map { "\($0.n) · \($0.reply ? "reply: " : "")\($0.text)" }).joined(separator: "\n")
    }
}
