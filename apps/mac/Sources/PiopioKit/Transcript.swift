import Foundation

/// Client-side projection of a session: a snapshot plus applied event batches.
/// The engine is the source of truth; this mirrors it for rendering.
public struct Transcript: Sendable {
    public private(set) var ref: ContainerRef
    public private(set) var items: [TimelineItem]
    public private(set) var state: SessionState
    /// Goes up when an item comes, changes or goes, or the state changes; not as text streams in. What's worked out
    /// from the whole transcript (a turn's fold) is kept until it moves.
    public private(set) var structure = 0

    public init(snapshot: Snapshot) {
        ref = snapshot.ref
        items = snapshot.items
        state = snapshot.state
    }

    public mutating func apply(_ events: [SessionEvent]) {
        for event in events { apply(event) }
    }

    public mutating func apply(_ event: SessionEvent) {
        if case .itemDelta = event {} else if case .unknown = event {} else { structure += 1 }
        switch event {
        case .itemAdded(let item, let before):
            if let i = index(of: item.id) { items[i] = item } else if let before, let b = index(of: before) { items.insert(item, at: b) } else { items.append(item) }
        case .itemUpdated(let item):
            if let i = index(of: item.id) { items[i] = item }
        case .itemReplaced(let oldId, let item):
            if let i = index(of: oldId) { items[i] = item } else { items.append(item) }
        case .itemRemoved(let id):
            items.removeAll { $0.id == id }
        case .itemDelta(let id, let partIndex, let partType, let delta):
            guard let i = index(of: id), case .assistant(var a) = items[i] else { return }
            while a.parts.count <= partIndex { a.parts.append(partType == .thinking ? .thinking(text: "") : .text("")) }
            a.parts[partIndex] = a.parts[partIndex].appending(delta)
            items[i] = .assistant(a)
        case .state(let s):
            state = s
        case .resnapshot(let snapshot):
            let next = structure
            self = Transcript(snapshot: snapshot)
            structure = next
        case .unknown:
            break
        }
    }

    private func index(of id: String) -> Int? { items.lastIndex { $0.id == id } }
}
