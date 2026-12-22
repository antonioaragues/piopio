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
}
