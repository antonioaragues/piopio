import Foundation

/// A factory's line while you edit it (docs/spec/56 SF45): its steps in order, and what adding, moving or taking one out
/// does. The engine says what's wrong with it (`factories.line.check`) and saves it; here is only what the editor
/// changes by itself: where a new step goes, and the instructions that go with a Reproduce.
public struct FactoryLineDraft: Equatable, Sendable {
    public struct Step: Equatable, Identifiable, Sendable {
        /// The row's: a new step has no id of the engine's yet.
        public let id: UUID
        public var station: FactoryStation

        public var kind: FactoryStationKind { station.kind }
        public var reproduces: Bool { station.reproduces == true }
        /// Specify and Ship are in every line, and always ask.
        public var always: Bool { kind == .specify || kind == .ship }
        /// Research and Design may ask you to approve what they write.
        public var mayAsk: Bool { kind == .research || kind == .design }
        public var asks: Bool { always || station.gate == true }
    }

    public var name: String
    public private(set) var steps: [Step]
    /// What can be added, each with the instructions it starts with.
    public let parts: [FactoryStation]
    private let paired: FactoriesLineResult.Paired?

    public init(_ line: FactoriesLineResult) {
        name = line.name
        steps = line.stations.map { Step(id: UUID(), station: $0) }
        parts = line.add
        paired = line.paired
    }

    /// As the engine takes it.
    public var stations: [FactoryStationDraft] {
        steps.map { s in
            let t = s.station
            return FactoryStationDraft(id: t.id.isEmpty ? nil : t.id, name: t.name, kind: t.kind, does: t.does, instructions: t.instructions, gate: t.gate, reproduces: t.reproduces)
        }
    }

    /// What Add a Step offers now: one Triage and one Reproduce are enough.
    public var addable: [FactoryStation] {
        parts.filter { p in
            if p.reproduces == true { return !steps.contains { $0.reproduces } }
            return p.kind != .triage || !steps.contains { $0.kind == .triage }
        }
    }

    /// Puts a new step where its kind usually goes, and returns it. A second one of a kind says so in its name.
    @discardableResult
    public mutating func add(_ part: FactoryStation) -> Step {
        var station = part
        station.id = ""
        if steps.contains(where: { $0.station.name == part.name }) {
            station.name = (2...).lazy.map { "\(part.name) \($0)" }.first { n in !steps.contains { $0.station.name == n } }!
        }
        let step = Step(id: UUID(), station: station)
        steps.insert(step, at: place(for: part))
        if step.reproduces { pair(with: true) }
        return step
    }

    private func place(for part: FactoryStation) -> Int {
        let ship = steps.firstIndex { $0.kind == .ship } ?? steps.count
        let change = steps.firstIndex { $0.kind == .implement } ?? ship
        let last = steps.lastIndex { $0.kind == .implement }.map { $0 + 1 } ?? ship
        return switch part.kind {
        case .triage: 0
        case .research: steps.firstIndex { $0.kind == .specify } ?? 0
        case .design: change
        case .implement: part.reproduces == true ? change : last
        case .check: last
        case .review, .specify, .ship: ship
        }
    }

    public func canRemove(_ step: Step) -> Bool { !step.always }

    /// Takes a step out. Without its Reproduce, Specify and Fix go back to the general instructions, unless you edited them.
    public mutating func remove(_ id: UUID) {
        guard let step = steps.first(where: { $0.id == id }), canRemove(step) else { return }
        steps.removeAll { $0.id == id }
        if step.reproduces { pair(with: false) }
    }

    /// Moves a step to another's place. Ship stays last.
    public mutating func move(_ id: UUID, onto other: UUID) {
        guard let from = steps.firstIndex(where: { $0.id == id }), let to = steps.firstIndex(where: { $0.id == other }) else { return }
        move(from, to)
    }

    /// One place up (-1) or down (1).
    public mutating func move(_ id: UUID, by offset: Int) {
        guard let from = steps.firstIndex(where: { $0.id == id }) else { return }
        move(from, from + offset)
    }

    public func canMove(_ step: Step, by offset: Int) -> Bool {
        guard step.kind != .ship, let at = steps.firstIndex(where: { $0.id == step.id }) else { return false }
        return steps.indices.contains(at + offset) && steps[at + offset].kind != .ship
    }

    private mutating func move(_ from: Int, _ to: Int) {
        guard steps[from].kind != .ship, steps.indices.contains(to) else { return }
        let last = (steps.lastIndex { $0.kind == .ship } ?? steps.count) - 1
        let step = steps.remove(at: from)
        steps.insert(step, at: min(to, max(last, 0)))
    }

    public mutating func update(_ step: Step) {
        guard let i = steps.firstIndex(where: { $0.id == step.id }) else { return }
        steps[i] = step
    }

    // MARK: Reproduce

    /// A step whose instructions count on the test Reproduce writes. `edited`: they're yours, so they stay as they are.
    public struct PairedStep: Identifiable, Sendable {
        public let step: Step
        public let edited: Bool
        public var id: UUID { step.id }
    }

    /// Specify and Fix, as taking Reproduce out would leave them.
    public var withoutReproduce: [PairedStep] {
        pairedSteps.compactMap { step, text in
            // The general ones already: nothing in them is about the test.
            step.station.instructions == text.general ? nil : PairedStep(step: step, edited: step.station.instructions != text.reproduce)
        }
    }

    /// Specify, and the first Implement that fixes, with the two texts each may have.
    private var pairedSteps: [(Step, FactoryPairedText)] {
        guard let paired else { return [] }
        var out: [(Step, FactoryPairedText)] = []
        if let s = steps.first(where: { $0.kind == .specify }) { out.append((s, paired.specify)) }
        if let s = steps.first(where: { $0.kind == .implement && !$0.reproduces }) { out.append((s, paired.fix)) }
        return out
    }

    private mutating func pair(with reproduce: Bool) {
        for (step, text) in pairedSteps where step.station.instructions == (reproduce ? text.general : text.reproduce) {
            var next = step
            next.station.instructions = reproduce ? text.reproduce : text.general
            update(next)
        }
    }
}
