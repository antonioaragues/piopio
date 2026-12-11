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
}
