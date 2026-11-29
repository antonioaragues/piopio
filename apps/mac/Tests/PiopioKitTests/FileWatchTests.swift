import Foundation
import Testing
@testable import PiopioKit

// Re-audit 2026-11-25 §5.2: the memory file's editor and an HTML preview read their files every second while open.
// They're told when a file changes instead.

private final class Count: @unchecked Sendable {
    private let lock = NSLock()
    private var value = 0
    func add() { lock.withLock { value += 1 } }
    var now: Int { lock.withLock { value } }
}

private func until(_ count: Count, reaches n: Int) async -> Bool {
    for _ in 0..<100 {
        if count.now >= n { return true }
        try? await Task.sleep(for: .milliseconds(20))
    }
    return false
}

@Test func aFileWrittenInPlaceReplacedOrMadeAgainIsSeen() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = dir.appending(path: "NOTES.md")
    try Data("one".utf8).write(to: file)
    let count = Count()
    let watch = FileWatch([file], delay: .milliseconds(20)) { count.add() }
    defer { watch.cancel() }

    // In place (an editor that writes the same file).
    let handle = try FileHandle(forWritingTo: file)
    try handle.seekToEnd()
    try handle.write(contentsOf: Data(" two".utf8))
    try handle.close()
    #expect(await until(count, reaches: 1))

    // Replaced by a rename (`.atomic`, most editors): a new file, still watched after.
    try Data("three".utf8).write(to: file, options: .atomic)
    #expect(await until(count, reaches: 2))
    try Data("four".utf8).write(to: file, options: .atomic)
    #expect(await until(count, reaches: 3))

    // Gone, then made again.
    try FileManager.default.removeItem(at: file)
    #expect(await until(count, reaches: 4))
    try Data("five".utf8).write(to: file)
    #expect(await until(count, reaches: 5))
}

@Test func nothingIsCalledAfterCancel() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = dir.appending(path: "a.txt")
    try Data("x".utf8).write(to: file)
    let count = Count()
    let watch = FileWatch([file], delay: .milliseconds(20)) { count.add() }
    watch.cancel()
    try Data("y".utf8).write(to: file, options: .atomic)
    try? await Task.sleep(for: .milliseconds(200))
    #expect(count.now == 0)
}

@Test func aWatchReleasedFromItsOwnCallStopsWithoutHanging() async throws {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: dir) }
    let file = dir.appending(path: "a.txt")
    try Data("x".utf8).write(to: file)
    final class Holder: @unchecked Sendable { var watch: FileWatch? }
    let holder = Holder(), count = Count()
    holder.watch = FileWatch([file], delay: .milliseconds(20)) { count.add(); holder.watch = nil }
    try Data("y".utf8).write(to: file, options: .atomic)
    #expect(await until(count, reaches: 1))
    try Data("z".utf8).write(to: file, options: .atomic)
    try? await Task.sleep(for: .milliseconds(200))
    #expect(count.now == 1)
}
