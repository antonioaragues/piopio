import PiopioKit
import Testing

/// A factory's GitHub issues on a Projects board (docs/spec/56 SF34): what Setup suggests and what it saves.
struct FactoryBoardsTests {
    let boards: [FactoriesBoardsResult.Board] = [
        .init(id: "P1", name: "Roadmap", fields: [
            .init(id: "F_prio", name: "Priority", options: [.init(id: "p1", name: "High")]),
            .init(id: "F_s", name: "Status", options: [.init(id: "a", name: "Todo"), .init(id: "b", name: "In Progress"), .init(id: "c", name: "In Review"), .init(id: "d", name: "Done")]),
        ]),
        .init(id: "P2", name: "Notes", fields: []),
    ]

    @Test func aBoardSuggestsItsStatusAndTheOptionsNamedLikeEachMoment() throws {
        var d = BoardDraft()
        d.on = true
        d.suggest(boards)
        #expect(d.project == "P1" && d.field == "F_s" && [d.started, d.review, d.done] == ["b", "c", "d"])
        let b = try #require(try d.board(boards).get())
        #expect(b.project.name == "Roadmap" && b.field.name == "Status" && b.move.review?.name == "In Review")
        #expect(BoardDraft(b) == d)
    }

    @Test func whatsMissingIsSaid() {
        var d = BoardDraft()
        #expect((try? d.board(boards).get()) == .some(nil))
        d.on = true
        d.project = "P2"
        d.suggest(boards)
        guard case .failure(let p) = d.board(boards) else { Issue.record("a board with no field was taken"); return }
        #expect(p.text.hasPrefix("That board has no single-select field"))
        d.project = "P1"
        d.suggest(boards)
        d.started = ""; d.review = ""; d.done = ""
        guard case .failure(let q) = d.board(boards) else { Issue.record("a board that moves nothing was taken"); return }
        #expect(q.text.hasPrefix("Pick where it moves"))
        guard case .failure(let r) = d.board(nil) else { Issue.record("no boards read"); return }
        #expect(r.text.hasPrefix("Pick a Projects board"))
    }
}
