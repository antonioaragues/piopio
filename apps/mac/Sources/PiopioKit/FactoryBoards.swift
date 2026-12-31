import Foundation

/// A factory's GitHub issues on a Projects board (docs/spec/56 SF34), as Setup fills it in: ids for its menus, "" for
/// "Don't move it".
public struct BoardDraft: Equatable, Sendable {
    public var on = false
    public var project = ""
    public var field = ""
    public var started = ""
    public var review = ""
    public var done = ""

    public init() {}

    public init(_ b: FactoryBoard?) {
        guard let b else { return }
        on = true
        project = b.project.id
        field = b.field.id
        started = b.move.started?.id ?? ""
        review = b.move.review?.id ?? ""
        done = b.move.done?.id ?? ""
    }

    /// The field it moves: the board's Status, else its first single-select field.
    public static func field(of board: FactoriesBoardsResult.Board) -> FactoriesBoardsResult.Board.Field? {
        board.fields.first { $0.name.caseInsensitiveCompare("Status") == .orderedSame } ?? board.fields.first
    }

    /// What the boards suggest for what's empty or gone: the first board, its Status, and the options named like each moment.
    public mutating func suggest(_ boards: [FactoriesBoardsResult.Board]) {
        if !boards.contains(where: { $0.id == project }) { project = boards.first?.id ?? "" }
        guard let b = boards.first(where: { $0.id == project }), let f = Self.field(of: b) else { field = ""; started = ""; review = ""; done = ""; return }
        if f.id != field { field = f.id; started = ""; review = ""; done = "" }
        let there = Set(f.options.map(\.id))
        for path in [\Self.started, \.review, \.done] where !there.contains(self[keyPath: path]) { self[keyPath: path] = "" }
        guard started.isEmpty, review.isEmpty, done.isEmpty else { return }
        func named(_ words: [String]) -> String { f.options.first { o in words.contains { o.name.localizedCaseInsensitiveContains($0) } }?.id ?? "" }
        started = named(["progress", "doing"])
        review = named(["review"])
        done = named(["done", "shipped", "merged"])
    }

    /// The board to save, nil when it's off, or what's missing in words.
    public func board(_ boards: [FactoriesBoardsResult.Board]?) -> Result<FactoryBoard?, TrackerDraft.Problem> {
        guard on else { return .success(nil) }
        guard let b = boards?.first(where: { $0.id == project }) else { return .failure(.init("Pick a Projects board, or turn that off.")) }
        guard let f = b.fields.first(where: { $0.id == field }) else { return .failure(.init("That board has no single-select field to move, such as Status.")) }
        func at(_ id: String) -> FactoryBoard.Move.Started? { f.options.first { $0.id == id }.map { .init(id: $0.id, name: $0.name) } }
        let move = FactoryBoard.Move(started: at(started), review: at(review).map { .init(id: $0.id, name: $0.name) }, done: at(done).map { .init(id: $0.id, name: $0.name) })
        if move.started == nil, move.review == nil, move.done == nil { return .failure(.init("Pick where it moves the issue to, or turn the board off.")) }
        return .success(FactoryBoard(project: .init(id: b.id, name: b.name), field: .init(id: f.id, name: f.name), move: move))
    }
}
