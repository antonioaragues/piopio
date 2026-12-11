import Foundation

/// CHANGELOG.md, bundled in the app: one section per version, newest first, each headed "## <version> · <date>"
/// (the date is optional). scripts/release.sh reads the same headings for an update's notes.
public struct Changelog: Sendable, Equatable {
    public struct Release: Sendable, Equatable, Identifiable {
        public var version: String
        public var date: String?
        /// The section's Markdown, without its heading.
        public var notes: String
        public var id: String { version }
    }

    /// Newest first, as written.
    public var releases: [Release]

    public init(markdown: String) {
        var releases: [Release] = []
        var lines: [Substring] = []
        func close() {
            guard !releases.isEmpty else { return }
            releases[releases.count - 1].notes = lines.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
            lines = []
        }
        for line in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            if line.hasPrefix("## ") {
                close()
                let heading = line.dropFirst(3).split(separator: "·", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
                releases.append(Release(version: heading[0], date: heading.count > 1 && !heading[1].isEmpty ? heading[1] : nil, notes: ""))
            } else if !releases.isEmpty {
                lines.append(line)
            }
        }
        close()
        self.releases = releases
    }

    /// What's new for someone who last ran `previous` and now runs `current`: the releases after one, up to the other.
    public func since(_ previous: String, upTo current: String) -> [Release] {
        releases.filter { Self.compare($0.version, previous) == .orderedDescending && Self.compare($0.version, current) != .orderedDescending }
    }

    /// Compares "0.10.2" and "0.9" number by number.
    public static func compare(_ a: String, _ b: String) -> ComparisonResult {
        let x = a.split(separator: ".").map { Int($0) ?? 0 }, y = b.split(separator: ".").map { Int($0) ?? 0 }
        for i in 0..<max(x.count, y.count) {
            let l = i < x.count ? x[i] : 0, r = i < y.count ? y[i] : 0
            if l != r { return l < r ? .orderedAscending : .orderedDescending }
        }
        return .orderedSame
    }
}

// MARK: - What a version's notes hold

/// A version's notes, read for What's New (docs/design/updates). The section is plain Markdown that reads well on its
/// own (GitHub, the appcast), written in this shape:
///
///     # Headline: what this version is about
///
///     One paragraph, the lead.
///
///     - photo · **Agents send pictures** · One sentence. ![](docs/whats-new/0.2.0/pictures.png) [Open an agent](piopio:index:agents)
///     - chart.bar · **Your agents' week** · One sentence. [See Overview](piopio:overview)
///
///     ### Improvements
///     - Quick Chat remembers its last model.
///
///     ### Fixes
///     - Gmail attachments over 10 MB send again.
///
/// The list before the first `###` holds the highlights (at most three, the first is the big one): an SF Symbol, a bold
/// title, a sentence, optionally a picture and, last, a link that takes you to the feature. Older sections ("- **Build:**
/// text") still read: their bullets become highlights without a symbol.
extension Changelog {
    public struct Link: Sendable, Equatable {
        public var label: String
        /// `piopio:<sidebar item>` (piopio:overview, piopio:index:agents), `piopio:settings:<page>`, or a web address.
        public var url: String
        public init(label: String, url: String) { self.label = label; self.url = url }
    }

    public struct Highlight: Sendable, Equatable {
        /// An SF Symbol name, drawn when there's no picture.
        public var symbol: String?
        public var title: String
        /// The sentence, as inline Markdown.
        public var text: String
        /// The picture's path as written, from the repository's root (docs/whats-new/<version>/<name>.png).
        public var picture: String?
        public var link: Link?
        public init(symbol: String? = nil, title: String, text: String, picture: String? = nil, link: Link? = nil) {
            self.symbol = symbol; self.title = title; self.text = text; self.picture = picture; self.link = link
        }
    }

    /// "Improvements", "Fixes", "Also": the smaller changes, as inline Markdown.
    public struct Section: Sendable, Equatable {
        public var title: String
        public var items: [String]
        public init(title: String, items: [String]) { self.title = title; self.items = items }
    }

    public struct Content: Sendable, Equatable {
        public var headline: String?
        /// The paragraphs before the highlights.
        public var lead: String?
        public var highlights: [Highlight]
        public var sections: [Section]

