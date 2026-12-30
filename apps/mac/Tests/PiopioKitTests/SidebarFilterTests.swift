import Foundation
import PiopioKit
import Testing

struct SidebarFilterTests {
    @Test func theUsualSidebarHasNoFilterOn() {
        let f = SidebarFilter()
        #expect(f.isStandard)
        #expect(f.count == 0)
        #expect(f.raw.isEmpty)
        #expect(f.window == TimeInterval(3 * 86_400))
    }

    @Test func itCountsWhatsOn() {
        var f = SidebarFilter()
        f.showsAgents = false
        f.status = .needsYou
        #expect(f.count == 2)
        #expect(f.changes == ["Agents hidden", "Only what needs you"])
        f.updated = .anyTime
        #expect(f.count == 3)
        #expect(f.window == nil)
    }

    @Test func statusPicksTheRows() {
        var f = SidebarFilter()
        #expect(f.shows(waiting: false, working: false))
        f.status = .needsYou
        #expect(f.shows(waiting: true, working: false))
        #expect(!f.shows(waiting: false, working: true))
        f.status = .working
        #expect(f.shows(waiting: false, working: true))
        #expect(!f.shows(waiting: true, working: false))
    }

    @Test func itSurvivesARelaunch() {
        var f = SidebarFilter()
        f.showsChats = false
        f.status = .working
        f.updated = .week
        #expect(SidebarFilter(raw: f.raw) == f)
        #expect(SidebarFilter(raw: "") == SidebarFilter())
        // Names from the first filter, or anything else unknown, are ignored.
        #expect(SidebarFilter(raw: "earlier,full,foldSides") == SidebarFilter())
    }

    @Test func filteringByNameIgnoresCaseAccentsAndWordOrder() {
        #expect(SidebarFilter.matches("Review spec 65", query: "SPEC"))
        #expect(SidebarFilter.matches("Diseño del menú", query: "menu diseno"))
        #expect(!SidebarFilter.matches("Review spec 65", query: "spec 64"))
        #expect(SidebarFilter.matches("Anything", query: "  "))
    }
}
