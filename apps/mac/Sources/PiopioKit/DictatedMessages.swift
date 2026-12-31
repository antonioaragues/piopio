import Foundation

/// Which of your messages you dictated (docs/spec/42 §3: a small microphone after the time). Kept on this Mac: the
/// message is sent as text like any other, and when it comes back in the transcript, the first one of yours with the
/// same words, within half an hour (a queued message goes later), is the dictated one. The engine doesn't know; its runtimes make your
/// message each its own way (pi, Claude Code, Codex, agents), so a field on the message would have to go through all
/// of them for what is only a mark.
public final class DictatedMessages: @unchecked Sendable {
    public static let shared = DictatedMessages(defaults: .standard)

    private let defaults: UserDefaults?
    private let key = "voice.dictatedMessages"
    private let lock = NSLock()
    /// Per conversation, the ids of the messages that were dictated, newest last.
    private var ids: [String: [String]]
    /// Sent and not yet seen in the transcript: the words, and when they went.
    private var expected: [String: [(text: String, at: Date)]] = [:]
    static let perConversation = 300
    static let conversations = 200
    static let window: TimeInterval = 30 * 60

    public init(defaults: UserDefaults?) {
        self.defaults = defaults
        ids = defaults?.dictionary(forKey: key) as? [String: [String]] ?? [:]
    }

    /// A dictated message is about to be sent in this conversation.
    public func expect(_ conversation: String, text: String, now: Date = Date()) {
        lock.withLock {
            let words = Self.normal(text)
            guard !words.isEmpty else { return }
            expected[conversation, default: []].append((words, now))
        }
    }

    /// It didn't go: nothing will come back.
    public func forget(_ conversation: String, text: String) {
        lock.withLock {
            let words = Self.normal(text)
            if let i = expected[conversation]?.firstIndex(where: { $0.text == words }) { expected[conversation]?.remove(at: i) }
        }
    }

    /// One of your messages arrived in the transcript: true if it's one you dictated (and it's kept from now on).
    @discardableResult
    public func arrived(_ conversation: String, id: String, text: String, now: Date = Date()) -> Bool {
        lock.withLock {
            if ids[conversation]?.contains(id) == true { return true }
            guard var waiting = expected[conversation] else { return false }
            waiting.removeAll { now.timeIntervalSince($0.at) > Self.window }
            let words = Self.normal(text)
            guard let i = waiting.firstIndex(where: { $0.text == words }) else { expected[conversation] = waiting; return false }
            waiting.remove(at: i)
            expected[conversation] = waiting.isEmpty ? nil : waiting
            var list = ids[conversation] ?? []
            list.append(id)
            if list.count > Self.perConversation { list.removeFirst(list.count - Self.perConversation) }
            ids[conversation] = list
            if ids.count > Self.conversations, let drop = ids.keys.first(where: { $0 != conversation }) { ids[drop] = nil }
            defaults?.set(ids, forKey: key)
            return true
        }
    }

    /// The transcript gave a message a new id (a queued message once it went): the mark follows it.
    public func replaced(_ conversation: String, old: String, new: String) {
        lock.withLock {
            guard ids[conversation]?.contains(old) == true, ids[conversation]?.contains(new) == false else { return }
            ids[conversation]?.append(new)
            defaults?.set(ids, forKey: key)
        }
    }

    /// The dictated messages of a conversation.
    public func ids(for conversation: String) -> Set<String> {
        lock.withLock { Set(ids[conversation] ?? []) }
    }

    /// Words compared without the spaces and new lines a send trims or the transcript keeps.
    static func normal(_ text: String) -> String {
        text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
