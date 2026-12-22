import Darwin
import Foundation
import Testing
@testable import PiopioKit

/// A one-connection Unix socket server standing in for the engine: it writes lines and reads the client's.
private final class FakeEngine: @unchecked Sendable {
    private let listener: Int32
    private var peer: Int32 = -1
    private let path: String
    private let accepted = DispatchSemaphore(value: 0)

    init(path: String) throws {
        self.path = path
        unlink(path)
        listener = socket(AF_UNIX, SOCK_STREAM, 0)
        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutableBytes(of: &addr.sun_path) { raw in
            for (i, byte) in path.utf8.enumerated() { raw[i] = byte }
        }
        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        guard withUnsafePointer(to: &addr, { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, size) } }) == 0,
              listen(listener, 1) == 0 else { throw EngineError(code: "TEST", message: "can't listen on \(path)") }
        DispatchQueue.global().async { [self] in
            peer = accept(listener, nil, nil)
            accepted.signal()
        }
    }

    func send(_ text: String) {
        accepted.wait()
        accepted.signal()
        _ = text.withCString { write(peer, $0, strlen($0)) }
    }

    /// The first line the client writes, or nil after `timeout` seconds.
    func readLine(timeout: Int32) -> String? {
        var tv = timeval(tv_sec: Int(timeout), tv_usec: 0)
        setsockopt(peer, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
        var bytes: [UInt8] = []
        var byte: UInt8 = 0
        while read(peer, &byte, 1) == 1 {
            if byte == 0x0A { return String(decoding: bytes, as: UTF8.self) }
            bytes.append(byte)
        }
        return nil
    }

    func close() {
        Darwin.close(peer)
        Darwin.close(listener)
        unlink(path)
    }
}

/// A reverse request whose answer waits on something the engine sends after it (a check that calls back, a browser
/// action that waits for an event) used to hold the receive loop, so what it waited for never arrived.
@Test func aSlowReverseRequestDoesNotHoldUpWhatComesAfterIt() async throws {
    let path = "/tmp/pk-\(UUID().uuidString.prefix(8)).sock"
    let engine = try FakeEngine(path: path)
    defer { engine.close() }
    let client = EngineClient(socketPath: path)
    await client.setReverseHandler { _, _ in
        for await event in client.providerEvents { if case .changed = event { break } }
        return .object(["ok": .bool(true)])
    }
    try await client.connect()
    engine.send(#"{"jsonrpc":"2.0","id":"r1","method":"secrets.get","params":{}}"# + "\n" + #"{"jsonrpc":"2.0","method":"providers.changed","params":{}}"# + "\n")
    let reply = await Task.detached { engine.readLine(timeout: 5) }.value
    #expect(reply?.contains(#""id":"r1""#) == true)
    await client.close()
}

/// An engine that's stuck (connected, but not answering) used to leave a call waiting for good, and the screen behind
/// it with it (re-audit 2026-11-25 §5.2). Now the call ends with TIMEOUT, a late answer is dropped, and the next call works.
@Test func aCallTheEngineDoesNotAnswerEndsWithATimeout() async throws {
    let path = "/tmp/pk-\(UUID().uuidString.prefix(8)).sock"
    let engine = try FakeEngine(path: path)
    defer { engine.close() }
    let client = EngineClient(socketPath: path, limits: (normal: .milliseconds(300), slow: .seconds(30)))
    try await client.connect()
    struct Empty: Codable, Sendable {}
    struct Status: Decodable { let uptimeMs: Double }
    do {
        _ = try await client.call("engine.status", Empty(), as: Status.self)
        Issue.record("it answered")
    } catch let error as EngineError {
        #expect(error.code == "TIMEOUT")
    }
    let first = await Task.detached { engine.readLine(timeout: 5) }.value
    #expect(first?.contains(#""id":1"#) == true)
    // The late answer, then the next call's.
    async let next = client.call("engine.status", Empty(), as: Status.self)
    let second = await Task.detached { engine.readLine(timeout: 5) }.value
    #expect(second?.contains(#""id":2"#) == true)
    engine.send(#"{"jsonrpc":"2.0","id":1,"result":{"uptimeMs":1}}"# + "\n" + #"{"jsonrpc":"2.0","id":2,"result":{"uptimeMs":2}}"# + "\n")
    #expect(try await next.uptimeMs == 2)
    await client.close()
}

/// Many places show `localizedDescription`: it has to be the engine's own words, not "The operation couldn't be completed".
@Test func anEngineErrorSaysItsMessage() {
    let error: any Error = EngineError(code: "INVALID", message: "The end has to be after the start.")
    #expect(error.localizedDescription == "The end has to be after the start.")
}
