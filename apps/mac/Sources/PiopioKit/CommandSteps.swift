import Foundation

/// A long command as the steps its permission card lists, one per line (docs/spec/05 §6): split where the shell runs
/// one after another (`&&`, `||`, `;`), never inside quotes. Every character of the command is still shown.
public struct CommandStep: Hashable, Sendable {
    /// What joins it to the one before: "&&", "||", ";", or nothing for the first.
    public let joiner: String
    public let text: String

    /// nil when it reads better, or can only be read right, as it was written: a short command, a single one, one with
    /// lines of its own, or shell syntax this doesn't follow (a subshell, a loop, a here-document, an open quote).
    public static func steps(in command: String, longerThan limit: Int = 60) -> [CommandStep]? {
        let command = command.trimmingCharacters(in: .whitespacesAndNewlines)
        guard command.count > limit, !command.contains(where: \.isNewline) else { return nil }
        var steps: [CommandStep] = [], text = "", joiner = "", quote: Character?
        let all = Array(command)
        var i = 0
        func close() -> Bool {
            let step = text.trimmingCharacters(in: .whitespaces)
            guard !step.isEmpty, !blocks.contains(step.prefix { !$0.isWhitespace }.description) else { return false }
            steps.append(CommandStep(joiner: joiner, text: step))
            text = ""
            return true
        }
        while i < all.count {
            let ch = all[i], next = i + 1 < all.count ? all[i + 1] : nil
            if ch == "\\", quote != "'", let next { text.append(ch); text.append(next); i += 2; continue }
            if let open = quote { if ch == open { quote = nil }; text.append(ch); i += 1; continue }
            if ch == "'" || ch == "\"" { quote = ch; text.append(ch); i += 1; continue }
            if "(){}`#".contains(ch) || (ch == "<" && next == "<") { return nil }
            let pair = (ch == "&" && next == "&") || (ch == "|" && next == "|")
            if pair || ch == ";" {
                // A command's last ";" ends it: nothing follows.
                guard close() else { return nil }
                joiner = pair ? "\(ch)\(ch)" : ";"
                i += pair ? 2 : 1
                continue
            }
            text.append(ch)
            i += 1
        }
        guard quote == nil, close(), steps.count > 1 else { return nil }
        return steps
    }

    /// Words that open or close a block: split at its ";", a loop would read as loose commands.
    private static let blocks: Set<String> = ["for", "while", "until", "if", "then", "else", "elif", "fi", "do", "done", "case", "esac", "select", "function", "[["]
}
