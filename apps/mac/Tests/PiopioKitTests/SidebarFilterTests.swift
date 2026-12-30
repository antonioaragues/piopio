import PiopioKit
import Testing

struct SidebarFilterTests {
    @Test func theUsualSidebarSaysNothing() {
        let f = SidebarFilter()
        #expect(f.isStandard)
        #expect(f.summary.isEmpty)
        #expect(f.raw.isEmpty)
    }

    @Test func itSaysWhatChangedInAFewWords() {
        var f = SidebarFilter()
        f.showsAgents = false
        #expect(f.summary == "No agents")
        f.showsEarlier = true
        #expect(f.summary == "No agents · Earlier shown")
        f.foldsSides = true
        #expect(f.summary == "No agents +2")
    }

    @Test func itSurvivesARelaunch() {
        var f = SidebarFilter()
        f.showsChats = false
        f.fullLists = true
        f.foldsSides = true
        #expect(SidebarFilter(raw: f.raw) == f)
        #expect(SidebarFilter(raw: "") == SidebarFilter())
        #expect(SidebarFilter(raw: "earlier, someday") == { var e = SidebarFilter(); e.showsEarlier = true; return e }())
    }

    @Test func everythingShowsEveryRow() {
        let f = SidebarFilter.everything
        #expect(f.showsAgents && f.showsProjects && f.showsChats && f.showsEarlier && f.fullLists && !f.foldsSides)
    }

    @Test func filteringByNameIgnoresCaseAccentsAndWordOrder() {
        #expect(SidebarFilter.matches("Review spec 65", query: "SPEC"))
        #expect(SidebarFilter.matches("Diseño del menú", query: "menu diseno"))
        #expect(!SidebarFilter.matches("Review spec 65", query: "spec 64"))
        #expect(SidebarFilter.matches("Anything", query: "  "))
    }

    @Test func sidesShowOnlyUnderAnUnfoldedParent() {
        // a, with sides b (and b's side c), then d.
        let rows: [(String, Int)] = [("a", 0), ("b", 1), ("c", 2), ("d", 0)]
        let parent: (String) -> String? = { ["b": "a", "c": "b"][$0] }
        #expect(SideFolds.visible(rows, id: { $0 }, parent: parent, open: []).map(\.0) == ["a", "d"])
        #expect(SideFolds.visible(rows, id: { $0 }, parent: parent, open: ["a"]).map(\.0) == ["a", "b", "d"])
        #expect(SideFolds.visible(rows, id: { $0 }, parent: parent, open: ["a", "b"]).map(\.0) == ["a", "b", "c", "d"])
        // b's own side stays folded while a is.
        #expect(SideFolds.visible(rows, id: { $0 }, parent: parent, open: ["b"]).map(\.0) == ["a", "d"])
        #expect(SideFolds.counts(rows, parent: parent) == ["a": 1, "b": 1])
    }
}
