import Foundation
import Testing
@testable import PiopioKit

/// A throwaway home: `repos` are git repos under their usual folder ("Code/shop"), `plain` folders without git.
private func home(repos: [String: Date], plain: [String] = [], pi: [String: Int] = [:]) throws -> URL {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent("piopio-codefolders-\(UUID().uuidString)")
    for (path, date) in repos {
        let dir = root.appendingPathComponent(path)
        try fm.createDirectory(at: dir.appendingPathComponent(".git"), withIntermediateDirectories: true)
        try fm.setAttributes([.modificationDate: date], ofItemAtPath: dir.path)
    }
    for path in plain { try fm.createDirectory(at: root.appendingPathComponent(path), withIntermediateDirectories: true) }
    for (cwd, sessions) in pi {
        let dir = root.appendingPathComponent(".pi/agent/sessions/--\(UUID().uuidString)--")
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        for i in 0..<sessions {
            try Data("{\"type\":\"session\",\"cwd\":\"\(root.appendingPathComponent(cwd).path)\"}\n".utf8).write(to: dir.appendingPathComponent("\(i).jsonl"))
        }
    }
    return root
}

private let now = Date()
private func daysAgo(_ n: Double) -> Date { now.addingTimeInterval(-n * 86_400) }

@Test func codeFoldersMergeEveryUsualFolderNewestFirst() throws {
    let root = try home(repos: ["Proyectos/old": daysAgo(90), "Code/shop": daysAgo(1), "Developer/api": daysAgo(5)], plain: ["Code/notes"])
    let scan = CodeFolders.scan(home: root)
    #expect(scan.folders.map(\.url.lastPathComponent) == ["shop", "api", "old"])
    #expect(scan.folders.allSatisfy { $0.git })
    #expect(scan.places == ["~/Proyectos", "~/Developer", "~/Code"])
    #expect(CodeFolders.scan(home: root, limit: 2).folders.count == 2)
}

@Test func codeFoldersAddPiFoldersOnceAndMarkThem() throws {
    let root = try home(repos: ["Code/shop": daysAgo(2)], plain: ["Documents/essay"], pi: ["Code/shop": 2, "Documents/essay": 1])
    let scan = CodeFolders.scan(home: root)
    let byName = Dictionary(uniqueKeysWithValues: scan.folders.map { ($0.url.lastPathComponent, $0) })
    #expect(scan.folders.count == 2)
    #expect(byName["shop"]?.usedWithPi == true && byName["shop"]?.git == true)
    #expect(byName["essay"]?.usedWithPi == true && byName["essay"]?.git == false)
    #expect(scan.piSessions == 3)
    #expect(scan.piFolders.count == 2)
}

@Test func onboardingTicksRecentReposAndPiFolders() {
    let f = { (name: String, age: Double, pi: Bool) in CodeFolders.Folder(url: URL(fileURLWithPath: "/code/\(name)"), modified: daysAgo(age), git: true, usedWithPi: pi) }
    let folders = [f("a", 1, false), f("b", 2, false), f("c", 3, false), f("d", 4, false), f("e", 5, false), f("old", 60, false), f("pi", 90, true)]
    let ticked = CodeFolders.ticked(folders, now: now)
    #expect(ticked == ["/code/a", "/code/b", "/code/c", "/code/d", "/code/pi"])
    #expect(CodeFolders.ticked([f("old", 60, false)], now: now).isEmpty)
}

@Test func codeFoldersAddOtherAppsProjectsOnce() throws {
    let root = try home(repos: ["Code/shop": daysAgo(2)], plain: ["Work/essay"])
    let path = { (p: String) in root.appendingPathComponent(p).path }
    let all = CodeFolders.adding([(path("Code/shop"), "T3 Code"), (path("Code/shop"), "Orca"), (path("Work/essay"), "Orca")], to: CodeFolders.scan(home: root).folders)
    let byName = Dictionary(uniqueKeysWithValues: all.map { ($0.url.lastPathComponent, $0) })
    #expect(all.count == 2)
    #expect(byName["shop"]?.app == "T3 Code" && byName["shop"]?.git == true)
    #expect(byName["essay"]?.app == "Orca" && byName["essay"]?.git == false)
}
