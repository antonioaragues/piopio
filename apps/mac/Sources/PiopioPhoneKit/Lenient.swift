import Foundation
import PiopioKit

/// Reads what a newer Mac sends (docs/spec/57 PP15): something this app doesn't know becomes a grey row, or a decision
/// to answer on the Mac, instead of failing the whole conversation or list it's in.
enum Lenient {
    static func decode<T: Decodable>(_ type: T.Type, from value: JSONValue) throws -> T { try JSONDecoder().decode(type, from: JSONEncoder().encode(value)) }
    private static func reads<T: Decodable>(_ type: T.Type, _ value: JSONValue) -> Bool { (try? decode(type, from: value)) != nil }

    static func item(_ v: JSONValue) -> JSONValue {
        guard !reads(TimelineItem.self, v), case .object(let o) = v else { return v }
        return .object(["kind": .string("system"), "id": o["id"] ?? .string(UUID().uuidString), "at": o["at"] ?? .string(""), "level": .string("info"), "text": .string("Something this app doesn't know yet. Update Piopio to see it.")])
    }

    static func snapshot(_ v: JSONValue) throws -> Snapshot {
        if let s = try? decode(Snapshot.self, from: v) { return s }
        guard case .object(var o) = v, case .array(let items)? = o["items"] else { return try decode(Snapshot.self, from: v) }
        o["items"] = .array(items.map(item))
        return try decode(Snapshot.self, from: .object(o))
    }

    static func events(_ v: JSONValue) -> [SessionEvent] {
        guard case .array(let list) = v else { return [] }
        return list.compactMap { e in
            if let known = try? decode(SessionEvent.self, from: e) { return known }
            guard case .object(var o) = e else { return nil }
            if let i = o["item"] { o["item"] = item(i) }
            if let s = o["snapshot"], let fixed = try? snapshot(s) { return .resnapshot(fixed) }
            return try? decode(SessionEvent.self, from: .object(o))
        }
    }

    static func decision(_ v: JSONValue) -> Decision? {
        if let d = try? decode(Decision.self, from: v) { return d }
        guard case .object(let o) = v, case .string(let id)? = o["id"], case .string(let title)? = o["title"] else { return nil }
        func text(_ v: JSONValue?) -> String { if case .string(let s)? = v { s } else { "" } }
        var source: [String: JSONValue] = [:], content: [String: JSONValue] = [:]
        if case .object(let s)? = o["source"] { source = s }
        if case .object(let c)? = o["content"] { content = c }
        // No answers: what it doesn't know, it can't offer ("Answer this on your Mac").
        return Decision(id: id, source: .init(kind: .init(rawValue: text(source["kind"])) ?? .conversation, ref: text(source["ref"]), title: text(source["title"]), place: .init(rawValue: text(source["place"])) ?? .mac),
                        kind: .confirm, title: title, line: text(o["line"]), content: .init(type: .text, body: text(content["body"])), hash: text(o["hash"]), answers: [], at: text(o["at"]))
    }

    static func decisions(_ v: JSONValue?) -> [Decision] { if case .array(let list)? = v { list.compactMap(decision) } else { [] } }

    static func list<T: Decodable>(_ type: T.Type, _ v: JSONValue?) -> [T] { if case .array(let list)? = v { list.compactMap { try? decode(type, from: $0) } } else { [] } }
}
