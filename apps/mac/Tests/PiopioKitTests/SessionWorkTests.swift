import Foundation
import Testing
@testable import PiopioKit

private func bash(_ command: String, at: String = "2026-12-26T10:00:00.000Z", output: String? = nil, ms: Double? = nil) -> TimelineItem {
    .tool(ToolItem(id: command, at: at, callId: command, tool: "bash", args: .object(["command": .string(command)]), status: .done, output: output, durationMs: ms))
}

private func commit(_ hash: String, at: String = "2026-12-26T09:00:00+00:00", _ paths: String...) -> GitCommit {
    GitCommit(hash: hash, subject: hash, at: at, files: paths.map { GitCommitFile(path: $0, added: 1, removed: 0) })
}

/// A shared checkout: the session's commits are told from everyone else's.
@Test func onlyTheSessionsOwnCommitsCount() {
    let commits = [
        commit("aaaaaaa1111", "x.swift"),                                      // Git reported it
        commit("bbbbbbb2222", at: "2026-12-26T12:00:03+01:00", "y.swift"),     // made while its quiet commit ran
        commit("ccccccc3333", "app/src/mine.swift"),                           // only files it edited
        commit("ddddddd4444", "app/src/mine.swift", "other.swift"),            // another session's, with a file it also edited
        commit("eeeeeee5555", "z.swift"),                                      // only read, in git log
        commit("fffffff6666"),                                                 // an empty one
    ]
    let items = [
        bash("git commit -m one", output: "[main aaaaaaa] one\n 1 file changed"),
        bash("git add -A && git commit -qm two", at: "2026-12-26T11:00:02.500Z", ms: 900),
        bash("git log --oneline", output: "eeeeeee five\nddddddd [main eeeeeee] quoted"),
    ]
    #expect(SessionWork.commits(commits, items: items, edited: ["src/mine.swift"], folder: "app/").map(\.hash) == ["aaaaaaa1111", "bbbbbbb2222", "ccccccc3333"])
    #expect(SessionWork.commits(commits, items: [], edited: [], folder: "").isEmpty)
}

/// "npm test && git commit" takes minutes, and other sessions commit meanwhile.
@Test func commitsOthersMadeWhileItsCommandRanArentItsOwn() {
    let commits = [
        commit("aaaaaaa1111", at: "2026-12-26T10:02:00Z", "mine.swift", "made.json"),
        commit("bbbbbbb2222", at: "2026-12-26T10:01:00Z", "theirs.swift"),
    ]
    let loud = bash("npm test && git commit -am one", output: "ok\n[main aaaaaaa] one", ms: 120_000)
    #expect(SessionWork.commits(commits, items: [loud], edited: [], folder: "").map(\.hash) == ["aaaaaaa1111"])
    let quiet = bash("npm test && git commit -qam one", output: "ok", ms: 120_000)
    #expect(SessionWork.commits(commits, items: [quiet], edited: ["mine.swift"], folder: "").map(\.hash) == ["aaaaaaa1111"])
}

@Test func theHashesGitReports() {
    #expect(SessionWork.reported(in: "[main (root-commit) 1234567] a\n[detached HEAD 89abcdef] b\n[fix/x 0123456789] c") == ["1234567", "89abcdef", "0123456789"])
    #expect(SessionWork.reported(in: "[INFO] 1234567 [main] ok").isEmpty)
}

@Test func onlyTheSessionsOwnFilesCount() {
    let changes = ["src/mine.swift", "gen/out.json", "src/theirs.swift", "mine.swift"].map { FileChange(path: $0, status: .modified, added: 1, removed: 0) }
    let own = SessionWork.files(changes, edited: ["src/mine.swift"], commits: [commit("a", "app/gen/out.json", "src/theirs.swift")], folder: "app/")
    // Neither another "mine.swift" nor the root's "src/theirs.swift" is one of its files.
    #expect(own.map(\.path) == ["src/mine.swift", "gen/out.json"])
}

@Test func whereASessionsFolderIsInItsRepository() {
    #expect(SessionWork.folder(of: "/p/repo", isRoot: { $0 == "/p/repo" }) == "")
    #expect(SessionWork.folder(of: "/p/repo/apps/mac", isRoot: { $0 == "/p/repo" }) == "apps/mac/")
    #expect(SessionWork.folder(of: "/p/plain", isRoot: { _ in false }) == "")
}
