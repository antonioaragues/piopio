import Foundation
import PiopioKit
import Testing

struct SidebarListsTests {
    @Test func onlyTheProjectYouAreInUnfolds() {
        var folds = ProjectFolds()
        folds.enter("shop")
        #expect(folds.isOpen("shop"))
        folds.enter("site")
        #expect(folds.isOpen("site"))
        #expect(!folds.isOpen("shop"))
    }

    @Test func aProjectUnfoldedByHandStaysOpen() {
        var folds = ProjectFolds(current: "shop")
        folds.toggle("site")
        folds.enter("app")
        #expect(folds.isOpen("site"))
        folds.toggle("site")
        #expect(!folds.isOpen("site"))
    }

    @Test func theCurrentProjectCanBeFoldedAndComesBackWhenYouOpenSomethingInIt() {
        var folds = ProjectFolds(byHand: ["shop"], current: "shop")
        folds.toggle("shop")
        #expect(!folds.isOpen("shop"))
        folds.enter("shop")
        #expect(folds.isOpen("shop"))
    }

    @Test func foldsSurviveARelaunch() {
        for folds in [ProjectFolds(), ProjectFolds(current: "a"), ProjectFolds(byHand: ["b", "c"]), ProjectFolds(byHand: ["b"], current: "a")] {
            #expect(ProjectFolds(raw: folds.raw) == folds)
        }
        #expect(ProjectFolds(raw: "") == ProjectFolds())
    }

    @Test func aShortlistKeepsWhatMatters() {
        let list = Shortlist.pick([1, 2, 3, 4, 5], limit: 3) { $0 == 5 }
        #expect(list.shown == [1, 2, 5])
        #expect(list.hidden == [3, 4])
        let many = Shortlist.pick([1, 2, 3, 4, 5], limit: 3) { $0 > 1 }
        #expect(many.shown == [2, 3, 4, 5])
        #expect(many.hidden == [1])
        #expect(Shortlist.pick([1, 2], limit: 3) { _ in false }.hidden.isEmpty)
    }

    @Test func aPreviewIsOnePlainLine() {
        #expect(PreviewLine.plain("## This week\n\n- **Brightly** cut Pro, see [their page](https://example.com)") == "This week Brightly cut Pro, see their page")
        #expect(PreviewLine.plain("snake_case stays, `code` too") == "snake_case stays, code too")
    }

    // MARK: A factory's row (docs/spec/56 §5.1)

    @Test func aFactorysRowSaysWhatItIsAndWhatItDoes() {
        #expect(FactoryRow.line(.active, working: 0) == "Factory")
        #expect(FactoryRow.line(.active, working: 2) == "Factory · 2 working")
        #expect(FactoryRow.line(.stopped, working: 1) == "Factory · stopped")
    }

    private func session(_ id: String, at: String = "2026-12-26T10:00:00.000Z", factory: SessionSummary.Factory? = nil) -> SessionSummary {
        SessionSummary(factory: factory, ref: ContainerRef(kind: .build, id: id), title: id, createdAt: at, updatedAt: at)
    }

    @Test func aFactorysConversationsStayWithTheirJob() {
        let review = SessionSummary.Factory(factory: "f", job: "j1", station: "review")
        let all = [
            session("mine"),
            session("second", at: "2026-12-26T12:00:00.000Z", factory: review),
            session("first", factory: review),
            session("brief", factory: .init(factory: "f", job: "j1", station: "specify")),
            session("other", factory: .init(factory: "f", job: "j2", station: "review")),
        ]
        #expect(all.filter(\.listed).map(\.ref.id) == ["mine"])
        #expect(all.filter(\.listedOnPhone).count == all.count)
        #expect(FactoryRow.conversations(all, job: "j1", station: "review").map(\.ref.id) == ["first", "second"])
    }

    @Test func aFactorysConversationNamesItsJob() {
        #expect(FactoryRow.job(title: "Implement · Dark mode", station: "Implement") == "Dark mode")
        #expect(FactoryRow.job(title: "Renamed by hand", station: "Implement") == "Renamed by hand")
    }
}

/// The row's "how long ago" and the side conversations' tree (docs/design/j3-ideas).
struct RowAgoAndTreeTests {
    @Test func agoInFewLetters() {
        let now = Date(timeIntervalSince1970: 1_000_000_000)
        let ago = { (s: Double) in RowAgo.short(since: now.addingTimeInterval(-s), now: now) }
        #expect(ago(20) == "now")
        #expect(ago(12 * 60) == "12m")
        #expect(ago(3 * 3600 + 59) == "3h")
        #expect(ago(2 * 86_400) == "2d")
        #expect(ago(15 * 86_400) == "2w")
        #expect(ago(100 * 86_400) == "3mo")
        #expect(ago(800 * 86_400) == "2y")
        #expect(RowAgo.short(since: now.addingTimeInterval(30), now: now) == "now")
    }

    @Test func treeLines() {
        // a, a's two children (the first with its own child), then b.
        let shapes = SidebarTree.shapes([0, 1, 2, 1, 0])
        #expect(shapes[0] == .init(last: true, through: []))
        #expect(shapes[1] == .init(last: false, through: []))
        #expect(shapes[2] == .init(last: true, through: [true]))
        #expect(shapes[3] == .init(last: true, through: []))
        #expect(shapes[4] == .init(last: true, through: []))
    }
}
