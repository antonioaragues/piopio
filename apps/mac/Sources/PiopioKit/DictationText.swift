import Foundation

/// The text side of dictation (docs/spec/42 §5): the words handed to the transcriber, spoken file names written as
/// files, and the guard that keeps Tidy from changing what you said (VO7). No audio here: the app's `Dictation` hears,
/// this decides what lands in the box.
public enum DictationText {
    /// The words a dictation is likely to hear, most specific first, without repeats (case ignored): your own words,
    /// then agents and people, then the project's files and folders, then the model names. Apple's transcriber takes
    /// a few hundred at most, so the list is cut at `limit`.
    public static func vocabulary(words: [String], agents: [String], people: [String], files: [String],
                                  models: [String], limit: Int = 300) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        for group in [words, agents, people, files, models] {
            for raw in group {
                let word = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                guard word.count >= 2, word.count <= 60, seen.insert(word.lowercased()).inserted else { continue }
                out.append(word)
                if out.count == limit { return out }
            }
        }
        return out
    }

    /// The names worth knowing in a project folder: its top-level entries, without hidden ones and the folders
    /// nobody says out loud (node_modules, build output).
    public static func projectNames(_ entries: [String]) -> [String] {
        let skip: Set<String> = ["node_modules", "build", "dist", "target", "Pods", "DerivedData", "vendor", "out"]
        return entries.filter { !$0.hasPrefix(".") && !skip.contains($0) }.sorted()
    }

    /// "sessions punto ts" → "sessions.ts" when the project has a file by that name (case ignored, as said); every
    /// other "punto" stays a word. Also "dot", for English. Only names in `files` change, so a sentence that says
    /// "punto" for a full stop is left alone.
    public static func joinSpokenFiles(_ text: String, files: [String]) -> String {
        var names: [String: String] = [:]
        for file in files {
            let base = (file as NSString).lastPathComponent
            guard base.contains(".") else { continue }
            names[base.lowercased()] = base
        }
        guard !names.isEmpty else { return text }
        var words = text.components(separatedBy: " ")
        var i = 0
        while i + 2 < words.count {
            let spoken = words[i + 1].lowercased()
            if spoken == "punto" || spoken == "dot" {
                let (stem, _) = split(words[i])
                let (ext, tail) = split(words[i + 2])
                if let name = names["\(stem)".lowercased() + "." + ext.lowercased()], !stem.isEmpty, !ext.isEmpty {
                    let lead = String(words[i].prefix(words[i].count - stem.count))
                    words.replaceSubrange(i...(i + 2), with: [lead + name + tail])
                    continue
                }
            }
            i += 1
        }
        return words.joined(separator: " ")
    }

    /// A word without what sticks to its end ("ts," → ("ts", ",")), and for the stem, without what sticks to its
    /// start ("(sessions" keeps "(" as lead in `joinSpokenFiles`).
    private static func split(_ word: String) -> (String, String) {
        let core = word.drop { !$0.isLetter && !$0.isNumber && $0 != "-" && $0 != "_" }
        var end = core.endIndex
        while end > core.startIndex, let last = core[core.index(before: end)...].first, !(last.isLetter || last.isNumber) {
            end = core.index(before: end)
        }
        return (String(core[core.startIndex..<end]), String(core[end...]))
    }

    /// What goes before dictated text so it reads as one sentence with what's already in the box: a space after a
    /// word or punctuation, nothing at the start or after a space or a new line.
    public static func lead(before previous: Character?) -> String {
        guard let previous else { return "" }
        return previous.isWhitespace ? "" : " "
    }

    /// Tidy's instructions (VO7): fillers, punctuation, capitals, code and lists, never meaning.
    public static let tidyInstructions = """
    You clean up dictated text so it reads as if typed. Remove filler words (eh, um, o sea, bueno at the start), \
    false starts and repeated words. Fix punctuation and capital letters. Write file names, commands and symbols as \
    they're typed (sessions.ts, @Contable, npm install). Turn a spoken list into a list. Keep the language and every \
    word that carries meaning. Never translate, summarize, answer, explain or add anything. Reply with the cleaned \
    text only.
    """

    /// Whether Tidy's result may replace the words as heard (VO7): not empty, not longer by more than two words, and
    /// at most a quarter of the words changed (two at least, for short dictations), counted on words without case,
    /// accents or punctuation, so punctuation and capitals are always allowed.
    public static func tidyIsFaithful(raw: String, tidied: String) -> Bool {
        let a = words(raw), b = words(tidied)
        guard !b.isEmpty else { return false }
        guard b.count <= a.count + 2 else { return false }
        return editDistance(a, b) <= max(2, a.count / 4)
    }

    static func words(_ text: String) -> [String] {
        let folded = text.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
        return folded.split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }

    static func editDistance(_ a: [String], _ b: [String]) -> Int {
        if a.isEmpty { return b.count }
        var previous = Array(0...b.count)
        for (i, x) in a.enumerated() {
            var row = [i + 1] + Array(repeating: 0, count: b.count)
            for (j, y) in b.enumerated() {
                row[j + 1] = min(previous[j + 1] + 1, row[j] + 1, previous[j] + (x == y ? 0 : 1))
            }
            previous = row
        }
        return previous[b.count]
    }

    /// The short name the capsule shows for a language: "ES" for es_ES, "EN" for en_US.
    public static func shortName(_ identifier: String) -> String {
        String(identifier.prefix { $0 != "_" && $0 != "-" }).uppercased()
    }
}
