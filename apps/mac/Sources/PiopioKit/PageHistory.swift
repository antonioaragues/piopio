/// Back and forward between the pages you opened (docs/design/history-nav), as a browser does it.
///
/// Pages are opaque strings (the app's `SidebarItem.raw`). The caller decides which pages count: it passes nil for
/// one you only pass through (a start page, a redirect), so Back never lands there. Places that no longer exist are
/// skipped when you go back or forward, and dropped as they are passed.
public struct PageHistory: Sendable, Equatable {
    /// Oldest first: the last one is where Back goes.
    public private(set) var back: [String] = []
    /// Farthest first: the last one is where Forward goes.
    public private(set) var forward: [String] = []
    /// How many places each way are kept.
    public static let limit = 50

    public init() {}

    /// You opened a page yourself (not with Back or Forward), leaving `page`. Forward empties, as in a browser.
    public mutating func leave(_ page: String?) {
        forward.removeAll()
        guard let page else { return }
        if back.last != page { back.append(page) }
        if back.count > Self.limit { back.removeFirst(back.count - Self.limit) }
    }

    /// Where Back would go from `current`, if anywhere.
    public func backTarget(from current: String?, isValid: (String) -> Bool) -> String? {
        back.last { $0 != current && isValid($0) }
    }

    public func forwardTarget(from current: String?, isValid: (String) -> Bool) -> String? {
        forward.last { $0 != current && isValid($0) }
    }

    /// The places Back can reach, nearest first, without repeats of `current`.
    public func backList(from current: String?, max: Int = 10, isValid: (String) -> Bool) -> [String] {
        Array(back.reversed().filter { $0 != current && isValid($0) }.prefix(max))
    }

    public func forwardList(from current: String?, max: Int = 10, isValid: (String) -> Bool) -> [String] {
        Array(forward.reversed().filter { $0 != current && isValid($0) }.prefix(max))
    }

    /// One step back from `current` (nil when it isn't a place to come back to). Returns the page to open.
    public mutating func goBack(from current: String?, isValid: (String) -> Bool) -> String? {
        Self.step(from: &back, to: &forward, current: current, isValid: isValid)
    }

    public mutating func goForward(from current: String?, isValid: (String) -> Bool) -> String? {
        Self.step(from: &forward, to: &back, current: current, isValid: isValid)
    }

    /// Straight to `target` in the back list (the arrow's menu): every place passed on the way moves to Forward.
    public mutating func goBack(to target: String, from current: String?, isValid: (String) -> Bool) -> String? {
        guard back.contains(target), isValid(target) else { return nil }
        var here = current
        while let next = goBack(from: here, isValid: isValid) {
            if next == target { return next }
            here = next
        }
        return nil
    }

    public mutating func goForward(to target: String, from current: String?, isValid: (String) -> Bool) -> String? {
        guard forward.contains(target), isValid(target) else { return nil }
        var here = current
        while let next = goForward(from: here, isValid: isValid) {
            if next == target { return next }
            here = next
        }
        return nil
    }

    private static func step(from source: inout [String], to other: inout [String], current: String?, isValid: (String) -> Bool) -> String? {
        // Gone or the page you're on: dropped, not a step.
        while let last = source.last, last == current || !isValid(last) { source.removeLast() }
        guard let target = source.popLast() else { return nil }
        if let current, other.last != current { other.append(current) }
        if other.count > limit { other.removeFirst(other.count - limit) }
        return target
    }
}