        /// How many smaller changes the sections list.
        public var smallerCount: Int { sections.reduce(0) { $0 + $1.items.count } }
        /// Written for What's New: a headline and highlights with symbols, not only a list.
        public var isRich: Bool { headline != nil && !highlights.isEmpty }

        public init(headline: String? = nil, lead: String? = nil, highlights: [Highlight] = [], sections: [Section] = []) {
            self.headline = headline; self.lead = lead; self.highlights = highlights; self.sections = sections
        }

        public init(notes: String) {
            var headline: String?
            var paragraphs: [String] = []
            var paragraph: [String] = []
            var mainItems: [String] = []
            var sections: [Section] = []
            var item: String?
            var inComment = false

            func closeItem() {
                guard let text = item?.trimmingCharacters(in: .whitespaces), !text.isEmpty else { item = nil; return }
                if sections.isEmpty { mainItems.append(text) } else { sections[sections.count - 1].items.append(text) }
                item = nil
            }
            func closeParagraph() {
                if !paragraph.isEmpty { paragraphs.append(paragraph.joined(separator: " ")) }
                paragraph = []
            }

            for raw in notes.split(separator: "\n", omittingEmptySubsequences: false) {
                let line = String(raw)
                let trimmed = line.trimmingCharacters(in: .whitespaces)
                if inComment { if trimmed.contains("-->") { inComment = false }; continue }
                if trimmed.hasPrefix("<!--") { if !trimmed.contains("-->") { inComment = true }; continue }
                if trimmed.isEmpty { closeItem(); closeParagraph(); continue }
                if line.hasPrefix("# ") {
                    closeItem(); closeParagraph()
                    if headline == nil && sections.isEmpty { headline = String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces) }
                } else if line.hasPrefix("### ") {
                    closeItem(); closeParagraph()
                    sections.append(Section(title: String(line.dropFirst(4)).trimmingCharacters(in: .whitespaces), items: []))
                } else if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") {
                    closeItem(); closeParagraph()
                    item = String(trimmed.dropFirst(2))
                } else if item != nil, line.first?.isWhitespace == true {
                    item! += " " + trimmed
                } else if sections.isEmpty && mainItems.isEmpty && item == nil {
                    paragraph.append(trimmed)
                } else {
                    // Text after the list or inside a section: part of the item above, or a line of its own.
                    if item != nil { item! += " " + trimmed } else { closeParagraph(); item = trimmed }
                }
            }
            closeItem(); closeParagraph()
            self.headline = headline
            self.lead = paragraphs.isEmpty ? nil : paragraphs.joined(separator: "\n\n")
            self.highlights = mainItems.map(Self.highlight)
            self.sections = sections.filter { !$0.items.isEmpty }
        }

        /// "photo · **Title** · Sentence ![](pic) [Label](url)", or the older "**Title:** sentence".
        static func highlight(_ item: String) -> Highlight {
            var rest = item
            var symbol: String?
            if let m = rest.firstMatch(of: /^([A-Za-z0-9.]+)\s+·\s+(?=\*\*)/) {
                symbol = String(m.1)
                rest.removeSubrange(m.range)
            }
            var title = ""
            if let m = rest.firstMatch(of: /^\*\*(.+?)\*\*\s*:?\s*(·\s*)?/) {
                title = String(m.1).trimmingCharacters(in: .whitespaces)
                if title.hasSuffix(":") { title.removeLast() }
                rest.removeSubrange(m.range)
            }
            var picture: String?
            if let m = rest.firstMatch(of: /!\[[^\]]*\]\(([^)\s]+)\)/) {
                picture = String(m.1)
                rest.removeSubrange(m.range)
            }
            rest = rest.trimmingCharacters(in: .whitespaces)
            var link: Link?
            if let m = rest.firstMatch(of: /\[([^\]]+)\]\(([^)\s]+)\)$/) {
                link = Link(label: String(m.1), url: String(m.2))
                rest.removeSubrange(m.range)
            }
            var text = rest.trimmingCharacters(in: .whitespaces)
            if let first = text.first, first.isLowercase { text = first.uppercased() + text.dropFirst() }
            return Highlight(symbol: symbol, title: title, text: text, picture: picture, link: link)
        }
    }
}

extension Changelog.Release {
    public var content: Changelog.Content { Changelog.Content(notes: notes) }
}
