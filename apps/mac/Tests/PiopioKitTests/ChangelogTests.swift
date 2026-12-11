import AppKit
import Foundation
import Testing
@testable import PiopioKit

@Test func changelogSectionsParseWithAndWithoutDates() {
    let log = Changelog(markdown: """
    # What's new in Piopio

    <!-- how to write it -->

    ## 0.10.0 · 2027-01-05

    - **Voice:** talk to Piopio.

    ## 0.9.1

    A fix.
    """)
    #expect(log.releases.map(\.version) == ["0.10.0", "0.9.1"])
    #expect(log.releases[0].date == "2027-01-05")
    #expect(log.releases[0].notes == "- **Voice:** talk to Piopio.")
    #expect(log.releases[1].date == nil)
    #expect(log.releases[1].notes == "A fix.")
}

@Test func whatsNewIsWhatCameAfterTheLastVersionYouRan() {
    let log = Changelog(markdown: "## 0.3.0\nc\n## 0.2.1\nb\n## 0.2.0\na\n## 0.1.0\nfirst")
    #expect(log.since("0.2.0", upTo: "0.3.0").map(\.version) == ["0.3.0", "0.2.1"])
    // A section written ahead of its release isn't shown to someone still on the version before.
    #expect(log.since("0.1.0", upTo: "0.2.1").map(\.version) == ["0.2.1", "0.2.0"])
    #expect(log.since("0.3.0", upTo: "0.3.0").isEmpty)
    #expect(Changelog.compare("0.10.0", "0.9.9") == .orderedDescending)
    #expect(Changelog.compare("1.0", "1.0.0") == .orderedSame)
}

/// The repository's own CHANGELOG.md: every heading is a version, newest first, each with notes. The release script
/// reads the same headings, so a malformed one would ship an update without notes.
@Test func theRepositorysChangelogIsWellFormed() throws {
    let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../../CHANGELOG.md").standardized
    let log = Changelog(markdown: try String(contentsOf: url, encoding: .utf8))
    #expect(!log.releases.isEmpty)
    for release in log.releases {
        #expect(release.version.wholeMatch(of: /\d+\.\d+\.\d+/) != nil, "“## \(release.version)” isn't a version like 0.1.0")
        #expect(release.date.map { $0.wholeMatch(of: /\d{4}-\d{2}-\d{2}/) != nil } ?? true, "\(release.version)'s date isn't like 2026-12-12")
        #expect(!release.notes.isEmpty, "\(release.version) has no notes")
    }
    for (newer, older) in zip(log.releases, log.releases.dropFirst()) {
        #expect(Changelog.compare(newer.version, older.version) == .orderedDescending, "\(newer.version) should come before \(older.version)")
    }
    // What's New's shape (the comment at the top of CHANGELOG.md): a headline, one to three highlights, each with a real
    // SF Symbol and a title; pictures that exist; links the app can open.
    let root = url.deletingLastPathComponent()
    for release in log.releases {
        let content = release.content
        #expect(content.headline != nil, "\(release.version) has no \"# Headline\"")
        #expect((1...3).contains(content.highlights.count), "\(release.version) has \(content.highlights.count) highlights: write one to three")
        for h in content.highlights {
            #expect(!h.title.isEmpty, "\(release.version): a highlight has no **Title**")
            let symbol = h.symbol ?? ""
            #expect(NSImage(systemSymbolName: symbol, accessibilityDescription: nil) != nil, "\(release.version) · \(h.title): “\(symbol)” isn't an SF Symbol")
            if let picture = h.picture {
                #expect(picture.hasPrefix("docs/whats-new/\(release.version)/") && picture.hasSuffix(".png"), "\(release.version) · \(h.title): pictures live in docs/whats-new/\(release.version)/, as PNG")
                #expect(FileManager.default.fileExists(atPath: root.appending(path: picture).path), "\(release.version) · \(h.title): \(picture) is missing")
            }
            if let link = h.link {
                #expect(link.url.hasPrefix("piopio:") || link.url.hasPrefix("https://"), "\(release.version) · \(h.title): link \(link.url) should be piopio:… or https://")
            }
        }
    }
}

@Test func notesReadAsHeadlineHighlightsAndSections() {
    let content = Changelog.Content(notes: """
    # Your agents can show you things now

    Pictures in agent messages, and a Build sandbox
    that asks first.

    - photo · **Agents send pictures** · A chart, a page that changed. ![](docs/whats-new/0.2.0/pictures.png)
      [Open an agent](piopio:index:agents)
    - lock.shield · **Build asks first** · No network unless you allow it, [like this](https://example.com) or always.

    ### Improvements
    - Quick Chat remembers its last model.

    ### Fixes
    - Gmail attachments over 10 MB send again.
    - Drafts survive a crash.
    """)
    #expect(content.headline == "Your agents can show you things now")
    #expect(content.lead == "Pictures in agent messages, and a Build sandbox that asks first.")
    #expect(content.isRich)
    #expect(content.highlights == [
        Changelog.Highlight(symbol: "photo", title: "Agents send pictures", text: "A chart, a page that changed.",
                            picture: "docs/whats-new/0.2.0/pictures.png", link: Changelog.Link(label: "Open an agent", url: "piopio:index:agents")),
        // A link inside the sentence stays in it; only one at the end is the way to the feature.
        Changelog.Highlight(symbol: "lock.shield", title: "Build asks first", text: "No network unless you allow it, [like this](https://example.com) or always."),
    ])
    #expect(content.sections == [
        Changelog.Section(title: "Improvements", items: ["Quick Chat remembers its last model."]),
        Changelog.Section(title: "Fixes", items: ["Gmail attachments over 10 MB send again.", "Drafts survive a crash."]),
    ])
    #expect(content.smallerCount == 3)
}

@Test func olderNotesStillRead() {
    let content = Changelog.Content(notes: """
    The first release: a Mac app.

    - **Build:** open a folder and work on it.
    - **Chat:** conversations with any model.
    """)
    #expect(content.headline == nil)
    #expect(!content.isRich)
    #expect(content.lead == "The first release: a Mac app.")
    #expect(content.highlights.map(\.title) == ["Build", "Chat"])
    #expect(content.highlights[0].text == "Open a folder and work on it.")
    #expect(content.highlights[0].symbol == nil)
}
